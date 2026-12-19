import { LightningElement, api, wire } from "lwc";
import { refreshApex } from "@salesforce/apex";
import { CurrentPageReference } from "lightning/navigation";
import {
  registerRefreshHandler,
  unregisterRefreshHandler
} from "lightning/refresh";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";
import FORM_FACTOR from "@salesforce/client/formFactor";
import { formatLabel, formatMs, reduceError, rendererLabel } from "c/odUtils";
import LABEL_REFRESH from "@salesforce/label/c.OD_Common_Refresh";
import LABEL_OPEN_FILE from "@salesforce/label/c.OD_Common_OpenFile";
import LABEL_EMAILED from "@salesforce/label/c.OD_Common_Emailed";
import LABEL_TITLE from "@salesforce/label/c.OD_History_Title";
import LABEL_TITLE_COUNT from "@salesforce/label/c.OD_History_TitleCount";
import LABEL_LOADING from "@salesforce/label/c.OD_History_Loading";
import LABEL_LOAD_ERROR from "@salesforce/label/c.OD_History_LoadError";
import LABEL_EMPTY from "@salesforce/label/c.OD_History_Empty";
import LABEL_COL_TEMPLATE from "@salesforce/label/c.OD_History_ColTemplate";
import LABEL_COL_FILE from "@salesforce/label/c.OD_History_ColFile";
import LABEL_COL_RENDERER from "@salesforce/label/c.OD_History_ColRenderer";
import LABEL_COL_STATUS from "@salesforce/label/c.OD_History_ColStatus";
import LABEL_COL_DURATION from "@salesforce/label/c.OD_History_ColDuration";
import LABEL_COL_CREATED_BY from "@salesforce/label/c.OD_History_ColCreatedBy";
import LABEL_COL_CREATED from "@salesforce/label/c.OD_History_ColCreated";
import LABEL_COL_ERROR from "@salesforce/label/c.OD_History_ColError";

/** Text the template shows (Custom Labels, so the card can be translated). */
const LABELS = {
  refresh: LABEL_REFRESH,
  loading: LABEL_LOADING,
  empty: LABEL_EMPTY,
  emailed: LABEL_EMAILED
};

export const HISTORY_LIMIT = 50;
/** Below this width (narrow sidebars, phones) the table becomes a stacked list. */
export const STACK_BELOW_PX = 480;

const COLUMNS = [
  {
    label: LABEL_COL_TEMPLATE,
    fieldName: "templateName",
    type: "text",
    initialWidth: 180
  },
  {
    label: LABEL_COL_FILE,
    fieldName: "fileUrl",
    type: "url",
    typeAttributes: { label: { fieldName: "fileLabel" }, target: "_self" }
  },
  {
    label: LABEL_EMAILED,
    fieldName: "emailedDate",
    type: "date",
    typeAttributes: { month: "short", day: "numeric", year: "numeric" },
    cellAttributes: {
      iconName: { fieldName: "emailedIcon" },
      iconAlternativeText: { fieldName: "emailedLabel" }
    }
  },
  { label: LABEL_COL_RENDERER, fieldName: "rendererLabel", type: "text" },
  {
    label: LABEL_COL_STATUS,
    fieldName: "status",
    type: "text",
    cellAttributes: {
      iconName: { fieldName: "statusIcon" },
      iconAlternativeText: { fieldName: "status" }
    }
  },
  {
    label: LABEL_COL_DURATION,
    fieldName: "durationLabel",
    type: "text",
    cellAttributes: { alignment: "right" }
  },
  { label: LABEL_COL_CREATED_BY, fieldName: "createdByName", type: "text" },
  {
    label: LABEL_COL_CREATED,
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
  { label: LABEL_COL_ERROR, fieldName: "error", type: "text", wrapText: true }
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

  label = LABELS;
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
        fileLabel: row.contentDocumentId
          ? row.fileTitle || LABEL_OPEN_FILE
          : null,
        emailed: Boolean(row.emailedTo),
        emailedDate: row.emailedTo ? row.emailedAt || null : null,
        emailedIcon: row.emailedTo ? "utility:email" : null,
        emailedLabel: row.emailedTo ? LABEL_EMAILED : null,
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
      ? formatLabel(LABEL_TITLE_COUNT, this.rows.length)
      : LABEL_TITLE;
  }

  get errorMessage() {
    return formatLabel(LABEL_LOAD_ERROR, this.error);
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
