import { LightningElement, api } from "lwc";
import { FlowAttributeChangeEvent } from "lightning/flowSupport";

export const NO_RECORD_MESSAGE =
  "No record to generate the document for. Set the component's Record ID in Flow Builder.";
export const BUSY_MESSAGE =
  "Wait until the document has been generated before you continue.";

/**
 * Generate Document for screen flows. Renders odGenerateDocument (in-browser engine, native
 * fallback, timing markup) and passes the outcome to the flow through FlowAttributeChangeEvent.
 */
export default class OdGenerateDocumentFlow extends LightningElement {
  @api recordId;
  @api templateId;
  @api templateName;
  /** PDF or DOCX; blank uses the template's output format. */
  @api format;
  @api autoGenerate = false;

  // Outputs: the flow runtime sets these after each FlowAttributeChangeEvent.
  @api contentDocumentId;
  @api contentVersionId;
  @api generationId;
  @api success = false;
  @api errorMessage;

  noRecordMessage = NO_RECORD_MESSAGE;

  connectedCallback() {
    if (!this.recordId) {
      this.publish({
        contentDocumentId: null,
        contentVersionId: null,
        generationId: null,
        success: false,
        errorMessage: NO_RECORD_MESSAGE
      });
    }
  }

  get hasRecord() {
    return !!this.recordId;
  }

  /** Flow calls this before Next or Finish: don't leave the screen while a file is being saved. */
  @api
  validate() {
    const generator = this.template.querySelector("c-od-generate-document");
    if (generator && generator.busy) {
      return { isValid: false, errorMessage: BUSY_MESSAGE };
    }
    return { isValid: true };
  }

  handleGenerated(event) {
    const detail = event.detail || {};
    this.publish({
      contentDocumentId: detail.contentDocumentId || null,
      contentVersionId: detail.contentVersionId || null,
      generationId: detail.generationId || null,
      success: true,
      errorMessage: null
    });
  }

  handleFailed(event) {
    const detail = event.detail || {};
    this.publish({
      contentDocumentId: null,
      contentVersionId: null,
      generationId: detail.generationId || null,
      success: false,
      errorMessage: detail.message || "The document could not be generated."
    });
  }

  publish(outputs) {
    Object.entries(outputs).forEach(([name, value]) => {
      this.dispatchEvent(new FlowAttributeChangeEvent(name, value));
    });
  }
}
