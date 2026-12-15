import { LightningElement, api } from "lwc";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import { reduceError } from "c/odUtils";

/** Page-shaped stencils shown while the list loads. */
const STENCIL_COUNT = 8;
const STENCILS = Array.from({ length: STENCIL_COUNT }, (_, i) => ({
  key: `stencil-${i}`
}));

/**
 * Template Studio gallery: every template as its first page in a grid, with
 * search and New template. Loads `listTemplates` and nothing else (no
 * rendering engine). `@api refresh()` reloads; `@api focus()` focuses the
 * search; fires `open` with { id } (plus `file` for a template started from a
 * Word file) when a card is opened or a new template is
 * created.
 */
export default class OdStudioGallery extends LightningElement {
  templates = [];
  loading = true;
  error;
  query = "";

  stencils = STENCILS;

  connectedCallback() {
    this.load();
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

  /** Templates whose name, object or description contains the search. */
  get items() {
    const term = this.term;
    if (!term) {
      return this.templates;
    }
    return this.templates.filter((t) =>
      [t.name, t.objectLabel, t.rootObject, t.description]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term))
    );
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
