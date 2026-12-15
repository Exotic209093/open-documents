import { LightningElement, api } from "lwc";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import { reduceError } from "c/odUtils";

/**
 * Template list with search and "New template". Fires `select` with { id } (plus `file`
 * when a new template was started from a Word file) and `loaded` with { templates }.
 */
export default class OdStudioTemplateList extends LightningElement {
  @api selectedId;

  templates = [];
  loading = true;
  error;
  searchTerm = "";

  connectedCallback() {
    this.load();
  }

  /** Reloads the list (after saving settings or publishing). */
  @api
  async refresh() {
    await this.load();
  }

  async load() {
    this.loading = true;
    try {
      this.templates = (await listTemplates()) || [];
      this.error = null;
    } catch (error) {
      this.templates = [];
      this.error = reduceError(error);
    } finally {
      this.loading = false;
    }
    this.dispatchEvent(
      new CustomEvent("loaded", { detail: { templates: this.templates } })
    );
  }

  handleSearch(event) {
    this.searchTerm = (event.target.value || "").trim().toLowerCase();
  }

  handleSelect(event) {
    this.dispatchEvent(
      new CustomEvent("select", {
        detail: { id: event.currentTarget.dataset.id }
      })
    );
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
      const detail = result.file ? { id, file: result.file } : { id };
      this.dispatchEvent(new CustomEvent("select", { detail }));
    }
  }

  get items() {
    const term = this.searchTerm;
    return this.templates
      .filter(
        (t) =>
          !term ||
          `${t.name} ${t.rootObject} ${t.description || ""}`
            .toLowerCase()
            .includes(term)
      )
      .map((t) => ({
        ...t,
        isSelected: t.id === this.selectedId,
        itemClass: `slds-nav-vertical__item od-template${t.id === this.selectedId ? " slds-is-active" : ""}`,
        ariaCurrent: t.id === this.selectedId ? "page" : null,
        versionLabel: t.activeVersionNumber
          ? `v${t.activeVersionNumber} live`
          : "Not published",
        statusLabel: `${t.active ? "Active" : "Inactive"}${t.locked ? " · Locked" : ""}`
      }));
  }

  get isEmpty() {
    return !this.loading && !this.error && this.templates.length === 0;
  }

  get noMatches() {
    return (
      !this.loading && this.templates.length > 0 && this.items.length === 0
    );
  }
}
