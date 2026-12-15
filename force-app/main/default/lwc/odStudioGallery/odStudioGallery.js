import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import { reduceError, samplesInstalledToast } from "c/odUtils";

/** Page-shaped stencils shown while the list loads. */
const STENCIL_COUNT = 8;
const STENCILS = Array.from({ length: STENCIL_COUNT }, (_, i) => ({
  key: `stencil-${i}`
}));

/**
 * Template Studio gallery: every template as its first page in a grid, with
 * search and New template. Loads `listTemplates` and nothing else (no
 * rendering engine); the empty state can install the sample templates. `@api refresh()` reloads; fires `open` with { id } when a
 * card is opened or a new template is created.
 */
export default class OdStudioGallery extends LightningElement {
  templates = [];
  loading = true;
  error;
  query = "";
  installing = false;
  installError;

  stencils = STENCILS;

  connectedCallback() {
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
