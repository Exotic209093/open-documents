import { LightningElement } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
import {
  filePreviewPageRef,
  formatMs,
  reduceError,
  rendererLabel,
  templateStudioPageRef
} from "c/odUtils";

export const DOCS_URL = "https://github.com/Exotic209093/open-documents#readme";

export default class OdHome extends NavigationMixin(LightningElement) {
  docsUrl = DOCS_URL;

  metrics;
  metricsError;

  connectedCallback() {
    this.loadMetrics();
  }

  async loadMetrics() {
    try {
      this.metrics = await getMetrics();
      this.metricsError = null;
    } catch (error) {
      this.metrics = null;
      this.metricsError = reduceError(error);
    }
  }

  handleOpenStudio() {
    this[NavigationMixin.Navigate](templateStudioPageRef());
  }

  /** The Open Documents Generations dashboard (reports on Document_Generation__c). */
  handleOpenDashboard() {
    this[NavigationMixin.Navigate]({
      type: "standard__recordPage",
      attributes: {
        recordId: this.dashboardId,
        objectApiName: "Dashboard",
        actionName: "view"
      }
    });
  }

  /** The setup card checked again; reload the usage numbers with it. */
  handleSetupRefresh() {
    this.loadMetrics();
  }

  handleOpenFile(event) {
    const id = event.currentTarget.dataset.id;
    if (id) {
      this[NavigationMixin.Navigate](filePreviewPageRef(id));
    }
  }

  // ---------- view ----------

  get orgName() {
    return (this.metrics && this.metrics.orgName) || "";
  }

  /** Set only when the user can see the dashboard; the button is hidden otherwise. */
  get dashboardId() {
    return (this.metrics && this.metrics.dashboardId) || null;
  }

  get usageTitle() {
    return this.orgName ? `Usage in ${this.orgName}` : "Usage";
  }

  get windowDays() {
    return (this.metrics && this.metrics.days) || 30;
  }

  get hasMetrics() {
    return !!this.metrics;
  }

  get hasGenerations() {
    return !!this.metrics && this.metrics.total > 0;
  }

  get stats() {
    const m = this.metrics || {};
    return [
      { key: "total", label: "Documents", value: String(m.total || 0) },
      { key: "avg", label: "Average", value: formatMs(m.averageMs) || "–" },
      { key: "p50", label: "Median (p50)", value: formatMs(m.p50Ms) || "–" },
      { key: "p95", label: "p95", value: formatMs(m.p95Ms) || "–" }
    ];
  }

  get byRenderer() {
    return this.countBy("renderer", rendererLabel);
  }

  get byStatus() {
    return this.countBy("status", (value) => value);
  }

  /** Sums Metrics.counts ({ renderer, status, count }) by one dimension. */
  countBy(field, labelFor) {
    const rows = (this.metrics && this.metrics.counts) || [];
    const totals = new Map();
    rows.forEach((r) => {
      const key = r[field] || "Unknown";
      totals.set(key, (totals.get(key) || 0) + (r.count || 0));
    });
    const sum = Array.from(totals.values()).reduce((a, b) => a + b, 0) || 1;
    return Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([key, count]) => ({
        key,
        label: labelFor(key) || key,
        count,
        percent: Math.round((count * 100) / sum)
      }));
  }

  get sampledNote() {
    return this.metrics && this.metrics.sampled
      ? "Percentiles use the most recent 10,000 documents."
      : "";
  }

  get slowest() {
    const rows = (this.metrics && this.metrics.slowest) || [];
    return rows.map((r) => ({
      ...r,
      durationLabel: formatMs(r.durationMs),
      rendererText: rendererLabel(r.renderer),
      hasFile: !!r.contentDocumentId
    }));
  }

  get hasSlowest() {
    return this.slowest.length > 0;
  }

  get windowLabel() {
    return `Last ${this.windowDays} days`;
  }
}
