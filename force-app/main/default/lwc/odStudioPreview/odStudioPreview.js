import { LightningElement, api } from "lwc";
import previewDraft from "@salesforce/apex/ODTemplateController.previewDraft";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import { loadEngine, renderPngPages, renderPdf, engineInfo } from "c/odDocify";
import { formatBytes, formatMs, now, reduceError } from "c/odUtils";

export const PREVIEW_DEBOUNCE_MS = 600;
export const SEARCH_DEBOUNCE_MS = 300;
export const MAX_PREVIEW_PAGES = 30;
/** Pages drawn before the preview shows; the rest (up to MAX_PREVIEW_PAGES) follow when idle. */
export const FIRST_PREVIEW_PAGES = 2;
/** Longest wait for an idle moment before the remaining pages are drawn anyway. */
export const REST_IDLE_TIMEOUT_MS = 1000;

/**
 * Live preview for Template Studio: merges the draft against a chosen record in Apex,
 * draws the first pages with the in-browser engine, then the rest when the browser is idle or
 * the author scrolls, and shows timings and warnings.
 */
export default class OdStudioPreview extends LightningElement {
  records = [];
  recordId;
  loadingRecords = false;
  recordsError;

  status = "idle";
  pages = [];
  pageCount = 0;
  warnings = [];
  timings;
  error;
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
  _lastMerge;
  _rest;

  @api
  get rootObject() {
    return this._rootObject;
  }
  set rootObject(value) {
    if (value === this._rootObject) {
      return;
    }
    this._rootObject = value;
    this.recordId = null;
    this.records = [];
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

  /** Refreshes now, skipping the debounce (Ctrl+Enter). */
  @api
  refresh() {
    return this.run();
  }

  connectedCallback() {
    this._connected = true;
    if (this._rootObject) {
      this.loadRecords("");
    }
  }

  disconnectedCallback() {
    this._connected = false;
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
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._timer = setTimeout(() => this.run(), PREVIEW_DEBOUNCE_MS);
  }

  clearOutput() {
    this.pages = [];
    this.pageCount = 0;
    this.warnings = [];
    this.timings = null;
    this.error = null;
    this.status = "idle";
    this._lastMerge = null;
    this.testPdf = null;
    this.cancelRest();
  }

  // ---------- records ----------

  async loadRecords(term) {
    if (!this._rootObject) {
      return;
    }
    const seq = ++this._recordSeq;
    this.loadingRecords = true;
    this.recordsError = null;
    try {
      const rows =
        (await searchRecords({
          objectApiName: this._rootObject,
          term: term || ""
        })) || [];
      if (seq !== this._recordSeq) {
        return;
      }
      const selected = this.records.find((r) => r.id === this.recordId);
      this.records =
        selected && !rows.some((r) => r.id === selected.id)
          ? [selected, ...rows]
          : rows;
      if (!this.recordId && rows.length) {
        this.recordId = rows[0].id;
        this.run();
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

  handleRecordSearch(event) {
    const term = event.target.value;
    clearTimeout(this._searchTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._searchTimer = setTimeout(
      () => this.loadRecords(term),
      SEARCH_DEBOUNCE_MS
    );
  }

  handleRecordChange(event) {
    this.recordId = event.detail.value;
    this.run();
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

  async run() {
    clearTimeout(this._timer);
    this.cancelRest();
    if (!this._rootObject || !this.recordId) {
      return;
    }
    const seq = ++this._seq;
    this.status = "merging";
    this.error = null;
    this.testPdf = null;
    const started = now();
    let merge;
    try {
      merge = await previewDraft({
        bodyHtml: this._bodyHtml,
        css: this._css,
        rootObject: this._rootObject,
        recordId: this.recordId
      });
    } catch (error) {
      if (seq === this._seq) {
        this.status = "error";
        this.error = `The merge failed: ${reduceError(error)}`;
      }
      return;
    }
    if (seq !== this._seq) {
      return;
    }
    this._lastMerge = merge || {};
    const roundTripMs = now() - started;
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
      this.pages = this.toPages(out.pages, 0, seq);
      this.pageCount = out.pageCount || this.pages.length;
      this.warnings = [
        ...mergeWarnings,
        ...(out.warnings || []),
        ...(out.diagnostics || []).map((d) => `CSS: ${d}`)
      ];
      this.timings = {
        queryMs: merge.queryMs,
        mergeMs: merge.mergeMs,
        renderMs: out.ms,
        roundTripMs
      };
      this.status = "ready";
      if (Math.min(this.pageCount, MAX_PREVIEW_PAGES) > this.pages.length) {
        this.scheduleRest(seq, merge.html, options);
      }
    } catch (error) {
      if (seq !== this._seq) {
        return;
      }
      this.warnings = mergeWarnings;
      this.timings = {
        queryMs: merge.queryMs,
        mergeMs: merge.mergeMs,
        roundTripMs
      };
      this.status = "error";
      this.error = `The page could not be rendered: ${reduceError(error)}`;
    }
  }

  toPages(sources, start, seq) {
    return (sources || []).map((src, i) => {
      const n = start + i + 1;
      return { key: `p${n}-${seq}`, src, alt: `Page ${n}`, label: `Page ${n}` };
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
      this.pages = [...this.pages, ...this.toPages(out.pages, start, rest.seq)];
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

  handleZoom(event) {
    this.zoom = Number(event.detail.value) || 100;
  }

  async handleDownload() {
    if (!this._lastMerge || !this._lastMerge.html) {
      return;
    }
    this.downloading = true;
    try {
      await loadEngine();
      const pdf = await renderPdf(this._lastMerge.html, this.renderOptions);
      const fileName = this._lastMerge.fileName || "preview.pdf";
      this.testPdf = `${fileName}: ${pdf.pageCount} page${pdf.pageCount === 1 ? "" : "s"}, ${formatBytes(pdf.bytes.length)}, rendered in ${formatMs(pdf.ms)}`;
      this.saveFile(pdf.bytes, fileName);
    } catch (error) {
      this.error = `The test PDF could not be rendered: ${reduceError(error)}`;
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
    return this.records.map((r) => ({ label: r.name || r.id, value: r.id }));
  }

  get noRecords() {
    return (
      !!this._rootObject &&
      !this.loadingRecords &&
      !this.recordsError &&
      this.records.length === 0
    );
  }

  get isBusy() {
    return this.status === "merging" || this.status === "rendering";
  }

  get busyLabel() {
    return this.status === "merging" ? "Merging…" : "Rendering…";
  }

  get hasPages() {
    return this.pages.length > 0;
  }

  get pagesDrawn() {
    return this.pages.length;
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
