import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import LightningConfirm from "lightning/confirm";
import listModels from "@salesforce/apex/ODDataModelController.listModels";
import duplicateModel from "@salesforce/apex/ODDataModelController.duplicateModel";
import deleteModel from "@salesforce/apex/ODDataModelController.deleteModel";
import OdDataModelUsage from "c/odDataModelUsage";
import { formatRelativeTime, reduceError } from "c/odUtils";
import { modelState, objectTile, plural, searchText } from "c/odDataModelUtils";

const ALL = "";
export const STATUS = {
  ALL: "all",
  LIVE: "live",
  DRAFT: "draft",
  UNPUBLISHED: "unpublished"
};
export const SORT = { EDITED: "edited", NAME: "name", USED: "used" };
const STATUS_FILTERS = {
  [STATUS.ALL]: () => true,
  [STATUS.LIVE]: (m) => Boolean(m.activeVersionNumber),
  [STATUS.DRAFT]: (m) => m.hasDraft === true && Boolean(m.activeVersionNumber),
  [STATUS.UNPUBLISHED]: (m) => !m.activeVersionNumber
};
const time = (v) => (v ? new Date(v).getTime() : 0);
const SORTS = {
  [SORT.EDITED]: (a, b) => time(b.lastEdited) - time(a.lastEdited),
  [SORT.NAME]: (a, b) => a.name.localeCompare(b.name),
  [SORT.USED]: (a, b) =>
    (b.templateCount || 0) - (a.templateCount || 0) ||
    a.name.localeCompare(b.name)
};

/**
 * Data Models gallery: one row per model with its object, state, node count, template usage
 * and last edit; search, object and status filters, and sort. Fires `open` ({ modelId }) and
 * `new` ({ fromTemplate }) for the tab to handle.
 */
export default class OdDataModelGallery extends LightningElement {
  /** Preselects the Object filter (the URL's c__object). */
  @api objectApiName;

  models = [];
  loading = true;
  error;
  query = "";
  objectFilter = ALL;
  statusFilter = STATUS.ALL;
  sort = SORT.EDITED;
  _now = new Date();

  connectedCallback() {
    if (this.objectApiName) {
      this.objectFilter = this.objectApiName;
    }
    this.load();
  }

  /** Reloads the list (after a change elsewhere). */
  @api
  async load() {
    this.loading = true;
    this.error = undefined;
    try {
      this.models = (await listModels({ rootObject: null })) || [];
      this._now = new Date();
    } catch (e) {
      this.error = reduceError(e);
      this.models = [];
    } finally {
      this.loading = false;
    }
  }

  get hasModels() {
    return this.models.length > 0;
  }

  get showEmpty() {
    return !this.loading && !this.error && !this.hasModels;
  }

  get showList() {
    return !this.loading && !this.error && this.hasModels;
  }

  get ariaBusy() {
    return this.loading ? "true" : "false";
  }

  get stencils() {
    return [1, 2, 3];
  }

  get objectOptions() {
    const names = [...new Set(this.models.map((m) => m.rootObject))]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    if (this.objectFilter && !names.includes(this.objectFilter)) {
      names.push(this.objectFilter);
    }
    return [
      { label: "All objects", value: ALL },
      ...names.map((n) => ({ label: n, value: n }))
    ];
  }

  get statusOptions() {
    return [
      { label: "All statuses", value: STATUS.ALL },
      { label: "Published", value: STATUS.LIVE },
      { label: "Draft changes", value: STATUS.DRAFT },
      { label: "Not published", value: STATUS.UNPUBLISHED }
    ];
  }

  get sortOptions() {
    return [
      { label: "Last edited", value: SORT.EDITED },
      { label: "Name", value: SORT.NAME },
      { label: "Most used", value: SORT.USED }
    ];
  }

  get filtersActive() {
    return (
      Boolean(this.query) ||
      this.objectFilter !== ALL ||
      this.statusFilter !== STATUS.ALL
    );
  }

  get rows() {
    const q = this.query.trim().toLowerCase();
    const keep = STATUS_FILTERS[this.statusFilter] || STATUS_FILTERS.all;
    return this.models
      .filter(
        (m) =>
          (!q || searchText(m).includes(q)) &&
          (this.objectFilter === ALL || m.rootObject === this.objectFilter) &&
          keep(m)
      )
      .sort(SORTS[this.sort] || SORTS.edited)
      .map((m) => this.row(m));
  }

  row(m) {
    const state = modelState(m);
    const tile = objectTile(m.rootObject);
    const used = m.templateCount || 0;
    const edited = formatRelativeTime(m.lastEdited, this._now);
    return {
      ...m,
      stateLabel: state.label,
      stateClass: state.live ? "od-state od-state_live" : "od-state",
      tileIcon: tile.icon,
      tileClass: tile.className,
      nodesLabel:
        m.nodeCount === null || m.nodeCount === undefined
          ? "Nodes not counted"
          : plural(m.nodeCount, "node"),
      used,
      isUsed: used > 0,
      usedLabel: `Used by ${plural(used, "template")}`,
      editedLabel:
        edited && m.lastEditedByName
          ? `Edited ${edited} by ${m.lastEditedByName}`
          : edited
            ? `Edited ${edited}`
            : "",
      menuLabel: `${m.name} actions`,
      deleteLabel: used ? "Delete (used by templates)" : "Delete"
    };
  }

  get resultSummary() {
    if (this.loading) {
      return "";
    }
    const n = this.rows.length;
    if (!this.hasModels) {
      return "No data models";
    }
    return this.filtersActive
      ? `${plural(n, "model")} of ${this.models.length}`
      : plural(n, "model");
  }

  get noMatches() {
    return this.showList && this.rows.length === 0;
  }

  handleSearch(e) {
    this.query = e.target.value || "";
  }

  handleObjectChange(e) {
    this.objectFilter = e.detail.value;
  }

  handleStatusChange(e) {
    this.statusFilter = e.detail.value;
  }

  handleSortChange(e) {
    this.sort = e.detail.value;
  }

  handleClearFilters() {
    this.query = "";
    this.objectFilter = ALL;
    this.statusFilter = STATUS.ALL;
  }

  handleNew() {
    this.dispatchEvent(
      new CustomEvent("new", { detail: { fromTemplate: false } })
    );
  }

  handleNewFromTemplate() {
    this.dispatchEvent(
      new CustomEvent("new", { detail: { fromTemplate: true } })
    );
  }

  handleOpen(e) {
    e.preventDefault();
    this.open(e.currentTarget.dataset.id);
  }

  open(modelId) {
    this.dispatchEvent(new CustomEvent("open", { detail: { modelId } }));
  }

  async handleUsage(e) {
    const m = this.models.find((x) => x.id === e.currentTarget.dataset.id);
    if (m) {
      await OdDataModelUsage.open({
        size: "small",
        label: `Templates using ${m.name}`,
        modelId: m.id,
        modelName: m.name
      });
    }
  }

  async handleMenu(e) {
    const id = e.currentTarget.dataset.id;
    const m = this.models.find((x) => x.id === id);
    if (!m) {
      return;
    }
    const action = e.detail.value;
    if (action === "open") {
      this.open(id);
    } else if (action === "duplicate") {
      await this.duplicate(m);
    } else if (action === "delete") {
      await this.remove(m);
    }
  }

  async duplicate(m) {
    try {
      await duplicateModel({ modelId: m.id, name: null });
      this.toast("success", `Copy of ${m.name} created`);
      await this.load();
    } catch (e) {
      this.toast("error", "Couldn't duplicate the model", reduceError(e));
    }
  }

  async remove(m) {
    const ok = await LightningConfirm.open({
      label: `Delete ${m.name}?`,
      message: "This deletes the model and all its versions.",
      theme: "warning"
    });
    if (!ok) {
      return;
    }
    try {
      await deleteModel({ modelId: m.id });
      this.toast("success", `${m.name} deleted`);
      await this.load();
    } catch (e) {
      this.toast("error", "Couldn't delete the model", reduceError(e));
    }
  }

  toast(variant, title, message) {
    this.dispatchEvent(
      new ShowToastEvent({ variant, title, message: message || "" })
    );
  }
}
