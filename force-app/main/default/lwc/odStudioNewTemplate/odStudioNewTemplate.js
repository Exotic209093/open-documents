import { api } from "lwc";
import LightningModal from "lightning/modal";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import createTemplate from "@salesforce/apex/ODTemplateController.createTemplate";
import listSamples from "@salesforce/apex/ODSampleInstaller.listSamples";
import createFromSample from "@salesforce/apex/ODSampleInstaller.createFromSample";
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
const NAME_REQUIRED = "Give the template a name.";
const OBJECT_REQUIRED = "Choose the object the template is for.";
const SAMPLE_REQUIRED = "Choose a sample to start from.";
const BLANK = "blank";
const SAMPLE = "sample";

/**
 * "New template" dialog. Closes with the new template's Id, or undefined when cancelled.
 *
 * "Start from" chooses Blank (name, object, page size, orientation; createTemplate) or
 * A sample (name and one of the packaged samples; createFromSample makes a Draft version 1
 * with the sample's HTML, CSS and settings). Samples whose object is not in the org are
 * listed but disabled, with the reason.
 *
 * The object is chosen with one searchable combobox (SLDS combobox blueprint, ARIA 1.2
 * pattern): typing filters by label or API name, the arrow keys move through the list,
 * Enter picks the highlighted object, and Enter with the list closed creates the template.
 */
export default class OdStudioNewTemplate extends LightningModal {
  @api heading = "New template";

  startFrom = BLANK;
  startOptions = [
    { label: "Blank", value: BLANK },
    { label: "A sample", value: SAMPLE }
  ];
  samples;
  samplesError;
  loadingSamples = false;
  sampleName;
  sampleError;
  /** The Name the last chosen sample filled in, so choosing another sample can replace it. */
  filledName;

  objects = [];
  objectsError;
  loadingObjects = true;

  name = "";
  rootObject;
  query = "";
  open = false;
  activeIndex = -1;
  objectError;
  pageSize = "A4";
  orientation = "Portrait";
  saving = false;
  error;
  focused = false;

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

  renderedCallback() {
    if (!this.focused) {
      const name = this.template.querySelector(".od-name");
      if (name) {
        this.focused = true;
        name.focus();
      }
    }
    if (this.open && this.activeIndex >= 0) {
      const active = this.template.querySelector(
        `[data-index="${this.activeIndex}"]`
      );
      if (active && active.scrollIntoView) {
        active.scrollIntoView({ block: "nearest" });
      }
    }
  }

  async loadObjects() {
    this.loadingObjects = true;
    try {
      this.objects = (await listObjects()) || [];
    } catch (error) {
      this.objectsError = reduceError(error);
    } finally {
      this.loadingObjects = false;
      if (this.open) {
        this.activeIndex = this.matches.length ? 0 : -1;
      }
    }
  }

  get isSample() {
    return this.startFrom === SAMPLE;
  }

  async loadSamples() {
    this.loadingSamples = true;
    this.samplesError = undefined;
    try {
      this.samples = (await listSamples()) || [];
    } catch (error) {
      this.samplesError = reduceError(error);
    } finally {
      this.loadingSamples = false;
    }
  }

  get hasSamples() {
    return Boolean(this.samples && this.samples.length);
  }

  get selectedSample() {
    return (this.samples || []).find((s) => s.name === this.sampleName);
  }

  objectLabel(apiName) {
    const found = this.objects.find((o) => o.apiName === apiName);
    return found ? found.label : apiName;
  }

  get sampleOptions() {
    return (this.samples || []).map((s, i) => {
      const available = s.available !== false;
      const checked = s.name === this.sampleName;
      const orientation = String(s.orientation || "Portrait").toLowerCase();
      return {
        key: s.name,
        id: `od-sample-${i}`,
        detailId: `od-sample-detail-${i}`,
        name: s.name,
        description: s.description,
        meta: `${this.objectLabel(s.rootObject)}, ${s.pageSize || "A4"} ${orientation}`,
        checked,
        disabled: !available,
        reason: available
          ? undefined
          : `Not available: this org has no ${s.rootObject} object.`,
        className:
          "od-sample" +
          (checked ? " od-sample_checked" : "") +
          (available ? "" : " od-sample_disabled")
      };
    });
  }

  get sampleFieldClass() {
    return (
      "slds-form-element od-sample-field slds-m-bottom_small" +
      (this.sampleError ? " slds-has-error" : "")
    );
  }

  handleStartFrom(event) {
    this.startFrom = event.detail.value;
    this.error = null;
    if (this.isSample && !this.samples && !this.loadingSamples) {
      this.loadSamples();
    }
  }

  handleSampleChange(event) {
    const sample = (this.samples || []).find(
      (s) => s.name === event.target.value
    );
    if (!sample || sample.available === false) {
      return;
    }
    this.sampleName = sample.name;
    this.sampleError = undefined;
    const current = String(this.name || "").trim();
    if (!current || current === this.filledName) {
      this.name = sample.name;
      this.filledName = sample.name;
      const nameField = this.template.querySelector(".od-name");
      if (nameField) {
        nameField.value = sample.name;
        nameField.setCustomValidity("");
      }
    }
  }

  get selectedObject() {
    return this.objects.find((o) => o.apiName === this.rootObject);
  }

  /** The search term; the chosen object's own label counts as no search, so the full list shows. */
  get term() {
    const selected = this.selectedObject;
    if (selected && this.query === selected.label) {
      return "";
    }
    return this.query.trim().toLowerCase();
  }

  /**
   * Objects matching the term, best first: common objects, then label or API name
   * starting with the term, then the rest (each in the server's label order).
   */
  get matches() {
    const term = this.term;
    const common = new Set(COMMON_OBJECTS);
    const rank = (o) => {
      if (common.has(o.apiName)) {
        return 0;
      }
      if (!term) {
        return 2;
      }
      const label = o.label.toLowerCase();
      const apiName = o.apiName.toLowerCase();
      return label.startsWith(term) || apiName.startsWith(term) ? 1 : 2;
    };
    const found = this.objects
      .filter(
        (o) =>
          !term ||
          o.label.toLowerCase().includes(term) ||
          o.apiName.toLowerCase().includes(term)
      )
      .map((o, i) => ({ o, i, r: rank(o) }));
    found.sort((a, b) => {
      if (a.r !== b.r) {
        return a.r - b.r;
      }
      if (a.r === 0) {
        return (
          COMMON_OBJECTS.indexOf(a.o.apiName) -
          COMMON_OBJECTS.indexOf(b.o.apiName)
        );
      }
      return a.i - b.i;
    });
    return found.map((f) => f.o);
  }

  get options() {
    return this.matches.slice(0, MAX_OBJECT_OPTIONS);
  }

  get optionGroups() {
    if (!this.open) {
      return [];
    }
    const items = this.options.map((o, index) => ({
      apiName: o.apiName,
      label: o.label,
      index,
      id: `od-object-option-${index}`,
      chosen: o.apiName === this.rootObject,
      ariaSelected: index === this.activeIndex ? "true" : "false",
      className:
        "od-object-option slds-media slds-listbox__option slds-listbox__option_entity slds-listbox__option_has-meta" +
        (index === this.activeIndex ? " slds-has-focus" : "")
    }));
    if (this.term) {
      return [{ key: "matches", label: undefined, options: items }];
    }
    const common = new Set(COMMON_OBJECTS);
    const commonItems = items.filter((i) => common.has(i.apiName));
    const others = items.filter((i) => !common.has(i.apiName));
    const groups = [];
    if (commonItems.length) {
      groups.push({ key: "common", label: "Common", options: commonItems });
    }
    if (others.length) {
      groups.push({ key: "all", label: "All objects", options: others });
    }
    return groups;
  }

  get activeOptionId() {
    return this.open && this.activeIndex >= 0
      ? `od-object-option-${this.activeIndex}`
      : undefined;
  }

  get ariaExpanded() {
    return this.open ? "true" : "false";
  }

  get ariaInvalid() {
    return this.objectError ? "true" : "false";
  }

  get comboboxClass() {
    return (
      "slds-combobox slds-dropdown-trigger slds-dropdown-trigger_click" +
      (this.open ? " slds-is-open" : "")
    );
  }

  get objectFieldClass() {
    return (
      "slds-form-element slds-m-bottom_small" +
      (this.objectError ? " slds-has-error" : "")
    );
  }

  get objectPlaceholder() {
    return this.loadingObjects ? "Loading objects…" : "Search objects";
  }

  get listboxStatus() {
    if (this.loadingObjects) {
      return "Loading objects…";
    }
    return this.matches.length ? "" : "No objects match.";
  }

  /** Count message under the field; also announced politely to screen readers. */
  get matchSummary() {
    if (this.loadingObjects) {
      return "";
    }
    const total = this.matches.length;
    if (this.term) {
      if (total > MAX_OBJECT_OPTIONS) {
        return `${total} matches, showing the first ${MAX_OBJECT_OPTIONS}. Keep typing to narrow the list.`;
      }
      return `${total} match${total === 1 ? "" : "es"}`;
    }
    if (total > MAX_OBJECT_OPTIONS) {
      return `Showing ${MAX_OBJECT_OPTIONS} of ${total} objects. Type to find others.`;
    }
    return "";
  }

  handleName(event) {
    this.name = event.target.value;
    if (String(this.name || "").trim()) {
      event.target.setCustomValidity("");
    }
  }

  handleNameKeydown(event) {
    if (event.key === "Enter") {
      event.preventDefault();
      this.handleCreate();
    }
  }

  openList() {
    this.open = true;
    this.activeIndex = this.matches.length ? 0 : -1;
    const selected = this.options.findIndex(
      (o) => o.apiName === this.rootObject
    );
    if (selected >= 0 && !this.term) {
      this.activeIndex = selected;
    }
  }

  closeList() {
    this.open = false;
    this.activeIndex = -1;
  }

  handleQuery(event) {
    this.query = event.target.value || "";
    this.rootObject = undefined;
    this.open = true;
    this.activeIndex = this.options.length ? 0 : -1;
  }

  handleObjectClick() {
    if (this.open) {
      this.closeList();
    } else {
      this.openList();
    }
  }

  handleObjectBlur() {
    this.closeList();
  }

  handleObjectKeydown(event) {
    const count = this.options.length;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!this.open) {
          this.openList();
          return;
        }
        if (count) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          this.activeIndex = (this.activeIndex + step + count) % count;
        }
        return;
      }
      case "Enter":
        event.preventDefault();
        if (this.open && this.activeIndex >= 0) {
          this.choose(this.options[this.activeIndex]);
        } else {
          this.closeList();
          this.handleCreate();
        }
        return;
      case "Escape":
        if (this.open) {
          // Close the list only; keep the dialog open.
          event.preventDefault();
          event.stopPropagation();
          this.closeList();
        }
        break;
      default:
        break;
    }
  }

  handleListboxMousedown(event) {
    // Keep focus in the input so clicking an option does not blur and close the list first.
    event.preventDefault();
  }

  handleOptionClick(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.choose(this.options[index]);
  }

  choose(object) {
    if (!object) {
      return;
    }
    this.rootObject = object.apiName;
    this.query = object.label;
    this.objectError = undefined;
    const input = this.template.querySelector(".od-object");
    if (input) {
      input.value = object.label;
      input.setCustomValidity("");
    }
    this.closeList();
  }

  handlePageSize(event) {
    this.pageSize = event.detail.value;
  }

  handleOrientation(event) {
    this.orientation = event.detail.value;
  }

  /** Shows required-field errors on the fields and focuses the first one; true when valid. */
  validate(name) {
    const nameField = this.template.querySelector(".od-name");
    nameField.setCustomValidity(name ? "" : NAME_REQUIRED);
    nameField.reportValidity();

    if (this.isSample) {
      return this.validateSample(name, nameField);
    }

    this.objectError = this.rootObject ? undefined : OBJECT_REQUIRED;
    const objectInput = this.template.querySelector(".od-object");
    objectInput.setCustomValidity(this.objectError || "");

    if (!name) {
      nameField.focus();
      return false;
    }
    if (this.objectError) {
      objectInput.focus();
      return false;
    }
    return true;
  }

  validateSample(name, nameField) {
    this.sampleError = this.selectedSample ? undefined : SAMPLE_REQUIRED;
    if (!name) {
      nameField.focus();
      return false;
    }
    if (this.sampleError) {
      const first = this.template.querySelector(
        ".od-sample-input:not([disabled])"
      );
      if (first) {
        first.focus();
      }
      return false;
    }
    return true;
  }

  async handleCreate() {
    if (this.saving) {
      return;
    }
    const name = String(this.name || "").trim();
    if (!this.validate(name)) {
      return;
    }
    this.saving = true;
    this.error = null;
    try {
      const id = this.isSample
        ? await createFromSample({ sampleName: this.sampleName, name })
        : await createTemplate({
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
