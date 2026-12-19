import { LightningElement, wire } from "lwc";
import { CurrentPageReference, NavigationMixin } from "lightning/navigation";
import { getObjectInfo } from "lightning/uiObjectInfoApi";
import TEMPLATE_OBJECT from "@salesforce/schema/Document_Template__c";
import GENERATION_OBJECT from "@salesforce/schema/Document_Generation__c";
import userId from "@salesforce/user/Id";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import {
  filePreviewPageRef,
  formatDateTime,
  formatMs,
  formatRelativeTime,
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

/** The Home tabs; `c__tab` in the page state opens one (docs/contracts.md, "Navigation and deep links"). */
export const TABS = { overview: "overview", settings: "settings" };

/** The tab a `c__tab` value names; anything else is Overview. */
export function tabName(value) {
  return String(value || "").toLowerCase() === TABS.settings
    ? TABS.settings
    : TABS.overview;
}

/** The shipped generation log list view that the Failed tile opens. */
export const FAILED_LIST_VIEW = "Failed";

const GENERATION_API_NAME =
  (GENERATION_OBJECT && GENERATION_OBJECT.objectApiName) ||
  "Document_Generation__c";

const STATUS_ICONS = {
  Succeeded: { icon: "utility:success", variant: "success" },
  Failed: { icon: "utility:error", variant: "error" },
  Running: { icon: "utility:sync", variant: "" },
  Queued: { icon: "utility:clock", variant: "" }
};

/**
 * One row of the Activity list from a getMetrics `recent` GenerationRow: status icon, template
 * (or pack), record link, user and when, and a file link.
 */
export function activityRow(row, from = new Date()) {
  const status = STATUS_ICONS[row.status] || STATUS_ICONS.Running;
  const hasFile = !!row.contentDocumentId;
  const hasRecord = !!row.recordId;
  const when = formatRelativeTime(row.createdDate, from);
  const templateLabel = row.templateName || "Document";
  return {
    id: row.id,
    status: row.status,
    statusIcon: status.icon,
    statusVariant: status.variant,
    statusTitle:
      row.status === "Failed" && row.error
        ? `Failed: ${row.error}`
        : row.status,
    templateLabel,
    hasRecord,
    recordId: row.recordId,
    // A record the user can't read keeps its Id as the label; the link still opens it (or says no access).
    recordLabel: row.recordName || row.recordId,
    recordUrl: hasRecord ? `/lightning/r/${row.recordId}/view` : null,
    meta: [row.createdByName, when].filter(Boolean).join(", "),
    whenTitle: formatDateTime(row.createdDate),
    hasFile,
    contentDocumentId: row.contentDocumentId,
    fileUrl: hasFile
      ? `/lightning/r/ContentDocument/${row.contentDocumentId}/view`
      : null,
    fileAriaLabel: `Open the ${templateLabel} file`
  };
}

/** True for a plain left click; modified clicks keep the link's own behaviour (new tab, window). */
function isPlainClick(event) {
  return !(event.ctrlKey || event.metaKey || event.shiftKey || event.button);
}

export default class OdHome extends NavigationMixin(LightningElement) {
  docsUrl = DOCS_URL;

  activeTab = TABS.overview;
  /** The Settings section to show (`c__section`, or a settings link on the setup card). */
  settingsSection;
  /** Settings load when the tab is first opened, not with the page. */
  settingsOpened = false;

  /** `c__tab=settings` opens the Settings tab, and `c__section` one of its sections. */
  @wire(CurrentPageReference)
  wiredPageRef(pageRef) {
    const state = (pageRef && pageRef.state) || {};
    if (state.c__section) {
      this.settingsSection = state.c__section;
    }
    this.openTab(tabName(state.c__tab));
  }

  metrics;
  metricsError;

  /** Create and edit access to Document_Template__c, from the object info. */
  canCreateTemplates = false;
  canEditTemplates = false;
  recent = [];
  recentLoaded = false;
  /** Performance details (renderer and status counts, slowest 5) start closed. */
  performanceOpen = false;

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

  openTab(tab) {
    this.activeTab = tab;
    if (tab === TABS.settings) {
      this.settingsOpened = true;
    }
  }

  handleTabActive(event) {
    this.openTab(tabName(event.target.value));
  }

  /** A settings link on the setup card: open that section of the Settings tab. */
  handleOpenSettings(event) {
    this.settingsSection = event.detail && event.detail.section;
    this.openTab(TABS.settings);
  }

  handleSettingsSection(event) {
    this.settingsSection = event.detail.section;
  }

  /** A setting was saved: the setup card shows Default or Customised from the same values. */
  handleSettingsSaved() {
    const wizard = this.template.querySelector("c-od-setup-wizard");
    if (wizard) {
      wizard.refresh();
    }
  }

  /** The setup card checked again; reload the activity with it. */
  handleSetupRefresh() {
    this.loadMetrics();
  }

  handleOpenSlowFile(event) {
    const id = event.currentTarget.dataset.id;
    if (id) {
      this[NavigationMixin.Navigate](filePreviewPageRef(id));
    }
  }

  /** Activity file links keep their href for new tabs; a plain click opens the file preview. */
  handleOpenFile(event) {
    const id = event.currentTarget.dataset.documentId;
    if (!id || !isPlainClick(event)) {
      return;
    }
    event.preventDefault();
    this[NavigationMixin.Navigate](filePreviewPageRef(id));
  }

  handleOpenRecord(event) {
    const id = event.currentTarget.dataset.recordId;
    if (!id || !isPlainClick(event)) {
      return;
    }
    event.preventDefault();
    this[NavigationMixin.Navigate]({
      type: "standard__recordPage",
      attributes: { recordId: id, actionName: "view" }
    });
  }

  handleOpenFailed(event) {
    if (!isPlainClick(event)) {
      return;
    }
    event.preventDefault();
    this[NavigationMixin.Navigate](this.failedListPageRef);
  }

  handleTogglePerformance() {
    this.performanceOpen = !this.performanceOpen;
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

  get activityTitle() {
    return this.orgName ? `Activity in ${this.orgName}` : "Activity";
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

  get totalLabel() {
    return String((this.metrics && this.metrics.total) || 0);
  }

  get failedCount() {
    return (this.metrics && this.metrics.failedCount) || 0;
  }

  get failedLabel() {
    return String(this.failedCount);
  }

  get failedAriaLabel() {
    return `${this.failedCount} failed, open the Failed list`;
  }

  get medianLabel() {
    return formatMs(this.metrics && this.metrics.p50Ms) || "–";
  }

  get failedListPageRef() {
    return {
      type: "standard__objectPage",
      attributes: { objectApiName: GENERATION_API_NAME, actionName: "list" },
      state: { filterName: FAILED_LIST_VIEW }
    };
  }

  get failedListUrl() {
    return `/lightning/o/${GENERATION_API_NAME}/list?filterName=${FAILED_LIST_VIEW}`;
  }

  get recentGenerations() {
    const from = new Date();
    return ((this.metrics && this.metrics.recent) || []).map((row) =>
      activityRow(row, from)
    );
  }

  get hasRecentGenerations() {
    return this.recentGenerations.length > 0;
  }

  get performanceExpanded() {
    return String(this.performanceOpen);
  }

  get performanceHidden() {
    return !this.performanceOpen;
  }

  get performanceIcon() {
    return this.performanceOpen
      ? "utility:chevrondown"
      : "utility:chevronright";
  }

  /** Average and p95 sit with the breakdowns; the tiles show the median. */
  get performanceStats() {
    const m = this.metrics || {};
    return [
      { key: "avg", label: "Average", value: formatMs(m.averageMs) || "–" },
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
