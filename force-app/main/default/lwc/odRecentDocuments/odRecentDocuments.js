import { LightningElement, api, wire } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { refreshApex } from "@salesforce/apex";
import {
  registerRefreshHandler,
  unregisterRefreshHandler
} from "lightning/refresh";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";
import {
  filePreviewPageRef,
  formatDateTime,
  formatRelativeTime,
  reduceError
} from "c/odUtils";

/** How many generations the Generate card lists. */
export const RECENT_LIMIT = 3;

const STATUS_ICONS = {
  Succeeded: { icon: "utility:success", variant: "success" },
  Failed: { icon: "utility:error", variant: "error" },
  Running: { icon: "utility:sync", variant: "" },
  Queued: { icon: "utility:clock", variant: "" },
  Cancelled: { icon: "utility:ban", variant: "" }
};

const FORMAT_ICONS = {
  DOCX: "doctype:word",
  ZIP: "doctype:zip"
};

/**
 * The latest generations for a record, under the Generate button on the record page card
 * (odGenerateDocument with variant "card"). Each row: status icon, the file title as a link to
 * the file preview (or the template name and status when there is no file), when it was made,
 * and an Emailed marker. "View all" opens the full list (odGenerationHistory as a page).
 */
export default class OdRecentDocuments extends NavigationMixin(
  LightningElement
) {
  rows = [];
  error;
  loaded = false;

  /** Set by the recordId setter; the wire waits while it is undefined. */
  _recordId;
  _wired;
  _refreshHandlerId;
  _refreshing;

  @api
  get recordId() {
    return this._recordId;
  }
  set recordId(value) {
    this._recordId = value || undefined;
  }

  @wire(getHistory, { recordId: "$_recordId", limitSize: RECENT_LIMIT })
  wiredHistory(result) {
    this._wired = result;
    if (result.data) {
      const from = new Date();
      this.rows = result.data.slice(0, RECENT_LIMIT).map((row) => {
        const status = STATUS_ICONS[row.status] || STATUS_ICONS.Running;
        const hasFile = Boolean(row.contentDocumentId);
        return {
          id: row.id,
          status: row.status,
          statusIcon: status.icon,
          statusVariant: status.variant,
          hasFile,
          fileUrl: hasFile
            ? `/lightning/r/ContentDocument/${row.contentDocumentId}/view`
            : null,
          contentDocumentId: row.contentDocumentId,
          fileIcon: FORMAT_ICONS[row.outputFormat] || "doctype:pdf",
          label: hasFile
            ? row.fileTitle || row.templateName || "Open file"
            : `${row.templateName || "Document"} · ${row.status}`,
          when: formatRelativeTime(row.createdDate, from),
          whenTitle: formatDateTime(row.createdDate),
          emailed: Boolean(row.emailedTo),
          emailedTitle: row.emailedTo
            ? `Emailed ${formatDateTime(row.emailedAt)}`.trim()
            : null,
          error: row.status === "Failed" ? row.error || "" : ""
        };
      });
      this.error = null;
      this.loaded = true;
    } else if (result.error) {
      this.rows = [];
      this.error = reduceError(result.error);
      this.loaded = true;
    }
  }

  connectedCallback() {
    // Any RefreshEvent on the page (the card after a run, an email or a retry) refreshes the list.
    this._refreshHandlerId = registerRefreshHandler(
      this,
      this.refreshHandler.bind(this)
    );
  }

  disconnectedCallback() {
    if (this._refreshHandlerId) {
      unregisterRefreshHandler(this._refreshHandlerId);
      this._refreshHandlerId = null;
    }
  }

  refreshHandler() {
    return this.refresh().then(() => true);
  }

  /** Reloads the list. Calls made while a reload runs share it. */
  @api
  refresh() {
    if (!this._wired) {
      return Promise.resolve();
    }
    if (!this._refreshing) {
      this._refreshing = Promise.resolve(refreshApex(this._wired))
        .catch(() => {
          // The wire reports its own error.
        })
        .finally(() => {
          this._refreshing = null;
        });
    }
    return this._refreshing;
  }

  handleOpenFile(event) {
    const id = event.currentTarget.dataset.documentId;
    if (!id) {
      return;
    }
    // The link keeps its href for new tabs; a plain click opens the file preview in place.
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) {
      return;
    }
    event.preventDefault();
    this[NavigationMixin.Navigate](filePreviewPageRef(id));
  }

  handleViewAll(event) {
    event.preventDefault();
    this[NavigationMixin.Navigate](this.viewAllPageRef);
  }

  get viewAllPageRef() {
    return {
      type: "standard__component",
      attributes: { componentName: "c__odGenerationHistory" },
      state: { c__recordId: this._recordId }
    };
  }

  get viewAllUrl() {
    return `/lightning/cmp/c__odGenerationHistory?c__recordId=${encodeURIComponent(this._recordId || "")}`;
  }

  get hasRows() {
    return this.loaded && !this.error && this.rows.length > 0;
  }

  get isEmpty() {
    return this.loaded && !this.error && this.rows.length === 0;
  }
}
