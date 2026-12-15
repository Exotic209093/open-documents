import { LightningElement, api } from "lwc";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import userId from "@salesforce/user/Id";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import { reduceError } from "c/odUtils";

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

/**
 * Template Studio gallery: every template as its first page in a grid, with
 * search, object and status filters, sort and New template. Loads `listTemplates` and nothing else (no
 * rendering engine). `@api refresh()` reloads; fires `open` with { id } when a
 * card is opened or a new template is created.
 */
export default class OdStudioGallery extends LightningElement {
  templates = [];
  loading = true;
  error;
  query = "";
  objectFilter = "";
  statusFilter = "";
  sort = DEFAULT_SORT;

  stencils = STENCILS;
  statusOptions = STATUS_OPTIONS;
  sortOptions = SORT_OPTIONS;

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

  /** Reloads the templates (after saving settings or publishing). */
  @api
  async refresh() {
    await this.load();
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
   * or description contains the search, in the chosen order.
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
    return items.sort(this.sort === "name" ? byName : byEdited);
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

  handleOpen(event) {
    event.stopPropagation();
    this.fireOpen(event.detail.id);
  }

  async handleNew() {
    const id = await OdStudioNewTemplate.open({
      size: "small",
      label: "New template",
      description: "Create a document template"
    });
    if (id) {
      await this.load();
      this.fireOpen(id);
    }
  }

  fireOpen(id) {
    this.dispatchEvent(new CustomEvent("open", { detail: { id } }));
  }
}
