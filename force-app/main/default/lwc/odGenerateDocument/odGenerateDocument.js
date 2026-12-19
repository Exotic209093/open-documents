import { LightningElement, api } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { CloseActionScreenEvent } from "lightning/actions";
import { RefreshEvent } from "lightning/refresh";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import getAuthoringInfo from "@salesforce/apex/ODGenerateController.getAuthoringInfo";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import completeUploaded from "@salesforce/apex/ODGenerateController.completeUploaded";
import fail from "@salesforce/apex/ODGenerateController.fail";
import start from "@salesforce/apex/ODGenerateController.start";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import generateWord from "@salesforce/apex/ODGenerateController.generateWord";
import generateInBackground from "@salesforce/apex/ODGenerateController.generateInBackground";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import preparePack from "@salesforce/apex/ODGenerateController.preparePack";
import {
  loadEngine,
  engineStarted,
  renderPdf,
  renderDocx,
  renderPngPages,
  mergePdfs,
  engineInfo,
  uploadPdf,
  toBase64
} from "c/odDocify";
import {
  BASE64_LIMIT_BYTES,
  OUTPUT_FORMATS,
  downloadUrl,
  filePreviewPageRef,
  formatBytes,
  formatMs,
  normalizeFormat,
  now,
  reduceError,
  rendererLabel,
  templateStudioPageRef,
  withExtension
} from "c/odUtils";

/** Show the engine spinner only when loading takes longer than this. */
export const SLOW_ENGINE_MS = 300;
/** Give up on the engine and use the basic renderer after this long. */
export const ENGINE_TIMEOUT_MS = 20000;
/** Text of the Draft watermark option, drawn diagonally on every page. */
export const DRAFT_WATERMARK = "DRAFT";
/** Longest the render ahead of the click waits for the browser to be idle. */
export const RENDER_AHEAD_IDLE_TIMEOUT_MS = 200;

const STEP_DEFS = [
  { key: "merge", label: "Merge" },
  { key: "engine", label: "Engine start" },
  { key: "render", label: "Render" },
  { key: "offer", label: "Prepare file" },
  { key: "save", label: "Save" },
  { key: "total", label: "Total" }
];

const STATUS_ICONS = {
  pending: { icon: "utility:clock", variant: "", alt: "Waiting" },
  running: { icon: "utility:sync", variant: "", alt: "Running" },
  done: { icon: "utility:success", variant: "success", alt: "Done" },
  error: { icon: "utility:error", variant: "error", alt: "Failed" },
  // Steps a run doesn't use (a Word template has no engine or render); left out of the timeline.
  skipped: { icon: "utility:dash", variant: "", alt: "Skipped" }
};

const MIME_TYPES = {
  PDF: "application/pdf",
  DOCX: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};

/**
 * When the user clicked: the event's timeStamp, which shares performance.now()'s clock, so the
 * time the handler waited behind other work (such as a preview render) counts too. now() when
 * there is no usable event (an automatic generation, or a browser with another clock).
 */
function clickTime(event) {
  const current = now();
  const stamp = event && event.timeStamp;
  return Number.isFinite(stamp) && stamp > 0 && stamp <= current
    ? stamp
    : current;
}

/** localStorage key prefix for the template or pack last generated, per object API name. */
export const LAST_TEMPLATE_KEY = "od.generate.lastTemplate.";

/** The template or pack Id last generated on this object, or null. Storage may be missing or blocked. */
function readLastTemplate(objectApiName) {
  if (!objectApiName) {
    return null;
  }
  try {
    return window.localStorage.getItem(LAST_TEMPLATE_KEY + objectApiName);
  } catch {
    return null;
  }
}

function rememberLastTemplate(objectApiName, templateId) {
  if (!objectApiName || !templateId) {
    return;
  }
  try {
    window.localStorage.setItem(LAST_TEMPLATE_KEY + objectApiName, templateId);
  } catch {
    // The card works without storage; it just won't remember.
  }
}

function freshSteps() {
  return STEP_DEFS.map((s) => ({ ...s, status: "pending", ms: null }));
}

/**
 * A browser-local URL for the rendered bytes, so the user can open or download the file while it
 * is saved to Salesforce. Copies the bytes (the upload bridge takes ownership of the original
 * buffer). Null where object URLs are unavailable.
 */
function localFileUrl(bytes, format) {
  try {
    if (
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      return null;
    }
    return URL.createObjectURL(
      new Blob([bytes], { type: MIME_TYPES[format] || MIME_TYPES.PDF })
    );
  } catch {
    return null;
  }
}

/** A file name without its .pdf or .docx extension. */
function withoutExtension(fileName) {
  return String(fileName || "").replace(/\.(pdf|docx)$/i, "");
}

export default class OdGenerateDocument extends NavigationMixin(
  LightningElement
) {
  /** "card" on record pages (set by the App Builder default). Blank in the quick action. "flow" in screen flows. */
  @api variant;
  @api objectApiName;
  /** Preselects a template or pack by Id and hides the picker (screen flows). Wins over templateName. */
  @api templateId;
  /** Preselects a template or pack by name, ignoring case (screen flows). */
  @api templateName;
  /** PDF or DOCX: replaces the template's output format and hides the format choice. */
  @api defaultFormat;
  /** Generate as soon as the template is ready, once. */
  @api autoGenerate = false;

  /** True while merging or generating; screen flows block Next until it is false. */
  @api
  get busy() {
    return this.running || this.preparing;
  }

  templates = [];
  packs = [];
  templatesLoaded = false;
  templatesError;
  /** Set when templateId or templateName matches nothing the record can use. */
  presetError;
  selectedTemplateId;
  /** PDF or DOCX; defaults to the template's output format. Packs are always PDF. */
  format = "PDF";
  formatOptions = OUTPUT_FORMATS.map(({ label, value }) => ({ label, value }));
  /** Draft watermark checkbox: marks the preview and the file with DRAFT on every page. */
  draftWatermark = false;
  /** Per-part render timings while a pack is generated: { index, label, status, ms, pageCount }. */
  parts = [];
  emailOpen = false;
  emailSent = false;
  /** Who the last e-mail went to, for the marker on the file row. */
  emailedTo = [];
  /** Where focus goes after the next render: "composer" or "email" (the Email button). */
  pendingFocus;
  joinMs = 0;

  /** From getAuthoringInfo, loaded only when the record has no templates. */
  authoring = null;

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

  /** idle (not started: no intent yet), loading, ready or failed. */
  engineState = "idle";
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
  /** True when the run used the file rendered before the click (renderAhead). */
  renderedAhead = false;
  odState = "idle";
  warningsOpen = false;
  /** Set when a document too large for a click was queued by generateInBackground. */
  queuedMessage = null;

  _recordId;
  _connected = false;
  _prepareSeq = 0;
  _completed = false;
  _enginePromise;
  _engineTicker;
  _autoStarted = false;
  _localUrl;
  /** now() when the rendered file was handed to the template; cleared once it is on screen. */
  _offerStarted;
  /** A remembered template shown as selected but not merged until a signal of intent. */
  _waitingTemplateId;
  /** Generate as soon as the selected template is merged (Generate clicked while it waited). */
  _generateWhenPrepared = false;
  _generateQueueable = false;
  /**
   * The output rendered ahead of the click, for one merge, format and watermark (see renderAhead):
   * { prepared, format, watermark, idle | timer (not started yet), promise, out, renderMs }.
   */
  _ahead;

  @api
  get recordId() {
    return this._recordId;
  }
  set recordId(value) {
    if (value === this._recordId) {
      return;
    }
    const changed = !!this._recordId;
    this._recordId = value;
    if (changed && !this.running) {
      // The merge, and any file rendered ahead from it, belong to the previous record.
      this.releasePrepared("The record changed.");
      this.resetRun();
      this.clearPreview();
      this.previewState = "idle";
      this.selectedTemplateId = null;
      this._completed = false;
    }
    // Quick actions set recordId after connectedCallback.
    if (this._connected && value) {
      this.loadTemplates();
    }
  }

  connectedCallback() {
    this._connected = true;
    // Opening the quick action is itself the intent to generate. On a record page the engine
    // waits for a signal of intent (see handleIntent), so pages that never generate download
    // nothing; if another component on the page already loaded it, it costs nothing to use.
    if (this.isAction || engineStarted()) {
      this.startEngine();
    }
    if (this._recordId) {
      this.loadTemplates();
    }
  }

  renderedCallback() {
    // The first render after the file was offered puts it on screen (state "saving" or "done").
    if (this._offerStarted !== undefined) {
      const ms = now() - this._offerStarted;
      this._offerStarted = undefined;
      this.setStep("offer", "done", ms);
    }
    this.focusPending();
  }

  disconnectedCallback() {
    this._connected = false;
    this.stopEngineTicker();
    this.releasePrepared("Closed before generating.");
    this.releaseLocalFile();
  }

  // ---------- engine ----------

  /**
   * A signal that the user is about to generate: pointer over or focus on Generate, the template
   * picker or the preview. Starts loading and compiling the engine so it is ready by the click.
   */
  handleIntent() {
    if (
      !this.isWordTemplate(this._waitingTemplateId || this.selectedTemplateId)
    ) {
      this.startEngine();
    }
    if (this._waitingTemplateId) {
      // The remembered template merges now; its preview renders when the merge is done.
      this.selectTemplate(this._waitingTemplateId);
      return;
    }
    // A preview waiting for intent renders now, unless a generation is using the engine: the
    // engine is single-threaded, and the click must not wait for a preview.
    if (this.previewState === "deferred" && !this.running) {
      this.renderPreview();
    }
  }

  /**
   * Intent on the template picker. It starts the engine but leaves a remembered template waiting:
   * the user may be about to choose a different one, and merging would add a generation record.
   */
  handlePickerIntent() {
    if (this._waitingTemplateId) {
      if (!this.isWordTemplate(this._waitingTemplateId)) {
        this.startEngine();
      }
      return;
    }
    this.handleIntent();
  }

  /**
   * Starts the engine once per component; later calls return the same promise. Resolves (never
   * rejects) when the engine is ready or has failed; engineState tells which.
   */
  startEngine() {
    if (this._enginePromise) {
      return this._enginePromise;
    }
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
    return this._enginePromise;
  }

  stopEngineTicker() {
    if (this._engineTicker) {
      clearInterval(this._engineTicker);
      this._engineTicker = null;
    }
  }

  // ---------- templates ----------

  async loadTemplates() {
    this._waitingTemplateId = null;
    this.templatesLoaded = false;
    this.templatesError = null;
    this.presetError = null;
    this.authoring = null;
    const recordId = this._recordId;
    // Packs are optional: a failure there must not hide the templates.
    const packsPromise = Promise.resolve()
      .then(() => getPacks({ recordId }))
      .catch(() => []);
    try {
      const [templates, packs] = await Promise.all([
        getTemplates({ recordId }),
        packsPromise
      ]);
      this.templates = templates || [];
      this.packs = packs || [];
    } catch (error) {
      this.templates = [];
      this.packs = [];
      this.templatesError = reduceError(error);
    }
    if (!this.templatesError && !this.templates.length) {
      this.authoring = await this.loadAuthoring(recordId);
    }
    this.templatesLoaded = true;
    if (this.templatesError) {
      this.reportFailure(
        `Templates could not be loaded: ${this.templatesError}`,
        null
      );
      return;
    }
    if (this.hasPreset) {
      const id = this.findPreset();
      if (id) {
        this.selectTemplate(id);
      } else {
        this.presetError = `The template "${this.templateId || this.templateName}" is not available for this record. Check that it is active, published, made for this object and that you may use it.`;
        this.reportFailure(this.presetError, null);
      }
      return;
    }
    if (this.templates.length === 1 && !this.packs.length) {
      this.selectTemplate(this.templates[0].id);
      return;
    }
    this.preselectLastTemplate();
  }

  /**
   * Preselects the template or pack last generated on this object while the record can still
   * use it. Without intent yet it only shows as selected; the merge waits for a signal of intent
   * (handleIntent or Generate), so remembering it costs no server work.
   */
  preselectLastTemplate() {
    const id = readLastTemplate(this.objectApiName);
    if (!id || ![...this.templates, ...this.packs].some((t) => t.id === id)) {
      return;
    }
    if (this._enginePromise) {
      // Intent already shown (quick action, or the engine is already loaded).
      this.selectTemplate(id);
      return;
    }
    this.format = this.formatFor(id);
    this.selectedTemplateId = id;
    this._waitingTemplateId = id;
    this.previewState = "deferred";
  }

  /** Whether the user can create templates, for the empty state. A failure offers no link. */
  async loadAuthoring(recordId) {
    try {
      return (await getAuthoringInfo({ recordId })) || null;
    } catch {
      return null;
    }
  }

  get hasPreset() {
    return !!(this.templateId || this.templateName);
  }

  /** The Id of the preset template or pack, or null when the record can't use it. */
  findPreset() {
    const all = [...this.templates, ...this.packs];
    if (this.templateId) {
      // Accept 15- and 18-character Ids.
      const wanted = String(this.templateId).slice(0, 15);
      const hit = all.find((t) => String(t.id).slice(0, 15) === wanted);
      return hit ? hit.id : null;
    }
    const name = String(this.templateName).trim().toLowerCase();
    const hit = all.find(
      (t) =>
        String(t.name || "")
          .trim()
          .toLowerCase() === name
    );
    return hit ? hit.id : null;
  }

  /** Tells a wrapper (the screen flow component) that this run failed. */
  reportFailure(message, generationId) {
    this.dispatchEvent(
      new CustomEvent("failed", {
        detail: { message, generationId: generationId || null }
      })
    );
  }

  /** The output format a template starts with: the preset format, else the template's own. Packs are PDF. */
  formatFor(templateId) {
    if (this.isPack(templateId)) {
      return "PDF";
    }
    if (this.isWordTemplate(templateId)) {
      // The card fills a Word template on the server, which makes Word files only.
      return "DOCX";
    }
    const template = this.templates.find((t) => t.id === templateId);
    return normalizeFormat(
      this.defaultFormat || (template && template.outputFormat)
    );
  }

  handleTemplateChange(event) {
    // Choosing a template is a signal of intent; an automatic choice (one template) is not.
    // A Word template is filled on the server and needs no engine.
    if (!this.isWordTemplate(event.detail.value)) {
      this.startEngine();
    }
    this.selectTemplate(event.detail.value);
  }

  handleFormatChange(event) {
    this.format = normalizeFormat(event.detail.value);
    // A file rendered ahead is in the old format. Choosing a format is itself intent.
    this.discardAhead();
    if (this.previewState === "ready") {
      this.renderAhead();
    }
  }

  /** Redraws a preview already on screen so it shows the watermark as the file will. */
  handleWatermarkChange(event) {
    this.draftWatermark = !!event.target.checked;
    // A file rendered ahead has the old watermark; the redrawn preview renders it again.
    this.discardAhead();
    if (
      this.prepared &&
      !this.prepared.word &&
      !this.running &&
      (this.previewState === "ready" || this.previewState === "unavailable")
    ) {
      this.renderPreview();
    }
  }

  /** The watermark text for renders and the basic renderer; blank when the option is off. */
  get watermark() {
    return this.draftWatermark ? DRAFT_WATERMARK : "";
  }

  isPack(id) {
    return this.packs.some((p) => p.id === id);
  }

  /** A Word template: filled and saved on the server (generateWord), with no engine or preview. */
  isWordTemplate(id) {
    return (
      !!id &&
      this.templates.some((t) => t.id === id && t.templateType === "Word")
    );
  }

  handleRetryPrepare() {
    const id = this.selectedTemplateId;
    const format = this.format;
    this.selectedTemplateId = null;
    // selectTemplate sets the template's default format synchronously; keep the user's choice.
    this.selectTemplate(id);
    this.format = format;
  }

  /**
   * preparePack returns { generationId, fileName, parts: [MergeResult] }. The first part
   * stands in as `merge` so the preview and warnings work as they do for one template.
   */
  toPackPrepared(res) {
    const parts = (res && res.parts) || [];
    if (!parts.length) {
      this.failQuietly(res && res.generationId, "The pack has no parts.");
      throw new Error("This pack has no templates the record can use.");
    }
    const warnings = [];
    parts.forEach((p) => (p.warnings || []).forEach((w) => warnings.push(w)));
    return {
      generationId: res.generationId,
      merge: { ...parts[0], warnings, fileName: res.fileName },
      pack: { fileName: res.fileName, parts }
    };
  }

  handleGenerateAgain() {
    this.handleRetryPrepare();
  }

  async selectTemplate(templateId) {
    if (!templateId) {
      return;
    }
    // Generate stays enabled while a remembered template merges, so a click on it is queued.
    this._generateQueueable = templateId === this._waitingTemplateId;
    this._waitingTemplateId = null;
    this._generateWhenPrepared = false;
    if (templateId === this.selectedTemplateId && this.prepared) {
      return;
    }
    this.releasePrepared("Another template was chosen.");
    this.resetRun();
    const pack = this.isPack(templateId);
    if (templateId !== this.selectedTemplateId) {
      this.format = this.formatFor(templateId);
    }
    this.selectedTemplateId = templateId;
    if (this.isWordTemplate(templateId)) {
      this.selectWordTemplate();
      return;
    }
    this.preparing = true;
    this.prepareError = null;
    this.previewState = "idle";
    this.clearPreview();
    const seq = ++this._prepareSeq;
    const started = now();
    this.setStep("merge", "running");
    try {
      const res = pack
        ? this.toPackPrepared(
            await preparePack({ packId: templateId, recordId: this._recordId })
          )
        : await prepare({ templateId, recordId: this._recordId });
      if (seq !== this._prepareSeq || !this._connected) {
        this.failQuietly(
          res && res.generationId,
          "Cancelled: superseded by another template."
        );
        return;
      }
      if (res && res.background) {
        this.selectBackground(res.message, now() - started);
        return;
      }
      this.prepared = res;
      this._completed = false;
      this.prepareWallMs = now() - started;
      const merges = res && res.pack ? res.pack.parts : [res && res.merge];
      this.setStep(
        "merge",
        "done",
        merges.reduce(
          (sum, m) => sum + ((m && m.queryMs) || 0) + ((m && m.mergeMs) || 0),
          0
        )
      );
      this.preparing = false;
      this.renderPreview();
      if (this.autoGenerate && !this._autoStarted) {
        this._autoStarted = true;
        this._generateWhenPrepared = true;
      }
      if (this._generateWhenPrepared) {
        this._generateWhenPrepared = false;
        this.handleGenerate();
      }
    } catch (error) {
      if (seq !== this._prepareSeq) {
        return;
      }
      this.prepareError = reduceError(error);
      this.setStep("merge", "error");
      this.odState = "error";
      this.preparing = false;
      this.reportFailure(
        `The record data could not be merged: ${this.prepareError}`,
        null
      );
    }
  }

  /**
   * A Word template has nothing to merge or render in the browser: Generate fills and saves the Word
   * file on the server in one call. No generation record is made until then.
   */
  selectWordTemplate() {
    ++this._prepareSeq;
    this.format = "DOCX";
    this.prepared = { word: true, generationId: null, merge: null };
    this._completed = false;
    this.prepareWallMs = 0;
    this.preparing = false;
    this.prepareError = null;
    this.clearPreview();
    this.previewState = "unavailable";
    this.previewNote =
      "Word templates have no preview here. Generate fills your Word file and saves it to the record.";
    ["engine", "render", "offer"].forEach((key) =>
      this.setStep(key, "skipped")
    );
    if (this.autoGenerate && !this._autoStarted) {
      this._autoStarted = true;
      this.handleGenerate();
    } else if (this._generateWhenPrepared) {
      this._generateWhenPrepared = false;
      this.handleGenerate();
    }
  }

  /**
   * The record's data is too large to merge in a click (prepare returned background): no preview,
   * and Generate runs on the server (generateInBackground), which queues the document.
   */
  selectBackground(message, ms) {
    this.prepared = { background: true, generationId: null, merge: null };
    this._completed = false;
    this.prepareWallMs = ms;
    this.preparing = false;
    this.prepareError = null;
    this.clearPreview();
    this.previewState = "unavailable";
    this.previewNote = message;
    this.setStep("merge", "done", ms);
    ["engine", "render", "offer"].forEach((key) =>
      this.setStep(key, "skipped")
    );
    if (this._generateWhenPrepared) {
      this._generateWhenPrepared = false;
      this.handleGenerate();
    }
  }

  releasePrepared(reason) {
    // While a generation runs (for example its file is saving) it finishes on its own and logs
    // its own outcome; cancelling it here would mislabel a saved file.
    if (this.prepared && !this._completed && !this.running) {
      this.failQuietly(this.prepared.generationId, `Cancelled: ${reason}`);
    }
    this.prepared = null;
    this.discardAhead();
  }

  failQuietly(generationId, error) {
    if (!generationId) {
      return;
    }
    fail({ generationId, error }).catch(() => {
      // Best effort: the record stays Prepared (before Generate) or Running (after it) if this
      // fails, and the maintenance job closes it.
    });
  }

  resetRun() {
    this.releaseLocalFile();
    this.steps = freshSteps();
    this._offerStarted = undefined;
    this.result = null;
    this.renderer = null;
    this.renderedAhead = false;
    this.fallbackReason = null;
    this.generateError = null;
    this.odState = "idle";
    this.warningsOpen = false;
    this.renderNotes = [];
    this.parts = [];
    this.emailOpen = false;
    this.emailSent = false;
    this.emailedTo = [];
    this.pendingFocus = null;
    this.queuedMessage = null;
  }

  // ---------- preview ----------

  get renderOptions() {
    return this.optionsFor(this.prepared && this.prepared.merge);
  }

  optionsFor(mergeResult) {
    const merge = mergeResult || {};
    return {
      pageSize: merge.pageSize || "A4",
      orientation: merge.orientation || "Portrait",
      marginMm:
        merge.marginMm !== undefined && merge.marginMm !== null
          ? Number(merge.marginMm)
          : 20,
      watermark: this.watermark
    };
  }

  /**
   * Options for the file itself: the page options and the document properties (the file name,
   * the person generating, the template and the document's language).
   */
  outputOptionsFor(mergeResult) {
    const merge = mergeResult || {};
    return {
      ...this.optionsFor(merge),
      title: withoutExtension(merge.fileName),
      author: merge.author,
      subject: merge.templateName,
      lang: merge.language
    };
  }

  async renderPreview() {
    const prepared = this.prepared;
    if (!prepared || prepared.word || prepared.background) {
      return;
    }
    if (!this._enginePromise) {
      // No intent yet: the preview renders once the engine starts (handleIntent).
      this.previewState = "deferred";
      return;
    }
    this.previewState = "loading";
    await this._enginePromise;
    if (prepared !== this.prepared) {
      return;
    }
    if (this.running && !this.previewPages.length) {
      // Generate was clicked while the engine loaded: the document goes first, the preview
      // follows when it is done (finish).
      this.previewState = "deferred";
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
      } else {
        this.renderAhead();
      }
    } catch (error) {
      this.previewState = "unavailable";
      this.previewNote = `No preview: ${reduceError(error)}`;
    }
  }

  // ---------- render ahead of the click ----------

  /**
   * Renders the output for the current merge, format and watermark before Generate is clicked and
   * keeps it in memory, so the click can offer the file at once. It runs only once a preview is drawn,
   * which needs a signal of intent (the engine never starts without one), and waits for the
   * browser to be idle so the preview is painted first: the engine works on the main thread.
   * Nothing is saved or logged until the click. A pack renders its parts on the click.
   */
  renderAhead() {
    const prepared = this.prepared;
    const format = this.format;
    const watermark = this.watermark;
    if (
      !prepared ||
      prepared.word ||
      prepared.pack ||
      prepared.background ||
      this.running ||
      this._completed ||
      this.engineState !== "ready"
    ) {
      return;
    }
    const kept = this._ahead;
    if (
      kept &&
      kept.prepared === prepared &&
      kept.format === format &&
      kept.watermark === watermark
    ) {
      return;
    }
    this.discardAhead();
    const ahead = { prepared, format, watermark };
    const merge = prepared.merge || {};
    const options = this.outputOptionsFor(merge);
    const run = () => {
      ahead.idle = undefined;
      ahead.timer = undefined;
      if (this._ahead !== ahead || this.running) {
        return;
      }
      const started = now();
      const render = format === "DOCX" ? renderDocx : renderPdf;
      ahead.promise = Promise.resolve()
        .then(() => render(merge.html, options))
        .then((out) => {
          if (out && out.bytes && out.bytes.length) {
            ahead.out = out;
            ahead.renderMs = Math.round(
              out.ms !== undefined ? out.ms : now() - started
            );
          }
        })
        .catch(() => {
          // Nothing is kept: the click renders again and reports the error.
        });
    };
    if (typeof window !== "undefined" && window.requestIdleCallback) {
      ahead.idle = window.requestIdleCallback(run, {
        timeout: RENDER_AHEAD_IDLE_TIMEOUT_MS
      });
    } else {
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      ahead.timer = setTimeout(run, 0);
    }
    this._ahead = ahead;
  }

  /** Drops the file rendered ahead (another template, format, watermark or record), or its pending start. */
  discardAhead() {
    const ahead = this._ahead;
    if (!ahead) {
      return;
    }
    this._ahead = null;
    if (ahead.idle !== undefined && window.cancelIdleCallback) {
      window.cancelIdleCallback(ahead.idle);
    }
    clearTimeout(ahead.timer);
  }

  /**
   * The file rendered ahead for this merge, format and watermark, as { out, renderMs }, or null when there
   * is none (the click renders). A render still running is awaited: the engine is single-threaded,
   * so a second render would only queue behind it. The kept file is handed over once.
   */
  async takeAhead(prepared, format) {
    const ahead = this._ahead;
    this.discardAhead();
    if (
      !ahead ||
      ahead.prepared !== prepared ||
      ahead.format !== format ||
      ahead.watermark !== this.watermark ||
      !ahead.promise
    ) {
      return null;
    }
    await ahead.promise;
    return ahead.out ? { out: ahead.out, renderMs: ahead.renderMs } : null;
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

  async handleGenerate(event) {
    const clickedAt = clickTime(event);
    if (!this.prepared && !this.running && !this._completed) {
      if (this._waitingTemplateId) {
        // A remembered template merges on this click.
        this.handleIntent();
      }
      if (this.preparing) {
        // Generate once the merge (started by this click or by pointer over Generate) is done.
        this._generateWhenPrepared = true;
      }
      // A remembered Word template is ready at once (nothing to merge first): generate on this click.
      if (!(this.prepared && this.prepared.word)) {
        return;
      }
    }
    if (!this.prepared || this.running || this._completed) {
      return;
    }
    const prepared = this.prepared;
    if (prepared.word) {
      await this.generateWordFile(clickedAt);
      return;
    }
    if (prepared.background) {
      await this.generateOnServer(clickedAt);
      return;
    }
    const merge = prepared.merge || {};
    this.running = true;
    this.odState = "running";
    this.generateError = null;
    this.fallbackReason = null;
    this.result = null;
    this.setStep("engine", "running");
    this.setStep("render", "running");
    this.setStep("offer", "pending");
    this.setStep("save", "pending");
    this.setStep("total", "running");
    // Not awaited: Prepared becomes Running alongside the render, so the click-to-file time is unchanged.
    start({ generationId: prepared.generationId }).catch(() => {
      // Best effort: complete or fail still finish a Prepared row.
    });

    await this.startEngine();
    this.setStep("engine", "done", now() - clickedAt);

    if (prepared.pack) {
      await this.generatePack(prepared, clickedAt);
      return;
    }

    const format = this.format;
    const isDocx = format === "DOCX";
    let out;
    let renderMs;
    const ahead = await this.takeAhead(prepared, format);
    if (ahead) {
      // Rendered before the click: the render step shows what that render took.
      out = ahead.out;
      renderMs = ahead.renderMs;
      this.renderedAhead = true;
      this.addRenderNotes(out);
    } else if (this.engineState === "ready") {
      const started = now();
      try {
        out = isDocx
          ? await renderDocx(merge.html, this.outputOptionsFor(merge))
          : await renderPdf(merge.html, this.outputOptionsFor(merge));
        renderMs = Math.round(
          out && out.ms !== undefined ? out.ms : now() - started
        );
        if (!out || !out.bytes || !out.bytes.length) {
          throw new Error(
            `the engine returned an empty ${isDocx ? "Word file" : "PDF"}`
          );
        }
        this.addRenderNotes(out);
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
    await this.save(prepared, {
      bytes: out.bytes,
      fileName: withExtension(merge.fileName, format),
      format,
      renderMs,
      pageCount: isDocx ? null : out.pageCount,
      clickedAt
    });
  }

  /**
   * Renders every part of a pack in the browser, joins them into one PDF and saves it.
   * The basic server renderer can't join parts, so a pack needs the in-browser engine.
   */
  async generatePack(prepared, clickedAt) {
    const stop = (message) => {
      this.setStep("render", "error");
      this.setStep("total", "error");
      this.generateError = message;
      this.failQuietly(prepared.generationId, message);
      this._completed = true;
      this.odState = "error";
      this.running = false;
      this.reportFailure(message, prepared.generationId);
    };
    if (this.engineState !== "ready") {
      stop(
        `Packs are generated in this browser, and the in-browser engine did not load (${this.engineError}).`
      );
      return;
    }
    const sources = prepared.pack.parts;
    this.parts = sources.map((p, index) => ({
      index,
      label: this.partLabel(p, index),
      status: "pending",
      ms: null,
      pageCount: null
    }));
    const outputs = [];
    let renderMs = 0;
    let pageCount = 0;
    for (let i = 0; i < sources.length; i++) {
      this.setPart(i, { status: "running" });
      const started = now();
      try {
        // Parts render one after another: the engine is single-threaded.
        // eslint-disable-next-line no-await-in-loop
        const out = await renderPdf(
          sources[i].html,
          this.outputOptionsFor(sources[i])
        );
        if (!out || !out.bytes || !out.bytes.length) {
          throw new Error("the engine returned an empty PDF");
        }
        const ms = Math.round(out.ms !== undefined ? out.ms : now() - started);
        renderMs += ms;
        pageCount += out.pageCount || 0;
        outputs.push(out.bytes);
        this.addRenderNotes(out);
        this.setPart(i, { status: "done", ms, pageCount: out.pageCount });
      } catch (error) {
        this.setPart(i, { status: "error" });
        stop(
          `Part ${i + 1} (${this.parts[i].label}) could not be rendered: ${reduceError(error)}`
        );
        return;
      }
    }
    let bytes;
    const joinStarted = now();
    try {
      // One bookmark per part, titled like its timeline row.
      const first = sources[0] || {};
      bytes = await mergePdfs(outputs, this, {
        titles: this.parts.map((p) => p.label),
        properties: {
          title: withoutExtension(prepared.pack.fileName),
          author: first.author,
          lang: first.language
        }
      });
      if (!bytes || !bytes.length) {
        throw new Error("the joined PDF is empty");
      }
    } catch (error) {
      stop(`The parts could not be joined into one PDF: ${reduceError(error)}`);
      return;
    }
    this.joinMs = Math.round(now() - joinStarted);
    renderMs += this.joinMs;
    this.renderer = "In_Browser";
    this.setStep("render", "done", renderMs);
    await this.save(prepared, {
      bytes,
      fileName: withExtension(prepared.pack.fileName, "PDF"),
      format: "PDF",
      renderMs,
      pageCount: pageCount || null,
      clickedAt
    });
  }

  partLabel(part, index) {
    return withoutExtension(part && part.fileName) || `Part ${index + 1}`;
  }

  setPart(index, changes) {
    this.parts = this.parts.map((p) => {
      return p.index === index ? { ...p, ...changes } : p;
    });
  }

  /**
   * Saves rendered bytes: base64 through Apex up to 3 MB, the upload bridge above that. The file
   * is offered to the user (open, download) as soon as it is rendered, while it saves.
   */
  async save(
    prepared,
    { bytes, fileName, format, renderMs, pageCount, clickedAt }
  ) {
    this.setStep("offer", "running");
    this.setStep("save", "running");
    // The offer step runs from here until the file is on screen (see renderedCallback), so it
    // also covers the synchronous work below before the first await.
    this._offerStarted = now();
    // uploadPdf transfers the buffer to the bridge, so read the size and copy the bytes first.
    const sizeBytes = bytes.length;
    this.showLocalFile(bytes, { fileName, format, sizeBytes, pageCount });
    const saveStarted = now();
    let uploaded = false;
    try {
      let res;
      if (sizeBytes <= BASE64_LIMIT_BYTES) {
        res = await complete({
          generationId: prepared.generationId,
          fileName,
          base64Pdf: toBase64(bytes),
          renderMs,
          pageCount
        });
      } else {
        uploaded = true;
        const contentVersionId = await uploadPdf(
          bytes,
          fileName,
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
        fileName,
        format,
        sizeBytes,
        pageCount,
        uploaded,
        savePath: uploaded ? "upload" : "complete",
        clickedAt
      });
    } catch (error) {
      const message = reduceError(error);
      this.setStep("save", "error");
      this.setStep("total", "error");
      const kind = format === "DOCX" ? "Word file" : "PDF";
      this.generateError = this._localUrl
        ? `The ${kind} was rendered but could not be saved to Salesforce: ${message} You can still download this copy.`
        : `The ${kind} was rendered but could not be saved: ${message}`;
      if (this.result) {
        this.result = { ...this.result, saving: false };
      }
      this.failQuietly(prepared.generationId, message);
      this._completed = true;
      this.odState = "error";
      this.running = false;
      this.reportFailure(this.generateError, prepared.generationId);
    }
  }

  /** Puts the rendered file in the user's hands (state "saving") before it is saved. */
  showLocalFile(bytes, info) {
    this.releaseLocalFile();
    const url = localFileUrl(bytes, info.format);
    if (!url) {
      return;
    }
    this._localUrl = url;
    this.result = { ...info, uploaded: false, localUrl: url, saving: true };
    this.odState = "saving";
  }

  releaseLocalFile() {
    if (this._localUrl) {
      try {
        URL.revokeObjectURL(this._localUrl);
      } catch {
        // Nothing to free.
      }
      this._localUrl = null;
    }
  }

  async generateWithNative(prepared, clickedAt) {
    this.renderer = "Native";
    const wantedDocx = this.format === "DOCX";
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
        recordId: this._recordId,
        watermark: this.watermark || null
      });
      this.setStep("render", "done", now() - started);
      // The server renders and saves in one call.
      this.setStep("offer", "done", 0);
      this.setStep("save", "done", 0);
      if (wantedDocx) {
        this.fallbackReason = `${this.fallbackReason}; the basic renderer makes PDFs only, so this is a PDF`;
      }
      this.finish(res, {
        format: "PDF",
        fileName: withExtension((prepared.merge || {}).fileName, "PDF"),
        sizeBytes: null,
        pageCount: null,
        uploaded: false,
        savePath: "native",
        clickedAt
      });
    } catch (error) {
      this.setStep("render", "error");
      this.setStep("total", "error");
      this.generateError = `The document could not be generated: ${reduceError(error)}`;
      this.odState = "error";
      this.running = false;
      this.reportFailure(this.generateError, null);
    }
  }

  /** Fills the Word template and saves the file on the server; the engine is not used. */
  async generateWordFile(clickedAt) {
    this.running = true;
    this.odState = "running";
    this.generateError = null;
    this.result = null;
    this.renderer = "Native";
    this.setStep("merge", "running");
    this.setStep("save", "pending");
    this.setStep("total", "running");
    const started = now();
    try {
      const res = await generateWord({
        templateId: this.selectedTemplateId,
        recordId: this._recordId
      });
      const ms = now() - started;
      // The server fills and saves in one call.
      this.setStep("merge", "done", ms);
      this.setStep("save", "done", 0);
      this.finish(res, {
        format: "DOCX",
        fileName: (res && res.fileName) || null,
        sizeBytes: null,
        pageCount: null,
        uploaded: false,
        savePath: "native",
        clickedAt
      });
    } catch (error) {
      this.setStep("merge", "error");
      this.setStep("total", "error");
      this.generateError = `The Word file could not be generated: ${reduceError(error)}`;
      this._completed = true;
      this.odState = "error";
      this.running = false;
      this.reportFailure(this.generateError, null);
    }
  }

  /** A document too large for a click: generated by the server, usually queued for the background. */
  async generateOnServer(clickedAt) {
    this.running = true;
    this.odState = "running";
    this.generateError = null;
    this.result = null;
    this.queuedMessage = null;
    this.renderer = "Native";
    this.setStep("save", "pending");
    this.setStep("total", "running");
    try {
      const res = await generateInBackground({
        templateId: this.selectedTemplateId,
        recordId: this._recordId,
        watermark: this.watermark || null,
        format: this.format
      });
      if (res && res.status === "Queued") {
        this._completed = true;
        rememberLastTemplate(this.objectApiName, this.selectedTemplateId);
        this.setStep("save", "skipped");
        this.setStep("total", "done", this.prepareWallMs);
        this.queuedMessage = res.message;
        this.odState = "queued";
        this.running = false;
        this.dispatchEvent(new RefreshEvent());
        return;
      }
      this.setStep("save", "done", 0);
      // The saved file's name shows its real format: the native renderer saves a PDF when Word
      // output was asked for from an HTML template.
      const fileName = (res && res.fileName) || null;
      this.finish(res, {
        format: fileName
          ? /\.docx$/i.test(fileName)
            ? "DOCX"
            : "PDF"
          : this.format,
        fileName,
        sizeBytes: null,
        pageCount: null,
        uploaded: false,
        savePath: "native",
        clickedAt
      });
    } catch (error) {
      this.setStep("total", "error");
      this.generateError = `The document could not be generated: ${reduceError(error)}`;
      this._completed = true;
      this.odState = "error";
      this.running = false;
      this.reportFailure(this.generateError, null);
    }
  }

  finish(res, info) {
    this._completed = true;
    rememberLastTemplate(this.objectApiName, this.selectedTemplateId);
    this.setStep(
      "total",
      "done",
      this.prepareWallMs + (now() - info.clickedAt)
    );
    this.result = {
      fileName: info.fileName,
      format: info.format || "PDF",
      sizeBytes: info.sizeBytes,
      pageCount: info.pageCount,
      uploaded: info.uploaded,
      savePath: info.savePath,
      contentDocumentId: res && res.contentDocumentId,
      contentVersionId: res && res.contentVersionId,
      generationId: res && res.generationId
    };
    this.odState = "done";
    this.running = false;
    this.dispatchEvent(new RefreshEvent());
    this.refreshRecent();
    this.dispatchEvent(
      new CustomEvent("generated", {
        detail: {
          generationId: this.result.generationId || null,
          contentDocumentId: this.result.contentDocumentId || null,
          contentVersionId: this.result.contentVersionId || null,
          renderer: this.renderer,
          format: this.result.format
        }
      })
    );
    // Generated without a preview (clicked with no earlier intent): show it now the engine is free.
    if (
      this.previewState === "deferred" &&
      !this.isWordTemplate(this.selectedTemplateId)
    ) {
      this.renderPreview();
    }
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
    this[NavigationMixin.Navigate](
      templateStudioPageRef(null, {
        newTemplate: true,
        objectApiName: this.emptyObjectApiName
      })
    );
  }

  handleClose() {
    this.dispatchEvent(new CloseActionScreenEvent());
  }

  handleToggleWarnings() {
    this.warningsOpen = !this.warningsOpen;
  }

  // The composer takes the place of the preview and status area, so the card stays about the
  // same height. Focus moves into it on open and back to the Email button when it closes.
  handleOpenEmail() {
    this.emailOpen = true;
    this.pendingFocus = "composer";
  }

  handleEmailCancel() {
    this.closeEmail();
  }

  handleEmailSent(event) {
    const detail = (event && event.detail) || {};
    this.emailSent = true;
    this.emailedTo = [...(detail.to || []), ...(detail.cc || [])];
    this.closeEmail();
    this.refreshRecent();
    this.dispatchEvent(
      new ShowToastEvent({
        title: "Email sent",
        message: this.emailSentLabel,
        variant: "success"
      })
    );
  }

  closeEmail() {
    this.emailOpen = false;
    this.pendingFocus = "email";
  }

  /** Moves focus to the composer or the Email button once it has rendered (renderedCallback). */
  focusPending() {
    if (!this.pendingFocus) {
      return;
    }
    const selector =
      this.pendingFocus === "composer"
        ? "c-od-email-composer"
        : "lightning-button.od-email";
    const target = this.template.querySelector(selector);
    if (target) {
      this.pendingFocus = null;
      target.focus();
    }
  }

  // ---------- view getters ----------

  get isFlow() {
    return this.variant === "flow";
  }

  get isAction() {
    return this.variant !== "card" && !this.isFlow;
  }

  /** The screen flow shows its own header, so the flow layout has none. */
  get showHeader() {
    return !this.isFlow;
  }

  get rootClass() {
    if (this.isFlow) {
      return "od-root od-root_flow";
    }
    return this.isAction
      ? "od-root od-root_action slds-p-around_medium"
      : "od-root slds-card";
  }

  get bodyClass() {
    return this.isAction || this.isFlow
      ? ""
      : "slds-card__body slds-card__body_inner";
  }

  get isLoadingTemplates() {
    return !this.templatesLoaded;
  }

  get hasTemplatesError() {
    return this.templatesLoaded && !!this.templatesError;
  }

  get isEmpty() {
    return (
      this.templatesLoaded &&
      !this.templatesError &&
      !this.presetError &&
      !this.templates.length
    );
  }

  /** Only users who can create templates are offered Template Studio. */
  get canCreateTemplates() {
    return !!(this.authoring && this.authoring.canCreateTemplates);
  }

  get emptyObjectApiName() {
    return (
      (this.authoring && this.authoring.objectApiName) || this.objectApiName
    );
  }

  get emptyObjectLabel() {
    return (
      (this.authoring && this.authoring.objectLabel) ||
      this.emptyObjectApiName ||
      "this object"
    );
  }

  get createTemplateLabel() {
    return `Create a template for ${this.emptyObjectLabel}`;
  }

  get askAdminMessage() {
    return `Ask your Open Documents admin to publish a template for ${this.emptyObjectLabel}.`;
  }

  /** A preset template (screen flows) replaces the picker. */
  get showPicker() {
    return !this.hasPreset;
  }

  get presetLabel() {
    const t = this.selectedTemplate;
    if (!t) {
      return "";
    }
    return this.isPack(t.id) ? `Pack: ${t.name}` : t.name;
  }

  get hasTemplates() {
    return this.templatesLoaded && this.templates.length > 0;
  }

  /** Templates first, then packs, labelled so they read as their own group. */
  get templateOptions() {
    return [
      ...this.templates.map((t) => ({ label: t.name, value: t.id })),
      ...this.packs.map((p) => ({ label: `Pack: ${p.name}`, value: p.id }))
    ];
  }

  get pickerLabel() {
    return this.packs.length ? "Template or pack" : "Template";
  }

  get pickerPlaceholder() {
    return this.packs.length
      ? "Choose a template or pack"
      : "Choose a template";
  }

  get selectedTemplate() {
    return (
      this.templates.find((t) => t.id === this.selectedTemplateId) ||
      this.packs.find((p) => p.id === this.selectedTemplateId)
    );
  }

  get isPackSelected() {
    return !!this.selectedTemplateId && this.isPack(this.selectedTemplateId);
  }

  get showFormatPicker() {
    return (
      !!this.selectedTemplateId &&
      !this.isPackSelected &&
      !this.isWordTemplate(this.selectedTemplateId) &&
      !this.defaultFormat &&
      !this.prepareError &&
      !this.result
    );
  }

  get formatDisabled() {
    return this.running;
  }

  /** Templates and packs rendered from HTML; a Word template is filled on the server without one. */
  get showWatermarkOption() {
    return (
      !!this.selectedTemplateId &&
      !this.isWordTemplate(this.selectedTemplateId) &&
      !this.prepareError &&
      !this.result
    );
  }

  get watermarkAttr() {
    return this.watermark || "none";
  }

  get formatAttr() {
    return this.isPackSelected ? "PDF" : this.format;
  }

  get selectedDescription() {
    const t = this.selectedTemplate;
    return t && t.description;
  }

  get showWorkArea() {
    return !!this.selectedTemplateId;
  }

  get footerClass() {
    if (this.isFlow) {
      return "od-footer slds-m-top_small slds-text-align_right";
    }
    return this.isAction
      ? "od-footer od-footer_action slds-m-top_medium slds-p-top_small slds-text-align_right"
      : "od-footer slds-card__footer slds-text-align_right";
  }

  /** The record page card lists the latest generations under Generate; the quick action and flows don't. */
  get showRecent() {
    return this.variant === "card" && !!this._recordId;
  }

  /** Hidden, not removed, while the e-mail composer is open, so the list keeps its data. */
  get recentClass() {
    return this.emailOpen ? "od-recent-wrap slds-hide" : "od-recent-wrap";
  }

  /** Reloads the recent documents list after a run or an email (the page RefreshEvent does too). */
  refreshRecent() {
    const recent = this.template.querySelector("c-od-recent-documents");
    if (recent && typeof recent.refresh === "function") {
      recent.refresh();
    }
  }

  /** Preview, status, details and notes; hidden while the e-mail composer takes their place. */
  get workAreaClass() {
    return this.emailOpen ? "od-work-area slds-hide" : "od-work-area";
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

  get isPreviewDeferred() {
    return this.previewState === "deferred" && !this.preparing;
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
    return this.showEngineWait
      ? "Loading render engine…"
      : "Rendering preview…";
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
    if (this.engineState === "idle") {
      return "Engine loads when you are ready to generate";
    }
    return this.engineWaitLabel;
  }

  get previewSummary() {
    if (this.previewMs === undefined || this.previewMs === null) {
      return "First page preview";
    }
    const total = this.previewPageCount ? ` of ${this.previewPageCount}` : "";
    const part = this.isPackSelected ? "Part 1, page" : "Page";
    return `${part} 1${total}`;
  }

  /** The preview's render time, shown under Details. */
  get previewTiming() {
    return this.previewMs === undefined || this.previewMs === null
      ? ""
      : `Preview rendered in ${formatMs(this.previewMs)}`;
  }

  /**
   * The one status line users see: preparing, Ready, Generating, Saving to Files, Saved to Files
   * or Failed (the reason follows in an alert). Timings stay under Details.
   */
  get status() {
    if (this.odState === "error" || this.generateError) {
      return { label: "Failed", icon: "utility:error", variant: "error" };
    }
    if (this.odState === "done") {
      return {
        label: "Saved to Files",
        icon: "utility:success",
        variant: "success"
      };
    }
    if (this.odState === "queued") {
      return { label: "Queued", icon: "utility:clock" };
    }
    if (this.odState === "saving") {
      return { label: "Saving to Files…" };
    }
    if (this.running) {
      return { label: "Generating…" };
    }
    if (this.preparing) {
      return { label: "Preparing…" };
    }
    if (this.canGenerate && !this._waitingTemplateId) {
      return { label: "Ready" };
    }
    return { label: "" };
  }

  get statusLabel() {
    return this.status.label;
  }

  get statusIcon() {
    return this.status.icon || null;
  }

  get statusIconVariant() {
    return this.status.variant || "";
  }

  get canGenerate() {
    // A remembered template waiting for intent, or merging after it, accepts the click too.
    const ready =
      this.prepared ||
      this._waitingTemplateId ||
      (this.preparing && this._generateQueueable);
    return !!ready && !this.running && !this._completed;
  }

  get generateDisabled() {
    return !this.canGenerate;
  }

  get generateLabel() {
    if (this.running) {
      return "Generating…";
    }
    if (this.isPackSelected) {
      return "Generate pack";
    }
    if (this.prepared && this.prepared.background) {
      return "Generate in background";
    }
    return this.format === "DOCX" ? "Generate Word file" : "Generate PDF";
  }

  get showGenerateButton() {
    return !this.result && !this.generateError && !this.queuedMessage;
  }

  get showTimeline() {
    return !!this.selectedTemplateId && !this.prepareError;
  }

  get timeline() {
    return this.steps
      .filter((s) => s.status !== "skipped")
      .map((s) => {
        const icon = STATUS_ICONS[s.status];
        let detail = "";
        if (s.key === "merge" && this.prepared && this.prepared.merge) {
          const merges = this.prepared.pack
            ? this.prepared.pack.parts
            : [this.prepared.merge];
          const sum = (key) => merges.reduce((n, m) => n + (m[key] || 0), 0);
          const prefix = this.prepared.pack ? `${merges.length} parts: ` : "";
          detail = `${prefix}query ${formatMs(sum("queryMs"))}, merge ${formatMs(sum("mergeMs"))}`;
        } else if (s.key === "render" && this.renderer) {
          detail = rendererLabel(this.renderer);
          if (this.renderedAhead && s.status === "done") {
            detail += " · ready before the click";
          }
          if (this.prepared && this.prepared.pack && s.status === "done") {
            detail += ` · joined in ${formatMs(this.joinMs)}`;
          }
        } else if (s.key === "save" && this.isSaving) {
          detail = "Your file is ready; saving it to Salesforce Files";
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

  /** Per-part rows under the timeline while a pack renders. */
  get partRows() {
    return this.parts.map((p) => {
      const icon = STATUS_ICONS[p.status];
      const pages = p.pageCount
        ? ` · ${p.pageCount} page${p.pageCount === 1 ? "" : "s"}`
        : "";
      return {
        ...p,
        key: `part${p.index}`,
        number: p.index + 1,
        iconName: icon.icon,
        iconVariant: icon.variant,
        iconAlt: icon.alt,
        msLabel: p.ms === null ? "" : formatMs(p.ms),
        msAttr: p.ms === null ? null : String(p.ms),
        detail: `Part ${p.index + 1}${pages}`,
        itemClass: `od-part od-step_${p.status} slds-grid slds-grid_vertical-align-center slds-p-vertical_xxx-small`
      };
    });
  }

  get hasParts() {
    return this.parts.length > 0;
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

  /** Rendered and offered from the browser, not (yet) a Salesforce File. */
  get hasLocalFile() {
    return !this.hasFile && !!(this.result && this.result.localUrl);
  }

  get isSaving() {
    return !!(this.result && this.result.saving);
  }

  get canOpenLocal() {
    return this.hasLocalFile && this.result.format !== "DOCX";
  }

  get resultIcon() {
    return this.result && this.result.format === "DOCX"
      ? "doctype:word"
      : "doctype:pdf";
  }

  get resultIconAlt() {
    return this.result && this.result.format === "DOCX" ? "Word file" : "PDF";
  }

  get canEmail() {
    return this.hasFile && !!this.result.generationId && !this.emailOpen;
  }

  get showFileActions() {
    return this.hasFile && !this.emailOpen;
  }

  get emailSentLabel() {
    if (!this.emailSent) {
      return "";
    }
    return this.emailedTo.length
      ? `Emailed to ${this.emailedTo.join(", ")}`
      : "Emailed";
  }

  get emailButtonLabel() {
    return this.emailSent ? "Email again" : "Email";
  }

  get emailAttr() {
    if (this.emailSent) {
      return "sent";
    }
    return this.emailOpen ? "open" : null;
  }

  get fallbackMessage() {
    return this.fallbackReason
      ? `Generated with the basic renderer because ${this.fallbackReason}.`
      : null;
  }

  get rendererAttr() {
    return this.renderer || null;
  }

  get renderedAheadAttr() {
    return this.renderedAhead ? "true" : null;
  }

  get engineMsAttr() {
    return this.engineState === "ready" &&
      this.engineLoadMs !== undefined &&
      this.engineLoadMs !== null
      ? String(this.engineLoadMs)
      : null;
  }

  get pagesAttr() {
    return this.result && this.result.pageCount
      ? String(this.result.pageCount)
      : null;
  }

  get bytesAttr() {
    return this.result && this.result.sizeBytes
      ? String(this.result.sizeBytes)
      : null;
  }

  get savePathAttr() {
    return (this.result && this.result.savePath) || null;
  }

  get contentVersionAttr() {
    return (this.result && this.result.contentVersionId) || null;
  }
}
