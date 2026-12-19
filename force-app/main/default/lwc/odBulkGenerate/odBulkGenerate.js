import { LightningElement, api, wire } from "lwc";
import { CurrentPageReference, NavigationMixin } from "lightning/navigation";
import getTemplatesForObject from "@salesforce/apex/ODGenerateController.getTemplatesForObject";
import startBatch from "@salesforce/apex/ODGenerateController.startBatch";
import getBatchProgress from "@salesforce/apex/ODGenerateController.getBatchProgress";
import GENERATION_OBJECT from "@salesforce/schema/Document_Generation__c";
import { formatLabel, reduceError } from "c/odUtils";
import LABEL_OPEN_FILE from "@salesforce/label/c.OD_Common_OpenFile";
import LABEL_BACK_TO_LIST from "@salesforce/label/c.OD_Common_BackToList";
import LABEL_TITLE from "@salesforce/label/c.OD_Bulk_Title";
import LABEL_NO_RECORDS from "@salesforce/label/c.OD_Bulk_NoRecords";
import LABEL_SUMMARY_ONE from "@salesforce/label/c.OD_Bulk_SummaryOne";
import LABEL_SUMMARY from "@salesforce/label/c.OD_Bulk_Summary";
import LABEL_TOO_MANY from "@salesforce/label/c.OD_Bulk_TooMany";
import LABEL_LOADING_TEMPLATES from "@salesforce/label/c.OD_Bulk_LoadingTemplates";
import LABEL_TEMPLATES_ERROR from "@salesforce/label/c.OD_Bulk_TemplatesError";
import LABEL_NO_TEMPLATES from "@salesforce/label/c.OD_Bulk_NoTemplates";
import LABEL_TEMPLATE from "@salesforce/label/c.OD_Bulk_Template";
import LABEL_TEMPLATE_PLACEHOLDER from "@salesforce/label/c.OD_Bulk_TemplatePlaceholder";
import LABEL_TEMPLATE_WORD from "@salesforce/label/c.OD_Bulk_TemplateWord";
import LABEL_INTRO from "@salesforce/label/c.OD_Bulk_Intro";
import LABEL_ONE_FILE from "@salesforce/label/c.OD_Bulk_OneFile";
import LABEL_ZIP from "@salesforce/label/c.OD_Bulk_Zip";
import LABEL_COMBINED from "@salesforce/label/c.OD_Bulk_Combined";
import LABEL_ZIP_TOO_MANY from "@salesforce/label/c.OD_Bulk_ZipTooMany";
import LABEL_ZIP_TOO_MANY_WORD from "@salesforce/label/c.OD_Bulk_ZipTooManyWord";
import LABEL_WORD_NO_COMBINED from "@salesforce/label/c.OD_Bulk_WordNoCombined";
import LABEL_SKIP from "@salesforce/label/c.OD_Bulk_Skip";
import LABEL_SKIP_NOTE from "@salesforce/label/c.OD_Bulk_SkipNote";
import LABEL_GENERATE_ONE from "@salesforce/label/c.OD_Bulk_GenerateOne";
import LABEL_GENERATE from "@salesforce/label/c.OD_Bulk_Generate";
import LABEL_TEMPLATE_COLON from "@salesforce/label/c.OD_Bulk_TemplateColon";
import LABEL_SUCCEEDED from "@salesforce/label/c.OD_Bulk_Succeeded";
import LABEL_SKIPPED from "@salesforce/label/c.OD_Bulk_Skipped";
import LABEL_FAILED from "@salesforce/label/c.OD_Bulk_Failed";
import LABEL_QUEUED from "@salesforce/label/c.OD_Bulk_Queued";
import LABEL_FAILURES from "@salesforce/label/c.OD_Bulk_Failures";
import LABEL_VIEW_LOG from "@salesforce/label/c.OD_Bulk_ViewLog";
import LABEL_ANOTHER from "@salesforce/label/c.OD_Bulk_Another";
import LABEL_CHECK_AGAIN from "@salesforce/label/c.OD_Bulk_CheckAgain";
import LABEL_FINISHED_SKIPPED from "@salesforce/label/c.OD_Bulk_FinishedSkipped";
import LABEL_FINISHED_SKIPPED_FAILED from "@salesforce/label/c.OD_Bulk_FinishedSkippedFailed";
import LABEL_FINISHED_FAILED from "@salesforce/label/c.OD_Bulk_FinishedFailed";
import LABEL_FINISHED_ALL from "@salesforce/label/c.OD_Bulk_FinishedAll";
import LABEL_CHECKING_ONE from "@salesforce/label/c.OD_Bulk_CheckingOne";
import LABEL_CHECKING from "@salesforce/label/c.OD_Bulk_Checking";
import LABEL_GENERATING_ONE from "@salesforce/label/c.OD_Bulk_GeneratingOne";
import LABEL_GENERATING from "@salesforce/label/c.OD_Bulk_Generating";
import LABEL_BUILDING_ZIP from "@salesforce/label/c.OD_Bulk_BuildingZip";
import LABEL_BUILDING_COMBINED from "@salesforce/label/c.OD_Bulk_BuildingCombined";
import LABEL_BUILDING_BOTH from "@salesforce/label/c.OD_Bulk_BuildingBoth";
import LABEL_GENERATING_ZIP_ONE from "@salesforce/label/c.OD_Bulk_GeneratingZipOne";
import LABEL_GENERATING_ZIP from "@salesforce/label/c.OD_Bulk_GeneratingZip";
import LABEL_GENERATING_COMBINED_ONE from "@salesforce/label/c.OD_Bulk_GeneratingCombinedOne";
import LABEL_GENERATING_COMBINED from "@salesforce/label/c.OD_Bulk_GeneratingCombined";
import LABEL_GENERATING_BOTH_ONE from "@salesforce/label/c.OD_Bulk_GeneratingBothOne";
import LABEL_GENERATING_BOTH from "@salesforce/label/c.OD_Bulk_GeneratingBoth";
import LABEL_ZIP_ALL from "@salesforce/label/c.OD_Bulk_ZipAll";
import LABEL_ZIP_ALL_ONE from "@salesforce/label/c.OD_Bulk_ZipAllOne";
import LABEL_ZIP_ALL_COUNT from "@salesforce/label/c.OD_Bulk_ZipAllCount";
import LABEL_COMBINED_PDF from "@salesforce/label/c.OD_Bulk_CombinedPdf";
import LABEL_COMBINED_PDF_ONE from "@salesforce/label/c.OD_Bulk_CombinedPdfOne";
import LABEL_COMBINED_PDF_COUNT from "@salesforce/label/c.OD_Bulk_CombinedPdfCount";
import LABEL_DOWNLOAD_ZIP from "@salesforce/label/c.OD_Bulk_DownloadZip";
import LABEL_DOWNLOAD_COMBINED from "@salesforce/label/c.OD_Bulk_DownloadCombined";
import LABEL_OPEN_FILE_FOR from "@salesforce/label/c.OD_Bulk_OpenFileFor";
import LABEL_OUTPUTS_SUMMARY from "@salesforce/label/c.OD_Bulk_OutputsSummary";
import LABEL_MORE_OUTPUTS from "@salesforce/label/c.OD_Bulk_MoreOutputs";
import LABEL_MORE_FAILURES from "@salesforce/label/c.OD_Bulk_MoreFailures";
import LABEL_PROGRESS_ERROR from "@salesforce/label/c.OD_Bulk_ProgressError";

/** Text the template reads as {label.name}. */
const LABELS = {
  openFile: LABEL_OPEN_FILE,
  backToList: LABEL_BACK_TO_LIST,
  title: LABEL_TITLE,
  noRecords: LABEL_NO_RECORDS,
  loadingTemplates: LABEL_LOADING_TEMPLATES,
  template: LABEL_TEMPLATE,
  templatePlaceholder: LABEL_TEMPLATE_PLACEHOLDER,
  intro: LABEL_INTRO,
  oneFile: LABEL_ONE_FILE,
  zip: LABEL_ZIP,
  combined: LABEL_COMBINED,
  skip: LABEL_SKIP,
  skipNote: LABEL_SKIP_NOTE,
  templateColon: LABEL_TEMPLATE_COLON,
  succeeded: LABEL_SUCCEEDED,
  skipped: LABEL_SKIPPED,
  failed: LABEL_FAILED,
  queued: LABEL_QUEUED,
  failures: LABEL_FAILURES,
  viewLog: LABEL_VIEW_LOG,
  another: LABEL_ANOTHER,
  checkAgain: LABEL_CHECK_AGAIN
};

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

/** The label for a count: `one` for 1, else `many`; {0} is the formatted count. */
function counted(n, one, many, ...rest) {
  return formatLabel(n === 1 ? one : many, n.toLocaleString(), ...rest);
}

/**
 * Generate Documents for the records selected in a list view. Opened by the list button's
 * Visualforce page at /lightning/cmp/c__odBulkGenerate?c__objectApiName=…&c__recordIds=…
 * (see ODListViewController), or placed with objectApiName and recordIds set.
 * The run can also make one ZIP of every file and one combined PDF of all records; their
 * download links show when it has finished.
 */
export default class OdBulkGenerate extends NavigationMixin(LightningElement) {
  label = LABELS;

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
    return counted(
      this.count,
      LABEL_SUMMARY_ONE,
      LABEL_SUMMARY,
      this.objectName
    );
  }
  get templateErrorMessage() {
    return formatLabel(LABEL_TEMPLATES_ERROR, this.templateError);
  }

  get noTemplatesMessage() {
    return formatLabel(LABEL_NO_TEMPLATES, this.objectName);
  }

  get tooManyMessage() {
    return formatLabel(
      LABEL_TOO_MANY,
      this.count.toLocaleString(),
      MAX_RECORDS.toLocaleString()
    );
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
      label:
        t.outputFormat === "DOCX"
          ? formatLabel(LABEL_TEMPLATE_WORD, t.name)
          : t.name,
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
    if (!this.zipTooMany) {
      return this.wordTemplate ? LABEL_WORD_NO_COMBINED : null;
    }
    return formatLabel(
      this.wordTemplate ? LABEL_ZIP_TOO_MANY_WORD : LABEL_ZIP_TOO_MANY,
      MAX_CONSOLIDATED_RECORDS.toLocaleString(),
      this.count.toLocaleString()
    );
  }

  get generateLabel() {
    return counted(this.count, LABEL_GENERATE_ONE, LABEL_GENERATE);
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

  /** The run also makes a ZIP, a combined PDF or both. */
  get runExtras() {
    return this.runZip || this.runCombined;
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
      return formatLabel(
        this.failed ? LABEL_FINISHED_SKIPPED_FAILED : LABEL_FINISHED_SKIPPED,
        this.succeeded,
        this.skipped,
        this.failed
      );
    }
    if (this.finished) {
      return this.failed
        ? formatLabel(LABEL_FINISHED_FAILED, this.succeeded, this.failed)
        : formatLabel(LABEL_FINISHED_ALL, this.succeeded);
    }
    const total = this.progress ? this.progress.total : this.count;
    if (this.runSkip && !this.runExtras) {
      return counted(total, LABEL_CHECKING_ONE, LABEL_CHECKING);
    }
    if (!this.runExtras) {
      return counted(total, LABEL_GENERATING_ONE, LABEL_GENERATING);
    }
    const both = this.runZip && this.runCombined;
    if (this.buildingExtras) {
      if (both) {
        return LABEL_BUILDING_BOTH;
      }
      return this.runZip ? LABEL_BUILDING_ZIP : LABEL_BUILDING_COMBINED;
    }
    if (both) {
      return counted(total, LABEL_GENERATING_BOTH_ONE, LABEL_GENERATING_BOTH);
    }
    return this.runZip
      ? counted(total, LABEL_GENERATING_ZIP_ONE, LABEL_GENERATING_ZIP)
      : counted(
          total,
          LABEL_GENERATING_COMBINED_ONE,
          LABEL_GENERATING_COMBINED
        );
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
      const plain = zip ? LABEL_ZIP_ALL : LABEL_COMBINED_PDF;
      return {
        key: c.generationId || `${c.format}-${i}`,
        label:
          c.recordCount == null
            ? plain
            : counted(
                c.recordCount,
                zip ? LABEL_ZIP_ALL_ONE : LABEL_COMBINED_PDF_ONE,
                zip ? LABEL_ZIP_ALL_COUNT : LABEL_COMBINED_PDF_COUNT
              ),
        downloadUrl: c.downloadUrl || null,
        downloadLabel: zip ? LABEL_DOWNLOAD_ZIP : LABEL_DOWNLOAD_COMBINED,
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
        fileLabel: formatLabel(LABEL_OPEN_FILE_FOR, recordLabel)
      };
    });
  }

  get hasOutputs() {
    return this.outputs.length > 0;
  }

  get outputsSummary() {
    return formatLabel(
      LABEL_OUTPUTS_SUMMARY,
      this.outputs.length.toLocaleString()
    );
  }

  get moreOutputs() {
    const shown = this.outputs.length;
    return this.succeeded > shown
      ? formatLabel(LABEL_MORE_OUTPUTS, shown, this.succeeded)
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
      ? formatLabel(LABEL_MORE_FAILURES, shown, this.failed)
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
      this.error = formatLabel(LABEL_PROGRESS_ERROR, reduceError(e));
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
