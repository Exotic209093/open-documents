import { LightningElement, api, wire } from "lwc";
import { refreshApex } from "@salesforce/apex";
import { CurrentPageReference } from "lightning/navigation";
import {
  registerRefreshHandler,
  unregisterRefreshHandler
} from "lightning/refresh";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";
import FORM_FACTOR from "@salesforce/client/formFactor";
import { formatMs, reduceError, rendererLabel } from "c/odUtils";

export const HISTORY_LIMIT = 50;
/** Below this width (narrow sidebars, phones) the table becomes a stacked list. */
export const STACK_BELOW_PX = 480;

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
  {
    label: "Emailed",
    fieldName: "emailedDate",
    type: "date",
    typeAttributes: { month: "short", day: "numeric", year: "numeric" },
    cellAttributes: {
      iconName: { fieldName: "emailedIcon" },
      iconAlternativeText: { fieldName: "emailedLabel" }
    }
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
  /** Set on record pages. As a page (View all on the Generate card), c__recordId in the URL. */
  @api
  get recordId() {
    return this._apiRecordId;
  }
  set recordId(value) {
    this._apiRecordId = value;
    this.syncRecordId();
  }

  columns = COLUMNS;
  rows = [];
  error;
  loaded = false;
  refreshing = false;
  narrow = false;

  _wired;
  _refreshHandlerId;
  _resizeObserver;
  _apiRecordId;
  _stateRecordId;
  /** The record whose generations are listed; the wire waits while it is undefined. */
  _historyRecordId;

  @wire(CurrentPageReference)
  setPageRef(pageRef) {
    const state = (pageRef && pageRef.state) || {};
    this._stateRecordId = state.c__recordId;
    this.syncRecordId();
  }

  syncRecordId() {
    this._historyRecordId =
      this._apiRecordId || this._stateRecordId || undefined;
  }

  @wire(getHistory, {
    recordId: "$_historyRecordId",
    limitSize: HISTORY_LIMIT
  })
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
        fileLabel: row.contentDocumentId ? row.fileTitle || "Open file" : null,
        emailed: Boolean(row.emailedTo),
        emailedDate: row.emailedTo ? row.emailedAt || null : null,
        emailedIcon: row.emailedTo ? "utility:email" : null,
        emailedLabel: row.emailedTo ? "Emailed" : null,
        statusVariant:
          row.status === "Failed"
            ? "error"
            : row.status === "Succeeded"
              ? "success"
              : "",
        metaLine: [
          rendererLabel(row.renderer),
          row.durationMs === null || row.durationMs === undefined
            ? ""
            : formatMs(row.durationMs),
          row.createdByName
        ]
          .filter(Boolean)
          .join(" · ")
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
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
  }

  renderedCallback() {
    if (this._resizeObserver || typeof ResizeObserver === "undefined") {
      return;
    }
    const box = this.refs && this.refs.box;
    if (!box) {
      return;
    }
    this._resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0] && entries[0].contentRect.width;
      if (width) {
        const narrow = width < STACK_BELOW_PX;
        if (narrow !== this.narrow) {
          this.narrow = narrow;
        }
      }
    });
    this._resizeObserver.observe(box);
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

  /** Phones and narrow columns get a stacked list instead of the table. */
  get stacked() {
    return FORM_FACTOR === "Small" || this.narrow;
  }

  get showTable() {
    return this.hasRows && !this.stacked;
  }

  get showList() {
    return this.hasRows && this.stacked;
  }

  get isEmpty() {
    return this.loaded && !this.error && this.rows.length === 0;
  }
}
