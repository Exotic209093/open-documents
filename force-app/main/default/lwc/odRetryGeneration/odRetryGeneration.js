import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import { notifyRecordUpdateAvailable } from "lightning/uiRecordApi";
import retryOne from "@salesforce/apex/ODRetryGenerationAction.retryOne";
import { reduceError } from "c/odUtils";

/**
 * Headless Retry quick action on Document Generation records (docs/contracts.md, "Retry and
 * generation log maintenance"). Runs the generation's stored request again and refreshes the page.
 * A Failed generation stays as it was; its retry is logged on a new Document Generation record.
 */
export default class OdRetryGeneration extends LightningElement {
  @api recordId;
  _running = false;

  @api
  async invoke() {
    if (this._running) {
      return;
    }
    this._running = true;
    try {
      const result = (await retryOne({ generationId: this.recordId })) || {};
      const queued = /^Queued/.test(result.message || "");
      if (result.success) {
        this.toast(
          queued ? "Generation queued again" : "Document generated",
          result.message || "",
          "success"
        );
      } else {
        this.toast("Not retried", result.message || "", "error");
      }
      await notifyRecordUpdateAvailable([{ recordId: this.recordId }]);
    } catch (error) {
      this.toast("Not retried", reduceError(error), "error");
    } finally {
      this._running = false;
    }
  }

  toast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
  }
}
