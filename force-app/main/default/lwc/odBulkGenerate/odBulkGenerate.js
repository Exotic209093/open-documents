import { LightningElement, api, wire } from "lwc";
import { CurrentPageReference, NavigationMixin } from "lightning/navigation";
import getTemplatesForObject from "@salesforce/apex/ODGenerateController.getTemplatesForObject";
import startBatch from "@salesforce/apex/ODGenerateController.startBatch";
import getBatchProgress from "@salesforce/apex/ODGenerateController.getBatchProgress";
import GENERATION_OBJECT from "@salesforce/schema/Document_Generation__c";
import { reduceError } from "c/odUtils";

/** How often the progress view asks Apex for counts. */
export const POLL_MS = 3000;
/** Same cap as ODGenerateController.MAX_BATCH_RECORDS. */
export const MAX_RECORDS = 2000;
/**
 * Same cap as ODBatchGenerate.MAX_CONSOLIDATED_RECORDS: most records of a run that makes a ZIP. A
 * combined PDF without a ZIP takes any run this page can start.
 */
export const MAX_CONSOLIDATED_RECORDS = 500;
/** Consecutive progress errors before polling stops. */
export const MAX_POLL_ERRORS = 5;
/** Document_Generation__c list view that "View in generation log" opens. */
export const LOG_LIST_VIEW = "Created_Today";

const ID_PATTERN = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/**
 * Record Ids from an array or a comma-separated string (the c__recordIds page state):
 * trimmed, valid-looking, without repeats, in their first order.
 * @param {string|string[]} value
 * @returns {string[]}
 */
export function parseIds(value) {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\s,]+/)
      : [];
  const seen = new Set();
  const out = [];
  list.forEach((raw) => {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (ID_PATTERN.test(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  });
  return out;
}

function recordUrl(id) {
  return id ? `/lightning/r/${id}/view` : null;
}

function plural(n, word) {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * Generate Documents for the records selected in a list view. Opened by the list button's
 * Visualforce page at /lightning/cmp/c__odBulkGenerate?c__objectApiName=…&c__recordIds=…
 * (see ODListViewController), or placed with objectApiName and recordIds set.
 * The run can also make one ZIP of every file and one combined PDF of all records; their
 * download links show when it has finished.
 */
export default class OdBulkGenerate extends NavigationMixin(LightningElement) {
  /** Set by the wire when objectApiName comes from the page state or the property. */
  objectName;
  selectedIds = [];
  templates = [];
  templatesLoaded = false;
  templateError;
  selectedTemplateId;
  /** "Also make one ZIP" and "Also make one combined PDF", as ticked. */
  zipChecked = false;
  combinedChecked = false;
  /** "Skip records whose document is unchanged", as ticked. */
  skipChecked = false;
  /** What the running or finished run was started with. */
  runZip = false;
  runCombined = false;
  runSkip = false;
  /** pick | starting | running | finished */
  phase = "pick";
  jobId;
  progress;
  error;

  _apiObject;
  _apiIds;
  _stateObject;
  _stateIds;
  _filterName;
  _timer;
  _pollErrors = 0;

  @api
  get objectApiName() {
    return this._apiObject;
  }
  set objectApiName(value) {
    this._apiObject = value;
    this.sync();
  }

  @api
  get recordIds() {
    return this._apiIds;
  }
  set recordIds(value) {
    this._apiIds = value;
    this.sync();
  }

  @wire(CurrentPageReference)
  setPageRef(pageRef) {
    const state = (pageRef && pageRef.state) || {};
    this._stateObject = state.c__objectApiName;
    this._stateIds = state.c__recordIds;
    this._filterName = state.c__filterName;
    this.sync();
  }

  @wire(getTemplatesForObject, { objectApiName: "$objectName" })
  wiredTemplates({ data, error }) {
    if (data) {
      this.templates = data;
      this.templateError = null;
      this.templatesLoaded = true;
      if (
        !this.selectedTemplateId ||
        !data.some((t) => t.id === this.selectedTemplateId)
      ) {
        this.selectedTemplateId = data.length === 1 ? data[0].id : undefined;
      }
    } else if (error) {
      this.templates = [];
      this.templateError = reduceError(error);
      this.templatesLoaded = true;
    }
  }

  sync() {
    if (this.phase !== "pick") {
      // The selection is fixed once a job runs.
      return;
    }
    this.objectName = this._apiObject || this._stateObject || undefined;
    this.selectedIds = parseIds(this._apiIds || this._stateIds);
  }

  disconnectedCallback() {
    this.stopPolling();
  }

  // ------------------------------------------------------------------ view state

  get count() {
    return this.selectedIds.length;
  }

  get noRecords() {
    return this.count === 0 || !this.objectName;
  }

  get tooMany() {
    return this.count > MAX_RECORDS;
  }

  get ready() {
    return !this.noRecords && !this.tooMany;
  }

  get summary() {
    const n = this.count;
    return `${n.toLocaleString()} ${this.objectName} record${n === 1 ? "" : "s"} selected.`;
  }

  get tooManyMessage() {
    return `You selected ${this.count.toLocaleString()} records. Select at most ${MAX_RECORDS.toLocaleString()} at a time.`;
  }

  get showPicker() {
    return this.phase === "pick" || this.phase === "starting";
  }

  get loadingTemplates() {
    return this.showPicker && !this.templatesLoaded;
  }

  get noTemplates() {
    return (
      this.templatesLoaded && !this.templateError && this.templates.length === 0
    );
  }

  get hasTemplates() {
    return this.templatesLoaded && this.templates.length > 0;
  }

  get templateOptions() {
    return this.templates.map((t) => ({
      label: t.outputFormat === "DOCX" ? `${t.name} (Word)` : t.name,
      value: t.id
    }));
  }

  get selectedDescription() {
    const t = this.templates.find((x) => x.id === this.selectedTemplateId);
    return t ? t.description : null;
  }

  get generateDisabled() {
    return !this.selectedTemplateId || this.phase === "starting";
  }

  get selectedTemplate() {
    return this.templates.find((x) => x.id === this.selectedTemplateId);
  }

  get zipTooMany() {
    return this.count > MAX_CONSOLIDATED_RECORDS;
  }

  /** A Word template is filled in Word, so there is no HTML to join into one PDF. */
  get wordTemplate() {
    const t = this.selectedTemplate;
    return Boolean(t && t.templateType === "Word");
  }

  get zipDisabled() {
    return this.starting || this.zipTooMany;
  }

  get combinedDisabled() {
    return this.starting || this.wordTemplate;
  }

  get wantsZip() {
    return this.zipChecked && !this.zipTooMany;
  }

  get wantsCombined() {
    return this.combinedChecked && !this.wordTemplate;
  }

  /** Why an option can't be ticked, or null. */
  get consolidatedNote() {
    const zip = this.zipTooMany
      ? `One ZIP holds at most ${MAX_CONSOLIDATED_RECORDS.toLocaleString()} records, and you selected ${this.count.toLocaleString()}. Select fewer records to make a ZIP.`
      : null;
    if (this.wordTemplate) {
      return zip
        ? `${zip} A combined PDF needs an HTML template, and this is a Word template.`
        : "A combined PDF needs an HTML template. This is a Word template, so only the ZIP is available.";
    }
    return zip;
  }

  get generateLabel() {
    const n = this.count;
    return `Generate ${n.toLocaleString()} document${n === 1 ? "" : "s"}`;
  }

  get starting() {
    return this.phase === "starting";
  }

  get showProgress() {
    return this.phase === "running" || this.phase === "finished";
  }

  get finished() {
    return this.phase === "finished";
  }

  get templateName() {
    const t = this.selectedTemplate;
    return t ? t.name : "";
  }

  /** "a ZIP", "a combined PDF" or "a ZIP and a combined PDF" of the run, or "". */
  get runExtras() {
    return [this.runZip && "a ZIP", this.runCombined && "a combined PDF"]
      .filter(Boolean)
      .join(" and ");
  }

  get succeeded() {
    return this.progress ? this.progress.succeeded : 0;
  }

  get failed() {
    return this.progress ? this.progress.failed : 0;
  }

  /** Records left out as unchanged; the run reports them when it has finished. */
  get skipped() {
    return (this.progress && this.progress.skipped) || 0;
  }

  /** The count columns: four when the run skips unchanged records, else three. */
  get countClasses() {
    const size = this.runSkip ? "slds-size_1-of-4" : "slds-size_1-of-3";
    const of = (name) => `slds-col ${size} od-count-${name}`;
    return {
      succeeded: of("succeeded"),
      skipped: of("skipped"),
      failed: of("failed"),
      queued: of("queued")
    };
  }

  get queued() {
    return this.progress ? this.progress.queued : this.count;
  }

  get percent() {
    const total = this.progress ? this.progress.total : this.count;
    if (!total) {
      return 0;
    }
    return Math.round(
      ((this.succeeded + this.failed + this.skipped) / total) * 100
    );
  }

  get statusText() {
    if (this.finished && this.skipped) {
      const parts = [
        `${this.succeeded} generated`,
        `${this.skipped} unchanged and skipped`
      ];
      if (this.failed) {
        parts.push(`${this.failed} failed`);
      }
      return `Finished: ${parts.join(", ")}.`;
    }
    if (this.finished) {
      return this.failed
        ? `Finished: ${this.succeeded} succeeded, ${this.failed} failed.`
        : `Finished: all ${this.succeeded} documents were generated.`;
    }
    const total = this.progress ? this.progress.total : this.count;
    const extras = this.runExtras;
    if (this.runSkip && !extras) {
      return `Checking ${plural(total, "record")} and generating the documents that changed. You can leave this page; each file is saved to its record. Unchanged records are counted when the run ends.`;
    }
    if (!extras) {
      return `Generating ${plural(total, "document")}. You can leave this page; each file is saved to its record.`;
    }
    const theExtras =
      this.runZip && this.runCombined
        ? "the ZIP and combined PDF"
        : extras.replace(/^a /, "the ");
    if (this.buildingExtras) {
      return `The documents are done. Building ${theExtras}; you can leave this page.`;
    }
    return `Generating ${plural(total, "document")}, then ${extras} of them. You can leave this page; each file is saved to its record, and ${theExtras} to your own files.`;
  }

  /** Every document is done and the run's ZIP or combined PDF is still being built. */
  get buildingExtras() {
    const p = this.progress;
    return Boolean(
      this.phase === "running" &&
      this.runExtras &&
      p &&
      p.total > 0 &&
      p.queued === 0 &&
      p.succeeded + p.failed === p.total
    );
  }

  /** The run's ZIP and combined PDF once it has finished, each with a download link or the reason it has none. */
  get consolidated() {
    const list =
      (this.finished && this.progress && this.progress.consolidated) || [];
    return list.map((c, i) => {
      const zip = c.format === "ZIP";
      const records =
        c.recordCount == null ? "" : ` (${plural(c.recordCount, "record")})`;
      return {
        key: c.generationId || `${c.format}-${i}`,
        label: `${zip ? "ZIP of all files" : "Combined PDF"}${records}`,
        downloadUrl: c.downloadUrl || null,
        downloadLabel: zip ? "Download ZIP" : "Download combined PDF",
        message: c.message || null,
        failed: !c.downloadUrl
      };
    });
  }

  get hasConsolidated() {
    return this.consolidated.length > 0;
  }

  get outputs() {
    const list =
      (this.finished && this.progress && this.progress.outputs) || [];
    return list.map((o, i) => {
      const recordLabel = o.recordName || o.recordId;
      return {
        key: o.generationId || `${o.recordId}-${i}`,
        recordUrl: recordUrl(o.recordId),
        recordLabel,
        fileUrl: o.contentDocumentId
          ? `/lightning/r/ContentDocument/${o.contentDocumentId}/view`
          : null,
        fileLabel: `Open file for ${recordLabel}`
      };
    });
  }

  get hasOutputs() {
    return this.outputs.length > 0;
  }

  get outputsSummary() {
    return `Generated files (${this.outputs.length.toLocaleString()})`;
  }

  get moreOutputs() {
    const shown = this.outputs.length;
    return this.succeeded > shown
      ? `Showing the first ${shown} of ${this.succeeded} files. See the generation log for the rest.`
      : null;
  }

  get showHeaderBack() {
    return this.canGoBack && !this.finished;
  }

  get hasFailures() {
    return Boolean(this.progress && this.progress.failures.length);
  }

  get failures() {
    if (!this.progress) {
      return [];
    }
    return this.progress.failures.map((f, i) => ({
      key: f.generationId || `${f.recordId}-${i}`,
      recordUrl: recordUrl(f.recordId),
      recordLabel: f.recordName || f.recordId,
      generationUrl: recordUrl(f.generationId),
      generationLabel: f.generationName,
      error: f.error
    }));
  }

  get moreFailures() {
    const shown = this.progress ? this.progress.failures.length : 0;
    return this.failed > shown
      ? `Showing the first ${shown} of ${this.failed} failures. See the Document Generations tab for the rest.`
      : null;
  }

  // ------------------------------------------------------------------ actions

  handleTemplateChange(event) {
    this.selectedTemplateId = event.detail.value;
  }

  handleZipChange(event) {
    this.zipChecked = event.target.checked;
  }

  handleCombinedChange(event) {
    this.combinedChecked = event.target.checked;
  }

  handleSkipChange(event) {
    this.skipChecked = event.target.checked;
  }

  async handleGenerate() {
    if (this.generateDisabled) {
      return;
    }
    this.error = null;
    const zip = this.wantsZip;
    const combinedPdf = this.wantsCombined;
    const skipUnchanged = this.skipChecked;
    this.phase = "starting";
    try {
      this.jobId = await startBatch({
        templateId: this.selectedTemplateId,
        recordIds: this.selectedIds,
        zip,
        combinedPdf,
        skipUnchanged
      });
      this.runZip = zip;
      this.runCombined = combinedPdf;
      this.runSkip = skipUnchanged;
      this.progress = null;
      this._pollErrors = 0;
      this.phase = "running";
      await this.poll();
    } catch (e) {
      this.error = reduceError(e);
      this.phase = "pick";
    }
  }

  async poll() {
    this._timer = null;
    try {
      const progress = await getBatchProgress({
        jobId: this.jobId,
        templateId: this.selectedTemplateId,
        recordIds: this.selectedIds,
        // The run is finished only once the files it asked for are saved.
        zip: this.runZip,
        combinedPdf: this.runCombined,
        // A skipped record gets no generation: the run counts it only when told it skips.
        skipUnchanged: this.runSkip
      });
      this._pollErrors = 0;
      this.error = null;
      this.progress = progress;
      if (progress.finished) {
        this.phase = "finished";
        return;
      }
    } catch (e) {
      this._pollErrors++;
      this.error = `Progress could not be loaded: ${reduceError(e)}`;
      if (this._pollErrors >= MAX_POLL_ERRORS) {
        return;
      }
    }
    this.schedulePoll();
  }

  schedulePoll() {
    this.stopPolling();
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._timer = setTimeout(() => this.poll(), POLL_MS);
  }

  stopPolling() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  handleRefresh() {
    this.stopPolling();
    this._pollErrors = 0;
    this.poll();
  }

  get canRefresh() {
    return this.phase === "running" && this._pollErrors >= MAX_POLL_ERRORS;
  }

  handleAnother() {
    this.stopPolling();
    this.jobId = null;
    this.progress = null;
    this.error = null;
    this.phase = "pick";
    this.sync();
  }

  handleBack() {
    const state = this._filterName ? { filterName: this._filterName } : {};
    this[NavigationMixin.Navigate]({
      type: "standard__objectPage",
      attributes: { objectApiName: this.objectName, actionName: "list" },
      state
    });
  }

  get canGoBack() {
    return Boolean(this.objectName);
  }

  handleViewLog() {
    this[NavigationMixin.Navigate]({
      type: "standard__objectPage",
      attributes: {
        objectApiName:
          (GENERATION_OBJECT && GENERATION_OBJECT.objectApiName) ||
          "Document_Generation__c",
        actionName: "list"
      },
      state: { filterName: LOG_LIST_VIEW }
    });
  }
}
