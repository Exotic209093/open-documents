import { LightningElement, api, wire } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import {
  getRecord,
  getFieldValue,
  notifyRecordUpdateAvailable
} from "lightning/uiRecordApi";
import retryOne from "@salesforce/apex/ODRetryGenerationAction.retryOne";
import NAME_FIELD from "@salesforce/schema/Document_Generation__c.Name";
import STATUS_FIELD from "@salesforce/schema/Document_Generation__c.Status__c";
import REQUEST_FIELD from "@salesforce/schema/Document_Generation__c.Request_Json__c";
import { reduceError } from "c/odUtils";

/** How long Retry waits for the record before leaving the check to the server. */
const LOAD_WAIT_MS = 5000;

/**
 * Headless Retry quick action on Document Generation records (docs/contracts.md, "Retry and
 * generation log maintenance"). Runs the generation's stored request again and refreshes the page.
 * A Failed generation stays as it was; its retry is logged on a new Document Generation record.
 * It reads the record first: a generation that is not Failed or Queued, or has no stored request,
 * gets a warning saying why it can't be retried, and the server is not called. The server still
 * decides the rest (a Queued generation whose job is pending, a request it can't read).
 */
export default class OdRetryGeneration extends LightningElement {
  @api recordId;
  _running = false;
  _generation;
  _loaded;
  _markLoaded;

  constructor() {
    super();
    this._loaded = new Promise((resolve) => {
      this._markLoaded = resolve;
    });
  }

  @wire(getRecord, {
    recordId: "$recordId",
    fields: [NAME_FIELD, STATUS_FIELD, REQUEST_FIELD]
  })
  wiredGeneration({ data, error }) {
    if (data) {
      this._generation = {
        name: getFieldValue(data, NAME_FIELD) || "This generation",
        status: getFieldValue(data, STATUS_FIELD),
        hasRequest: !!(getFieldValue(data, REQUEST_FIELD) || "").trim()
      };
      this._markLoaded();
    } else if (error) {
      // Can't read it here: let the server decide and explain.
      this._generation = undefined;
      this._markLoaded();
    }
  }

  @api
  async invoke() {
    if (this._running) {
      return;
    }
    this._running = true;
    try {
      const blocked = await this.blockedReason();
      if (blocked) {
        this.toast("Can't retry", blocked, "warning");
        return;
      }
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

  /** Why this generation can't be retried, the same reasons the server gives; empty when it may be. */
  async blockedReason() {
    let timer;
    await Promise.race([
      this._loaded,
      new Promise((resolve) => {
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        timer = setTimeout(resolve, LOAD_WAIT_MS);
      })
    ]);
    clearTimeout(timer);
    const g = this._generation;
    if (!g || !g.status) {
      return "";
    }
    if (g.status !== "Failed" && g.status !== "Queued") {
      return `Generation ${g.name} is ${g.status}. Only Failed generations, or Queued ones with no background job, can be retried.`;
    }
    if (!g.hasRequest) {
      return `Generation ${g.name} can't be retried: its request was not stored, or it was already retried. Fix the cause shown in Error, then generate the document again.`;
    }
    return "";
  }

  toast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
  }
}
