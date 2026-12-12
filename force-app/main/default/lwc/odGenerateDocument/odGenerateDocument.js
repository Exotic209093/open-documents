import { LightningElement, api } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { CloseActionScreenEvent } from "lightning/actions";
import { RefreshEvent } from "lightning/refresh";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import completeUploaded from "@salesforce/apex/ODGenerateController.completeUploaded";
import fail from "@salesforce/apex/ODGenerateController.fail";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import {
  loadEngine,
  renderPdf,
  renderPngPages,
  engineInfo,
  uploadPdf,
  toBase64
} from "c/odDocify";
import {
  BASE64_LIMIT_BYTES,
  downloadUrl,
  filePreviewPageRef,
  formatBytes,
  formatMs,
  now,
  reduceError,
  rendererLabel,
  templateStudioPageRef
} from "c/odUtils";

/** Show the engine spinner only when loading takes longer than this. */
export const SLOW_ENGINE_MS = 300;
/** Give up on the engine and use the basic renderer after this long. */
export const ENGINE_TIMEOUT_MS = 20000;

const STEP_DEFS = [
  { key: "merge", label: "Merge" },
  { key: "render", label: "Render" },
  { key: "save", label: "Save" },
  { key: "total", label: "Total" }
];

const STATUS_ICONS = {
  pending: { icon: "utility:clock", variant: "", alt: "Waiting" },
  running: { icon: "utility:sync", variant: "", alt: "Running" },
  done: { icon: "utility:success", variant: "success", alt: "Done" },
  error: { icon: "utility:error", variant: "error", alt: "Failed" }
};

function freshSteps() {
  return STEP_DEFS.map((s) => ({ ...s, status: "pending", ms: null }));
}

export default class OdGenerateDocument extends NavigationMixin(
  LightningElement
) {
  /** "card" on record pages (set by the App Builder default). Blank in the quick action. */
  @api variant;
  @api objectApiName;

  templates = [];
  templatesLoaded = false;
  templatesError;
  selectedTemplateId;

  prepared;
  preparing = false;
  prepareError;
  prepareWallMs = 0;

  previewState = "idle";
  previewPages = [];
  previewPageCount;
  previewMs;
  renderNotes = [];
  previewNote;

  engineState = "loading";
  engineLoadMs;
  engineElapsedMs = 0;
  engineError;
  engineVersion;

  running = false;
  steps = freshSteps();
  result;
  renderer;
  fallbackReason;
  generateError;
  odState = "idle";
  warningsOpen = false;

  _recordId;
  _connected = false;
  _prepareSeq = 0;
  _completed = false;
  _enginePromise;
  _engineTicker;

  @api
  get recordId() {
    return this._recordId;
  }
  set recordId(value) {
    if (value === this._recordId) {
      return;
    }
    this._recordId = value;
    // Quick actions set recordId after connectedCallback.
    if (this._connected && value) {
      this.loadTemplates();
    }
  }

  connectedCallback() {
    this._connected = true;
    this.startEngine();
    if (this._recordId) {
      this.loadTemplates();
    }
  }

  disconnectedCallback() {
    this._connected = false;
    this.stopEngineTicker();
    this.releasePrepared("Closed before generating.");
  }

  // ---------- engine ----------

  startEngine() {
    const started = now();
    this.engineState = "loading";
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._engineTicker = setInterval(() => {
      this.engineElapsedMs = Math.round(now() - started);
    }, 100);
    let timeoutId;
    const timeout = new Promise((resolve, reject) => {
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      timeoutId = setTimeout(
        () =>
          reject(
            new Error(
              `it took longer than ${ENGINE_TIMEOUT_MS / 1000} seconds to load`
            )
          ),
        ENGINE_TIMEOUT_MS
      );
    });
    this._enginePromise = Promise.race([
      Promise.resolve().then(() => loadEngine()),
      timeout
    ])
      .then(() => {
        const info = (engineInfo && engineInfo()) || {};
        this.engineLoadMs = Math.round(
          info.loadMs !== undefined && info.loadMs !== null
            ? info.loadMs
            : now() - started
        );
        this.engineVersion = info.version;
        this.engineState = "ready";
      })
      .catch((error) => {
        this.engineError = reduceError(error);
        this.engineState = "failed";
      })
      .finally(() => {
        clearTimeout(timeoutId);
        this.stopEngineTicker();
      });
  }

  stopEngineTicker() {
    if (this._engineTicker) {
      clearInterval(this._engineTicker);
      this._engineTicker = null;
    }
  }

  // ---------- templates ----------

  async loadTemplates() {
    this.templatesLoaded = false;
    this.templatesError = null;
    try {
      this.templates = (await getTemplates({ recordId: this._recordId })) || [];
    } catch (error) {
      this.templates = [];
      this.templatesError = reduceError(error);
    }
    this.templatesLoaded = true;
    if (this.templates.length === 1) {
      this.selectTemplate(this.templates[0].id);
    }
  }

  handleTemplateChange(event) {
    this.selectTemplate(event.detail.value);
  }

  handleRetryPrepare() {
    const id = this.selectedTemplateId;
    this.selectedTemplateId = null;
    this.selectTemplate(id);
  }

  handleGenerateAgain() {
    this.handleRetryPrepare();
  }

  async selectTemplate(templateId) {
    if (!templateId) {
      return;
    }
    if (templateId === this.selectedTemplateId && this.prepared) {
      return;
    }
    this.releasePrepared("Another template was chosen.");
    this.resetRun();
    this.selectedTemplateId = templateId;
    this.preparing = true;
    this.prepareError = null;
    this.previewState = "idle";
    this.clearPreview();
    const seq = ++this._prepareSeq;
    const started = now();
    this.setStep("merge", "running");
    try {
      const res = await prepare({ templateId, recordId: this._recordId });
      if (seq !== this._prepareSeq || !this._connected) {
        this.failQuietly(res && res.generationId, "Superseded.");
        return;
      }
      this.prepared = res;
      this._completed = false;
      this.prepareWallMs = now() - started;
      const merge = (res && res.merge) || {};
      this.setStep(
        "merge",
        "done",
        (merge.queryMs || 0) + (merge.mergeMs || 0)
      );
      this.preparing = false;
      this.renderPreview();
    } catch (error) {
      if (seq !== this._prepareSeq) {
        return;
      }
      this.prepareError = reduceError(error);
      this.setStep("merge", "error");
      this.odState = "error";
      this.preparing = false;
    }
  }

  releasePrepared(reason) {
    if (this.prepared && !this._completed) {
      this.failQuietly(this.prepared.generationId, `Cancelled: ${reason}`);
    }
    this.prepared = null;
  }

  failQuietly(generationId, error) {
    if (!generationId) {
      return;
    }
    fail({ generationId, error }).catch(() => {
      // Best effort: the record stays Running if this fails.
    });
  }

  resetRun() {
    this.steps = freshSteps();
    this.result = null;
    this.renderer = null;
    this.fallbackReason = null;
    this.generateError = null;
    this.odState = "idle";
    this.warningsOpen = false;
    this.renderNotes = [];
  }

  // ---------- preview ----------

  get renderOptions() {
    const merge = (this.prepared && this.prepared.merge) || {};
    return {
      pageSize: merge.pageSize || "A4",
      orientation: merge.orientation || "Portrait",
      marginMm:
        merge.marginMm !== undefined && merge.marginMm !== null
          ? Number(merge.marginMm)
          : 20
    };
  }

  async renderPreview() {
    const prepared = this.prepared;
    if (!prepared) {
      return;
    }
    this.previewState = "loading";
    await this._enginePromise;
    if (prepared !== this.prepared) {
      return;
    }
    if (this.engineState !== "ready") {
      this.previewState = "unavailable";
      this.previewNote = `No preview: the in-browser engine did not load (${this.engineError}). You can still generate with the basic renderer.`;
      return;
    }
    const started = now();
    try {
      const out = await renderPngPages(
        prepared.merge.html,
        this.renderOptions,
        { maxPages: 1 }
      );
      if (prepared !== this.prepared) {
        return;
      }
      this.previewMs = Math.round(
        out && out.ms !== undefined ? out.ms : now() - started
      );
      this.previewPageCount = out && out.pageCount;
      this.addRenderNotes(out);
      this.previewPages = ((out && out.pages) || []).map((src, index) => ({
        key: `p${index}`,
        src,
        alt: `Page ${index + 1} preview`
      }));
      this.previewState = this.previewPages.length ? "ready" : "unavailable";
      if (!this.previewPages.length) {
        this.previewNote = "The engine returned no pages to preview.";
      }
    } catch (error) {
      this.previewState = "unavailable";
      this.previewNote = `No preview: ${reduceError(error)}`;
    }
  }

  clearPreview() {
    this.previewPages = [];
    this.previewPageCount = null;
    this.previewMs = null;
  }

  /** Collects engine diagnostics (CSS it ignored) and warnings (e.g. images it could not load). */
  addRenderNotes(out) {
    if (!out) {
      return;
    }
    const seen = new Set(this.renderNotes);
    const add = (text) => {
      if (text && !seen.has(text)) {
        seen.add(text);
        this.renderNotes = [...this.renderNotes, text];
      }
    };
    (out.warnings || []).forEach(add);
    (out.diagnostics || []).forEach((d) => add(`CSS: ${d}`));
  }

  // ---------- generate ----------

  async handleGenerate() {
    if (!this.prepared || this.running || this._completed) {
      return;
    }
    const prepared = this.prepared;
    const merge = prepared.merge || {};
    this.running = true;
    this.odState = "running";
    this.generateError = null;
    this.fallbackReason = null;
    this.result = null;
    this.setStep("render", "running");
    this.setStep("save", "pending");
    this.setStep("total", "running");
    const clickedAt = now();

    await this._enginePromise;

    let pdf;
    let renderMs;
    if (this.engineState === "ready") {
      const started = now();
      try {
        pdf = await renderPdf(merge.html, this.renderOptions);
        renderMs = Math.round(
          pdf && pdf.ms !== undefined ? pdf.ms : now() - started
        );
        if (!pdf || !pdf.bytes || !pdf.bytes.length) {
          throw new Error("the engine returned an empty PDF");
        }
        this.addRenderNotes(pdf);
      } catch (error) {
        this.fallbackReason = `the in-browser engine could not render this document (${reduceError(error)})`;
      }
    } else {
      this.fallbackReason = `the in-browser engine did not load (${this.engineError})`;
    }

    if (this.fallbackReason) {
      await this.generateWithNative(prepared, clickedAt);
      return;
    }

    this.renderer = "In_Browser";
    this.setStep("render", "done", renderMs);
    this.setStep("save", "running");
    const pageCount = pdf.pageCount;
    const bytes = pdf.bytes;
    // uploadPdf transfers the buffer to the bridge, so read the size first.
    const sizeBytes = bytes.length;
    const saveStarted = now();
    let uploaded = false;
    try {
      let res;
      if (sizeBytes <= BASE64_LIMIT_BYTES) {
        res = await complete({
          generationId: prepared.generationId,
          fileName: merge.fileName,
          base64Pdf: toBase64(bytes),
          renderMs,
          pageCount
        });
      } else {
        uploaded = true;
        const contentVersionId = await uploadPdf(
          bytes,
          merge.fileName,
          this._recordId
        );
        res = await completeUploaded({
          generationId: prepared.generationId,
          contentVersionId,
          renderMs,
          pageCount
        });
      }
      this.setStep("save", "done", now() - saveStarted);
      this.finish(res, {
        fileName: merge.fileName,
        sizeBytes,
        pageCount,
        uploaded,
        clickedAt
      });
    } catch (error) {
      const message = reduceError(error);
      this.setStep("save", "error");
      this.setStep("total", "error");
      this.generateError = `The PDF was rendered but could not be saved: ${message}`;
      this.failQuietly(prepared.generationId, message);
      this._completed = true;
      this.odState = "error";
      this.running = false;
    }
  }

  async generateWithNative(prepared, clickedAt) {
    this.renderer = "Native";
    this.failQuietly(
      prepared.generationId,
      `In-browser render unavailable: ${this.fallbackReason}. Retried with the basic renderer.`
    );
    this._completed = true;
    this.setStep("render", "running");
    const started = now();
    try {
      const res = await generateNative({
        templateId: this.selectedTemplateId,
        recordId: this._recordId
      });
      this.setStep("render", "done", now() - started);
      // The server renders and saves in one call.
      this.setStep("save", "done", 0);
      this.finish(res, {
        fileName: (prepared.merge || {}).fileName,
        sizeBytes: null,
        pageCount: null,
        uploaded: false,
        clickedAt
      });
    } catch (error) {
      this.setStep("render", "error");
      this.setStep("total", "error");
      this.generateError = `The document could not be generated: ${reduceError(error)}`;
      this.odState = "error";
      this.running = false;
    }
  }

  finish(res, info) {
    this._completed = true;
    this.setStep(
      "total",
      "done",
      this.prepareWallMs + (now() - info.clickedAt)
    );
    this.result = {
      fileName: info.fileName,
      sizeBytes: info.sizeBytes,
      pageCount: info.pageCount,
      uploaded: info.uploaded,
      contentDocumentId: res && res.contentDocumentId,
      contentVersionId: res && res.contentVersionId,
      generationId: res && res.generationId
    };
    this.odState = "done";
    this.running = false;
    this.dispatchEvent(new RefreshEvent());
  }

  setStep(key, status, ms) {
    const value = ms === undefined || ms === null ? null : Math.round(ms);
    this.steps = this.steps.map((s) => {
      if (s.key !== key) {
        return s;
      }
      return { ...s, status, ms: value };
    });
  }

  // ---------- result actions ----------

  handlePreviewFile() {
    if (this.result && this.result.contentDocumentId) {
      this[NavigationMixin.Navigate](
        filePreviewPageRef(this.result.contentDocumentId)
      );
    }
  }

  handleOpenStudio() {
    this[NavigationMixin.Navigate](templateStudioPageRef());
  }

  handleClose() {
    this.dispatchEvent(new CloseActionScreenEvent());
  }

  handleToggleWarnings() {
    this.warningsOpen = !this.warningsOpen;
  }

  // ---------- view getters ----------

  get isAction() {
    return this.variant !== "card";
  }

  get rootClass() {
    return this.isAction
      ? "od-root od-root_action slds-p-around_medium"
      : "od-root slds-card";
  }

  get bodyClass() {
    return this.isAction ? "" : "slds-card__body slds-card__body_inner";
  }

  get isLoadingTemplates() {
    return !this.templatesLoaded;
  }

  get hasTemplatesError() {
    return this.templatesLoaded && !!this.templatesError;
  }

  get isEmpty() {
    return (
      this.templatesLoaded && !this.templatesError && !this.templates.length
    );
  }

  get hasTemplates() {
    return this.templatesLoaded && this.templates.length > 0;
  }

  get templateOptions() {
    return this.templates.map((t) => ({ label: t.name, value: t.id }));
  }

  get selectedTemplate() {
    return this.templates.find((t) => t.id === this.selectedTemplateId);
  }

  get selectedDescription() {
    const t = this.selectedTemplate;
    return t && t.description;
  }

  get showWorkArea() {
    return !!this.selectedTemplateId;
  }

  get footerClass() {
    return this.isAction
      ? "od-footer od-footer_action slds-m-top_medium slds-p-top_small slds-text-align_right"
      : "od-footer slds-card__footer slds-text-align_right";
  }

  get previewSectionClass() {
    return this.selectedTemplateId && !this.prepareError
      ? "od-preview-area slds-m-top_small"
      : "slds-hide";
  }

  get previewContainerClass() {
    return this.previewState === "ready" ? "od-preview" : "slds-hide";
  }

  get isPreviewLoading() {
    return this.previewState === "loading" || this.preparing;
  }

  get isPreviewUnavailable() {
    return this.previewState === "unavailable";
  }

  get showEngineWait() {
    return (
      this.engineState === "loading" && this.engineElapsedMs >= SLOW_ENGINE_MS
    );
  }

  get engineWaitLabel() {
    return `Loading render engine… ${formatMs(this.engineElapsedMs)}`;
  }

  get previewLoadingLabel() {
    if (this.preparing) {
      return "Merging record data…";
    }
    return this.showEngineWait ? this.engineWaitLabel : "Rendering preview…";
  }

  get engineSummary() {
    if (this.engineState === "ready") {
      const version = /\d/.test(this.engineVersion || "")
        ? ` ${this.engineVersion}`
        : "";
      return `Engine${version} loaded in ${formatMs(this.engineLoadMs)}`;
    }
    if (this.engineState === "failed") {
      return "Engine unavailable: the basic renderer will be used";
    }
    return this.engineWaitLabel;
  }

  get previewSummary() {
    if (this.previewMs === undefined || this.previewMs === null) {
      return "First page preview";
    }
    const total = this.previewPageCount ? ` of ${this.previewPageCount}` : "";
    return `Page 1${total}, rendered in ${formatMs(this.previewMs)}`;
  }

  get canGenerate() {
    return !!this.prepared && !this.running && !this._completed;
  }

  get generateDisabled() {
    return !this.canGenerate;
  }

  get generateLabel() {
    return this.running ? "Generating…" : "Generate PDF";
  }

  get showGenerateButton() {
    return !this.result && !this.generateError;
  }

  get showTimeline() {
    return !!this.selectedTemplateId && !this.prepareError;
  }

  get timeline() {
    return this.steps.map((s) => {
      const icon = STATUS_ICONS[s.status];
      let detail = "";
      if (s.key === "merge" && this.prepared && this.prepared.merge) {
        const m = this.prepared.merge;
        detail = `query ${formatMs(m.queryMs || 0)}, merge ${formatMs(m.mergeMs || 0)}`;
      } else if (s.key === "render" && this.renderer) {
        detail = rendererLabel(this.renderer);
      } else if (s.key === "save" && this.renderer === "Native") {
        detail = "Saved by the server";
      } else if (s.key === "save" && this.result && this.result.uploaded) {
        detail = "Uploaded directly (over 3 MB)";
      }
      return {
        ...s,
        isRunning: s.status === "running",
        iconName: icon.icon,
        iconVariant: icon.variant,
        iconAlt: icon.alt,
        msLabel: s.ms === null ? "" : formatMs(s.ms),
        msAttr: s.ms === null ? null : String(s.ms),
        detail,
        itemClass: `od-step od-step_${s.status} slds-grid slds-grid_vertical-align-center slds-p-vertical_xx-small${
          s.key === "total" ? " od-step_total" : ""
        }`
      };
    });
  }

  get warnings() {
    const merge = this.prepared && this.prepared.merge;
    return [...((merge && merge.warnings) || []), ...this.renderNotes];
  }

  get hasWarnings() {
    return this.warnings.length > 0;
  }

  get warningsLabel() {
    const n = this.warnings.length;
    return `${n} warning${n === 1 ? "" : "s"}`;
  }

  get warningsIcon() {
    return this.warningsOpen ? "utility:chevrondown" : "utility:chevronright";
  }

  get warningItems() {
    return this.warnings.map((text, index) => ({ key: `w${index}`, text }));
  }

  get hasResult() {
    return !!this.result;
  }

  get resultMeta() {
    if (!this.result) {
      return "";
    }
    const parts = [];
    if (this.result.sizeBytes) {
      parts.push(formatBytes(this.result.sizeBytes));
    }
    if (this.result.pageCount) {
      parts.push(
        `${this.result.pageCount} page${this.result.pageCount === 1 ? "" : "s"}`
      );
    }
    parts.push(rendererLabel(this.renderer));
    return parts.join(" · ");
  }

  get downloadHref() {
    return this.result && this.result.contentDocumentId
      ? downloadUrl(this.result.contentDocumentId)
      : null;
  }

  get hasFile() {
    return !!(this.result && this.result.contentDocumentId);
  }

  get fallbackMessage() {
    return this.fallbackReason
      ? `Generated with the basic renderer because ${this.fallbackReason}.`
      : null;
  }

  get rendererAttr() {
    return this.renderer || null;
  }

  get pagesAttr() {
    return this.result && this.result.pageCount
      ? String(this.result.pageCount)
      : null;
  }
}
