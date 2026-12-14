import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import sendTestEmail from "@salesforce/apex/ODTemplateController.sendTestEmail";
import { OUTPUT_FORMATS, reduceError } from "c/odUtils";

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
  outputFormats = OUTPUT_FORMATS.map(({ label, value }) => ({ label, value }));
  emailSubjectPlaceholder = "Your quote {{Name}}";
  fileNamePlaceholder = 'Quote-{{Name}}-{{date $Today "yyyy-MM-dd"}}';

  form = {};
  saving = false;
  error;
  dirty = false;
  testSending = false;
  testResult;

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
    this.testResult = null;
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
    if (field === "emailFromAddress") {
      this.testResult = null;
    }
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
    if (!this._template || !this._template.id || this.readOnly) {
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
      Active__c: !!f.active,
      Output_Format__c: f.outputFormat === "DOCX" ? "DOCX" : "PDF",
      Email_Subject__c: f.emailSubject || null,
      Email_Body__c: f.emailBody || null,
      Email_From_Address__c: String(f.emailFromAddress || "").trim() || null,
      Locked__c: !!f.locked,
      Required_Permission__c: String(f.requiredPermission || "").trim() || null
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

  /**
   * Sends a test email to the running user from the From address in the form (saved or not),
   * so the author can check the org-wide address works before relying on it.
   */
  async handleSendTest() {
    if (!this._template || !this._template.id) {
      return;
    }
    this.testSending = true;
    this.testResult = null;
    try {
      const message = await sendTestEmail({
        templateId: this._template.id,
        fromAddress: String(this.form.emailFromAddress || "").trim() || null
      });
      this.testResult = { ok: true, text: message || "Test email sent." };
    } catch (error) {
      this.testResult = { ok: false, text: reduceError(error) };
    } finally {
      this.testSending = false;
    }
  }

  get testClass() {
    if (!this.testResult) {
      return "";
    }
    return this.testResult.ok
      ? "od-test-email-result slds-text-body_small slds-m-top_xx-small"
      : "od-test-email-result slds-text-body_small slds-text-color_error slds-m-top_xx-small";
  }

  get testDisabled() {
    return this.testSending || !(this._template && this._template.id);
  }

  get saveDisabled() {
    return this.saving || !this.dirty || this.readOnly;
  }

  /** A locked template the user can't change (TemplateInfo.canEdit false). */
  get readOnly() {
    return !!this._template && this._template.canEdit === false;
  }

  /** Only users with the Manage Locked Templates permission can lock or unlock. */
  get lockDisabled() {
    return this.readOnly || !(this._template && this._template.canManageLocked);
  }

  get fileNameHelp() {
    return this.form.outputFormat === "DOCX"
      ? "Merge tags are allowed. .docx is added for you."
      : "Merge tags are allowed. .pdf is added for you.";
  }

  get showDocxNote() {
    return this.form.outputFormat === "DOCX";
  }

  get showA3Note() {
    return this.form.pageSize === "A3";
  }
}
