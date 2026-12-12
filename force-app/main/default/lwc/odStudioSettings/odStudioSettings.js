import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import { reduceError } from "c/odUtils";

export const PAGE_SIZES = [
  { label: "A4", value: "A4" },
  { label: "Letter", value: "Letter" },
  { label: "Legal", value: "Legal" },
  { label: "A3", value: "A3" }
];
export const ORIENTATIONS = [
  { label: "Portrait", value: "Portrait" },
  { label: "Landscape", value: "Landscape" }
];
export const RENDERERS = [
  {
    label: "Automatic (in-browser for users, server for automation)",
    value: "Auto"
  },
  { label: "In-browser", value: "In_Browser" },
  { label: "Basic (server)", value: "Native" },
  { label: "Hosted", value: "Hosted" }
];

/**
 * Template settings form. Fires `pagesettings` with { settings } while page options are
 * edited (for the live preview) and `saved` with { settings } after saving.
 */
export default class OdStudioSettings extends LightningElement {
  pageSizes = PAGE_SIZES;
  orientations = ORIENTATIONS;
  renderers = RENDERERS;
  fileNamePlaceholder = 'Quote-{{Name}}-{{date $Today "yyyy-MM-dd"}}';

  form = {};
  saving = false;
  error;
  dirty = false;

  _template;

  @api
  get templateInfo() {
    return this._template;
  }
  set templateInfo(value) {
    this._template = value;
    this.form = { ...(value || {}) };
    this.dirty = false;
    this.error = null;
  }

  handleField(event) {
    const field = event.target.dataset.field;
    let value;
    if (event.target.type === "checkbox" || event.target.type === "toggle") {
      value = event.target.checked;
    } else if (event.detail && event.detail.value !== undefined) {
      value = event.detail.value;
    } else {
      value = event.target.value;
    }
    if (field === "marginMm") {
      value = value === "" || value === null ? null : Number(value);
    }
    this.form = { ...this.form, [field]: value };
    this.dirty = true;
    if (
      field === "pageSize" ||
      field === "orientation" ||
      field === "marginMm"
    ) {
      this.dispatchEvent(
        new CustomEvent("pagesettings", {
          detail: { settings: { ...this.form } }
        })
      );
    }
  }

  validate() {
    const inputs = [
      ...this.template.querySelectorAll(
        "lightning-input, lightning-combobox, lightning-textarea"
      )
    ];
    // reportValidity() on every input, so each one shows its own message.
    return inputs
      .map((input) => {
        if (typeof input.reportValidity !== "function") {
          return true;
        }
        return input.reportValidity() !== false;
      })
      .every(Boolean);
  }

  async handleSave() {
    if (!this._template || !this._template.id) {
      return;
    }
    if (!this.validate() || !String(this.form.name || "").trim()) {
      this.error = "Give the template a name.";
      return;
    }
    this.saving = true;
    this.error = null;
    const f = this.form;
    const settings = {
      Name: String(f.name).trim(),
      Description__c: f.description || null,
      Page_Size__c: f.pageSize || "A4",
      Orientation__c: f.orientation || "Portrait",
      Margin_mm__c:
        f.marginMm === undefined || f.marginMm === null ? null : f.marginMm,
      File_Name_Pattern__c: f.fileNamePattern || null,
      Preferred_Renderer__c: f.preferredRenderer || "Auto",
      Active__c: !!f.active
    };
    try {
      await saveSettings({ templateId: this._template.id, settings });
      this.dirty = false;
      this.dispatchEvent(
        new CustomEvent("saved", { detail: { settings: { ...this.form } } })
      );
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Settings saved",
          message: `${settings.Name} settings are saved.`,
          variant: "success"
        })
      );
    } catch (error) {
      this.error = reduceError(error);
    } finally {
      this.saving = false;
    }
  }

  get saveDisabled() {
    return this.saving || !this.dirty;
  }

  get showA3Note() {
    return this.form.pageSize === "A3";
  }
}
