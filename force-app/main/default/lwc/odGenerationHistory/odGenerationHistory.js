import { LightningElement, api, wire } from "lwc";
import { refreshApex } from "@salesforce/apex";
import {
  registerRefreshHandler,
  unregisterRefreshHandler
} from "lightning/refresh";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";
import { formatMs, reduceError, rendererLabel } from "c/odUtils";

export const HISTORY_LIMIT = 50;

const COLUMNS = [
  {
    label: "Template",
    fieldName: "templateName",
    type: "text",
    initialWidth: 180
  },
  {
    label: "File",
    fieldName: "fileUrl",
    type: "url",
    typeAttributes: { label: { fieldName: "fileLabel" }, target: "_self" }
  },
  { label: "Renderer", fieldName: "rendererLabel", type: "text" },
  {
    label: "Status",
    fieldName: "status",
    type: "text",
    cellAttributes: {
      iconName: { fieldName: "statusIcon" },
      iconAlternativeText: { fieldName: "status" }
    }
  },
  {
    label: "Duration",
    fieldName: "durationLabel",
    type: "text",
    cellAttributes: { alignment: "right" }
  },
  { label: "Created by", fieldName: "createdByName", type: "text" },
  {
    label: "Created",
    fieldName: "createdDate",
    type: "date",
    typeAttributes: {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }
  },
  { label: "Error", fieldName: "error", type: "text", wrapText: true }
];

const STATUS_ICONS = {
  Succeeded: "utility:success",
  Failed: "utility:error",
  Running: "utility:sync",
  Queued: "utility:clock"
};

export default class OdGenerationHistory extends LightningElement {
  @api recordId;

  columns = COLUMNS;
  rows = [];
  error;
  loaded = false;
  refreshing = false;

  _wired;
  _refreshHandlerId;

  @wire(getHistory, { recordId: "$recordId", limitSize: HISTORY_LIMIT })
  wiredHistory(result) {
    this._wired = result;
    if (result.data) {
      this.rows = result.data.map((row) => ({
        ...row,
        rendererLabel: rendererLabel(row.renderer),
        durationLabel:
          row.durationMs === null || row.durationMs === undefined
            ? ""
            : formatMs(row.durationMs),
        statusIcon: STATUS_ICONS[row.status],
        fileUrl: row.contentDocumentId
          ? `/lightning/r/ContentDocument/${row.contentDocumentId}/view`
          : null,
        fileLabel: row.contentDocumentId ? row.name || "Open file" : null
      }));
      this.error = null;
      this.loaded = true;
    } else if (result.error) {
      this.rows = [];
      this.error = reduceError(result.error);
      this.loaded = true;
    }
  }

  connectedCallback() {
    // Refreshes when odGenerateDocument (or anything else) fires a RefreshEvent on the page.
    this._refreshHandlerId = registerRefreshHandler(
      this,
      this.refreshHandler.bind(this)
    );
  }

  disconnectedCallback() {
    if (this._refreshHandlerId) {
      unregisterRefreshHandler(this._refreshHandlerId);
    }
  }

  refreshHandler() {
    return this.refresh().then(() => true);
  }

  async refresh() {
    if (!this._wired) {
      return;
    }
    this.refreshing = true;
    try {
      await refreshApex(this._wired);
    } finally {
      this.refreshing = false;
    }
  }

  handleRefresh() {
    this.refresh();
  }

  get title() {
    return this.loaded && !this.error
      ? `Generated documents (${this.rows.length})`
      : "Generated documents";
  }

  get isLoading() {
    return !this.loaded || this.refreshing;
  }

  get hasRows() {
    return this.loaded && !this.error && this.rows.length > 0;
  }

  get isEmpty() {
    return this.loaded && !this.error && this.rows.length === 0;
  }
}
