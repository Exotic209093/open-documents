import { LightningElement, api } from "lwc";
import testDraft from "@salesforce/apex/ODTemplateController.testDraft";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import userId from "@salesforce/user/Id";
import { loadEngine, renderDocx, renderPdf, renderPngPages } from "c/odDocify";
import { formatMs, reduceError } from "c/odUtils";
import {
  MAX_TEST_RECORDS,
  coverageOf,
  fileSize,
  limitRows,
  loadTestSet,
  recordIdFrom,
  recordIdsFrom,
  saveTestSet,
  stateOf,
  summarize,
  testSetKey
} from "./testRun";

export {
  MAX_TEST_RECORDS,
  coverageOf,
  recordIdFrom,
  recordIdsFrom,
  stateOf,
  summarize,
  testRunNote
} from "./testRun";

export const SEARCH_DEBOUNCE_MS = 300;
/** Text drawn across downloaded test files. */
export const TEST_WATERMARK = "DRAFT / TEST";
/** Pages drawn when a result is opened. */
export const MAX_RESULT_PAGES = 30;

const STATE_INFO = {
  ok: { label: "OK", icon: "utility:success", variant: "success" },
  warn: { label: "Warnings", icon: "utility:warning", variant: "warning" },
  failed: { label: "Failed", icon: "utility:error", variant: "error" },
  running: { label: "Running…", icon: "utility:spinner", variant: "" }
};

/**
 * Template Studio test mode (docs/contracts.md, Template Studio test mode). The author picks test
 * records (search by name, or paste Ids or record URLs); each one is merged in Apex (testDraft),
 * rendered with the in-browser engine, and listed with its state. The canvas shows the chosen
 * result's pages, and the side shows branch coverage across the records and the chosen record's
 * health against the governor limits. The chosen records stay in this tab (sessionStorage), or in
 * this browser with Remember (localStorage); nothing is saved on the template.
 *
 * Events: `testrun` with the totals after each run (summarize, plus the bodyHtml and css tested),
 * and `jump` with { line, column } to show a block in the HTML.
 */
export default class OdStudioTest extends LightningElement {
  records = [];
  remember = false;
  storageNote = "";
  /** id → run: { id, name, done, result, pdf, thumb, state, reasons, error, renderError, pages } */
  runs = {};
  currentId = null;
  running = false;
  drawing = false;

  searchTerm = "";
  options = [];
  listOpen = false;
  activeIndex = -1;
  searching = false;
  searchError = "";

  _templateId;
  _rootObject;
  _bodyHtml = "";
  _css = "";
  _plan = null;
  _searchTimer;
  _searchSeq = 0;
  _drawSeq = 0;
  /** What the last full run tested: { bodyHtml, css }. */
  _tested = null;
  _connected = false;
  _urls = [];

  @api pageSize;
  @api orientation;
  @api marginMm;

  @api
  get templateId() {
    return this._templateId;
  }
  set templateId(value) {
    if (value === this._templateId) {
      return;
    }
    this._templateId = value;
    this.resetRuns();
    const saved = value
      ? loadTestSet(testSetKey(userId, value))
      : { records: [], remember: false };
    this.records = saved.records;
    this.remember = saved.remember;
    this.currentId = this.records.length ? this.records[0].id : null;
  }

  @api
  get rootObject() {
    return this._rootObject;
  }
  set rootObject(value) {
    if (value !== this._rootObject) {
      this._rootObject = value;
      this._plan = null;
    }
  }

  @api
  get bodyHtml() {
    return this._bodyHtml;
  }
  set bodyHtml(value) {
    this._bodyHtml = value || "";
  }

  @api
  get css() {
    return this._css;
  }
  set css(value) {
    this._css = value || "";
  }

  /** Runs every test record. */
  @api
  runAll() {
    return this.runRecords(this.records.map((r) => r.id));
  }

  connectedCallback() {
    this._connected = true;
  }

  disconnectedCallback() {
    this._connected = false;
    clearTimeout(this._searchTimer);
    this._drawSeq++;
    this.revokeUrls();
  }

  resetRuns() {
    this.runs = {};
    this._tested = null;
    this._plan = null;
    this.revokeUrls();
  }

  revokeUrls() {
    if (typeof URL !== "undefined" && URL.revokeObjectURL) {
      this._urls.forEach((u) => URL.revokeObjectURL(u));
    }
    this._urls = [];
  }

  // ---------- the test set ----------

  persist() {
    if (!this._templateId) {
      return;
    }
    const ok = saveTestSet(
      testSetKey(userId, this._templateId),
      this.records,
      this.remember
    );
    this.storageNote = ok
      ? ""
      : "Browser storage is unavailable, so this set lasts until you leave the page.";
  }

  handleRemember(event) {
    this.remember = event.target.checked;
    this.persist();
  }

  /** Adds records (not already in the set), runs them and shows the last one. */
  addRecords(list) {
    const fresh = list.filter(
      (r) => r && r.id && !this.records.some((x) => x.id === r.id)
    );
    const room = MAX_TEST_RECORDS - this.records.length;
    const added = fresh.slice(0, Math.max(0, room));
    if (fresh.length > added.length) {
      this.searchError = `A test set holds at most ${MAX_TEST_RECORDS} records.`;
    }
    if (added.length) {
      this.records = [
        ...this.records,
        ...added.map((r) => ({ id: r.id, name: r.name || r.id }))
      ];
      this.persist();
      this.currentId = added[added.length - 1].id;
      this.runRecords(added.map((r) => r.id));
    } else if (list.length === 1 && list[0]) {
      this.currentId = list[0].id;
    }
  }

  handleRemove(event) {
    const id = event.currentTarget.dataset.id;
    const index = this.records.findIndex((r) => r.id === id);
    this.records = this.records.filter((r) => r.id !== id);
    const runs = { ...this.runs };
    delete runs[id];
    this.runs = runs;
    if (this.currentId === id) {
      const next = this.records[Math.min(index, this.records.length - 1)];
      this.currentId = next ? next.id : null;
    }
    this.persist();
    this.announce();
    const search = this.refs.search;
    if (search) {
      search.focus();
    }
  }

  // ---------- search ----------

  handleSearchInput(event) {
    this.searchTerm = event.target.value;
    this.searchError = "";
    this.listOpen = true;
    this.activeIndex = -1;
    clearTimeout(this._searchTimer);
    const term = this.searchTerm;
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._searchTimer = setTimeout(() => {
      this._searchTimer = null;
      this.search(term);
    }, SEARCH_DEBOUNCE_MS);
  }

  handleSearchFocus() {
    if (!this.listOpen && !this.searchTerm) {
      this.listOpen = true;
      this.search("");
    }
  }

  handleSearchBlur() {
    this.listOpen = false;
    this.activeIndex = -1;
  }

  handleListMouseDown(event) {
    // Keeps focus in the search while an option is clicked.
    event.preventDefault();
  }

  /** Searches by name; a pasted Id or record URL looks that record up. */
  async search(term) {
    const objectApiName = this._rootObject;
    if (!objectApiName) {
      return;
    }
    const ids = recordIdsFrom(term);
    const seq = ++this._searchSeq;
    this.searching = true;
    try {
      let rows;
      if (ids.length > 1) {
        rows = await this.lookUp(ids);
      } else {
        const id = recordIdFrom(term);
        rows =
          (await searchRecords({
            objectApiName,
            term: id || String(term || "").trim()
          })) || [];
      }
      if (seq === this._searchSeq) {
        this.options = rows;
        this.activeIndex = -1;
      }
    } catch (error) {
      if (seq === this._searchSeq) {
        this.options = [];
        this.searchError = reduceError(error);
      }
    } finally {
      if (seq === this._searchSeq) {
        this.searching = false;
      }
    }
  }

  /** The records for several Ids, in order; Ids that aren't readable records are left out. */
  async lookUp(ids) {
    const found = await Promise.all(
      ids.map((id) =>
        searchRecords({ objectApiName: this._rootObject, term: id }).then(
          (rows) =>
            (rows || []).find(
              (r) => r.id === id || r.id.slice(0, 15) === id.slice(0, 15)
            ),
          () => null
        )
      )
    );
    return found.filter(Boolean);
  }

  handleSearchKeyDown(event) {
    if (event.ctrlKey || event.metaKey) {
      return;
    }
    const count = this.options.length;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        if (!this.listOpen) {
          this.listOpen = true;
          this.search(this.searchTerm);
        } else if (count) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          this.activeIndex = (this.activeIndex + step + count) % count;
        }
        break;
      case "Enter":
        event.preventDefault();
        this.pickFromSearch();
        break;
      case "Escape":
        if (this.listOpen) {
          event.preventDefault();
          event.stopPropagation();
          this.listOpen = false;
        }
        break;
      default:
    }
  }

  /** Enter: several pasted Ids add them all; otherwise the active or first option. */
  async pickFromSearch() {
    const term = this.searchTerm;
    const ids = recordIdsFrom(term);
    if (ids.length > 1) {
      clearTimeout(this._searchTimer);
      this.searching = true;
      try {
        const rows = await this.lookUp(ids);
        if (!rows.length) {
          this.searchError = `No ${this._rootObject} records match those Ids.`;
          return;
        }
        this.addRecords(rows);
        this.clearSearch();
      } finally {
        this.searching = false;
      }
      return;
    }
    if (this._searchTimer || this.searching) {
      // The results for the typed text have not arrived yet.
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
      await this.search(term);
    }
    const option =
      this.options[this.activeIndex >= 0 ? this.activeIndex : 0] || null;
    if (option) {
      this.addRecords([option]);
      this.clearSearch();
    } else if (term.trim()) {
      this.searchError = `No ${this._rootObject} record matches “${term.trim()}”.`;
    }
  }

  handleOptionClick(event) {
    const option = this.options.find(
      (o) => o.id === event.currentTarget.dataset.id
    );
    if (option) {
      this.addRecords([option]);
      this.clearSearch();
    }
  }

  clearSearch() {
    clearTimeout(this._searchTimer);
    this._searchTimer = null;
    this.searchTerm = "";
    this.listOpen = false;
    this.activeIndex = -1;
    this.options = [];
  }

  // ---------- running ----------

  handleRunAll() {
    this.runAll();
  }

  handleRunOne(event) {
    event.stopPropagation();
    const id = event.currentTarget.dataset.id;
    this.currentId = id;
    this.runRecords([id]);
  }

  /** Runs records one after another; the set's totals go to the Studio when they finish. */
  async runRecords(ids) {
    if (!ids.length || !this._rootObject) {
      return;
    }
    const content = { bodyHtml: this._bodyHtml, css: this._css };
    const pending = { ...this.runs };
    for (const id of ids) {
      pending[id] = {
        ...(pending[id] || {}),
        id,
        name: this.nameOf(id),
        done: false
      };
    }
    this.runs = pending;
    this.running = true;
    try {
      for (const id of ids) {
        if (!this._connected || !this.records.some((r) => r.id === id)) {
          continue;
        }
        // eslint-disable-next-line no-await-in-loop
        const run = await this.runOne(id, content);
        if (this.records.some((r) => r.id === id)) {
          this.runs = { ...this.runs, [id]: run };
          if (id === this.currentId) {
            this.drawCurrent();
          }
        }
      }
    } finally {
      this.running = false;
    }
    this._tested = content;
    this.announce();
  }

  /** One record: merge with health and branches, then the PDF and a thumbnail of page 1. */
  async runOne(id, content) {
    const run = { id, name: this.nameOf(id), done: true, content };
    try {
      run.result = await testDraft({
        bodyHtml: content.bodyHtml,
        css: content.css,
        rootObject: this._rootObject,
        recordId: id,
        plan: this._plan
      });
    } catch (error) {
      run.error = reduceError(error);
    }
    const output = run.result && run.result.output;
    if (output) {
      this._plan = output.plan || this._plan;
      try {
        await loadEngine();
        const options = this.renderOptions(output);
        const pdf = await renderPdf(output.html, options);
        run.pdf = {
          bytes: pdf.bytes.length,
          pageCount: pdf.pageCount,
          ms: pdf.ms
        };
        run.renderWarnings = [
          ...(pdf.warnings || []),
          ...(pdf.diagnostics || []).map((d) => `CSS: ${d}`)
        ];
        const thumb = await renderPngPages(output.html, options, {
          maxPages: 1
        });
        run.thumb = (thumb.pages || [])[0] || null;
      } catch (error) {
        run.renderError = reduceError(error);
      }
    }
    Object.assign(run, stateOf(run));
    return run;
  }

  renderOptions(output) {
    const o = output || {};
    const margin =
      this.marginMm !== undefined && this.marginMm !== null
        ? this.marginMm
        : o.marginMm;
    return {
      pageSize: this.pageSize || o.pageSize || "A4",
      orientation: this.orientation || o.orientation || "Portrait",
      marginMm: margin === undefined || margin === null ? 20 : Number(margin)
    };
  }

  nameOf(id) {
    const r = this.records.find((x) => x.id === id);
    return r ? r.name : id;
  }

  /** Sends the set's totals to the Studio (for the publish review). */
  announce() {
    const runs = this.records.map((r) => this.runs[r.id]).filter(Boolean);
    const totals = summarize(runs);
    const tested = this._tested || {};
    this.dispatchEvent(
      new CustomEvent("testrun", {
        detail: {
          ...totals,
          bodyHtml: tested.bodyHtml,
          css: tested.css
        }
      })
    );
  }

  // ---------- the chosen result ----------

  handleShow(event) {
    const id = event.currentTarget.dataset.id;
    if (id !== this.currentId) {
      this.currentId = id;
      this.drawCurrent();
    }
  }

  /** Draws the chosen result's pages (once per run). */
  async drawCurrent() {
    const run = this.runs[this.currentId];
    const output = run && run.result && run.result.output;
    if (!run || !run.done || !output || run.renderError || run.pages) {
      return;
    }
    const seq = ++this._drawSeq;
    this.drawing = true;
    try {
      await loadEngine();
      const out = await renderPngPages(
        output.html,
        this.renderOptions(output),
        { maxPages: MAX_RESULT_PAGES }
      );
      if (seq === this._drawSeq && this.runs[run.id] === run) {
        const pages = (out.pages || []).map((src, i) => ({
          key: `p${i + 1}`,
          src,
          alt: `Page ${i + 1} of the test document for ${run.name}`,
          label: `Page ${i + 1}`
        }));
        this.runs = { ...this.runs, [run.id]: { ...run, pages } };
      }
    } catch (error) {
      if (seq === this._drawSeq && this.runs[run.id] === run) {
        this.runs = {
          ...this.runs,
          [run.id]: { ...run, pages: [], drawError: reduceError(error) }
        };
      }
    } finally {
      if (seq === this._drawSeq) {
        this.drawing = false;
      }
    }
  }

  /** Downloaded test files carry a DRAFT / TEST watermark, so they can't pass for real ones. */
  async handleDownloadPdf() {
    const run = this.currentRun;
    const output = run && run.result && run.result.output;
    if (!output || !run.pdf) {
      return;
    }
    try {
      await loadEngine();
      const pdf = await renderPdf(output.html, {
        ...this.renderOptions(output),
        watermark: TEST_WATERMARK
      });
      this.saveFile(pdf.bytes, this.fileName(run, "pdf"), "application/pdf");
    } catch (error) {
      this.searchError = `The PDF could not be made: ${reduceError(error)}`;
    }
  }

  async handleDownloadWord() {
    const run = this.currentRun;
    const output = run && run.result && run.result.output;
    if (!output) {
      return;
    }
    try {
      await loadEngine();
      const docx = await renderDocx(output.html, {
        ...this.renderOptions(output),
        watermark: TEST_WATERMARK
      });
      // Lightning Web Security refuses a Blob of the Word MIME type ("Unsupported MIME
      // type"), so the file is saved as plain bytes; its .docx name says what it is.
      this.saveFile(
        docx.bytes,
        this.fileName(run, "docx"),
        "application/octet-stream"
      );
    } catch (error) {
      this.searchError = `The Word file could not be made: ${reduceError(error)}`;
    }
  }

  fileName(run, ext) {
    const base = String(
      (run.result.output && run.result.output.fileName) || run.name || "test"
    ).replace(/\.(pdf|docx)$/i, "");
    return `${base} (test).${ext}`;
  }

  saveFile(bytes, fileName, type) {
    if (typeof URL === "undefined" || !URL.createObjectURL) {
      return;
    }
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    this._urls.push(url);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    link.click();
  }

  handleJump(event) {
    const { line, column } = event.currentTarget.dataset;
    this.dispatchEvent(
      new CustomEvent("jump", {
        detail: { line: Number(line), column: Number(column) }
      })
    );
  }

  handleShowRecord(event) {
    const id = event.currentTarget.dataset.id;
    if (this.runs[id]) {
      this.currentId = id;
      this.drawCurrent();
    }
  }

  // ---------- view ----------

  get objectLabel() {
    return this._rootObject || "record";
  }

  get searchPlaceholder() {
    return `${this.objectLabel} name, Id or URL`;
  }

  get searchLabel() {
    return `Add a test record: search ${this.objectLabel} by name, or paste Ids or record URLs`;
  }

  get hasRecords() {
    return this.records.length > 0;
  }

  get chips() {
    return this.records.map((r) => ({
      id: r.id,
      name: r.name,
      removeLabel: `Remove ${r.name} from the test set`
    }));
  }

  get optionRows() {
    return this.options.map((o, i) => {
      const inSet = this.records.some((r) => r.id === o.id);
      return {
        id: o.id,
        name: o.name || o.id,
        optionId: `test-option-${i}`,
        inSet,
        selected: i === this.activeIndex ? "true" : "false",
        className: `od-option${i === this.activeIndex ? " od-option_active" : ""}`
      };
    });
  }

  get showOptions() {
    return this.listOpen && (this.options.length > 0 || this.noMatches);
  }

  get noMatches() {
    return (
      this.listOpen &&
      !this.searching &&
      !this._searchTimer &&
      !!this.searchTerm.trim() &&
      this.options.length === 0
    );
  }

  get ariaExpanded() {
    return this.showOptions ? "true" : "false";
  }

  get activeOptionId() {
    return this.listOpen && this.activeIndex >= 0
      ? `test-option-${this.activeIndex}`
      : null;
  }

  get runDisabled() {
    return this.running || !this.records.length;
  }

  get runLabel() {
    return this.running ? "Running…" : "Run tests";
  }

  get orderedRuns() {
    return this.records.map((r) => this.runs[r.id]).filter(Boolean);
  }

  get resultRows() {
    return this.records.map((r) => {
      const run = this.runs[r.id];
      const done = run && run.done;
      const info = STATE_INFO[done ? run.state : "running"];
      const chosen = r.id === this.currentId;
      let detail = "";
      if (done) {
        detail = run.reasons.length
          ? run.reasons.join(" · ")
          : run.pdf
            ? `${run.pdf.pageCount} page${run.pdf.pageCount === 1 ? "" : "s"} · ${fileSize(run.pdf.bytes)}`
            : "";
      } else if (!run) {
        detail = "Not run yet";
      }
      return {
        id: r.id,
        name: r.name,
        shown: !!run,
        running: !!run && !done,
        hasThumb: !!(done && run.thumb),
        thumb: done ? run.thumb : null,
        stateLabel: run ? info.label : "",
        stateIcon: info.icon,
        stateVariant: info.variant,
        stateClass: `od-state od-state_${done ? run.state : "running"}`,
        detail,
        chosen: chosen ? "true" : "false",
        className: `od-result${chosen ? " od-result_chosen" : ""}`,
        rerunLabel: `Run ${r.name} again`
      };
    });
  }

  get totals() {
    return summarize(this.orderedRuns);
  }

  get hasTotals() {
    return this.totals.total > 0;
  }

  get summaryText() {
    const t = this.totals;
    return `${t.ok} OK · ${t.warn} with warnings · ${t.failed} failed`;
  }

  get summaryDetail() {
    const t = this.totals;
    return `${t.ms.toLocaleString("en-US")} ms total · ${t.pages} page${t.pages === 1 ? "" : "s"} · ${fileSize(t.bytes)}`;
  }

  /** True when the draft changed since the last run. */
  get stale() {
    const t = this._tested;
    return !!t && (t.bodyHtml !== this._bodyHtml || t.css !== this._css);
  }

  get currentRun() {
    return this.currentId ? this.runs[this.currentId] : null;
  }

  get currentName() {
    const r = this.records.find((x) => x.id === this.currentId);
    return r ? r.name : "";
  }

  get hasCurrent() {
    return !!this.currentRun;
  }

  get currentDone() {
    const run = this.currentRun;
    return !!run && run.done;
  }

  get currentFailed() {
    const run = this.currentRun;
    return !!run && run.done && run.state === "failed";
  }

  get currentReasons() {
    const run = this.currentRun;
    return run && run.done && run.state === "failed" ? run.reasons : [];
  }

  get currentWarnings() {
    const run = this.currentRun;
    if (!run || !run.done || !run.result) {
      return [];
    }
    const merge = (run.result.output && run.result.output.warnings) || [];
    return [...merge, ...(run.renderWarnings || [])].map((text, i) => ({
      key: `w${i}`,
      text
    }));
  }

  get hasCurrentWarnings() {
    return this.currentWarnings.length > 0;
  }

  get currentPages() {
    const run = this.currentRun;
    return (run && run.pages) || [];
  }

  get hasCurrentPages() {
    return this.currentPages.length > 0;
  }

  get currentDrawError() {
    const run = this.currentRun;
    return run && run.drawError
      ? `The pages could not be drawn: ${run.drawError}`
      : "";
  }

  get pagesNote() {
    const run = this.currentRun;
    const count = run && run.pdf ? run.pdf.pageCount : 0;
    return count > MAX_RESULT_PAGES
      ? `Showing the first ${MAX_RESULT_PAGES} of ${count} pages. Download the PDF for all of them.`
      : "";
  }

  get downloadDisabled() {
    const run = this.currentRun;
    return !run || !run.pdf;
  }

  get wordDisabled() {
    const run = this.currentRun;
    return !run || !run.done || !run.result || !run.result.output;
  }

  get coverage() {
    return coverageOf(this.orderedRuns.filter((r) => r.done));
  }

  get coverageText() {
    const c = this.coverage;
    return c.paths ? `${c.covered} of ${c.paths} paths` : "";
  }

  get coverageBlocks() {
    return this.coverage.blocks.map((b) => ({
      ...b,
      key: `b${b.id}`,
      className: `od-branch-title od-branch-title_${b.list ? "loop" : "condition"}`,
      icon: b.list ? "utility:rotate" : "utility:merge",
      jumpLabel: `Show ${b.title} in the HTML, line ${b.line}`,
      shownCount: b.shown.length,
      otherCount: b.other.length,
      hasUnreached: b.unreached.length > 0,
      unreachedText: `Not reached · ${b.unreached.length}`
    }));
  }

  get coverageEmpty() {
    if (!this.records.length) {
      return "Add a test record to check coverage.";
    }
    if (!this.coverage.measured) {
      return this.running
        ? "Measuring branches…"
        : "Run the tests to check coverage.";
    }
    return this.coverage.blocks.length
      ? ""
      : "This draft has no #if, #unless or #each blocks.";
  }

  get coverageNote() {
    const run = this.currentRun;
    return run && run.done && run.result && run.result.coverageNote
      ? run.result.coverageNote
      : "";
  }

  get health() {
    const run = this.currentRun;
    if (!run || !run.done || !run.result || !run.result.health) {
      return null;
    }
    const h = run.result.health;
    const verdictNote =
      h.verdict === "TOO_LARGE"
        ? "Estimated too large for one record, even in the background."
        : h.verdict === "ASYNC"
          ? "Estimated too large for a click: Generate would switch to background generation."
          : "";
    return {
      merge: formatMs((h.queryMs || 0) + (h.mergeMs || 0)) || "—",
      render: run.pdf ? formatMs(run.pdf.ms) || "—" : "—",
      pages: run.pdf ? String(run.pdf.pageCount) : "—",
      size: run.pdf ? fileSize(run.pdf.bytes) : "—",
      limits: limitRows(run.result, run.pdf),
      verdictNote,
      notes: (h.notes || []).map((text, i) => ({ key: `n${i}`, text }))
    };
  }

  get emptyTitle() {
    return this.records.length ? "Run the tests" : "Test this draft";
  }

  get emptyText() {
    return this.records.length
      ? "Run tests to merge and render each record."
      : `Search for ${/^[aeiou]/i.test(this.objectLabel) ? "an" : "a"} ${this.objectLabel} record, or paste record Ids or URLs, to test the draft with it.`;
  }

  get busyText() {
    return this.running ? "Running tests" : "";
  }
}
