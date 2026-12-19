import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import getImage from "@salesforce/apex/ODFileImageController.getImage";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import { reduceError, samplesInstalledToast } from "c/odUtils";

/** Page-shaped stencils shown while the list loads. */
const STENCIL_COUNT = 8;
const STENCILS = Array.from({ length: STENCIL_COUNT }, (_, i) => ({
  key: `stencil-${i}`
}));

/** Thumbnails requested at once. */
const MAX_THUMBNAIL_REQUESTS = 3;

/**
 * Thumbnails loaded on this page, by ContentVersion Id: a data URI, or null
 * when the image could not be loaded (the card keeps its placeholder). Shared
 * by every gallery on the page, so reopening the gallery requests nothing.
 */
const thumbnailCache = new Map();

/**
 * Template Studio gallery: every template as its first page in a grid, with
 * search and New template. Loads `listTemplates` and nothing else (no
 * rendering engine). `@api refresh()` reloads; `@api focus()` focuses the
 * search; fires `open` with { id } (plus `file` for a template started from a
 * Word file) when a card is opened or a new template is created. Thumbnails
 * are loaded with `ODFileImageController.getImage` only for cards in view, a
 * few at a time. The empty state can install the sample templates.
 */
export default class OdStudioGallery extends LightningElement {
  templates = [];
  loading = true;
  error;
  query = "";
  installing = false;
  installError;
  /** Thumbnails loaded by this gallery, by version Id (re-renders the cards). */
  thumbnails = {};

  stencils = STENCILS;

  observer;
  /** Card cells being watched for scrolling into view. */
  observed = new Set();
  /** Version Ids of cards in view, waiting for a request slot. */
  queue = [];
  /** Version Ids being requested. */
  requesting = new Set();

  connectedCallback() {
    this.load();
  }

  renderedCallback() {
    this.observeCards();
  }

  disconnectedCallback() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.observed.clear();
    this.queue = [];
  }

  /** Reloads the templates (after saving settings or publishing). */
  @api
  async refresh() {
    await this.load();
  }

  /** Focuses the search box (the Studio calls it when a template is closed). */
  @api
  focus() {
    const search = this.template.querySelector(".od-search");
    if (search) {
      search.focus();
    }
  }

  async load() {
    this.loading = true;
    this.error = null;
    try {
      this.templates = (await listTemplates()) || [];
    } catch (error) {
      this.templates = [];
      this.error = reduceError(error);
    } finally {
      this.loading = false;
    }
  }

  get term() {
    return this.query.trim().toLowerCase();
  }

  /**
   * Templates whose name, object or description contains the search, each
   * with its `thumbnail` once that has loaded.
   */
  get items() {
    const term = this.term;
    const matches = term
      ? this.templates.filter((t) =>
          [t.name, t.objectLabel, t.rootObject, t.description]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(term))
        )
      : this.templates;
    const loaded = this.thumbnails;
    return matches.map((t) => {
      const id = t.thumbnailVersionId;
      const thumbnail = id && (loaded[id] || thumbnailCache.get(id));
      return thumbnail ? { ...t, thumbnail } : t;
    });
  }

  /**
   * Watches the card cells that still need a thumbnail; stops watching cells
   * that are gone or whose thumbnail is settled. Without IntersectionObserver
   * the cards keep their placeholders.
   */
  observeCards() {
    if (typeof IntersectionObserver !== "function") {
      return;
    }
    for (const cell of this.observed) {
      if (!cell.isConnected || thumbnailCache.has(cell.dataset.thumbnail)) {
        this.observer.unobserve(cell);
        this.observed.delete(cell);
      }
    }
    const cells = this.template.querySelectorAll("li[data-thumbnail]");
    for (const cell of cells) {
      if (
        this.observed.has(cell) ||
        thumbnailCache.has(cell.dataset.thumbnail)
      ) {
        continue;
      }
      if (!this.observer) {
        this.observer = new IntersectionObserver((entries) =>
          this.handleIntersect(entries)
        );
      }
      this.observer.observe(cell);
      this.observed.add(cell);
    }
  }

  /** Queues the thumbnails of cards that came into view; drops those that left. */
  handleIntersect(entries) {
    for (const entry of entries) {
      const versionId = entry.target.dataset.thumbnail;
      const queued = this.queue.indexOf(versionId);
      if (entry.isIntersecting) {
        if (
          queued < 0 &&
          !this.requesting.has(versionId) &&
          !thumbnailCache.has(versionId)
        ) {
          this.queue.push(versionId);
        }
      } else if (queued >= 0) {
        this.queue.splice(queued, 1);
      }
    }
    this.requestThumbnails();
  }

  requestThumbnails() {
    while (this.requesting.size < MAX_THUMBNAIL_REQUESTS && this.queue.length) {
      this.requestThumbnail(this.queue.shift());
    }
  }

  async requestThumbnail(versionId) {
    this.requesting.add(versionId);
    let thumbnail = null;
    try {
      const image = await getImage({ fileId: versionId });
      if (image && image.base64 && /^image\//.test(image.mimeType || "")) {
        thumbnail = `data:${image.mimeType};base64,${image.base64}`;
      }
    } catch {
      // The card keeps its placeholder.
    }
    thumbnailCache.set(versionId, thumbnail);
    this.requesting.delete(versionId);
    if (thumbnail) {
      this.thumbnails = { ...this.thumbnails, [versionId]: thumbnail };
    }
    this.requestThumbnails();
  }

  get ready() {
    return !this.loading && !this.error;
  }

  get isEmpty() {
    return this.ready && this.templates.length === 0;
  }

  get noMatches() {
    return this.ready && this.templates.length > 0 && this.items.length === 0;
  }

  get hasItems() {
    return this.ready && this.items.length > 0;
  }

  get installLabel() {
    return this.installing ? "Installing samples" : "Install sample templates";
  }

  get ariaBusy() {
    return this.loading ? "true" : "false";
  }

  /** Read out politely as the search narrows the grid. */
  get resultSummary() {
    if (!this.ready || !this.templates.length) {
      return "";
    }
    const total = this.templates.length;
    const plural = (n) => `${n} template${n === 1 ? "" : "s"}`;
    if (!this.term) {
      return plural(total);
    }
    return `${this.items.length} of ${plural(total)} match`;
  }

  handleSearch(event) {
    this.query = event.target.value || "";
  }

  handleClearSearch() {
    this.query = "";
    const search = this.template.querySelector(".od-search");
    if (search) {
      search.value = "";
      search.focus();
    }
  }

  handleRetry() {
    this.load();
  }

  /** Same call and toast as Home, then the gallery shows the new templates. */
  async handleInstallSamples() {
    this.installing = true;
    this.installError = null;
    try {
      const result = await installSamples();
      this.dispatchEvent(new ShowToastEvent(samplesInstalledToast(result)));
      await this.load();
    } catch (error) {
      this.installError = reduceError(error);
    } finally {
      this.installing = false;
    }
  }

  handleOpen(event) {
    event.stopPropagation();
    this.fireOpen(event.detail.id);
  }

  async handleNew() {
    const result = await OdStudioNewTemplate.open({
      size: "small",
      label: "New template",
      description: "Create a document template"
    });
    // The dialog closes with an Id, or with { id, file } when started from a Word file.
    const id = result && typeof result === "object" ? result.id : result;
    if (id) {
      await this.load();
      this.fireOpen(
        id,
        result && typeof result === "object" ? result.file : null
      );
    }
  }

  fireOpen(id, file) {
    const detail = file ? { id, file } : { id };
    this.dispatchEvent(new CustomEvent("open", { detail }));
  }
}
