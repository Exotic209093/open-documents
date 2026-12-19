import { api } from "lwc";
import LightningModal from "lightning/modal";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import createModel from "@salesforce/apex/ODDataModelController.createModel";
import { reduceError } from "c/odUtils";

export const START = { BLANK: "blank", TEMPLATE: "template" };
const NAME_REQUIRED = "Give the data model a name.";
const OBJECT_REQUIRED = "Choose the object the model starts from.";
const TEMPLATE_REQUIRED = "Choose a template.";
const MAX_NAME_LENGTH = 80;
const COMMON_OBJECTS = ["Opportunity", "Account", "Contact", "Case", "Quote"];

/**
 * New model dialog: name, root object and what to start from (blank, or the fields a
 * template uses). Closes with { modelId } after creating the model, or undefined.
 */
export default class OdDataModelNew extends LightningModal {
  /** Preselects "A template's fields" with this template (and its object). */
  @api templateId;
  /** Preselects the root object. */
  @api objectApiName;
  /** "template" to open on "A template's fields". */
  @api startFrom;

  name = "";
  rootObject = "";
  start = START.BLANK;
  chosenTemplateId = "";
  objects = [];
  templates = [];
  loading = true;
  saving = false;
  error;
  nameError;
  objectError;
  templateError;
  _nameEdited = false;

  async connectedCallback() {
    this.start =
      this.templateId || this.startFrom === START.TEMPLATE
        ? START.TEMPLATE
        : START.BLANK;
    this.rootObject = this.objectApiName || "";
    try {
      const [objects, templates] = await Promise.all([
        listObjects(),
        listTemplates()
      ]);
      this.objects = objects || [];
      this.templates = (templates || []).filter((t) => t.rootObject);
      if (this.templateId) {
        const t = this.templates.find((x) => x.id === this.templateId);
        if (t) {
          this.rootObject = t.rootObject;
          this.chooseTemplate(t.id);
        }
      }
    } catch (e) {
      this.error = reduceError(e);
    } finally {
      this.loading = false;
    }
  }

  get objectOptions() {
    const rank = (o) => {
      const i = COMMON_OBJECTS.indexOf(o.apiName);
      return i < 0 ? COMMON_OBJECTS.length : i;
    };
    return [...this.objects]
      .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))
      .map((o) => ({
        label: o.label === o.apiName ? o.label : `${o.label} (${o.apiName})`,
        value: o.apiName
      }));
  }

  get startOptions() {
    return [
      { label: "Blank", value: START.BLANK },
      { label: "A template's fields", value: START.TEMPLATE }
    ];
  }

  get fromTemplate() {
    return this.start === START.TEMPLATE;
  }

  get templateOptions() {
    return this.templates
      .filter((t) => !this.rootObject || t.rootObject === this.rootObject)
      .map((t) => ({ label: t.name, value: t.id }));
  }

  get noTemplates() {
    return (
      this.fromTemplate && !this.loading && this.templateOptions.length === 0
    );
  }

  get startHelp() {
    return this.fromTemplate
      ? "Every loop and lookup the template uses becomes a node, so you can add filters and limits to them."
      : "Start with the root object only and add lookups and lists in the builder.";
  }

  get createDisabled() {
    return this.loading || this.saving || this.noTemplates;
  }

  handleName(e) {
    this.name = e.target.value || "";
    this._nameEdited = true;
    this.nameError = undefined;
  }

  handleObject(e) {
    this.rootObject = e.detail.value;
    this.objectError = undefined;
    if (
      this.chosenTemplateId &&
      !this.templateOptions.some((o) => o.value === this.chosenTemplateId)
    ) {
      this.chosenTemplateId = "";
    }
  }

  handleStart(e) {
    this.start = e.detail.value;
    this.templateError = undefined;
  }

  handleTemplate(e) {
    this.chooseTemplate(e.detail.value);
  }

  chooseTemplate(id) {
    this.chosenTemplateId = id;
    this.templateError = undefined;
    const t = this.templates.find((x) => x.id === id);
    if (t && (!this._nameEdited || !this.name)) {
      this.name = `${t.name} data`.slice(0, MAX_NAME_LENGTH);
    }
  }

  validate() {
    this.nameError = this.name.trim() ? undefined : NAME_REQUIRED;
    this.objectError = this.rootObject ? undefined : OBJECT_REQUIRED;
    this.templateError =
      this.fromTemplate && !this.chosenTemplateId
        ? TEMPLATE_REQUIRED
        : undefined;
    return !this.nameError && !this.objectError && !this.templateError;
  }

  async handleCreate() {
    this.error = undefined;
    if (!this.validate()) {
      return;
    }
    this.saving = true;
    this.disableClose = true;
    try {
      const modelId = await createModel({
        name: this.name.trim(),
        rootObject: this.rootObject,
        fromTemplateId: this.fromTemplate ? this.chosenTemplateId : null
      });
      this.disableClose = false;
      this.close({ modelId });
    } catch (e) {
      this.error = reduceError(e);
    } finally {
      this.saving = false;
      this.disableClose = false;
    }
  }

  handleCancel() {
    this.close();
  }
}
