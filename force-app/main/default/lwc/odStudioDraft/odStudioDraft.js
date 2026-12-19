/**
 * Template Studio draft session: autosave, the draft Id and stamp, the conflict state machine
 * and the version cache, with the Apex methods injected. Plain JS, no DOM. The Studio owns the
 * editor content and reads `state` (replaced, never mutated, on every change) to render.
 */
import {
  formatRelativeTime,
  normalizeFormat,
  pick,
  reduceError
} from "c/odUtils";

export const AUTOSAVE_MS = 1500;
/** Start of saveDraft's and publish's error when the draft changed elsewhere (docs/contracts.md). */
export const DRAFT_CONFLICT = "DRAFT_CONFLICT";

/**
 * Accepts TemplateDetail.template as an SObject-style map (API names) or an inner class (camelCase).
 * @param {object} t
 * @param {string} fallbackId
 */
export function normalizeTemplate(t, fallbackId) {
  const src = t || {};
  const margin = pick(src, ["Margin_mm__c", "marginMm"]);
  return {
    id: pick(src, ["Id", "id"]) || fallbackId,
    name: pick(src, ["Name", "name"]) || "",
    rootObject: pick(src, ["Root_Object__c", "rootObject"]),
    description: pick(src, ["Description__c", "description"]) || "",
    pageSize: pick(src, ["Page_Size__c", "pageSize"]) || "A4",
    orientation: pick(src, ["Orientation__c", "orientation"]) || "Portrait",
    marginMm: margin === undefined ? null : Number(margin),
    fileNamePattern:
      pick(src, ["File_Name_Pattern__c", "fileNamePattern"]) || "",
    preferredRenderer:
      pick(src, ["Preferred_Renderer__c", "preferredRenderer"]) || "Auto",
    active: !!pick(src, ["Active__c", "active"]),
    outputFormat: normalizeFormat(
      pick(src, ["Output_Format__c", "outputFormat"])
    ),
    // "Word" for a Word template (its content is the Word file), otherwise "HTML".
    templateType:
      String(
        pick(src, ["Template_Type__c", "templateType"]) || ""
      ).toLowerCase() === "word"
        ? "Word"
        : "HTML",
    emailSubject: pick(src, ["Email_Subject__c", "emailSubject"]) || "",
    emailBody: pick(src, ["Email_Body__c", "emailBody"]) || "",
    emailFromAddress:
      pick(src, ["Email_From_Address__c", "emailFromAddress"]) || "",
    activeVersionId: pick(src, ["Active_Version__c", "activeVersionId"]),
    locked: !!pick(src, ["Locked__c", "locked"]),
    requiredPermission:
      pick(src, ["Required_Permission__c", "requiredPermission"]) || "",
    // Older servers don't send canEdit: treat the template as editable.
    canEdit: pick(src, ["canEdit"]) !== false,
    canManageLocked: !!pick(src, ["canManageLocked"]),
    thumbnailVersionId:
      pick(src, ["Thumbnail_Version_Id__c", "thumbnailVersionId"]) || null
  };
}

/**
 * The message of a DRAFT_CONFLICT error without its code, or null for any other error.
 * @param {*} error
 * @returns {string|null}
 */
export function conflictMessage(error) {
  const text = reduceError(error);
  return text.startsWith(DRAFT_CONFLICT)
    ? text.slice(DRAFT_CONFLICT.length).replace(/^[:\s]+/, "")
    : null;
}

/**
 * "14:05:09" today, otherwise date and time, in the browser's locale.
 * @param {string|Date} value
 */
export function formatWhen(value) {
  if (!value) {
    return "";
  }
  const d = new Date(value);
  if (isNaN(d.getTime())) {
    return "";
  }
  const time = d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" })} ${time}`;
}

/**
 * The status bar's conflict sentence (#202): "Sam saved a newer draft 2 minutes ago. Autosave
 * paused." While the other version is loading, or when it could not be loaded, the server's
 * text stands in for the first sentence.
 * @param {object} conflict DraftSession conflict state ({ text, who, at, published })
 * @param {Date} [now]
 */
export function conflictNotice(conflict, now = new Date()) {
  if (!conflict) {
    return "";
  }
  if (!conflict.who) {
    return `${conflict.text} Autosave paused.`.trim();
  }
  const when = conflict.at ? ` ${formatRelativeTime(conflict.at, now)}` : "";
  const what = conflict.published
    ? "published a newer version"
    : "saved a newer draft";
  return `${conflict.who} ${what}${when}. Autosave paused.`;
}

const EMPTY = Object.freeze({
  templateId: null,
  draftId: null,
  draftVersionNumber: null,
  /** SystemModstamp of the version the editor last loaded or saved; sent as expectedStamp. */
  draftStamp: null,
  /** idle | dirty | saving | saved | error | conflict (the `data-save-state` values). */
  saveState: "idle",
  savedAt: null,
  saveError: null,
  /**
   * Set when another tab or author changed the draft: { text, detail, loading }, plus who, at
   * (their stamp) and published once their version has loaded.
   */
  conflict: null
});

export class DraftSession {
  /**
   * @param {object} options
   * @param {Function} options.saveDraft ({ templateId, bodyHtml, css, expectedStamp }) => DraftSaveResult
   * @param {Function} options.getTemplate ({ templateId }) => TemplateDetail
   * @param {Function} options.getVersion ({ versionId }) => VersionDetail
   * @param {Function} [options.publishVersion] ({ versionId, expectedStamp, note?, makeActive? })
   *   => PublishResult (ODTemplateController.publishReviewed in the Studio)
   * @param {Function} options.getContent returns the editor's { bodyHtml, css }
   * @param {Function} [options.onChange] receives the new state after every change
   * @param {Function} [options.onSaved] called after every successful save
   * @param {Function} [options.reloadDetail] refreshes the version list; called after the first
   *   save creates the draft (and after Keep mine overwrote unseen changes); returns a promise
   * @param {number} [options.autosaveMs]
   */
  constructor({
    saveDraft,
    getTemplate,
    getVersion,
    publishVersion,
    getContent,
    onChange,
    onSaved,
    reloadDetail,
    autosaveMs = AUTOSAVE_MS
  }) {
    this._saveDraft = saveDraft;
    this._getTemplate = getTemplate;
    this._getVersion = getVersion;
    this._publishVersion = publishVersion;
    this._getContent = getContent;
    this._onChange = onChange || (() => {});
    this._onSaved = onSaved || (() => {});
    this._reloadDetail = reloadDetail || (() => Promise.resolve());
    this._autosaveMs = autosaveMs;
    this._saveTimer = null;
    this._savePromise = null;
    this._versionCache = new Map();
    this.state = EMPTY;
  }

  _set(patch) {
    this.state = Object.freeze({ ...this.state, ...patch });
    this._onChange(this.state);
  }

  _reload() {
    this._reloadDetail().catch(() => {
      // The version list refreshes on the next load.
    });
  }

  get conflictText() {
    return this.state.conflict ? this.state.conflict.text : "";
  }

  // ---------- lifecycle ----------

  /** Starts loading a template; the draft fields stay until `load`. */
  open(templateId) {
    this._set({ templateId });
  }

  /** Takes the draft from a TemplateDetail (a fresh load, or the other author's version). */
  load(detail) {
    const draft = (detail && detail.draft) || {};
    this._versionCache = new Map();
    this._set({
      draftId: draft.id || null,
      draftVersionNumber: draft.versionNumber,
      draftStamp: draft.stamp || null,
      conflict: null,
      saveState: "idle",
      saveError: null
    });
  }

  /**
   * Takes the draft Id from a refreshed TemplateDetail without touching the save state.
   * @param {boolean} takeStamp also adopt the server's stamp: only after this tab changed the
   *   version itself (publish, storing the Word file), never to paper over someone else's save.
   */
  adopt(detail, takeStamp) {
    const draft = (detail && detail.draft) || {};
    const patch = {
      draftId: draft.id || null,
      draftVersionNumber: draft.versionNumber
    };
    if (takeStamp) {
      patch.draftStamp = draft.stamp || null;
    }
    this._set(patch);
  }

  /** Cancels a pending autosave. */
  stop() {
    clearTimeout(this._saveTimer);
  }

  /** Forgets the template (it was closed). */
  reset() {
    clearTimeout(this._saveTimer);
    this._versionCache = new Map();
    this._set(EMPTY);
  }

  /** The component went away: save what is pending. */
  dispose() {
    clearTimeout(this._saveTimer);
    if (this.state.saveState === "dirty") {
      this.saveNow();
    }
  }

  // ---------- saving ----------

  /** The author edited: autosave after the pause, unless a conflict is waiting for a choice. */
  markDirty() {
    if (!this.state.templateId) {
      return;
    }
    if (this.state.saveState === "conflict") {
      // Autosave stays off until the author chooses a version in the status bar.
      return;
    }
    clearTimeout(this._saveTimer);
    this._set({ saveState: "dirty" });
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._saveTimer = setTimeout(() => this.saveNow(), this._autosaveMs);
  }

  /** The content was replaced (import, restore); the caller saves next. */
  contentReplaced() {
    clearTimeout(this._saveTimer);
    this._set({ saveState: "dirty" });
  }

  /** Save now (Ctrl+S), even when nothing changed since the last save. */
  forceSave() {
    if (this.state.saveState === "idle" || this.state.saveState === "saved") {
      this._set({ saveState: "dirty" });
    }
    return this.saveNow();
  }

  /** Publishing saved the draft as a version. */
  markPublished() {
    this._versionCache = new Map();
    this._set({ saveState: "saved" });
  }

  /**
   * Saves the editor's content if it changed (or the last save failed). Resolves to the draft Id.
   * @returns {Promise<string|undefined>}
   */
  async saveNow() {
    clearTimeout(this._saveTimer);
    if (!this.state.templateId) {
      return undefined;
    }
    if (this._savePromise) {
      // A save is running: save again when it finishes if anything changed.
      await this._savePromise;
      if (this.state.saveState === "dirty") {
        return this.saveNow();
      }
      return undefined;
    }
    if (this.state.saveState !== "dirty" && this.state.saveState !== "error") {
      return undefined;
    }
    const { bodyHtml: body, css } = this._getContent();
    const hadDraft = !!this.state.draftId;
    this._set({ saveState: "saving" });
    this._savePromise = (async () => {
      try {
        const res = await this._saveDraft({
          templateId: this.state.templateId,
          bodyHtml: body,
          css,
          expectedStamp: this.state.draftStamp || null
        });
        // DraftSaveResult; older servers return the version Id.
        const saved = res && typeof res === "object" ? res : { id: res };
        const now = this._getContent();
        const changed = body !== now.bodyHtml || css !== now.css;
        const patch = {
          draftId: saved.id || this.state.draftId,
          savedAt: new Date(),
          saveError: null,
          saveState: changed ? "dirty" : "saved"
        };
        if (saved.stamp) {
          patch.draftStamp = saved.stamp;
        }
        if (saved.versionNumber) {
          patch.draftVersionNumber = saved.versionNumber;
        }
        this._set(patch);
        this._onSaved();
        if (changed) {
          this.markDirty();
        }
        if (!hadDraft) {
          this._reload();
        }
      } catch (error) {
        const conflict = conflictMessage(error);
        if (conflict !== null) {
          this.startConflict(conflict);
        } else {
          this._set({ saveState: "error", saveError: reduceError(error) });
        }
      }
    })();
    try {
      await this._savePromise;
    } finally {
      this._savePromise = null;
    }
    return this.state.draftId;
  }

  /**
   * Throws when the last save did not go through, with the next step for the author.
   * @param {string} then what the author does after choosing a version ("publish")
   */
  assertSaved(then) {
    if (this.state.saveState === "conflict") {
      throw new Error(
        `${this.conflictText} Choose a version in the status bar, then ${then}.`
      );
    }
    if (this.state.saveState === "error") {
      throw new Error(`The draft could not be saved: ${this.state.saveError}`);
    }
  }

  // ---------- concurrent edits ----------

  /**
   * Stops autosaving and loads the other version for the status bar.
   * @param {string} message the server's "<name> changed this draft at <time>." text
   */
  async startConflict(message) {
    clearTimeout(this._saveTimer);
    this._set({
      saveState: "conflict",
      saveError: null,
      conflict: { text: message, detail: null, loading: true }
    });
    const templateId = this.state.templateId;
    try {
      const detail = await this._getTemplate({ templateId });
      if (templateId !== this.state.templateId || !this.state.conflict) {
        return;
      }
      const draft = (detail && detail.draft) || {};
      const who = draft.lastModifiedByName || "Someone";
      const when = formatWhen(draft.stamp);
      const verb = draft.id ? "changed" : "published";
      this._set({
        conflict: {
          text: when
            ? `${who} ${verb} this draft at ${when}.`
            : `${who} ${verb} this draft.`,
          who,
          at: draft.stamp || null,
          published: !draft.id,
          detail,
          loading: false
        }
      });
    } catch {
      if (this.state.conflict) {
        this._set({ conflict: { ...this.state.conflict, loading: false } });
      }
    }
  }

  /**
   * Saves the editor's content over the other version.
   * @param {Function} applyTheirs takes the other version's TemplateDetail (template and
   *   versions) before the save; not called when it could not be loaded
   */
  async keepMine(applyTheirs) {
    const conflict = this.state.conflict;
    if (!conflict || conflict.loading) {
      return;
    }
    const d = conflict.detail;
    if (d) {
      applyTheirs(d);
      const draft = d.draft || {};
      this._set({
        draftId: draft.id || null,
        draftVersionNumber: draft.versionNumber,
        draftStamp: draft.stamp || null
      });
    } else {
      // Their version could not be loaded: overwrite without a check.
      this._set({ draftStamp: null });
    }
    this._set({ conflict: null, saveState: "dirty" });
    await this.saveNow();
    if (!d && this.state.saveState === "saved") {
      this._reload();
    }
  }

  // ---------- versions ----------

  /** One version's content; published and archived versions don't change, so they are cached. */
  async loadVersion(versionId) {
    const cached = this._versionCache.get(versionId);
    if (cached) {
      return cached;
    }
    const v = await this._getVersion({ versionId });
    if (v && v.status !== "Draft") {
      this._versionCache.set(versionId, v);
    }
    return v;
  }

  /**
   * What a version panel shows: `view` ({ bodyHtml, css }) for one version, or `sources` (HTML
   * and CSS as { label, oldText, newText }) comparing it with the live version or the editor.
   * @param {string} versionId
   * @param {"view"|"compare"} mode
   * @param {"live"|"draft"} [target] what a compare is with
   * @param {string} [liveVersionId] the template's active version
   */
  async versionContent(versionId, mode, target, liveVersionId) {
    const version = await this.loadVersion(versionId);
    if (mode !== "compare") {
      return {
        view: { bodyHtml: version.bodyHtml || "", css: version.css || "" },
        sources: null
      };
    }
    let other;
    if (target === "live") {
      if (!liveVersionId) {
        throw new Error("No version is live yet.");
      }
      other = await this.loadVersion(liveVersionId);
    } else {
      other = this._getContent();
    }
    return {
      view: null,
      sources: [
        { label: "HTML", oldText: version.bodyHtml, newText: other.bodyHtml },
        { label: "CSS", oldText: version.css, newText: other.css }
      ]
    };
  }

  // ---------- publishing ----------

  /**
   * Publishes the saved draft with the stamp check. A conflict shows in the status bar and throws.
   * @param {{note?: string, makeActive?: boolean}} [choices] the publish review's note and switch
   * @returns {Promise<object>} PublishResult
   */
  async publish(choices) {
    try {
      return await this._publishVersion({
        versionId: this.state.draftId,
        expectedStamp: this.state.draftStamp || null,
        ...(choices || {})
      });
    } catch (error) {
      const conflict = conflictMessage(error);
      if (conflict === null) {
        throw error;
      }
      this.startConflict(conflict);
      throw new Error(
        `${conflict} Choose a version in the status bar, then publish.`
      );
    }
  }
}
