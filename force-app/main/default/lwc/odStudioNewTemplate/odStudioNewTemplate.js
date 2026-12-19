import { api } from "lwc";
import LightningModal from "lightning/modal";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import createTemplate from "@salesforce/apex/ODTemplateController.createTemplate";
import createWordTemplate from "@salesforce/apex/ODTemplateController.createWordTemplate";
import duplicateTemplate from "@salesforce/apex/ODTemplateController.duplicateTemplate";
import { BASE64_LIMIT_BYTES, formatBytes, reduceError } from "c/odUtils";
import { RECOGNISED_STYLES, docxFileError } from "c/odStudioWordImport";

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
const FILE_REQUIRED = "Choose a Word document (.docx).";
const MAX_NAME_LENGTH = 80;
/** BASE64_LIMIT_BYTES in words. */
const WORD_TEMPLATE_LIMIT = "3 MB";
/** The two kinds of template, each with its one line (issue #162). */
export const TEMPLATE_KINDS = [
  {
    value: "word",
    label: "Word template",
    description:
      "Design it in Word. Type tags like {{Account.Name}} where the values go. Get a Word file back."
  },
  {
    value: "html",
    label: "HTML template",
    description:
      "Design it here. Best for precise layouts, automation and templates written by agents."
  }
];

/**
 * Why `file` can't be a Word template, or "" when it can: a .docx of at most 3 MB, the size
 * ODTemplateController.saveSourceDocx accepts.
 */
export function wordTemplateFileError(file) {
  if (!/\.docx$/i.test((file && file.name) || "")) {
    return "Choose a Word document (.docx). Older .doc files need to be saved as .docx first.";
  }
  if (file.size > BASE64_LIMIT_BYTES) {
    return `${file.name} is ${formatBytes(file.size)}. A Word template can be up to ${WORD_TEMPLATE_LIMIT}.`;
  }
  return "";
}

/** The file's contents as base64, without the data: URL prefix. */
export function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () =>
      reject(reader.error || new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(file);
  });
}

/** Template name suggested by a Word file's name: without the extension, at most 80 characters. */
export function nameFromFileName(fileName) {
  return String(fileName || "")
    .replace(/\.docx$/i, "")
    .replace(/[_\s]+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
}

/**
 * "New template" dialog. Closes with the new template's Id, or undefined when cancelled.
 * The author first chooses a Word template or an HTML template. A Word template takes the
 * object and a .docx, and Create calls createWordTemplate, which saves the file on the draft
 * (a refused file shows the server's reason and nothing is created). An HTML template starts
 * blank, or from a Word file: then the dialog closes with `{ id, file }` so Template Studio
 * can open the template and pass the file to odStudioWordImport.importFile (docs/contracts.md).
 *
 * The object is chosen with one searchable combobox (SLDS combobox blueprint, ARIA 1.2
 * pattern): typing filters by label or API name, the arrow keys move through the list,
 * Enter picks the highlighted object, and Enter with the list closed creates the template.
 * `objectApiName` preselects the object once the list has loaded, if the user can choose it.
 *
 * With `source` ({ id, name, rootObject, objectLabel }) it duplicates that template instead:
 * Name starts as "Copy of <name>", the object is fixed and shown read-only, and Create calls
 * duplicateTemplate and closes with the copy's Id.
 */
export default class OdStudioNewTemplate extends LightningModal {
  @api heading = "New template";
  @api objectApiName;
  @api source;

  objects = [];
  objectsError;
  loadingObjects = true;

  kind = "html";
  startFrom = "blank";
  file;
  fileError = "";
  /** The name last filled in from a file, so choosing another file replaces it but not a typed one. */
  prefilledName = "";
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

  recognisedStyles = RECOGNISED_STYLES;
  startOptions = [
    { label: "Blank", value: "blank" },
    { label: "A Word file", value: "word" }
  ];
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
    if (this.isDuplicate) {
      this.name = `Copy of ${this.source.name || ""}`
        .slice(0, MAX_NAME_LENGTH)
        .trim();
      this.loadingObjects = false;
      return;
    }
    this.loadObjects();
  }

  get isDuplicate() {
    return !!(this.source && this.source.id);
  }

  get isNew() {
    return !this.isDuplicate;
  }

  get createLabel() {
    return this.isDuplicate ? "Duplicate" : "Create";
  }

  /** The fixed object of a duplicate: its label, else its API name. */
  get sourceObject() {
    return this.isDuplicate
      ? this.source.objectLabel || this.source.rootObject || ""
      : "";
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
      this.preselect();
    } catch (error) {
      this.objectsError = reduceError(error);
    } finally {
      this.loadingObjects = false;
      if (this.open) {
        this.activeIndex = this.matches.length ? 0 : -1;
      }
    }
  }

  /** Chooses objectApiName (any case) when it is in the list and nothing is chosen yet. */
  preselect() {
    const wanted = String(this.objectApiName || "").toLowerCase();
    const match =
      wanted && this.objects.find((o) => o.apiName.toLowerCase() === wanted);
    if (match && !this.rootObject && !this.query) {
      this.rootObject = match.apiName;
      this.query = match.label;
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

  get isHtmlTemplate() {
    return this.isNew && this.kind === "html";
  }

  get isWordTemplate() {
    return this.isNew && this.kind === "word";
  }

  get kindOptions() {
    return TEMPLATE_KINDS.map((k) => ({
      ...k,
      checked: k.value === this.kind,
      className: `od-kind-option${k.value === this.kind ? " od-kind-option_selected" : ""}`
    }));
  }

  get isWordStart() {
    return this.isHtmlTemplate && this.startFrom === "word";
  }

  get isBlankStart() {
    return this.isHtmlTemplate && !this.isWordStart;
  }

  get wordTemplateFileLabel() {
    return `Word document (.docx, up to ${WORD_TEMPLATE_LIMIT})`;
  }

  get fileSummary() {
    return this.file ? `${this.file.name}, ${formatBytes(this.file.size)}` : "";
  }

  handleKind(event) {
    const kind = event.target.value;
    if (kind === this.kind) {
      return;
    }
    this.kind = kind;
    // The file inputs differ (a Word template's file must be smaller), so start again.
    this.file = undefined;
    this.fileError = "";
    this.error = null;
  }

  handleStartFrom(event) {
    this.startFrom = event.detail.value;
  }

  handleFile(event) {
    const input = event.target;
    const files = (event.detail && event.detail.files) || input.files;
    const file = files && files[0];
    this.file = undefined;
    if (!file) {
      return;
    }
    const problem = this.isWordTemplate
      ? wordTemplateFileError(file)
      : docxFileError(file);
    this.fileError = problem;
    input.setCustomValidity(problem);
    input.reportValidity();
    if (problem) {
      return;
    }
    this.file = file;
    const typed = String(this.name || "").trim();
    if (!typed || typed === this.prefilledName) {
      this.name = nameFromFileName(file.name);
      this.prefilledName = this.name;
      const nameField = this.template.querySelector(".od-name");
      if (nameField && this.name) {
        nameField.value = this.name;
        nameField.setCustomValidity("");
      }
    }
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
    let fileInput = null;
    if (this.isWordStart) {
      fileInput = this.template.querySelector(".od-docx");
    } else if (this.isWordTemplate) {
      fileInput = this.template.querySelector(".od-word-file");
    }
    if (fileInput) {
      fileInput.setCustomValidity(
        this.file ? "" : this.fileError || FILE_REQUIRED
      );
      fileInput.reportValidity();
    }

    const nameField = this.template.querySelector(".od-name");
    nameField.setCustomValidity(name ? "" : NAME_REQUIRED);
    nameField.reportValidity();

    this.objectError = this.rootObject ? undefined : OBJECT_REQUIRED;
    const objectInput = this.template.querySelector(".od-object");
    objectInput.setCustomValidity(this.objectError || "");

    if (fileInput && !this.file) {
      fileInput.focus();
      return false;
    }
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

  async handleCreate() {
    if (this.saving) {
      return;
    }
    const name = String(this.name || "").trim();
    if (this.isDuplicate) {
      await this.duplicate(name);
      return;
    }
    if (!this.validate(name)) {
      return;
    }
    this.saving = true;
    this.error = null;
    try {
      if (this.isWordTemplate) {
        const id = await createWordTemplate({
          name,
          rootObject: this.rootObject,
          fileName: this.file.name,
          base64Docx: await readBase64(this.file)
        });
        this.close(id);
        return;
      }
      const id = await createTemplate({
        name,
        rootObject: this.rootObject,
        pageSize: this.pageSize,
        orientation: this.orientation
      });
      this.close(this.isWordStart ? { id, file: this.file } : id);
    } catch (error) {
      this.error = reduceError(error);
    } finally {
      this.saving = false;
    }
  }

  /** Copies `source` under `name` and closes with the copy's Id. */
  async duplicate(name) {
    const nameField = this.template.querySelector(".od-name");
    nameField.setCustomValidity(name ? "" : NAME_REQUIRED);
    nameField.reportValidity();
    if (!name) {
      nameField.focus();
      return;
    }
    this.saving = true;
    this.error = null;
    try {
      const id = await duplicateTemplate({
        templateId: this.source.id,
        name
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
