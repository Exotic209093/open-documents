import { LightningElement, wire } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { getObjectInfo } from "lightning/uiObjectInfoApi";
import TEMPLATE_OBJECT from "@salesforce/schema/Document_Template__c";
import userId from "@salesforce/user/Id";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import {
  filePreviewPageRef,
  formatMs,
  reduceError,
  rendererLabel,
  templateStudioPageRef
} from "c/odUtils";

export const DOCS_URL = "https://github.com/Exotic209093/open-documents#readme";

/** How many of the user's recently edited templates Continue editing lists. */
export const RECENT_LIMIT = 5;

/**
 * The templates the user edited last, newest first: TemplateRow.lastEditedById is the user,
 * sorted by lastEdited, at most `limit`.
 */
export function recentTemplates(rows, forUserId, limit = RECENT_LIMIT) {
  // Salesforce Ids compare on their first 15 characters (18-character Ids add a checksum).
  const mine = (id) =>
    !!id && !!forUserId && id.slice(0, 15) === forUserId.slice(0, 15);
  return (rows || [])
    .filter((r) => mine(r.lastEditedById))
    .map((r) => ({ row: r, at: Date.parse(r.lastEdited) || 0 }))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map(({ row }) => row);
}

export default class OdHome extends NavigationMixin(LightningElement) {
  docsUrl = DOCS_URL;

  metrics;
  metricsError;

  /** Create and edit access to Document_Template__c, from the object info. */
  canCreateTemplates = false;
  canEditTemplates = false;
  recent = [];
  recentLoaded = false;

  @wire(getObjectInfo, { objectApiName: TEMPLATE_OBJECT })
  wiredTemplateInfo({ data }) {
    this.canCreateTemplates = !!(data && data.createable);
    this.canEditTemplates = !!(data && data.updateable);
    if (this.canEditTemplates && !this.recentLoaded) {
      this.recentLoaded = true;
      this.loadRecent();
    }
  }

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

  /** Continue editing is a shortcut: when the list can't load, Home simply leaves it out. */
  async loadRecent() {
    try {
      this.recent = recentTemplates(await listTemplates(), userId);
    } catch {
      this.recent = [];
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

  handleNewTemplate() {
    this[NavigationMixin.Navigate](
      templateStudioPageRef(null, { newTemplate: true })
    );
  }

  handleOpenTemplate(event) {
    const id = event.currentTarget.dataset.id;
    if (id) {
      this[NavigationMixin.Navigate](templateStudioPageRef(id));
    }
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

  get showRecent() {
    return this.canEditTemplates && this.recent.length > 0;
  }

  get recentRows() {
    return this.recent.map((r) => ({
      id: r.id,
      name: r.name,
      // Built here so the spaces survive: the template compiler trims static text by elements.
      metaPrefix: r.rootObject ? `${r.rootObject}, edited ` : "Edited ",
      lastEdited: r.lastEdited,
      hasDraft: r.hasDraft === true,
      ariaLabel: `Open ${r.name} in Template Studio`
    }));
  }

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

  /** Tells the setup card whether the user can generate: true, false, or undefined while loading. */
  get canGenerate() {
    if (this.metrics) {
      return true;
    }
    return this.metricsError ? false : undefined;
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
