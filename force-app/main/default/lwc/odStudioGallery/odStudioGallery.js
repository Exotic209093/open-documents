import { LightningElement, api } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import userId from "@salesforce/user/Id";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import getImage from "@salesforce/apex/ODFileImageController.getImage";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import { reduceError, samplesInstalledToast } from "c/odUtils";

/** Page-shaped stencils shown while the list loads. */
const STENCIL_COUNT = 8;
const STENCILS = Array.from({ length: STENCIL_COUNT }, (_, i) => ({
  key: `stencil-${i}`
}));

/** Status filter: the publish state words a card shows, then Inactive. */
const STATUS_OPTIONS = [
  { label: "All", value: "" },
  { label: "Live", value: "live" },
  { label: "Draft changes", value: "draft" },
  { label: "Not published", value: "unpublished" },
  { label: "Inactive", value: "inactive" }
];

const STATUS_TESTS = {
  live: (t) => Boolean(t.activeVersionNumber),
  draft: (t) => Boolean(t.activeVersionNumber) && Boolean(t.hasDraft),
  unpublished: (t) => !t.activeVersionNumber,
  inactive: (t) => t.active === false
};

const SORT_OPTIONS = [
  { label: "Last edited", value: "edited" },
  { label: "Name", value: "name" }
];

const DEFAULT_SORT = "edited";

const byName = (a, b) =>
  String(a.name || "").localeCompare(String(b.name || ""), undefined, {
    sensitivity: "base",
    numeric: true
  });

const editedTime = (t) => {
  const time = t.lastEdited ? new Date(t.lastEdited).getTime() : NaN;
  return Number.isNaN(time) ? -Infinity : time;
};

/** Newest edit first; templates without a date last; ties by name. */
const byEdited = (a, b) => editedTime(b) - editedTime(a) || byName(a, b);

const PREFS_KEY_PREFIX = "od.studioGallery.";

/** localStorage key for the user's gallery filters and sort. */
export function galleryPrefsKey() {
  return `${PREFS_KEY_PREFIX}${userId}`;
}

function readPrefs() {
  try {
    const prefs = JSON.parse(window.localStorage.getItem(galleryPrefsKey()));
    return prefs && typeof prefs === "object" ? prefs : {};
  } catch {
    return {};
  }
}

function writePrefs(prefs) {
  try {
    window.localStorage.setItem(galleryPrefsKey(), JSON.stringify(prefs));
  } catch {
    // Storage is unavailable (private window, blocked site data): nothing to remember.
  }
}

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
 * search, object and status filters, sort and New template. Loads
 * `listTemplates` and nothing else (no rendering engine). `@api refresh()`
 * reloads; `@api focus()` focuses the search; fires `open` with { id } (plus
 * `file` for a template started from a Word file) when a card is opened or a
 * new template is created. Thumbnails are loaded with
 * `ODFileImageController.getImage` only for cards in view, a few at a time.
 * The empty state can install the sample templates.
 * Each card's menu can also duplicate the template (then fires `open`
 * with the copy), activate or deactivate it, and open its record.
 */
export default class OdStudioGallery extends NavigationMixin(LightningElement) {
  templates = [];
  loading = true;
  error;
  query = "";
  objectFilter = "";
  statusFilter = "";
  sort = DEFAULT_SORT;
  installing = false;
  installError;
  /** Thumbnails loaded by this gallery, by version Id (re-renders the cards). */
  thumbnails = {};

  stencils = STENCILS;
  statusOptions = STATUS_OPTIONS;
  sortOptions = SORT_OPTIONS;

  observer;
  /** Card cells being watched for scrolling into view. */
  observed = new Set();
  /** Version Ids of cards in view, waiting for a request slot. */
  queue = [];
  /** Version Ids being requested. */
  requesting = new Set();

  connectedCallback() {
    const prefs = readPrefs();
    if (typeof prefs.object === "string") {
      this.objectFilter = prefs.object;
    }
    if (STATUS_OPTIONS.some((o) => o.value === prefs.status)) {
      this.statusFilter = prefs.status;
    }
    if (SORT_OPTIONS.some((o) => o.value === prefs.sort)) {
      this.sort = prefs.sort;
    }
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

  /** "All objects", then each object that has a template, by label. */
  get objectOptions() {
    const labels = new Map();
    for (const t of this.templates) {
      if (t.rootObject && !labels.has(t.rootObject)) {
        labels.set(t.rootObject, t.objectLabel || t.rootObject);
      }
    }
    const objects = [...labels]
      .map(([value, label]) => ({ label, value }))
      .sort((a, b) =>
        a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
      );
    return [{ label: "All objects", value: "" }, ...objects];
  }

  /** The chosen object, or "" when no template has it (any more). */
  get objectValue() {
    const value = this.objectFilter;
    return value && this.templates.some((t) => t.rootObject === value)
      ? value
      : "";
  }

  get filtersActive() {
    return Boolean(this.objectValue || this.statusFilter);
  }

  get narrowed() {
    return Boolean(this.term) || this.filtersActive;
  }

  /**
   * Templates on the chosen object, in the chosen status, whose name, object
   * or description contains the search, in the chosen order, each with its
   * `thumbnail` once that has loaded.
   */
  get items() {
    const term = this.term;
    const object = this.objectValue;
    const status = STATUS_TESTS[this.statusFilter];
    const items = this.templates.filter(
      (t) =>
        (!object || t.rootObject === object) &&
        (!status || status(t)) &&
        (!term ||
          [t.name, t.objectLabel, t.rootObject, t.description]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(term)))
    );
    const loaded = this.thumbnails;
    return items.sort(this.sort === "name" ? byName : byEdited).map((t) => {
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
    if (!this.narrowed) {
      return plural(total);
    }
    return `${this.items.length} of ${plural(total)} match`;
  }

  get noMatchesText() {
    if (!this.term) {
      return "No templates match these filters.";
    }
    return this.filtersActive
      ? `No templates match “${this.query}” with these filters.`
      : `No templates match “${this.query}”.`;
  }

  handleSearch(event) {
    this.query = event.target.value || "";
  }

  handleObjectChange(event) {
    this.objectFilter = event.detail.value || "";
    this.savePrefs();
  }

  handleStatusChange(event) {
    this.statusFilter = event.detail.value || "";
    this.savePrefs();
  }

  handleSortChange(event) {
    this.sort = event.detail.value || DEFAULT_SORT;
    this.savePrefs();
  }

  /** Shows every object and status again; the search and sort stay. */
  handleClearFilters() {
    this.objectFilter = "";
    this.statusFilter = "";
    this.savePrefs();
    const object = this.template.querySelector(".od-filter-object");
    if (object) {
      object.focus();
    }
  }

  savePrefs() {
    writePrefs({
      object: this.objectFilter,
      status: this.statusFilter,
      sort: this.sort
    });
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

  /** Runs a card menu action: duplicate, activate, deactivate or record. */
  handleAction(event) {
    event.stopPropagation();
    const { id, action } = event.detail;
    const row = this.templates.find((t) => t.id === id);
    if (!row) {
      return;
    }
    if (action === "duplicate") {
      this.duplicate(row);
    } else if (action === "activate" || action === "deactivate") {
      this.setActive(row, action === "activate");
    } else if (action === "record") {
      this[NavigationMixin.Navigate]({
        type: "standard__recordPage",
        attributes: { recordId: id, actionName: "view" }
      });
    }
  }

  async duplicate(row) {
    const id = await OdStudioNewTemplate.open({
      size: "small",
      label: "Duplicate template",
      heading: "Duplicate template",
      description: `Copy ${row.name} to a new template`,
      source: {
        id: row.id,
        name: row.name,
        rootObject: row.rootObject,
        objectLabel: row.objectLabel
      }
    });
    if (id) {
      this.toast(
        "Template duplicated",
        `${row.name} is copied to a new inactive template.`,
        "success"
      );
      await this.load();
      this.fireOpen(id);
    }
  }

  async setActive(row, active) {
    try {
      await saveSettings({
        templateId: row.id,
        settings: { Active__c: active }
      });
      this.templates = this.templates.map((t) => {
        return t.id === row.id ? { ...t, active } : t;
      });
      this.toast(
        active ? "Template activated" : "Template deactivated",
        active
          ? `${row.name} is now active.`
          : `${row.name} is now inactive, so it can't be used to generate documents.`,
        "success"
      );
    } catch (error) {
      this.toast(
        active
          ? "Template could not be activated"
          : "Template could not be deactivated",
        reduceError(error),
        "error"
      );
    }
  }

  toast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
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
