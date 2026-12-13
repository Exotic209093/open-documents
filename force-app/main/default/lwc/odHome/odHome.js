import { LightningElement } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import { loadEngine, engineInfo } from "c/odDocify";
import {
  filePreviewPageRef,
  formatMs,
  now,
  reduceError,
  rendererLabel,
  templateStudioPageRef
} from "c/odUtils";

export const DOCS_URL = "https://github.com/Exotic209093/open-documents#readme";

const STATUS_META = {
  checking: { icon: "utility:clock", variant: "", alt: "Checking" },
  done: { icon: "utility:success", variant: "success", alt: "Done" },
  todo: { icon: "utility:routing_offline", variant: "", alt: "To do" },
  error: { icon: "utility:error", variant: "error", alt: "Problem" }
};

export default class OdHome extends NavigationMixin(LightningElement) {
  docsUrl = DOCS_URL;

  metrics;
  metricsError;
  templateCount;
  templatesError;
  engineStatus = "checking";
  engineDetail = "Loading the render engine…";
  installing = false;

  connectedCallback() {
    this.runChecks();
  }

  runChecks() {
    this.checkEngine();
    this.loadMetrics();
    this.loadTemplates();
  }

  async checkEngine() {
    const started = now();
    this.engineStatus = "checking";
    try {
      await loadEngine();
      const info = (engineInfo && engineInfo()) || {};
      const ms =
        info.loadMs !== undefined && info.loadMs !== null
          ? info.loadMs
          : now() - started;
      const version = /\d/.test(info.version || "")
        ? ` (version ${info.version})`
        : "";
      this.engineStatus = "done";
      this.engineDetail = `Loaded in ${formatMs(ms)}${version}. Documents render in this browser.`;
    } catch (error) {
      this.engineStatus = "error";
      this.engineDetail = `The in-browser engine did not load: ${reduceError(error)}. Documents will use the basic server renderer.`;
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

  async loadTemplates() {
    try {
      const rows = await listTemplates();
      this.templateCount = (rows || []).length;
      this.templatesError = null;
    } catch (error) {
      this.templateCount = null;
      this.templatesError = reduceError(error);
    }
  }

  async handleInstallSamples() {
    this.installing = true;
    try {
      const result = await installSamples();
      // InstallResult { created, createdNames, skipped }
      const n =
        typeof result === "number"
          ? result
          : Number(result && result.created) || 0;
      this.dispatchEvent(
        new ShowToastEvent({
          title: n ? "Sample templates installed" : "Samples already installed",
          message: n
            ? `${n} sample template${n === 1 ? " is" : "s are"} ready in Template Studio.`
            : "Every sample template already exists.",
          variant: "success"
        })
      );
      await this.loadTemplates();
    } catch (error) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Samples could not be installed",
          message: reduceError(error),
          variant: "error"
        })
      );
    } finally {
      this.installing = false;
    }
  }

  handleSamplesInstalled() {
    this.loadTemplates();
  }

  handleOpenStudio() {
    this[NavigationMixin.Navigate](templateStudioPageRef());
  }

  handleRefresh() {
    this.runChecks();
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

  get accessStatus() {
    if (this.metricsError || this.templatesError) {
      return "error";
    }
    if (this.metrics && this.templateCount !== undefined) {
      return "done";
    }
    return "checking";
  }

  get accessDetail() {
    const status = this.accessStatus;
    if (status === "error") {
      return `You can't use Open Documents yet: ${this.metricsError || this.templatesError} Ask an admin to assign the Open Documents User or Open Documents Admin permission set.`;
    }
    if (status === "done") {
      return "Your permission set gives you access to Open Documents.";
    }
    return "Checking your access…";
  }

  get templatesStatus() {
    if (this.templatesError) {
      return "error";
    }
    if (this.templateCount === undefined) {
      return "checking";
    }
    return this.templateCount > 0 ? "done" : "todo";
  }

  get templatesDetail() {
    const status = this.templatesStatus;
    if (status === "done") {
      return `${this.templateCount} template${this.templateCount === 1 ? "" : "s"} in Template Studio.`;
    }
    if (status === "todo") {
      return "No templates yet. Install the samples to start from working examples, or create your own in Template Studio.";
    }
    if (status === "error") {
      return "Templates could not be checked.";
    }
    return "Checking templates…";
  }

  get generatedStatus() {
    if (this.metricsError) {
      return "error";
    }
    if (!this.metrics) {
      return "checking";
    }
    return this.metrics.total > 0 ? "done" : "todo";
  }

  get generatedDetail() {
    const status = this.generatedStatus;
    if (status === "done") {
      return `${this.metrics.total} document${this.metrics.total === 1 ? "" : "s"} generated in the last ${this.windowDays} days.`;
    }
    if (status === "todo") {
      return "Open a record and use the Generate Document action.";
    }
    if (status === "error") {
      return "Generation history could not be checked.";
    }
    return "Checking generation history…";
  }

  get checklist() {
    const items = [
      {
        key: "access",
        label: "Permission set assigned",
        status: this.accessStatus,
        detail: this.accessDetail
      },
      {
        key: "engine",
        label: "Render engine loads",
        status: this.engineStatus,
        detail: this.engineDetail
      },
      {
        key: "templates",
        label: "Templates exist",
        status: this.templatesStatus,
        detail: this.templatesDetail,
        showInstall: this.templatesStatus === "todo"
      },
      {
        key: "generated",
        label: "A document generated",
        status: this.generatedStatus,
        detail: this.generatedDetail
      }
    ];
    return items.map((item) => {
      const meta = STATUS_META[item.status];
      return {
        ...item,
        iconName: meta.icon,
        iconVariant: meta.variant,
        iconAlt: meta.alt,
        itemClass: `od-check od-check_${item.status} slds-media slds-p-vertical_small`
      };
    });
  }

  get doneCount() {
    return this.checklist.filter((c) => c.status === "done").length;
  }

  get progressLabel() {
    return `${this.doneCount} of 4 done`;
  }

  get progressValue() {
    return this.doneCount * 25;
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
