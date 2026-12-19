import { LightningElement, api } from "lwc";
import { formatDateTime, formatRelativeTime } from "c/odUtils";

/** How often "Saved 2 minutes ago" is recomputed. */
const RELATIVE_TICK_MS = 30000;
const LOCKED_SENTENCE =
  "Locked: only users with the Manage Locked Templates permission can change it.";

/**
 * The template's one state chip: words, an icon and the full sentence for its title.
 * @param {object} s
 * @param {number|null} s.liveVersion number of the active (published) version, if any
 * @param {boolean} s.hasDraft a draft or unsaved changes exist
 * @param {boolean} s.active the template is active (users may generate with it)
 * @param {boolean} s.locked
 */
export function stateChip({ liveVersion, hasDraft, active, locked }) {
  let label;
  let icon;
  let tone;
  let sentence;
  if (!liveVersion) {
    label = "Not published";
    icon = "utility:record";
    tone = "draft";
    sentence = hasDraft
      ? "Not published. Publish the draft so users can generate with it."
      : "Not published. Users can't generate with this template yet.";
  } else if (!active) {
    label = hasDraft
      ? `Inactive · draft changes`
      : `Inactive · v${liveVersion}`;
    icon = "utility:ban";
    tone = "inactive";
    sentence = `Inactive: users can't generate with this template. Version ${liveVersion} is published.${hasDraft ? " Your draft has changes that are not published." : ""}`;
  } else if (hasDraft) {
    label = `Draft changes · v${liveVersion} live`;
    icon = "utility:edit";
    tone = "changed";
    sentence = `Users get version ${liveVersion}. Your draft has changes that are not published.`;
  } else {
    label = `Live v${liveVersion}`;
    icon = "utility:success";
    tone = "live";
    sentence = `Users get version ${liveVersion}.`;
  }
  if (locked) {
    return {
      label: `Locked · ${label}`,
      icon: "utility:lock",
      tone,
      title: `${LOCKED_SENTENCE} ${sentence}`
    };
  }
  return { label, icon, tone, title: sentence };
}

/**
 * The save state: short visible text, the sentence announced to screen readers, an icon and
 * a tooltip. Times are relative ("Saved 2 minutes ago") with the exact time in the tooltip.
 * @param {object} s
 * @param {string} s.saveState idle | dirty | saving | saved | error | conflict
 * @param {Date} [s.savedAt]
 * @param {string} [s.saveError]
 * @param {boolean} [s.hasDraft]
 * @param {number} [s.baseVersion] the version shown while no draft exists yet
 * @param {Date} [now]
 */
export function saveStatus(
  { saveState, savedAt, saveError, hasDraft, baseVersion },
  now = new Date()
) {
  switch (saveState) {
    case "dirty":
      return {
        text: "Unsaved changes",
        announce: "Unsaved changes",
        icon: "utility:edit",
        tone: "",
        title:
          "Your changes save automatically after a pause (Ctrl+S saves now)."
      };
    case "saving":
      return {
        text: "Saving…",
        announce: "Saving",
        icon: "utility:sync",
        tone: "",
        title: "Saving the draft"
      };
    case "saved": {
      const when = savedAt ? formatRelativeTime(savedAt, now) : "";
      return {
        text: `Saved ${when}`.trim(),
        announce: "Saved",
        icon: "utility:check",
        tone: "success",
        title: savedAt
          ? `Draft saved ${formatDateTime(savedAt)}`
          : "Draft saved"
      };
    }
    case "error":
      return {
        text: "Not saved",
        announce: `Not saved: ${saveError}`,
        icon: "utility:error",
        tone: "error",
        title: `Not saved: ${saveError}`
      };
    case "conflict":
      return {
        text: "Not saved: changed elsewhere",
        announce: "Not saved: changed elsewhere",
        icon: "utility:warning",
        tone: "warning",
        title:
          "Someone else changed this draft. Choose a version in the banner."
      };
    default:
      if (!hasDraft && baseVersion) {
        return {
          text: `Showing v${baseVersion}`,
          announce: "",
          icon: "utility:file",
          tone: "",
          title: `Showing version ${baseVersion}. Your first change starts a new draft.`
        };
      }
      return {
        text: hasDraft ? "Draft" : "No unpublished changes",
        announce: "",
        icon: "utility:file",
        tone: "",
        title: hasDraft
          ? "This template has a draft that is not published."
          : "What you see is the published version."
      };
  }
}

/**
 * Why Publish is unavailable, or null when it can run.
 * @param {object} s
 */
export function publishBlockedReason({
  ready,
  readOnly,
  publishing,
  saveState,
  hasDraft
}) {
  if (!ready) {
    return "The template is loading.";
  }
  if (readOnly) {
    return "This template is locked. Only users with the Manage Locked Templates permission can publish it.";
  }
  if (publishing) {
    return "Publishing…";
  }
  if (saveState === "conflict") {
    return "Someone else changed this draft. Choose a version in the banner first.";
  }
  if (!hasDraft && saveState !== "dirty") {
    return "There are no changes to publish.";
  }
  return null;
}

/**
 * Template Studio header: back to the gallery, the template name and its menu, one state chip,
 * the save state, the Visual / Code switch, Test (placeholder), and Refresh, History, Preview
 * and Publish. Presentational: it fires events and the Studio acts on them.
 */
export default class OdStudioHeader extends LightningElement {
  @api templateName = "";
  @api objectName = "";
  /** Number of the live version, or null. */
  @api liveVersion = null;
  @api hasDraft = false;
  @api active = false;
  @api locked = false;
  @api readOnly = false;
  /** False while the template loads. */
  @api ready = false;
  @api saveState = "idle";
  @api savedAt = null;
  @api saveError = null;
  @api baseVersion = null;
  /** "visual" or "code". */
  @api mode = "visual";
  @api previewOpen = false;
  @api publishing = false;
  @api importDisabled = false;

  _now = new Date();
  _tick;

  connectedCallback() {
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._tick = setInterval(() => {
      this._now = new Date();
    }, RELATIVE_TICK_MS);
  }

  disconnectedCallback() {
    clearInterval(this._tick);
  }

  /** Focus for the Back button, used after a template opens. */
  @api
  focusBack() {
    const back = this.refs.back;
    if (back) {
      back.focus();
    }
  }

  /** Focus for the Preview button, used after the side panel is hidden. */
  @api
  focusPreview() {
    const button = this.refs.preview;
    if (button) {
      button.focus();
    }
  }

  get chip() {
    return stateChip({
      liveVersion: this.liveVersion,
      hasDraft: this.hasUnpublished,
      active: this.active,
      locked: this.locked
    });
  }

  /** A saved draft, or edits not yet saved. */
  get hasUnpublished() {
    return (
      this.hasDraft || ["dirty", "saving", "error"].includes(this.saveState)
    );
  }

  get chipClass() {
    return `od-state-chip od-state-chip_${this.chip.tone}${this.locked ? " od-lock-badge" : ""}`;
  }

  get save() {
    return saveStatus(
      {
        saveState: this.saveState,
        savedAt: this.savedAt,
        saveError: this.saveError,
        hasDraft: this.hasDraft,
        baseVersion: this.baseVersion
      },
      this._now
    );
  }

  get saveClass() {
    const tone = this.save.tone;
    return `od-save-state${tone ? ` od-save-state_${tone}` : ""}`;
  }

  get saveIconVariant() {
    return this.save.tone === "success" ? "success" : this.save.tone;
  }

  get isSaveError() {
    return this.saveState === "error";
  }

  get isVisual() {
    return this.mode !== "code";
  }

  get isCode() {
    return this.mode === "code";
  }

  get visualPressed() {
    return String(this.isVisual);
  }

  get codePressed() {
    return String(this.isCode);
  }

  get visualClass() {
    return this.isVisual ? "od-mode od-mode_on" : "od-mode";
  }

  get codeClass() {
    return this.isCode ? "od-mode od-mode_on" : "od-mode";
  }

  get previewPressed() {
    return String(!!this.previewOpen);
  }

  get previewTitle() {
    return this.previewOpen ? "Hide the preview" : "Show the preview";
  }

  get previewClass() {
    return `slds-button slds-button_neutral od-preview-toggle${this.previewOpen ? " od-preview-toggle_on" : ""}`;
  }

  get publishReason() {
    return publishBlockedReason({
      ready: this.ready,
      readOnly: this.readOnly,
      publishing: this.publishing,
      saveState: this.saveState,
      hasDraft: this.hasDraft
    });
  }

  get publishDisabled() {
    return this.publishReason !== null;
  }

  get publishTitle() {
    return this.publishReason || "Publish this draft so users generate with it";
  }

  get publishLabel() {
    return this.publishing ? "Publishing…" : "Publish";
  }

  get nameTitle() {
    return `${this.templateName} · Template menu`;
  }

  fire(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  handleBack() {
    this.fire("back");
  }

  handleRetry() {
    this.fire("retry");
  }

  handleMode(event) {
    const mode = event.currentTarget.dataset.mode;
    if (mode !== this.mode) {
      this.fire("mode", { mode });
    }
  }

  handlePreview() {
    this.fire("preview", { open: !this.previewOpen });
  }

  handleRefresh() {
    this.fire("refresh");
  }

  handleHistory() {
    this.fire("history");
  }

  handlePublish() {
    if (!this.publishDisabled) {
      this.fire("publish");
    }
  }

  /** Template menu: settings, versions, Word import. */
  handleMenuSelect(event) {
    const value = event.detail.value;
    if (value === "settings") {
      this.fire("settings");
    } else if (value === "history") {
      this.fire("history");
    } else if (value === "importword") {
      this.fire("importword");
    }
  }
}
