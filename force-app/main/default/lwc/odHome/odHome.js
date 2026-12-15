import { LightningElement, wire } from "lwc";
import { CurrentPageReference, NavigationMixin } from "lightning/navigation";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
import {
  filePreviewPageRef,
  formatMs,
  reduceError,
  rendererLabel,
  templateStudioPageRef
} from "c/odUtils";
import { SECTIONS } from "c/odSettings";

export const DOCS_URL = "https://github.com/Exotic209093/open-documents#readme";

/** Home tabs; `c__tab` in the page state picks one, Overview when absent or unknown. */
export const TABS = ["overview", "settings"];

/**
 * Open Documents home page: an Overview tab (setup card and usage) and a Settings tab
 * (odSettings). Page state `c__tab=settings` opens Settings and `c__section=<name>` one of its
 * sections (branding, rendering, email, log); a section without a tab opens Settings too.
 * Changing tab or section updates the page state, so links and reloads keep the view.
 */
export default class OdHome extends NavigationMixin(LightningElement) {
  docsUrl = DOCS_URL;
  activeTab = "overview";
  settingsSection = SECTIONS[0].name;
  _pageRef;

  metrics;
  metricsError;

  connectedCallback() {
    this.loadMetrics();
  }

  @wire(CurrentPageReference)
  wiredPageRef(ref) {
    this._pageRef = ref;
    const state = (ref && ref.state) || {};
    const section = SECTIONS.some((s) => s.name === state.c__section)
      ? state.c__section
      : null;
    if (section) {
      this.settingsSection = section;
    }
    if (TABS.includes(state.c__tab)) {
      this.activeTab = state.c__tab;
    } else {
      this.activeTab = section ? "settings" : "overview";
    }
  }

  /**
   * Puts the tab and section in the page state. `replace` keeps one history entry while the
   * user moves between tabs; opening a section from the setup card adds one, so Back returns.
   */
  navigateToView(replace) {
    if (!this._pageRef) {
      return;
    }
    const state = { ...(this._pageRef.state || {}) };
    delete state.c__tab;
    delete state.c__section;
    if (this.activeTab === "settings") {
      state.c__tab = "settings";
      state.c__section = this.settingsSection;
    }
    this[NavigationMixin.Navigate]({ ...this._pageRef, state }, replace);
  }

  handleTabActive(event) {
    const tab = event.target.value;
    if (!TABS.includes(tab) || tab === this.activeTab) {
      return;
    }
    this.activeTab = tab;
    this.navigateToView(true);
  }

  /** A setting in the setup card: open its section on the Settings tab. */
  handleOpenSettings(event) {
    const section = event.detail && event.detail.section;
    if (SECTIONS.some((s) => s.name === section)) {
      this.settingsSection = section;
    }
    this.activeTab = "settings";
    this.navigateToView(false);
  }

  handleSectionChange(event) {
    this.settingsSection = event.detail.section;
    this.navigateToView(true);
  }

  /** A saved setting changes Default or Customised in the setup card too. */
  handleSettingsSaved() {
    const wizard = this.template.querySelector("c-od-setup-wizard");
    if (wizard) {
      wizard.reload();
    }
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
