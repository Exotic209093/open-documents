import { api } from "lwc";
import LightningModal from "lightning/modal";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import createTemplate from "@salesforce/apex/ODTemplateController.createTemplate";
import { reduceError } from "c/odUtils";

export const MAX_OBJECT_OPTIONS = 200;
const COMMON_OBJECTS = [
  "Account",
  "Contact",
  "Opportunity",
  "Case",
  "Quote",
  "Order",
  "Contract"
];

/**
 * "New template" dialog. Closes with the new template's Id, or undefined when cancelled.
 */
export default class OdStudioNewTemplate extends LightningModal {
  @api heading = "New template";

  objects = [];
  objectsError;
  loadingObjects = true;
  filter = "";

  name = "";
  rootObject;
  pageSize = "A4";
  orientation = "Portrait";
  saving = false;
  error;

  pageSizes = [
    { label: "A4", value: "A4" },
    { label: "Letter", value: "Letter" },
    { label: "Legal", value: "Legal" },
    { label: "A3", value: "A3" }
  ];
  orientations = [
    { label: "Portrait", value: "Portrait" },
    { label: "Landscape", value: "Landscape" }
  ];

  connectedCallback() {
    this.loadObjects();
  }

  async loadObjects() {
    this.loadingObjects = true;
    try {
      this.objects = (await listObjects()) || [];
    } catch (error) {
      this.objectsError = reduceError(error);
    } finally {
      this.loadingObjects = false;
    }
  }

  get commonObjects() {
    const available = new Map(this.objects.map((o) => [o.apiName, o]));
    return COMMON_OBJECTS.filter((name) => available.has(name)).map((name) => ({
      apiName: name,
      label: available.get(name).label,
      variant: name === this.rootObject ? "brand" : "neutral"
    }));
  }

  get objectOptions() {
    const term = this.filter.toLowerCase();
    const matches = this.objects.filter(
      (o) =>
        !term ||
        o.label.toLowerCase().includes(term) ||
        o.apiName.toLowerCase().includes(term)
    );
    const options = matches.slice(0, MAX_OBJECT_OPTIONS);
    const selected = this.objects.find((o) => o.apiName === this.rootObject);
    if (selected && !options.includes(selected)) {
      options.unshift(selected);
    }
    return options.map((o) => ({
      label: `${o.label} (${o.apiName})`,
      value: o.apiName
    }));
  }

  get objectPlaceholder() {
    return this.loadingObjects ? "Loading objects…" : "Choose an object";
  }

  get matchSummary() {
    if (!this.filter) {
      return "";
    }
    const n = this.objectOptions.length;
    return `${n} match${n === 1 ? "" : "es"}`;
  }

  handleName(event) {
    this.name = event.target.value;
  }

  handleFilter(event) {
    this.filter = event.target.value || "";
  }

  handleObject(event) {
    this.rootObject = event.detail.value;
  }

  handleCommon(event) {
    this.rootObject = event.currentTarget.dataset.name;
  }

  handlePageSize(event) {
    this.pageSize = event.detail.value;
  }

  handleOrientation(event) {
    this.orientation = event.detail.value;
  }

  async handleCreate() {
    const name = String(this.name || "").trim();
    if (!name) {
      this.error = "Give the template a name.";
      return;
    }
    if (!this.rootObject) {
      this.error = "Choose the object the template is for.";
      return;
    }
    this.saving = true;
    this.error = null;
    try {
      const id = await createTemplate({
        name,
        rootObject: this.rootObject,
        pageSize: this.pageSize,
        orientation: this.orientation
      });
      this.close(id);
    } catch (error) {
      this.error = reduceError(error);
    } finally {
      this.saving = false;
    }
  }

  handleCancel() {
    this.close();
  }
}
