import { LightningElement, api } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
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
 * rendering engine). `@api refresh()` reloads; fires `open` with { id } when a
 * card is opened or a template is created or duplicated. Each card's menu can
 * also duplicate the template, activate or deactivate it, and open its record.
 */
export default class OdStudioGallery extends NavigationMixin(LightningElement) {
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
