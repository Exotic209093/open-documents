import { api } from "lwc";
import LightningModal from "lightning/modal";

/** Longest publish note the dialog takes (docs/design/prototype: 240 characters). */
export const MAX_NOTE = 240;
/** Problems listed before "…and N more." */
export const PROBLEMS_SHOWN = 10;
const NOTE_REQUIRED = "Write what changed in this version.";

/**
 * One change line: "HTML · 3 lines added, 1 removed".
 * @param {{label: string, added: number, removed: number}} change
 */
export function changeLine({ label, added, removed }) {
  return `${label} · ${added} line${added === 1 ? "" : "s"} added, ${removed} removed`;
}

function rows(list, prefix) {
  const all = Array.isArray(list) ? list : [];
  const shown = all
    .slice(0, PROBLEMS_SHOWN)
    .map((text, i) => ({ key: `${prefix}${i}`, text }));
  if (all.length > PROBLEMS_SHOWN) {
    shown.push({
      key: `${prefix}more`,
      text: `…and ${all.length - PROBLEMS_SHOWN} more.`
    });
  }
  return shown;
}

/**
 * Template Studio publish review (docs/contracts.md, Publish review). Shows what changes against
 * the live version, the problems, the Active switch and the publish note. It publishes nothing
 * itself: it closes with { action: "publish", note, makeActive }, { action: "review" } or nothing.
 */
export default class OdStudioPublish extends LightningModal {
  @api templateName = "";
  /** The draft's version number. */
  @api versionNumber;
  /** The live version's number, or null for a first version. */
  @api liveVersionNumber;
  /** [{ label, added, removed }] against the live version, HTML then CSS. */
  @api changes = [];
  /** Problem text: errors block publishing. */
  @api errors = [];
  /** Problem text: field warnings, which print blank. */
  @api warnings = [];
  /** The template is inactive, so the dialog offers to make it available. */
  @api showActivate = false;
  /** The draft matches the live version. */
  @api nothingToPublish = false;
  /**
   * The last test run (odStudioTest testRunNote): { text, failed, warn, stale }, or null when the
   * draft was not tested. Failures warn but don't block publishing.
   */
  @api testRun = null;

  note = "";
  makeActive = true;
  maxNote = MAX_NOTE;
  noteRequired = NOTE_REQUIRED;

  get title() {
    if (this.nothingToPublish) {
      return "Nothing to publish";
    }
    return this.versionNumber
      ? `Publish version ${this.versionNumber}?`
      : "Publish this draft?";
  }

  get publishLabel() {
    return this.versionNumber
      ? `Publish version ${this.versionNumber}`
      : "Publish";
  }

  get replaceText() {
    return this.liveVersionNumber
      ? `This replaces version ${this.liveVersionNumber} for new documents. Previous versions stay in history.`
      : "This becomes the first live version.";
  }

  get changeRows() {
    return (this.changes || []).map((c, i) => ({
      key: `c${i}`,
      text: changeLine(c)
    }));
  }

  get hasChanges() {
    return this.changeRows.length > 0;
  }

  get errorRows() {
    return rows(this.errors, "e");
  }

  get warningRows() {
    return rows(this.warnings, "w");
  }

  get hasErrors() {
    return (this.errors || []).length > 0;
  }

  get hasProblems() {
    return this.hasErrors || (this.warnings || []).length > 0;
  }

  get problemHint() {
    return this.hasErrors
      ? "Resolve errors before publishing."
      : "Unknown fields will render blank.";
  }

  get hasTestRun() {
    return !!(this.testRun && this.testRun.text);
  }

  get testRunClass() {
    const t = this.testRun || {};
    const tone = t.failed ? "failed" : t.warn || t.stale ? "warn" : "ok";
    return `od-publish-tests od-publish-tests_${tone} slds-m-bottom_small`;
  }

  get testRunIcon() {
    const t = this.testRun || {};
    return t.failed || t.warn || t.stale
      ? "utility:warning"
      : "utility:success";
  }

  get testRunVariant() {
    const t = this.testRun || {};
    return t.failed || t.warn || t.stale ? "warning" : "success";
  }

  get testRunHint() {
    const t = this.testRun || {};
    return t.failed ? "You can still publish this version." : "";
  }

  get canPublish() {
    return !this.nothingToPublish && !this.hasErrors;
  }

  get showSwitch() {
    return this.showActivate && this.canPublish;
  }

  handleNote(event) {
    this.note = (event.detail && event.detail.value) ?? event.target.value;
  }

  handleNoteKey(event) {
    if (event.key === "Enter") {
      event.preventDefault();
      this.handlePublish();
    }
  }

  handleActive(event) {
    this.makeActive = event.target.checked;
  }

  handleCancel() {
    this.close();
  }

  handleReview() {
    this.close({ action: "review" });
  }

  handlePublish() {
    if (!this.canPublish) {
      return;
    }
    const note = String(this.note || "").trim();
    if (!note) {
      const input = this.refs.note;
      if (input) {
        input.setCustomValidity(NOTE_REQUIRED);
        input.reportValidity();
        input.focus();
        // Clear it so typing re-validates with the built-in checks.
        input.setCustomValidity("");
      }
      return;
    }
    this.close({
      action: "publish",
      note,
      makeActive: this.showSwitch && this.makeActive
    });
  }
}
