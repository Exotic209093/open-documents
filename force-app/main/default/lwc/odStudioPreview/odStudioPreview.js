import { LightningElement, api } from "lwc";
import previewDraft from "@salesforce/apex/ODTemplateController.previewDraft";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import userId from "@salesforce/user/Id";
import { loadEngine, renderPngPages, renderPdf, engineInfo } from "c/odDocify";
import { formatBytes, formatMs, now, reduceError } from "c/odUtils";
import { documentWithCss } from "./mergedDocument";

export const PREVIEW_DEBOUNCE_MS = 600;
/** Debounce used when the last complete preview took under PREVIEW_FAST_THRESHOLD_MS. */
export const PREVIEW_FAST_DEBOUNCE_MS = 150;
export const PREVIEW_FAST_THRESHOLD_MS = 400;
export const SEARCH_DEBOUNCE_MS = 300;
export const MAX_PREVIEW_PAGES = 30;
/** Pages drawn before the preview shows; the rest (up to MAX_PREVIEW_PAGES) follow when idle. */
export const FIRST_PREVIEW_PAGES = 2;
/** Longest wait for an idle moment before the remaining pages are drawn anyway. */
export const REST_IDLE_TIMEOUT_MS = 1000;

const RECORD_KEY_PREFIX = "od.previewRecord.";

/** localStorage key for the user's last preview record of an object. */
export function rememberedRecordKey(objectApiName) {
  return `${RECORD_KEY_PREFIX}${userId}.${objectApiName}`;
}

function readRememberedRecord(objectApiName) {
  try {
    return window.localStorage.getItem(rememberedRecordKey(objectApiName));
  } catch {
    return null;
  }
}

function rememberRecord(objectApiName, recordId) {
  try {
    window.localStorage.setItem(rememberedRecordKey(objectApiName), recordId);
  } catch {
    // Storage is unavailable (private window, blocked site data): nothing to remember.
  }
}

/** Page proportions (width, height in mm) for the first-load stencil. */
const PAGE_MM = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  Letter: [216, 279],
  Legal: [216, 356]
};

/** "Line 3, column 5: …" in a merge error, as ODTemplateCompiler writes it. */
const LOCATION = /\bLine (\d+), column (\d+)\b/i;

/**
 * Live preview for Template Studio: merges the draft against a chosen record in Apex,
 * draws the first pages with the in-browser engine, then the rest when the browser is idle or
 * the author scrolls, and shows timings and warnings. When only the CSS or a page setting
 * changed since the last merge, the document is rebuilt from that merge without calling Apex
 * (Refresh always merges again).
 */
export default class OdStudioPreview extends LightningElement {
  records = [];
  recordId;
  recordName = "";
  loadingRecords = false;
  recordsError;
  searchTerm = "";
  editing = false;
  listOpen = false;
  activeIndex = -1;

  status = "idle";
  pages = [];
  pageCount = 0;
  warnings = [];
  timings;
  error;
  downloadError;
  zoom = 100;
  downloading = false;
  testPdf;
  engineNote;

  _rootObject;
  _bodyHtml = "";
  _css = "";
  _pageSize;
  _orientation;
  _marginMm;
  _connected = false;
  _timer;
  _searchTimer;
  _seq = 0;
  _recordSeq = 0;
  _recordsTerm = "";
  _scrolledId;
  _lastMerge;
  _rest;
  // Query plan the last merge used (JSON). Sent back so Apex can skip planning while the draft's
  // field paths are unchanged; dropped when the root object changes.
  _plan = null;
  _lastPreviewMs = null;
  _calling = false;
  _rerun = false;
  _rerunForce = false;
  // What the last merge was built from: { bodyHtml, css, rootObject, recordId }.
  _lastInputs;
  /** True from an edit until its debounced preview starts: the shown pages are out of date. */
  _pending = false;
  /** True from the author picking a record until a preview of it is shown. */
  _picked = false;

  @api
  get rootObject() {
    return this._rootObject;
  }
  set rootObject(value) {
    if (value === this._rootObject) {
      return;
    }
    this._rootObject = value;
    this._plan = null;
    this._picked = false;
    this.recordId = null;
    this.recordName = "";
    this.records = [];
    this.closeList();
    this.clearOutput();
    if (this._connected) {
      this.loadRecords("");
    }
  }

  @api
  get bodyHtml() {
    return this._bodyHtml;
  }
  set bodyHtml(value) {
    this._bodyHtml = value || "";
    this.schedule();
  }

  @api
  get css() {
    return this._css;
  }
  set css(value) {
    this._css = value || "";
    this.schedule();
  }

  @api
  get pageSize() {
    return this._pageSize;
  }
  set pageSize(value) {
    this._pageSize = value;
    this.schedule();
  }

  @api
  get orientation() {
    return this._orientation;
  }
  set orientation(value) {
    this._orientation = value;
    this.schedule();
  }

  @api
  get marginMm() {
    return this._marginMm;
  }
  set marginMm(value) {
    this._marginMm = value;
    this.schedule();
  }

  /** Refreshes now, skipping the debounce (Ctrl+Enter), and merges in Apex again. */
  @api
  refresh() {
    return this.run(true);
  }

  /**
   * The first page of the last finished preview as a PNG data URL, or null when there is none
   * or a newer preview is pending or running (the shown page no longer matches the inputs).
   */
  @api
  firstPage() {
    if (this.status !== "ready" || this._pending || !this.pages.length) {
      return null;
    }
    return this.pages[0].src;
  }

  connectedCallback() {
    this._connected = true;
    if (this._rootObject) {
      this.loadRecords("");
    }
  }

  disconnectedCallback() {
    this._connected = false;
    // A preview still running is dropped, so a removed preview never fires `rendered`.
    this._seq++;
    clearTimeout(this._timer);
    clearTimeout(this._searchTimer);
    this.cancelRest();
  }

  schedule() {
    if (!this._connected) {
      return;
    }
    // A newer edit is coming: drawing the remaining pages of this one would be wasted.
    this.cancelRest();
    clearTimeout(this._timer);
    this._pending = true;
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._timer = setTimeout(() => this.run(), this.debounceMs);
  }

  /** 150 ms after a fast preview (call plus draw under 400 ms), else 600 ms. */
  get debounceMs() {
    return this._lastPreviewMs !== null &&
      this._lastPreviewMs < PREVIEW_FAST_THRESHOLD_MS
      ? PREVIEW_FAST_DEBOUNCE_MS
      : PREVIEW_DEBOUNCE_MS;
  }

  clearOutput() {
    this.pages = [];
    this.pageCount = 0;
    this.warnings = [];
    this.timings = null;
    this.error = null;
    this.downloadError = null;
    this.status = "idle";
    this._lastMerge = null;
    this._lastPreviewMs = null;
    this._lastInputs = null;
    this.testPdf = null;
    this.reportProblem();
    this.cancelRest();
  }

  // ---------- records ----------

  /**
   * Searches records by name. With nothing chosen yet (and nothing typed) it picks the
   * user's remembered record for the object, looked up by Id when the list lacks it,
   * otherwise the first result.
   */
  async loadRecords(term) {
    const objectApiName = this._rootObject;
    if (!objectApiName) {
      return;
    }
    const text = (term || "").trim();
    const seq = ++this._recordSeq;
    this.loadingRecords = true;
    this.recordsError = null;
    try {
      let rows = (await searchRecords({ objectApiName, term: text })) || [];
      let pick;
      if (!this.recordId && !text) {
        const remembered = readRememberedRecord(objectApiName);
        pick = remembered && rows.find((r) => r.id === remembered);
        if (remembered && !pick) {
          const found =
            (await searchRecords({ objectApiName, term: remembered })) || [];
          pick = found.find((r) => r.id === remembered);
          if (pick) {
            rows = [pick, ...rows];
          }
        }
        pick = pick || rows[0];
      }
      if (seq !== this._recordSeq) {
        return;
      }
      // Keep the chosen record in the full list so reopening it shows the tick.
      if (!text && this.recordId && !rows.some((r) => r.id === this.recordId)) {
        rows = [{ id: this.recordId, name: this.recordName }, ...rows];
      }
      this.records = rows;
      this._recordsTerm = text;
      this.activeIndex = -1;
      if (pick && !this.recordId) {
        this.chooseRecord(pick, false);
      }
    } catch (error) {
      if (seq === this._recordSeq) {
        this.recordsError = reduceError(error);
      }
    } finally {
      if (seq === this._recordSeq) {
        this.loadingRecords = false;
      }
    }
  }

  chooseRecord(record, remember) {
    this.recordId = record.id;
    this.recordName = record.name || record.id;
    this.closeList();
    if (remember) {
      rememberRecord(this._rootObject, record.id);
    }
    this._picked = remember === true;
    this.run();
  }

  openList() {
    this.listOpen = true;
    const selected = this.records.findIndex((r) => r.id === this.recordId);
    this.activeIndex = selected;
    if (!this.editing && this._recordsTerm) {
      this.loadRecords("");
    }
  }

  /** Closes the list and shows the chosen record's name again. */
  closeList() {
    clearTimeout(this._searchTimer);
    this._searchTimer = null;
    this.listOpen = false;
    this.editing = false;
    this.searchTerm = "";
    this.activeIndex = -1;
  }

  handleRecordInput(event) {
    this.searchTerm = event.target.value;
    this.editing = true;
    this.listOpen = true;
    this.activeIndex = -1;
    const term = this.searchTerm;
    clearTimeout(this._searchTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._searchTimer = setTimeout(() => {
      this._searchTimer = null;
      this.loadRecords(term);
    }, SEARCH_DEBOUNCE_MS);
  }

  /** True while the shown list is not yet the result for what is typed. */
  get listStale() {
    const term = this.editing ? this.searchTerm.trim() : "";
    return (
      !!this._searchTimer || this.loadingRecords || this._recordsTerm !== term
    );
  }

  handleRecordClick() {
    if (!this.listOpen) {
      this.openList();
    }
  }

  handleRecordBlur() {
    this.closeList();
  }

  handleRecordKeyDown(event) {
    const count = this.records.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!this.listOpen) {
          this.openList();
        } else if (count) {
          this.activeIndex = Math.min(this.activeIndex + 1, count - 1);
        }
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!this.listOpen) {
          this.openList();
        } else if (count) {
          this.activeIndex = Math.max(this.activeIndex - 1, 0);
        }
        break;
      case "Enter": {
        if (!this.listOpen || event.ctrlKey || event.metaKey) {
          return;
        }
        event.preventDefault();
        if (this.listStale) {
          // The results for the typed text have not arrived: choose nothing yet.
          break;
        }
        const index =
          this.activeIndex >= 0 ? this.activeIndex : this.editing ? 0 : -1;
        if (this.records[index]) {
          this.chooseRecord(this.records[index], true);
        }
        break;
      }
      case "Escape":
        if (this.listOpen || this.editing) {
          event.preventDefault();
          event.stopPropagation();
          this.closeList();
        }
        break;
      default:
    }
  }

  // Keeps focus in the input while an option is clicked.
  handleListMouseDown(event) {
    event.preventDefault();
  }

  handleOptionClick(event) {
    const id = event.currentTarget.dataset.id;
    const record = this.records.find((r) => r.id === id);
    if (record) {
      this.chooseRecord(record, true);
    }
  }

  renderedCallback() {
    const record = this.records[this.activeIndex];
    if (!record || this._scrolledId === record.id) {
      this._scrolledId = record ? record.id : null;
      return;
    }
    this._scrolledId = record.id;
    const option = this.template.querySelector(`[data-id="${record.id}"]`);
    if (option && option.scrollIntoView) {
      option.scrollIntoView({ block: "nearest" });
    }
  }

  // ---------- preview ----------

  get renderOptions() {
    const m = this._lastMerge || {};
    const margin =
      this._marginMm !== undefined && this._marginMm !== null
        ? this._marginMm
        : m.marginMm;
    return {
      pageSize: this._pageSize || m.pageSize || "A4",
      orientation: this._orientation || m.orientation || "Portrait",
      marginMm: margin === undefined || margin === null ? 20 : Number(margin)
    };
  }

  /**
   * The last merge with its document rebuilt for the current CSS, when the body, record and root
   * object are the ones it was merged from; otherwise null.
   */
  reusableMerge() {
    const last = this._lastInputs;
    if (
      !last ||
      !this._lastMerge ||
      last.bodyHtml !== this._bodyHtml ||
      last.rootObject !== this._rootObject ||
      last.recordId !== this.recordId
    ) {
      return null;
    }
    const html = documentWithCss(this._lastMerge, last.css, this._css);
    return html === null ? null : { ...this._lastMerge, html };
  }

  async run(forceMerge = false) {
    clearTimeout(this._timer);
    this._pending = false;
    this.cancelRest();
    if (!this._rootObject || !this.recordId) {
      return;
    }
    const seq = ++this._seq;
    // Keep the pages and any error notice until this preview finishes, so a
    // refresh does not flash and a stale preview stays labelled.
    this.testPdf = null;
    let merge = forceMerge ? null : this.reusableMerge();
    const reused = !!merge;
    const started = now();
    let roundTripMs;
    if (reused) {
      this._lastMerge = merge;
      this._lastInputs = { ...this._lastInputs, css: this._css };
    } else {
      this.status = "merging";
      if (this._calling) {
        // One previewDraft call at a time: the latest edit runs when the current call returns.
        this._rerun = true;
        this._rerunForce = this._rerunForce || forceMerge;
        return;
      }
      this._calling = true;
      const inputs = {
        bodyHtml: this._bodyHtml,
        css: this._css,
        rootObject: this._rootObject,
        recordId: this.recordId
      };
      try {
        merge = await previewDraft({ ...inputs, plan: this._plan });
      } catch (error) {
        if (seq === this._seq) {
          this.status = "error";
          this.error = `The merge failed: ${reduceError(error)}`;
          this._lastPreviewMs = null;
          this.reportProblem();
        }
        return;
      } finally {
        this._calling = false;
        if (this._rerun) {
          const force = this._rerunForce;
          this._rerun = false;
          this._rerunForce = false;
          this.run(force);
        }
      }
      if (seq !== this._seq) {
        return;
      }
      this._lastMerge = merge || {};
      this._lastInputs = inputs;
      this._plan = (merge && merge.plan) || null;
      roundTripMs = now() - started;
    }
    this.status = "rendering";
    const mergeWarnings = (merge && merge.warnings) || [];
    try {
      const engineStarted = now();
      await loadEngine();
      if (!this.engineNote) {
        const info = (engineInfo && engineInfo()) || {};
        const ms =
          info.loadMs !== undefined && info.loadMs !== null
            ? info.loadMs
            : now() - engineStarted;
        this.engineNote = `Engine loaded in ${formatMs(ms)}`;
      }
      const options = this.renderOptions;
      const out = await renderPngPages(merge.html, options, {
        maxPages: FIRST_PREVIEW_PAGES
      });
      if (seq !== this._seq) {
        return;
      }
      this.pages = this.toPages(out.pages, 0);
      this.pageCount = out.pageCount || this.pages.length;
      this.warnings = [
        ...mergeWarnings,
        ...(out.warnings || []),
        ...(out.diagnostics || []).map((d) => `CSS: ${d}`)
      ];
      this.timings = reused
        ? { renderMs: out.ms }
        : {
            queryMs: merge.queryMs,
            mergeMs: merge.mergeMs,
            renderMs: out.ms,
            roundTripMs
          };
      if (!reused) {
        // The debounce follows how long a preview through Apex takes.
        this._lastPreviewMs = now() - started;
      }
      this.error = null;
      this.status = "ready";
      if (Math.min(this.pageCount, MAX_PREVIEW_PAGES) > this.pages.length) {
        this.scheduleRest(seq, merge.html, options);
      }
      // The first pages are shown: firstPage() now returns this preview's page 1. `picked` is
      // true for the first preview after the author picked its record.
      const picked = this._picked;
      this._picked = false;
      this.reportProblem();
      this.dispatchEvent(
        new CustomEvent("rendered", {
          detail: { picked, pageCount: this.pageCount }
        })
      );
    } catch (error) {
      if (seq !== this._seq) {
        return;
      }
      this.warnings = mergeWarnings;
      this.timings = reused
        ? null
        : { queryMs: merge.queryMs, mergeMs: merge.mergeMs, roundTripMs };
      this._lastPreviewMs = null;
      this.status = "error";
      this.error = `The page could not be rendered: ${reduceError(error)}`;
      this.reportProblem();
    }
  }

  toPages(sources, start) {
    return (sources || []).map((src, i) => {
      const n = start + i + 1;
      // Stable keys update each <img> in place instead of re-creating it.
      return { key: `p${n}`, src, alt: `Page ${n}`, label: `Page ${n}` };
    });
  }

  /** Draws the pages after the first ones when the browser is idle, or now if the author scrolls. */
  scheduleRest(seq, html, options) {
    this.cancelRest();
    const rest = { seq, html, options };
    const draw = () => this.drawRest(rest);
    if (typeof window !== "undefined" && window.requestIdleCallback) {
      rest.idle = window.requestIdleCallback(draw, {
        timeout: REST_IDLE_TIMEOUT_MS
      });
    } else {
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      rest.timer = setTimeout(draw, 0);
    }
    this._rest = rest;
  }

  cancelRest() {
    const rest = this._rest;
    if (!rest) {
      return;
    }
    this._rest = null;
    if (rest.idle !== undefined && window.cancelIdleCallback) {
      window.cancelIdleCallback(rest.idle);
    }
    clearTimeout(rest.timer);
  }

  async drawRest(rest) {
    if (this._rest !== rest) {
      return;
    }
    this.cancelRest();
    if (rest.seq !== this._seq) {
      return;
    }
    const start = this.pages.length;
    try {
      const out = await renderPngPages(rest.html, rest.options, {
        maxPages: MAX_PREVIEW_PAGES,
        startPage: start
      });
      // A newer preview started while these pages were drawn.
      if (rest.seq !== this._seq || this.pages.length !== start) {
        return;
      }
      this.pages = [...this.pages, ...this.toPages(out.pages, start)];
    } catch (error) {
      if (rest.seq === this._seq) {
        this.warnings = [
          ...this.warnings,
          `Pages after ${start} could not be drawn: ${reduceError(error)}`
        ];
      }
    }
  }

  handlePagesScroll() {
    if (this._rest) {
      this.drawRest(this._rest);
    }
  }

  /**
   * Tells the Studio when the preview's failure changes, so it lists it in Problems: `problem`
   * with { error: { message, line, column } } or { error: null } once a preview works again.
   */
  reportProblem() {
    const message = this.error || null;
    if (message === this._reported) {
      return;
    }
    this._reported = message;
    const at = this.errorLocation;
    this.dispatchEvent(
      new CustomEvent("problem", {
        detail: {
          error: message
            ? {
                message,
                line: at ? at.line : null,
                column: at ? at.column : null
              }
            : null
        }
      })
    );
  }

  /** Asks the Studio to move the caret to the error's line and column. */
  handleJump() {
    const location = this.errorLocation;
    if (location) {
      this.dispatchEvent(new CustomEvent("jump", { detail: location }));
    }
  }

  handleZoom(event) {
    this.zoom = Number(event.detail.value) || 100;
  }

  /** Downloads the test PDF, as the Download test PDF button does (the command palette). */
  @api
  downloadPdf() {
    return this.handleDownload();
  }

  async handleDownload() {
    if (!this._lastMerge || !this._lastMerge.html) {
      return;
    }
    this.downloading = true;
    this.downloadError = null;
    try {
      await loadEngine();
      const pdf = await renderPdf(this._lastMerge.html, this.renderOptions);
      const fileName = this._lastMerge.fileName || "preview.pdf";
      this.testPdf = `${fileName}: ${pdf.pageCount} page${pdf.pageCount === 1 ? "" : "s"}, ${formatBytes(pdf.bytes.length)}, rendered in ${formatMs(pdf.ms)}`;
      this.saveFile(pdf.bytes, fileName);
    } catch (error) {
      this.downloadError = `The test PDF could not be rendered: ${reduceError(error)}`;
    } finally {
      this.downloading = false;
    }
  }

  saveFile(bytes, fileName) {
    if (typeof URL === "undefined" || !URL.createObjectURL) {
      return;
    }
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/pdf" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    link.click();
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // ---------- view ----------

  get recordOptions() {
    return this.records.map((r, index) => {
      const selected = r.id === this.recordId;
      const active = index === this.activeIndex;
      return {
        id: r.id,
        optionId: `record-option-${index}`,
        label: r.name || r.id,
        selected,
        ariaSelected: selected ? "true" : "false",
        className: `slds-media slds-listbox__option slds-listbox__option_plain slds-media_small${active ? " slds-has-focus" : ""}${selected ? " slds-is-selected" : ""}`
      };
    });
  }

  get inputValue() {
    return this.editing ? this.searchTerm : this.recordName;
  }

  get showList() {
    return this.listOpen && this.records.length > 0;
  }

  get ariaExpanded() {
    return this.showList ? "true" : "false";
  }

  get comboboxClass() {
    return `slds-combobox slds-dropdown-trigger slds-dropdown-trigger_click${this.showList ? " slds-is-open" : ""}`;
  }

  get activeOptionId() {
    return this.showList && this.activeIndex >= 0
      ? `record-option-${this.activeIndex}`
      : null;
  }

  get resultsStatus() {
    if (!this.listOpen || this.loadingRecords) {
      return "";
    }
    const n = this.records.length;
    return `${n} record${n === 1 ? "" : "s"} found`;
  }

  get noRecords() {
    return (
      !!this._rootObject &&
      !this.loadingRecords &&
      !this.recordsError &&
      this.records.length === 0 &&
      (this.editing || !this.recordId)
    );
  }

  get isBusy() {
    return this.status === "merging" || this.status === "rendering";
  }

  get pagesBusy() {
    return this.isBusy ? "true" : "false";
  }

  get hasPages() {
    return this.pages.length > 0;
  }

  get pagesDrawn() {
    return this.pages.length;
  }

  /** A refresh over pages already shown: they stay, with a progress bar. */
  get showProgress() {
    return this.isBusy && this.hasPages;
  }

  /** The first preview: a page-shaped stencil until the pages arrive. */
  get showStencil() {
    return (
      !this.hasPages &&
      !this.error &&
      (this.isBusy || (this.loadingRecords && !this.recordId))
    );
  }

  get stencilStyle() {
    const { pageSize, orientation } = this.renderOptions;
    let [w, h] = PAGE_MM[pageSize] || PAGE_MM.A4;
    if (orientation === "Landscape") {
      [w, h] = [h, w];
    }
    return `width: ${this.zoom}%; aspect-ratio: ${w} / ${h}`;
  }

  get errorTitle() {
    return this.hasPages
      ? "Showing the last good preview"
      : "The preview could not be drawn";
  }

  /** `{ line, column }` when the error names a place in the template, else null. */
  get errorLocation() {
    const match = this.error ? LOCATION.exec(this.error) : null;
    return match ? { line: Number(match[1]), column: Number(match[2]) } : null;
  }

  get jumpLabel() {
    const location = this.errorLocation;
    return location ? `Go to line ${location.line}` : "";
  }

  /** Text for the polite live region. */
  get statusText() {
    if (this.isBusy) {
      return this.hasPages ? "Updating the preview" : "Loading the preview";
    }
    if (this.status === "error" && this.error) {
      return `${this.errorTitle}. ${this.error}`;
    }
    if (this.status === "ready") {
      return `Preview updated. ${this.pageSummary}`;
    }
    return "";
  }

  get pageStyle() {
    return `width: ${this.zoom}%`;
  }

  get zoomLabel() {
    return `${this.zoom}%`;
  }

  get pageSummary() {
    if (!this.pageCount) {
      return "";
    }
    const shown =
      this.pageCount > this.pages.length
        ? ` (first ${this.pages.length} shown)`
        : "";
    return `${this.pageCount} page${this.pageCount === 1 ? "" : "s"}${shown}`;
  }

  get timingItems() {
    const t = this.timings;
    if (!t) {
      return [];
    }
    const items = [
      { key: "query", label: "Query", value: formatMs(t.queryMs) },
      { key: "merge", label: "Merge", value: formatMs(t.mergeMs) },
      { key: "render", label: "Render", value: formatMs(t.renderMs) },
      {
        key: "roundtrip",
        label: "Server round trip",
        value: formatMs(t.roundTripMs)
      }
    ];
    return items.filter((i) => i.value);
  }

  get hasTimings() {
    return this.timingItems.length > 0;
  }

  get hasWarnings() {
    return this.warnings.length > 0;
  }

  get warningItems() {
    return this.warnings.map((text, index) => ({ key: `w${index}`, text }));
  }

  get warningsLabel() {
    const n = this.warnings.length;
    return `${n} warning${n === 1 ? "" : "s"}`;
  }

  get downloadDisabled() {
    return this.downloading || !this._lastMerge || !this._lastMerge.html;
  }
}
