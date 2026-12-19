import { LightningElement, wire } from "lwc";
import { CurrentPageReference, NavigationMixin } from "lightning/navigation";
import { getRecord, getFieldValue } from "lightning/uiRecordApi";
import BODY_FIELD from "@salesforce/schema/Document_Template_Version__c.Body_Html__c";
import CSS_FIELD from "@salesforce/schema/Document_Template_Version__c.Css__c";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import LightningConfirm from "lightning/confirm";
import getTemplate from "@salesforce/apex/ODTemplateController.getTemplate";
import getVersion from "@salesforce/apex/ODTemplateController.getVersion";
import saveDraft from "@salesforce/apex/ODTemplateController.saveDraft";
import publishVersion from "@salesforce/apex/ODTemplateController.publishVersion";
import validate from "@salesforce/apex/ODTemplateController.validate";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import saveSourceDocx from "@salesforce/apex/ODTemplateController.saveSourceDocx";
import saveTemplateImage from "@salesforce/apex/ODTemplateController.saveTemplateImage";
import saveThumbnail from "@salesforce/apex/ODTemplateController.saveThumbnail";
import { pageThumbnail } from "./thumbnail";
import { storeImages } from "c/odStudioWordImport";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import {
  formatMs,
  normalizeFormat,
  now,
  pick,
  reduceError,
  templateStudioPageRef
} from "c/odUtils";

export const AUTOSAVE_MS = 1500;
export const VALIDATE_MS = 500;
/** Start of saveDraft's and publish's error when the draft changed elsewhere (docs/contracts.md). */
export const DRAFT_CONFLICT = "DRAFT_CONFLICT";

const EDITOR_TABS = new Set(["visual", "code"]);
/** ValidationResult warning features about fields and relationships (ODTemplateLint). */
const FIELD_FEATURES = new Set(["field", "relationship"]);
const CONFIRM_LIST_MAX = 5;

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
 * ValidationResult.warnings as objects ({ message, line, column, source, feature, severity,
 * count }); plain strings are accepted too.
 * @param {Array<object|string>} list
 */
export function normalizeWarnings(list) {
  return (Array.isArray(list) ? list : [])
    .filter((w) => w)
    .map((w) => {
      if (typeof w === "string") {
        return { message: w, severity: "warning", source: "html" };
      }
      return {
        ...w,
        source: w.source === "css" ? "css" : "html",
        severity: w.severity === "info" ? "info" : "warning"
      };
    });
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
function formatWhen(value) {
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
 * Text for one warning in the summary under the editor tabs.
 * @param {object} w normalised warning
 */
function warningText(w) {
  const where = w.line
    ? `Line ${w.line}, column ${w.column || 1}${w.source === "css" ? " of the CSS" : ""}: `
    : "";
  const more = w.count > 1 ? ` (${w.count} places)` : "";
  return `${where}${w.message}${more}`;
}

/**
 * Text of the confirm dialog shown before publishing a template with field warnings.
 * @param {object[]} list normalised field warnings
 */
export function fieldWarningPrompt(list) {
  const n = list.length;
  const lines = list
    .slice(0, CONFIRM_LIST_MAX)
    .map((w) => `• ${warningText(w)}`);
  if (n > CONFIRM_LIST_MAX) {
    lines.push(`…and ${n - CONFIRM_LIST_MAX} more.`);
  }
  return [
    `${n} field warning${n === 1 ? "" : "s"}: these tags will print blank.`,
    ...lines,
    "Publish anyway?"
  ].join("\n");
}

export default class OdTemplateStudio extends NavigationMixin(
  LightningElement
) {
  templateId;
  template;
  versions = [];
  draftId;
  draftVersionNumber;
  /** SystemModstamp of the version the editor last loaded or saved; sent as expectedStamp. */
  draftStamp;
  /** Set when another tab or author changed the draft: { text, detail, loading }. */
  conflict;
  /** The View or Compare panel on the Versions tab. */
  versionPanel;
  restoring = false;
  bodyHtml = "";
  css = "";
  loadingTemplate = false;
  loadError;

  activeTab = "visual";
  mode = "visual";

  saveState = "idle";
  savedAt;
  saveError;
  errors = [];
  validationWarnings = [];
  publishing = false;
  importing = false;
  pageSettings = {};
  /** Version whose body is loaded when the template has no draft (getTemplate returns draft: null). */
  baseVersionId;
  baseVersionNumber;
  baseLoaded = false;

  _saveTimer;
  _validateTimer;
  _savePromise;
  _validateSeq = 0;
  _pendingInsert;
  _pendingJump;
  /** { id, file }: a Word file to import once the new template it was chosen for has loaded. */
  _pendingImport;
  _loadSeq = 0;
  _versionCache = new Map();
  _panelSeq = 0;
  /** Template Id whose thumbnail is due after a publish, saved from the next finished preview. */
  _thumbnailDue = null;
  /** Templates whose thumbnail this session already saved or tried to save. */
  _thumbnailTried = new Set();

  /** The current page reference; without one (outside a Lightning page) selecting opens directly. */
  _pageRef;
  /** The template the last select or close asked for (null: none), so a repeated page reference is ignored. */
  _routeId = null;
  /** "type/apiName" of the page the Studio sits on; other pages' references are ignored. */
  _hostKey;
  /** True while the New template dialog that a link (c__new) asked for is open. */
  _newFromLink = false;
  /** Set once the gallery has been shown; it then stays mounted (hidden while a template is open). */
  _galleryMounted = false;
  /** Set when a template changed (draft save, publish, settings, new), so the gallery reloads when shown again. */
  _galleryStale = false;
  /** Where focus goes after the next render: "back" (a template opened) or "gallery" (one closed). */
  _focusAfterRender;

  @wire(CurrentPageReference)
  wiredPageRef(ref) {
    if (ref) {
      // Only the page the Studio sits on (the first reference) may open or close a template.
      const host = `${ref.type}/${(ref.attributes && ref.attributes.apiName) || ""}`;
      if (this._hostKey && host !== this._hostKey) {
        return;
      }
      this._hostKey = host;
    }
    this._pageRef = ref;
    const state = (ref && ref.state) || {};
    const id = state.c__templateId || null;
    if (!id && (state.c__new === "1" || state.c__new === "true")) {
      this.openNewFromLink(state.c__object);
    }
    if (id === this._routeId) {
      return;
    }
    if (id) {
      this.selectTemplate(id);
    } else {
      this.closeTemplate();
    }
  }

  @wire(getRecord, {
    recordId: "$baseVersionId",
    fields: [BODY_FIELD, CSS_FIELD]
  })
  wiredBaseVersion({ data }) {
    // Only fill the editors if the user has not started typing.
    if (!data || this.draftId || this.saveState !== "idle") {
      return;
    }
    this.bodyHtml = getFieldValue(data, BODY_FIELD) || "";
    this.css = getFieldValue(data, CSS_FIELD) || "";
    this.baseLoaded = true;
    this.validateNow();
  }

  disconnectedCallback() {
    clearTimeout(this._saveTimer);
    clearTimeout(this._validateTimer);
    if (this.saveState === "dirty") {
      this.saveNow();
    }
  }

  renderedCallback() {
    if (!this._galleryMounted && !this.templateId) {
      this._galleryMounted = true;
    }
    this.moveFocus();
    this.startPendingImport();
    if (this._pendingInsert && EDITOR_TABS.has(this.activeTab)) {
      const snippet = this._pendingInsert;
      this._pendingInsert = null;
      this.insertInto(this.activeTab, snippet);
    }
    if (this._pendingJump) {
      const { tab, line, column } = this._pendingJump;
      const editor = tab === "css" ? this.refs.css : this.refs.code;
      if (editor && this.activeTab === tab) {
        this._pendingJump = null;
        editor.jumpTo(line, column);
      }
    }
  }

  // ---------- loading ----------

  /**
   * Opens the chosen template through the URL (c__templateId), so Back, Forward, reload and
   * copied links work; wiredPageRef then loads it. Outside a Lightning page it opens directly.
   */
  handleTemplateSelect(event) {
    const { id, file } = event.detail;
    if (!id) {
      return;
    }
    // A template created from a Word file: run the import review once it has loaded.
    this._pendingImport = file ? { id, file } : null;
    if (id === this._routeId) {
      if (this.loadError) {
        // The URL already names it: retry the failed load.
        this.selectTemplate(id);
      }
      return;
    }
    // The opened card is hidden next, so focus moves to the toolbar's Templates button.
    this._focusAfterRender = "back";
    if (!this._pageRef) {
      this.selectTemplate(id);
      return;
    }
    this[NavigationMixin.Navigate](templateStudioPageRef(id));
  }

  /** Moves focus once the view it targets has rendered (see _focusAfterRender). */
  moveFocus() {
    const target = this._focusAfterRender;
    if (target === "back" && this.templateId) {
      const back = this.refs.back;
      if (back) {
        this._focusAfterRender = null;
        back.focus();
      }
    } else if (target === "gallery" && !this.templateId) {
      const gallery = this.refs.gallery;
      if (gallery) {
        this._focusAfterRender = null;
        gallery.focus();
      }
    }
  }

  /**
   * Opens the New template dialog for a link with c__new (and optional c__object), once: the
   * Studio first replaces the URL with the plain tab, so a reload or Back does not reopen it.
   * A created template then opens through the URL like a chosen one.
   */
  async openNewFromLink(objectApiName) {
    if (this._newFromLink) {
      return;
    }
    this._newFromLink = true;
    try {
      this[NavigationMixin.Navigate](templateStudioPageRef(), true);
      const result = await OdStudioNewTemplate.open({
        size: "small",
        label: "New template",
        description: "Create a document template",
        objectApiName: objectApiName || undefined
      });
      // The dialog closes with an Id, or with { id, file } when started from a Word file.
      const id = result && typeof result === "object" ? result.id : result;
      if (id) {
        this._galleryStale = true;
        const file =
          result && typeof result === "object" ? result.file : undefined;
        this.handleTemplateSelect({ detail: file ? { id, file } : { id } });
      }
    } finally {
      this._newFromLink = false;
    }
  }

  /**
   * Opens the Word import review for the file a new template was started from, once that
   * template is open and editable. Cancelling the review leaves the blank template open.
   */
  startPendingImport() {
    const pending = this._pendingImport;
    if (!pending) {
      return;
    }
    if (this.templateId !== pending.id || this.loadingTemplate) {
      return;
    }
    const importer = this.refs.wordImport;
    if (this.loadError || !this.template || !importer) {
      // The new template did not load: drop the file rather than import it later.
      this._pendingImport = null;
      return;
    }
    this._pendingImport = null;
    if (!this.importDisabled) {
      importer.importFile(pending.file);
    }
  }

  async selectTemplate(id) {
    if (!id) {
      return;
    }
    this._routeId = id;
    const seq = ++this._loadSeq;
    if (this.saveState === "dirty" || this.saveState === "saving") {
      await this.saveNow();
      if (seq !== this._loadSeq) {
        return;
      }
    }
    clearTimeout(this._saveTimer);
    clearTimeout(this._validateTimer);
    this.templateId = id;
    this.loadingTemplate = true;
    this.loadError = null;
    try {
      const detail = await getTemplate({ templateId: id });
      if (seq !== this._loadSeq) {
        return;
      }
      this.applyDetail(detail, id);
      this.validateNow();
    } catch (error) {
      if (seq === this._loadSeq) {
        this.loadError = reduceError(error);
        this.template = null;
      }
    } finally {
      if (seq === this._loadSeq) {
        this.loadingTemplate = false;
      }
    }
  }

  /** The toolbar's Templates button: back to the gallery through the URL, so Forward reopens. */
  handleBack() {
    if (!this._pageRef) {
      this.closeTemplate();
      return;
    }
    this[NavigationMixin.Navigate](templateStudioPageRef());
  }

  handleRetryLoad() {
    this.selectTemplate(this.templateId);
  }

  /**
   * Back to the gallery (the URL lost c__templateId), saving pending edits first. If they
   * cannot be saved (error or conflict), the template stays open and the URL names it again.
   */
  async closeTemplate() {
    this._routeId = null;
    const seq = ++this._loadSeq;
    // Edits typed while saving leave it dirty: save those too.
    while (
      this.saveState === "dirty" ||
      this.saveState === "saving" ||
      this.saveState === "error"
    ) {
      // eslint-disable-next-line no-await-in-loop
      await this.saveNow();
      if (seq !== this._loadSeq) {
        return;
      }
      if (this.saveState === "error") {
        break;
      }
    }
    if (
      this.templateId &&
      (this.saveState === "error" || this.saveState === "conflict")
    ) {
      this._routeId = this.templateId;
      if (this._pageRef) {
        this[NavigationMixin.Navigate](
          templateStudioPageRef(this.templateId),
          true
        );
      }
      return;
    }
    clearTimeout(this._saveTimer);
    clearTimeout(this._validateTimer);
    this._validateSeq++;
    this._panelSeq++;
    if (this.templateId) {
      // The Templates button goes away with the toolbar, so focus moves to the gallery search.
      this._focusAfterRender = "gallery";
    }
    this.templateId = null;
    this.template = null;
    this.loadingTemplate = false;
    this.loadError = null;
    this.draftId = null;
    this.draftVersionNumber = null;
    this.draftStamp = null;
    this.conflict = null;
    this.versionPanel = null;
    this._versionCache = new Map();
    this.versions = [];
    this.bodyHtml = "";
    this.css = "";
    this.baseVersionId = null;
    this.baseVersionNumber = null;
    this.baseLoaded = false;
    this.saveState = "idle";
    this.savedAt = null;
    this.saveError = null;
    this.errors = [];
    this.validationWarnings = [];
    this.pageSettings = {};
    const gallery = this.refs.gallery;
    if (this._galleryStale && gallery) {
      gallery.refresh();
    }
    this._galleryStale = false;
  }

  applyDetail(detail, id) {
    const d = detail || {};
    this.template = normalizeTemplate(d.template, id);
    const draft = d.draft || {};
    this.draftId = draft.id || null;
    this.draftVersionNumber = draft.versionNumber;
    this.draftStamp = draft.stamp || null;
    this.conflict = null;
    this.versionPanel = null;
    this._versionCache = new Map();
    this.bodyHtml = draft.bodyHtml || "";
    this.css = draft.css || "";
    this.versions = d.versions || [];
    this.baseLoaded = false;
    this.baseVersionId = null;
    this.baseVersionNumber = null;
    if (!d.draft && this.versions.length) {
      const base =
        this.versions.find((v) => v.id === this.template.activeVersionId) ||
        [...this.versions].sort(
          (a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)
        )[0];
      this.baseVersionId = base.id;
      this.baseVersionNumber = base.versionNumber;
    }
    this.saveState = "idle";
    this.saveError = null;
    this.errors = [];
    this.validationWarnings = [];
    this.pageSettings = {
      pageSize: this.template.pageSize,
      orientation: this.template.orientation,
      marginMm: this.template.marginMm
    };
  }

  /**
   * Refreshes the template, the version list and the draft Id without touching the editors.
   * @param {boolean} takeStamp also adopt the server's stamp: only after this tab changed the
   *   version itself (publish, storing the Word file), never to paper over someone else's save.
   */
  async reloadDetail(takeStamp = false) {
    const templateId = this.templateId;
    const seq = this._loadSeq;
    const detail = await getTemplate({ templateId });
    if (templateId !== this.templateId || seq !== this._loadSeq) {
      // The template was closed or another one opened meanwhile.
      return;
    }
    const d = detail || {};
    this.template = normalizeTemplate(d.template, templateId);
    this.versions = d.versions || [];
    const draft = d.draft || {};
    this.draftId = draft.id || null;
    this.draftVersionNumber = draft.versionNumber;
    if (takeStamp) {
      this.draftStamp = draft.stamp || null;
    }
  }

  // ---------- editing ----------

  handleBodyChange(event) {
    if (this.readOnly) {
      return;
    }
    this.bodyHtml = event.detail.value;
    this.markDirty();
    this.scheduleValidate();
  }

  handleCssChange(event) {
    if (this.readOnly) {
      return;
    }
    this.css = event.detail.value;
    this.markDirty();
    this.scheduleValidate();
  }

  markDirty() {
    if (!this.templateId || this.readOnly) {
      return;
    }
    if (this.saveState === "conflict") {
      // Autosave stays off until the author chooses a version in the conflict banner.
      return;
    }
    this.saveState = "dirty";
    clearTimeout(this._saveTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._saveTimer = setTimeout(() => this.saveNow(), AUTOSAVE_MS);
  }

  async saveNow() {
    clearTimeout(this._saveTimer);
    if (!this.templateId) {
      return undefined;
    }
    if (this._savePromise) {
      // A save is running: save again when it finishes if anything changed.
      await this._savePromise;
      if (this.saveState === "dirty") {
        return this.saveNow();
      }
      return undefined;
    }
    if (this.saveState !== "dirty" && this.saveState !== "error") {
      return undefined;
    }
    const body = this.bodyHtml;
    const css = this.css;
    const hadDraft = !!this.draftId;
    this.saveState = "saving";
    this._savePromise = (async () => {
      try {
        const res = await saveDraft({
          templateId: this.templateId,
          bodyHtml: body,
          css,
          expectedStamp: this.draftStamp || null
        });
        // DraftSaveResult; older servers return the version Id.
        const saved = res && typeof res === "object" ? res : { id: res };
        this.draftId = saved.id || this.draftId;
        if (saved.stamp) {
          this.draftStamp = saved.stamp;
        }
        if (saved.versionNumber) {
          this.draftVersionNumber = saved.versionNumber;
        }
        this.savedAt = new Date();
        this.saveError = null;
        // The gallery card shows the draft state and last edit.
        this._galleryStale = true;
        const changed = body !== this.bodyHtml || css !== this.css;
        this.saveState = changed ? "dirty" : "saved";
        if (changed) {
          this.markDirty();
        }
        if (!hadDraft) {
          this.reloadDetail().catch(() => {
            // The version list refreshes on the next load.
          });
        }
      } catch (error) {
        const conflict = conflictMessage(error);
        if (conflict !== null) {
          this.startConflict(conflict);
        } else {
          this.saveState = "error";
          this.saveError = reduceError(error);
        }
      }
    })();
    try {
      await this._savePromise;
    } finally {
      this._savePromise = null;
    }
    return this.draftId;
  }

  handleRetrySave() {
    this.saveNow();
  }

  // ---------- concurrent edits ----------

  /**
   * Stops autosaving and loads the other version for the banner.
   * @param {string} message the server's "<name> changed this draft at <time>." text
   */
  async startConflict(message) {
    clearTimeout(this._saveTimer);
    this.saveState = "conflict";
    this.saveError = null;
    this.conflict = { text: message, detail: null, loading: true };
    const templateId = this.templateId;
    try {
      const detail = await getTemplate({ templateId });
      if (templateId !== this.templateId || !this.conflict) {
        return;
      }
      const draft = (detail && detail.draft) || {};
      const who = draft.lastModifiedByName || "Someone";
      const when = formatWhen(draft.stamp);
      const verb = draft.id ? "changed" : "published";
      this.conflict = {
        text: when
          ? `${who} ${verb} this draft at ${when}.`
          : `${who} ${verb} this draft.`,
        detail,
        loading: false
      };
    } catch {
      if (this.conflict) {
        this.conflict = { ...this.conflict, loading: false };
      }
    }
  }

  /** Replaces the editor with the other author's version and resumes autosave. */
  async handleLoadTheirs() {
    const conflict = this.conflict;
    if (!conflict || conflict.loading) {
      return;
    }
    let detail = conflict.detail;
    try {
      if (!detail) {
        detail = await getTemplate({ templateId: this.templateId });
      }
      this.applyDetail(detail, this.templateId);
      this.validateNow();
      this._galleryStale = true;
    } catch (error) {
      this.toast("Not loaded", reduceError(error), "error");
    }
  }

  /** Saves the editor's content over the other version. */
  async handleKeepMine() {
    const conflict = this.conflict;
    if (!conflict || conflict.loading) {
      return;
    }
    const d = conflict.detail;
    if (d) {
      const draft = d.draft || {};
      this.template = normalizeTemplate(d.template, this.templateId);
      this.versions = d.versions || [];
      this.draftId = draft.id || null;
      this.draftVersionNumber = draft.versionNumber;
      this.draftStamp = draft.stamp || null;
    } else {
      // Their version could not be loaded: overwrite without a check.
      this.draftStamp = null;
    }
    this.conflict = null;
    this.saveState = "dirty";
    await this.saveNow();
    if (!d && this.saveState === "saved") {
      this.reloadDetail().catch(() => {
        // The version list refreshes on the next load.
      });
    }
  }

  get hasConflict() {
    return !!this.conflict;
  }

  get conflictText() {
    return this.conflict ? this.conflict.text : "";
  }

  get conflictBusy() {
    return !!this.conflict && this.conflict.loading;
  }

  scheduleValidate() {
    clearTimeout(this._validateTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._validateTimer = setTimeout(() => this.validateNow(), VALIDATE_MS);
  }

  async validateNow() {
    clearTimeout(this._validateTimer);
    const seq = ++this._validateSeq;
    try {
      const res = await validate({
        bodyHtml: this.bodyHtml,
        css: this.css,
        templateId: this.templateId
      });
      if (seq !== this._validateSeq) {
        return;
      }
      this.errors = (res && res.errors) || [];
      this.validationWarnings = normalizeWarnings(res && res.warnings);
    } catch {
      // Validation is advisory here; publish validates again on the server.
      if (seq === this._validateSeq) {
        this.errors = [];
      }
    }
  }

  // ---------- inserting from the field picker ----------

  handleInsert(event) {
    if (this.readOnly) {
      return;
    }
    const snippet = event.detail;
    if (EDITOR_TABS.has(this.activeTab)) {
      this.insertInto(this.activeTab, snippet);
    } else {
      this._pendingInsert = snippet;
      this.activeTab = this.mode;
    }
  }

  insertInto(tab, snippet) {
    if (tab === "visual") {
      const visual = this.refs.visual;
      if (visual) {
        visual.insertSnippet(snippet);
      }
    } else {
      const code = this.refs.code;
      if (code) {
        code.insertText(snippet.text);
      }
    }
  }

  // ---------- tabs ----------

  handleTabActive(event) {
    const value = event.target.value;
    if (this._pendingJump && this._pendingJump.tab !== value) {
      this._pendingJump = null;
    }
    this.activeTab = value;
    if (EDITOR_TABS.has(value)) {
      this.mode = value;
    }
  }

  // ---------- settings ----------

  handleSettingsChange(event) {
    const s = event.detail.settings;
    this.pageSettings = {
      pageSize: s.pageSize,
      orientation: s.orientation,
      marginMm: s.marginMm
    };
  }

  handleSettingsSaved(event) {
    const s = event.detail.settings;
    this.template = { ...this.template, ...s };
    this.pageSettings = {
      pageSize: s.pageSize,
      orientation: s.orientation,
      marginMm: s.marginMm
    };
    // The preferred renderer sets the severity of native renderer warnings.
    this.validateNow();
    this._galleryStale = true;
  }

  // ---------- Word import ----------

  /**
   * Replaces the draft with an imported Word document (odStudioWordImport `import` event):
   * stores each picture once as a File on the template and points the HTML at it, saves the
   * draft, applies the document's page settings if asked, then stores the original .docx on
   * the draft version.
   */
  async handleWordImport(event) {
    const d = event.detail || {};
    if (!this.templateId || this.importing || this.readOnly) {
      return;
    }
    this.importing = true;
    const started = now();
    const notes = [];
    try {
      const html = await this.storeImportedImages(d, notes);
      this.bodyHtml = html;
      this.css = d.css || "";
      this.baseLoaded = false;
      this.saveState = "dirty";
      const draftId = await this.saveNow();
      if (this.saveState === "conflict") {
        throw new Error(
          `The draft was not saved: ${this.conflictText} Choose a version in the banner, then import again.`
        );
      }
      if (this.saveState === "error" || !draftId) {
        throw new Error(`The draft could not be saved: ${this.saveError}`);
      }
      this.validateNow();
      const page = d.pageSettings;
      if (page) {
        await this.applyImportedPageSettings(page, notes);
      }
      if (d.base64Docx) {
        try {
          await saveSourceDocx({
            versionId: draftId,
            fileName: d.fileName,
            base64Docx: d.base64Docx
          });
          // Storing the file changed the version, so take its new stamp.
          await this.reloadDetail(true).catch(() => {
            // The next save reports a conflict and the banner offers both versions.
          });
        } catch (error) {
          notes.push(
            `The original Word file was not stored: ${reduceError(error)}`
          );
        }
      } else if (d.fileName) {
        notes.push(
          "The original Word file is over 3 MB, so it was not stored."
        );
      }
      const n = d.tagCount || 0;
      this.toast(
        "Word document imported",
        [
          `${d.fileName} is now the draft (${n} merge field${n === 1 ? "" : "s"}, converted in ${formatMs(d.importMs)}, saved in ${formatMs(now() - started)}).`,
          ...notes
        ].join(" "),
        notes.length ? "warning" : "success"
      );
    } catch (error) {
      this.toast("Import not saved", reduceError(error), "error");
    } finally {
      this.importing = false;
    }
  }

  /** Uploads the import's pictures as Files; returns the HTML pointing at them. */
  async storeImportedImages(d, notes) {
    const images = d.images || [];
    if (!images.length) {
      return d.html || "";
    }
    const baseName =
      String(d.fileName || "Word import").replace(/\.docx$/i, "") || "image";
    const result = await storeImages(d.html || "", images, (img) =>
      saveTemplateImage({
        templateId: this.templateId,
        fileName: `${baseName} image ${img.sha8}`,
        base64: img.base64
      })
    );
    const n = result.failed.length;
    if (n) {
      const reasons = result.failed.map((f) => f.reason).join("; ");
      notes.push(
        `${n} picture${n === 1 ? " was" : "s were"} not stored as ${n === 1 ? "a File" : "Files"} and ${n === 1 ? "stays" : "stay"} inline in the HTML (${reasons}).`
      );
    }
    return result.html;
  }

  async applyImportedPageSettings(page, notes) {
    const settings = {};
    if (page.pageSize) {
      settings.Page_Size__c = page.pageSize;
    }
    if (page.orientation) {
      settings.Orientation__c = page.orientation;
    }
    if (page.marginMm !== null && page.marginMm !== undefined) {
      settings.Margin_mm__c = page.marginMm;
    }
    if (!Object.keys(settings).length) {
      return;
    }
    try {
      await saveSettings({ templateId: this.templateId, settings });
      const next = {
        pageSize: page.pageSize || this.pageSettings.pageSize,
        orientation: page.orientation || this.pageSettings.orientation,
        marginMm:
          page.marginMm !== null && page.marginMm !== undefined
            ? page.marginMm
            : this.pageSettings.marginMm
      };
      this.pageSettings = next;
      this.template = { ...this.template, ...next };
    } catch (error) {
      notes.push(`Page settings were not changed: ${reduceError(error)}`);
    }
  }

  // ---------- publish ----------

  async handlePublish() {
    if (!this.templateId || this.publishing || this.readOnly) {
      return;
    }
    this.publishing = true;
    try {
      await this.saveNow();
      if (this.saveState === "conflict") {
        throw new Error(
          `${this.conflictText} Choose a version in the banner, then publish.`
        );
      }
      if (this.saveState === "error") {
        throw new Error(`The draft could not be saved: ${this.saveError}`);
      }
      await this.validateNow();
      if (this.errors.length) {
        const n = this.errors.length;
        this.activeTab = "code";
        this.mode = "code";
        throw new Error(
          `Fix ${n} template error${n === 1 ? "" : "s"} before publishing.`
        );
      }
      if (!this.draftId) {
        throw new Error("There are no changes to publish.");
      }
      // Field warnings don't block publishing, but the author confirms them first.
      const fieldWarnings = this.validationWarnings.filter((w) =>
        FIELD_FEATURES.has(w.feature)
      );
      if (fieldWarnings.length) {
        const ok = await LightningConfirm.open({
          label: "Publish with field warnings?",
          message: fieldWarningPrompt(fieldWarnings),
          theme: "warning"
        });
        if (!ok) {
          return;
        }
      }
      const number = this.draftVersionNumber;
      let result;
      try {
        result = await publishVersion({
          versionId: this.draftId,
          expectedStamp: this.draftStamp || null
        });
      } catch (error) {
        const conflict = conflictMessage(error);
        if (conflict === null) {
          throw error;
        }
        this.startConflict(conflict);
        throw new Error(
          `${conflict} Choose a version in the banner, then publish.`
        );
      }
      const warnings = normalizeWarnings(result && result.warnings);
      // Publishing changed the version, so take its new stamp.
      await this.reloadDetail(true);
      this._versionCache = new Map();
      this.saveState = "saved";
      this._galleryStale = true;
      const live = number
        ? `Version ${number} of ${this.template.name} is live.`
        : `${this.template.name} is live.`;
      if (warnings.length) {
        const n = warnings.length;
        // Toast messages treat braces as placeholders, so the warnings stay in the list
        // under the editor tabs instead of being quoted here.
        this.toast(
          "Published with warnings",
          `${live} It has ${n} field warning${n === 1 ? "" : "s"}, listed under the editor.`,
          "warning"
        );
      } else {
        this.toast("Published", live, "success");
      }
      this._thumbnailDue = this.template.id;
      this.maybeSaveThumbnail();
    } catch (error) {
      this.toast("Not published", reduceError(error), "error");
    } finally {
      this.publishing = false;
    }
  }

  // ---------- thumbnail ----------

  /**
   * Saves page 1 of the preview as the gallery thumbnail when one is due: after a publish, after
   * the author picks a preview record, and once per session while an editable template has none.
   * It reuses the preview's image, so no extra render runs. Without a current preview page it
   * waits for the next `rendered` event.
   */
  maybeSaveThumbnail() {
    const t = this.template;
    if (!t || !t.id || this.readOnly) {
      return;
    }
    const due =
      this._thumbnailDue === t.id ||
      (!t.thumbnailVersionId && !this._thumbnailTried.has(t.id));
    const preview = this.refs.preview;
    const page = due && preview ? preview.firstPage() : null;
    if (!page) {
      return;
    }
    this._thumbnailDue = null;
    this._thumbnailTried.add(t.id);
    this.storeThumbnail(t.id, page);
  }

  /** Failures are ignored: the gallery shows its placeholder instead. */
  async storeThumbnail(templateId, page) {
    try {
      const base64Png = await pageThumbnail(page);
      if (!base64Png) {
        return;
      }
      const versionId = await saveThumbnail({ templateId, base64Png });
      if (this.template && this.template.id === templateId) {
        this.template = { ...this.template, thumbnailVersionId: versionId };
      }
    } catch {
      // Not worth interrupting the author for.
    }
  }

  /** After the author picks a preview record, the thumbnail is taken again from that record. */
  handlePreviewRendered(event) {
    const t = this.template;
    if (
      event &&
      event.detail &&
      event.detail.picked &&
      t &&
      t.id &&
      !this.readOnly
    ) {
      this._thumbnailDue = t.id;
    }
    this.maybeSaveThumbnail();
  }

  toast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
  }

  // ---------- keyboard ----------

  handleKeydown(event) {
    const mod = event.ctrlKey || event.metaKey;
    // The shortcuts act on an open template; in the gallery the browser keeps them.
    if (!mod || !this.templateId) {
      return;
    }
    if (event.key === "s" || event.key === "S") {
      event.preventDefault();
      if (this.readOnly) {
        return;
      }
      if (this.saveState === "idle" || this.saveState === "saved") {
        this.saveState = "dirty";
      }
      this.saveNow();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.handleRefreshPreview();
    }
  }

  handleRefreshPreview() {
    const preview = this.refs.preview;
    if (preview) {
      preview.refresh();
    }
  }

  // ---------- view ----------

  get hasTemplate() {
    return !!this.template && !this.loadingTemplate;
  }

  /** The gallery shows when no template is open and, once shown, stays mounted to keep its search. */
  get galleryShown() {
    return this._galleryMounted || !this.templateId;
  }

  /** Stands in for the preview while the template loads or after it failed to load. */
  get previewNote() {
    return this.loadingTemplate
      ? "Loading the template…"
      : "No preview: the template is not open.";
  }

  get galleryClass() {
    return this.templateId ? "od-gallery-view slds-hide" : "od-gallery-view";
  }

  get title() {
    return this.template ? this.template.name : "";
  }

  get subtitle() {
    if (!this.template) {
      return "Design document templates";
    }
    const live = this.versions.find(
      (v) => v.id === this.template.activeVersionId
    );
    const status = live ? `v${live.versionNumber} live` : "Not published";
    return `${this.template.rootObject} · ${status}`;
  }

  get baseNote() {
    return this.baseLoaded && !this.draftId && this.saveState === "idle"
      ? `Showing version ${this.baseVersionNumber}. Your first change starts a new draft.`
      : "";
  }

  get saveLabel() {
    switch (this.saveState) {
      case "dirty":
        return "Unsaved changes";
      case "saving":
        return "Saving…";
      case "saved":
        return `Saved ${this.savedAt ? this.savedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : ""}`.trim();
      case "error":
        return `Save failed: ${this.saveError}`;
      case "conflict":
        return "Not saved: changed elsewhere";
      default:
        return this.draftId ? "Draft" : "No unpublished changes";
    }
  }

  get saveIcon() {
    switch (this.saveState) {
      case "saved":
        return "utility:check";
      case "error":
        return "utility:error";
      case "conflict":
        return "utility:warning";
      case "saving":
        return "utility:sync";
      case "dirty":
        return "utility:edit";
      default:
        return "utility:file";
    }
  }

  get saveIconVariant() {
    if (this.saveState === "error") {
      return "error";
    }
    if (this.saveState === "conflict") {
      return "warning";
    }
    return this.saveState === "saved" ? "success" : "";
  }

  get isSaveError() {
    return this.saveState === "error";
  }

  /** True when the template is locked and the user lacks Manage Locked Templates. */
  get readOnly() {
    return !!this.template && this.template.canEdit === false;
  }

  get isLocked() {
    return !!this.template && this.template.locked;
  }

  get importDisabled() {
    return this.importing || this.readOnly;
  }

  get publishDisabled() {
    return (
      this.readOnly ||
      this.publishing ||
      this.saveState === "conflict" ||
      !this.templateId ||
      (!this.draftId && this.saveState !== "dirty")
    );
  }

  get publishLabel() {
    return this.publishing ? "Publishing…" : "Publish";
  }

  get codeTabLabel() {
    return this.errors.length ? `Code (${this.errors.length})` : "Code";
  }

  get hasValidationWarnings() {
    return this.validationWarnings.length > 0;
  }

  get validationWarningItems() {
    return this.validationWarnings.map((w, index) => {
      const info = w.severity === "info";
      return {
        key: `v${index}`,
        text: warningText(w),
        located: !!w.line,
        source: w.source,
        line: w.line,
        column: w.column || 1,
        icon: info ? "utility:info" : "utility:warning",
        variant: info ? "" : "warning",
        alt: info ? "Note" : "Warning"
      };
    });
  }

  /** Located field and relationship warnings, shown on the visual editor's chips. */
  get fieldWarnings() {
    return this.validationWarnings.filter(
      (w) => FIELD_FEATURES.has(w.feature) && w.line
    );
  }

  get htmlWarnings() {
    return this.validationWarnings.filter((w) => w.source === "html");
  }

  get cssWarnings() {
    return this.validationWarnings.filter((w) => w.source === "css");
  }

  /** Some warnings are downgraded: the template normally renders in the browser or hosted. */
  get hasNativeInfo() {
    return this.validationWarnings.some((w) => w.severity === "info");
  }

  /** Opens the editor that holds the warning and moves the caret to it. */
  handleWarningJump(event) {
    const { source, line, column } = event.currentTarget.dataset;
    this.jumpToSource(source, line, column);
  }

  /** The preview's merge error names a line and column in the template HTML. */
  handlePreviewJump(event) {
    const { line, column } = event.detail || {};
    this.jumpToSource("html", line, column);
  }

  jumpToSource(source, line, column) {
    const tab = source === "css" ? "css" : "code";
    const target = { tab, line: Number(line), column: Number(column) };
    const editor = tab === "css" ? this.refs.css : this.refs.code;
    if (this.activeTab === tab && editor) {
      // The tab is already open, so nothing re-renders: jump now and drop
      // any older jump so a later render cannot move the caret back.
      this._pendingJump = null;
      editor.jumpTo(target.line, target.column);
      return;
    }
    this.activeTab = tab;
    if (tab === "code") {
      this.mode = "code";
    }
    // The editor's tab opens on the next render; renderedCallback jumps then.
    this._pendingJump = target;
  }

  get activeVersionId() {
    return this.template ? this.template.activeVersionId : null;
  }

  /** Disables Restore as draft while a restore runs or the draft is in conflict. */
  get versionsBusy() {
    return this.restoring || this.saveState === "conflict";
  }

  // ---------- versions: view, compare, restore ----------

  /** One version's content; published and archived versions don't change, so they are cached. */
  async loadVersion(versionId) {
    const cached = this._versionCache.get(versionId);
    if (cached) {
      return cached;
    }
    const v = await getVersion({ versionId });
    if (v && v.status !== "Draft") {
      this._versionCache.set(versionId, v);
    }
    return v;
  }

  versionNumberOf(versionId) {
    if (versionId && versionId === this.draftId) {
      return this.draftVersionNumber;
    }
    const version = this.versions.find((v) => v.id === versionId);
    return version ? version.versionNumber : null;
  }

  async openVersionPanel(versionId, mode, target) {
    const seq = ++this._panelSeq;
    const number = this.versionNumberOf(versionId);
    this.versionPanel = {
      versionId,
      mode,
      target,
      loading: true,
      error: null,
      title:
        mode === "view"
          ? `Version ${number}`
          : `Version ${number} compared with the ${target === "live" ? "live version" : "current draft"}`
    };
    try {
      const version = await this.loadVersion(versionId);
      let other;
      if (mode === "compare") {
        if (target === "live") {
          const liveId = this.template && this.template.activeVersionId;
          if (!liveId) {
            throw new Error("No version is live yet.");
          }
          other = await this.loadVersion(liveId);
        } else {
          other = { bodyHtml: this.bodyHtml, css: this.css };
        }
      }
      if (seq !== this._panelSeq) {
        return;
      }
      this.versionPanel = {
        ...this.versionPanel,
        loading: false,
        view: other
          ? null
          : { bodyHtml: version.bodyHtml || "", css: version.css || "" },
        sources: other
          ? [
              {
                label: "HTML",
                oldText: version.bodyHtml,
                newText: other.bodyHtml
              },
              { label: "CSS", oldText: version.css, newText: other.css }
            ]
          : null
      };
    } catch (error) {
      if (seq === this._panelSeq) {
        this.versionPanel = {
          ...this.versionPanel,
          loading: false,
          error: reduceError(error)
        };
      }
    }
  }

  handleVersionView(event) {
    this.openVersionPanel(event.detail.versionId, "view");
  }

  handleVersionCompare(event) {
    const { versionId, target } = event.detail;
    this.openVersionPanel(versionId, "compare", target);
  }

  handleCloseVersionPanel() {
    this._panelSeq++;
    this.versionPanel = null;
  }

  /**
   * Copies a version's HTML and CSS into the draft through saveDraft, so history stays linear:
   * publishing the draft creates a new version number. Asks first when a draft or unsaved changes exist.
   */
  async handleVersionRestore(event) {
    const { versionId } = event.detail;
    if (
      !versionId ||
      this.readOnly ||
      this.restoring ||
      this.saveState === "conflict"
    ) {
      return;
    }
    const number = this.versionNumberOf(versionId);
    const unsaved = ["dirty", "saving", "error"].includes(this.saveState);
    if (unsaved || this.draftId) {
      const ok = await LightningConfirm.open({
        label: `Restore version ${number}?`,
        message: unsaved
          ? `Your unsaved changes will be replaced by version ${number}.`
          : `The current draft will be replaced by version ${number}. Published versions are not changed.`,
        theme: "warning"
      });
      if (!ok) {
        return;
      }
    }
    this.restoring = true;
    try {
      const version = await this.loadVersion(versionId);
      clearTimeout(this._saveTimer);
      this.bodyHtml = version.bodyHtml || "";
      this.css = version.css || "";
      this.baseLoaded = false;
      this.saveState = "dirty";
      await this.saveNow();
      if (this.saveState === "conflict") {
        throw new Error(
          `${this.conflictText} Choose a version in the banner, then restore again.`
        );
      }
      if (this.saveState === "error") {
        throw new Error(`The draft could not be saved: ${this.saveError}`);
      }
      await this.reloadDetail().catch(() => {
        // The version list refreshes on the next load.
      });
      this.validateNow();
      this.versionPanel = null;
      this.toast(
        "Version restored",
        `Version ${number} is now draft version ${this.draftVersionNumber}. Publish it to make it live.`,
        "success"
      );
    } catch (error) {
      this.toast("Not restored", reduceError(error), "error");
    } finally {
      this.restoring = false;
    }
  }

  get hasVersionPanel() {
    return !!this.versionPanel;
  }

  get previewPageSize() {
    return this.pageSettings.pageSize;
  }

  get previewOrientation() {
    return this.pageSettings.orientation;
  }

  get previewMargin() {
    return this.pageSettings.marginMm;
  }

  get rootObject() {
    return this.template ? this.template.rootObject : null;
  }
}
