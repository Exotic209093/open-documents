import { LightningElement, api } from "lwc";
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
    return "Someone else changed this draft. Choose a version in the status bar first.";
  }
  if (!hasDraft && saveState !== "dirty") {
    return "There are no changes to publish.";
  }
  return null;
}

/**
 * Template Studio header: back to the gallery, the template name and its menu, one state chip,
 * the Visual / Code switch, Test (placeholder), and Refresh, History, Preview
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
  /** "visual", "code" or "test". */
  @api mode = "visual";
  @api previewOpen = false;
  @api publishing = false;
  @api importDisabled = false;
  /** A Word template: no Visual / Code / Test switch, preview controls or Import Word (#163). */
  @api wordTemplate = false;
  /** Why Publish is off for a reason the header can't see (a Word file with errors), or "". */
  @api publishBlocked = "";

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

  get isVisual() {
    return this.mode !== "code" && this.mode !== "test";
  }

  get isTest() {
    return this.mode === "test";
  }

  get testPressed() {
    return String(this.isTest);
  }

  get testClass() {
    return this.isTest ? "od-mode od-mode_on" : "od-mode";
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
    return (
      publishBlockedReason({
        ready: this.ready,
        readOnly: this.readOnly,
        publishing: this.publishing,
        saveState: this.saveState,
        hasDraft: this.hasDraft
      }) ||
      this.publishBlocked ||
      null
    );
  }

  get showEditorControls() {
    return !this.wordTemplate;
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

  handleCommands() {
    this.fire("commands");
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
