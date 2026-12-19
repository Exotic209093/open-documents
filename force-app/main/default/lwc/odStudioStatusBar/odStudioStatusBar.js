import { LightningElement, api } from "lwc";
import { formatDateTime, formatRelativeTime } from "c/odUtils";
import { conflictNotice } from "c/odStudioDraft";
import { problemSummary } from "c/odStudioProblems";

/** How often relative times ("Saved 2 minutes ago") are recomputed. */
const RELATIVE_TICK_MS = 30000;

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
          "Someone else changed this draft. Choose a version in the status bar."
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
 * Template Studio status bar (#202, docs/design/prototype/studio.js `status()`): one problems
 * button that opens the problems list, the save state or the save conflict, a Data slot, then
 * page count, caret position, page setup and version. Presentational: it fires events and the
 * Studio acts on them.
 *
 * Events (none bubble): `goto` ({ source, line, column }), `retry`, `reviewconflict`,
 * `keepmine`, `loadtheirs`, `pagesetup`, `history`.
 */
export default class OdStudioStatusBar extends LightningElement {
  /** odStudioProblems.problemList items. */
  @api problems = [];
  @api saveState = "idle";
  @api savedAt = null;
  @api saveError = null;
  @api hasDraft = false;
  @api baseVersion = null;
  /** DraftSession conflict state ({ text, who, at, published, loading }), or null. */
  @api conflict = null;
  /** The draft or live version number shown, or null. */
  @api versionNumber = null;
  /** Pages in the latest preview, or null when unknown. */
  @api pageCount = null;
  /** "A4 portrait, 20 mm margins". */
  @api pageSetup = "";
  /** { line, column } in the HTML or CSS editor, or null in Visual. */
  @api caret = null;

  problemsOpen = false;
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

  /** Opens the problems list and focuses it, for example after a failed publish. */
  @api
  openProblems() {
    this.problemsOpen = true;
    this._focusList = true;
  }

  renderedCallback() {
    if (this._focusList && this.refs.list) {
      this._focusList = false;
      this.refs.list.focus();
    }
  }

  // ---------- problems ----------

  get items() {
    return this.problems || [];
  }

  get problemCount() {
    return this.items.length;
  }

  get hasProblems() {
    return this.items.length > 0;
  }

  get summary() {
    return problemSummary(this.items);
  }

  get problemsLabel() {
    const n = this.items.length;
    return n ? `${n} problem${n === 1 ? "" : "s"}` : "No problems";
  }

  get problemsTone() {
    if (this.items.some((p) => p.severity === "error")) {
      return "error";
    }
    return this.items.some((p) => p.severity === "warning") ? "warning" : "ok";
  }

  get problemsIcon() {
    const tone = this.problemsTone;
    return tone === "error"
      ? "utility:error"
      : tone === "warning"
        ? "utility:warning"
        : "utility:success";
  }

  get problemsClass() {
    return `od-bar-button od-problems od-problems_${this.problemsTone}`;
  }

  get problemsExpanded() {
    return String(this.problemsOpen);
  }

  get hasNativeNotes() {
    return this.items.some((p) => p.native);
  }

  get rows() {
    return this.items.map((p) => ({
      ...p,
      goLabel: p.located
        ? `Go to line ${p.line}${p.source === "css" ? " of the CSS" : ""}`
        : ""
    }));
  }

  toggleProblems() {
    this.problemsOpen = !this.problemsOpen;
  }

  closeProblems() {
    this.problemsOpen = false;
    const button = this.refs.problems;
    if (button) {
      button.focus();
    }
  }

  handleListKeydown(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      this.closeProblems();
    }
  }

  handleGoTo(event) {
    const { source, line, column } = event.currentTarget.dataset;
    this.problemsOpen = false;
    this.fire("goto", {
      source,
      line: Number(line),
      column: Number(column)
    });
  }

  // ---------- save state and conflict ----------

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
    return this.save.tone;
  }

  get isSaveError() {
    return this.saveState === "error";
  }

  get hasConflict() {
    return !!this.conflict;
  }

  get conflictText() {
    return conflictNotice(this.conflict, this._now);
  }

  get conflictBusy() {
    return !!this.conflict && !!this.conflict.loading;
  }

  // ---------- page, caret and version ----------

  get pageText() {
    const n = this.pageCount;
    return n ? `${n} page${n === 1 ? "" : "s"}` : "";
  }

  get caretText() {
    const c = this.caret;
    return c ? `Ln ${c.line}, Col ${c.column}` : "";
  }

  get versionText() {
    return this.versionNumber ? `Version ${this.versionNumber}` : "";
  }

  fire(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  handleRetry() {
    this.fire("retry");
  }

  handleReview() {
    this.fire("reviewconflict");
  }

  handleKeepMine() {
    this.fire("keepmine");
  }

  handleLoadTheirs() {
    this.fire("loadtheirs");
  }

  handlePageSetup() {
    this.fire("pagesetup");
  }

  handleHistory() {
    this.fire("history");
  }
}
