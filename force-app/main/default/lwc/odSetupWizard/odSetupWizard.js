import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import searchUsers from "@salesforce/apex/ODSetupController.searchUsers";
import assignPermissionSet from "@salesforce/apex/ODSetupController.assignPermissionSet";
import scheduleMaintenance from "@salesforce/apex/ODSetupController.scheduleMaintenance";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import { loadEngine, engineInfo } from "c/odDocify";
import { customisedSections } from "c/odSettings";
import { formatMs, now, objectLayoutsUrl, reduceError } from "c/odUtils";

export const SEARCH_DELAY_MS = 300;

/** Objects that ship with the Generate Document quick action. */
export const ACTION_OBJECTS = [
  { apiName: "Account", label: "Account" },
  { apiName: "Contact", label: "Contact" },
  { apiName: "Opportunity", label: "Opportunity" },
  { apiName: "Case", label: "Case" }
];

/**
 * Required steps count towards progress (the Generate action can't be detected, so it is
 * checked by hand). The render engine is a step only while it fails to load; otherwise it is
 * a status line in the card header. Settings are optional: they read Default or Customised,
 * never Not done, and open the matching section of the Settings tab (odSettings).
 */
const STEPS = [
  { name: "engine", label: "Render engine", required: true },
  { name: "permissions", label: "Permissions", required: true },
  { name: "templates", label: "Templates", required: true },
  { name: "action", label: "Generate action", required: true },
  { name: "maintenance", label: "Generation log", required: true },
  { name: "generated", label: "First document", required: true },
  { name: "branding", label: "Branding", required: false },
  { name: "rendering", label: "Rendering", required: false },
  { name: "email", label: "Email", required: false }
];

const STATE_VIEW = {
  done: { iconName: "utility:success", stateLabel: "Done" },
  todo: { iconName: "utility:routing_offline", stateLabel: "Not done" },
  error: { iconName: "utility:error", stateLabel: "Problem" },
  manual: { iconName: "utility:info", stateLabel: "Check by hand" },
  default: { iconName: "utility:settings", stateLabel: "Default" },
  custom: { iconName: "utility:edit", stateLabel: "Customised" }
};

/**
 * Setup card on the Open Documents home page (docs/contracts.md, "Setup"), the only setup
 * checklist there. Required steps: permissions, templates, the Generate action, the generation
 * log (the scheduled maintenance job) and a first generated document, plus the render engine
 * while it fails to load. Optional settings (branding, rendering and email) show Default or
 * Customised; choosing one, or the generation log's retention link, fires `opensettings`
 * ({ section }) for the home page's Settings tab. States come from
 * ODSetupController.getStatus and odDocify.loadEngine. When every required step is done the
 * card shows one line, "Setup complete", with a Review button.
 */
export default class OdSetupWizard extends LightningElement {
  actionObjects = ACTION_OBJECTS.map((o) => ({
    ...o,
    url: objectLayoutsUrl(o.apiName)
  }));

  status;
  statusError;
  loading = true;
  activeStep = "permissions";
  /** null follows the progress: one line when setup is complete, open otherwise. */
  collapsed = null;
  _stepChosen = false;

  // render engine: checking | done | error
  engineState = "checking";
  engineDetail = "";

  // permissions
  searchTerm = "";
  users = [];
  searching = false;
  searchError;
  selectedUserIds = [];
  assigning = false;

  // samples
  installing = false;

  // generation log
  scheduling = false;

  _searchTimer;
  _searchSeq = 0;

  connectedCallback() {
    this.loadStatus();
    this.checkEngine();
  }

  disconnectedCallback() {
    clearTimeout(this._searchTimer);
  }

  async loadStatus() {
    this.loading = true;
    try {
      const status = await getStatus();
      this.status = status || {};
      this.statusError = null;
      this.openFirstUnfinished();
    } catch (error) {
      this.status = null;
      this.statusError = reduceError(error);
    } finally {
      this.loading = false;
    }
  }

  /** Opens the first unfinished required step once, before the user picks one. */
  openFirstUnfinished() {
    if (this._stepChosen || !this.status) {
      return;
    }
    const first = this.stepStates.find(
      (s) => s.state === "todo" || s.state === "error"
    );
    if (first) {
      this._stepChosen = true;
      this.activeStep = first.name;
    }
  }

  async checkEngine() {
    const started = now();
    this.engineState = "checking";
    try {
      await loadEngine();
      const info = (engineInfo && engineInfo()) || {};
      const ms =
        info.loadMs !== undefined && info.loadMs !== null
          ? info.loadMs
          : now() - started;
      this.engineState = "done";
      this.engineDetail = `Render engine loaded in ${formatMs(ms)}`;
      if (this.activeStep === "engine") {
        // The step goes away once the engine loads.
        this.activeStep = "permissions";
      }
    } catch (error) {
      this.engineState = "error";
      this.engineDetail = `The in-browser engine did not load: ${reduceError(error)}. Documents use the basic server renderer until it loads.`;
      if (!this._stepChosen) {
        this._stepChosen = true;
        this.activeStep = "engine";
      }
    }
  }

  // ---------- navigation ----------

  handleStepSelect(event) {
    const name = event.detail.name;
    const step = STEPS.find((s) => s.name === name);
    if (step && !step.required) {
      // Settings live on the home page's Settings tab.
      this.openSettings(name);
      return;
    }
    this._stepChosen = true;
    this.activeStep = name;
  }

  handleOpenSettings(event) {
    this.openSettings(event.currentTarget.dataset.section);
  }

  openSettings(section) {
    this.dispatchEvent(
      new CustomEvent("opensettings", { detail: { section } })
    );
  }

  handleToggle() {
    this.collapsed = !this.isCollapsed;
  }

  handleReview() {
    this.collapsed = false;
  }

  /** Checks the setup status again, such as after a setting was saved on the Settings tab. */
  @api
  reload() {
    return this.loadStatus();
  }

  handleRefresh() {
    this.loadStatus();
    this.checkEngine();
    // The home page reloads its usage numbers too.
    this.dispatchEvent(new CustomEvent("refresh"));
  }

  // ---------- permissions ----------

  handleSearch(event) {
    this.searchTerm = event.target.value || "";
    clearTimeout(this._searchTimer);
    if (this.searchTerm.trim().length < 2) {
      this.users = [];
      this.searchError = null;
      return;
    }
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._searchTimer = setTimeout(() => this.runSearch(), SEARCH_DELAY_MS);
  }

  async runSearch() {
    const term = this.searchTerm.trim();
    const seq = ++this._searchSeq;
    this.searching = true;
    try {
      const rows = (await searchUsers({ term })) || [];
      if (seq !== this._searchSeq) {
        return;
      }
      this.users = rows;
      this.searchError = null;
      const ids = new Set(rows.map((u) => u.id));
      this.selectedUserIds = this.selectedUserIds.filter((id) => ids.has(id));
    } catch (error) {
      if (seq === this._searchSeq) {
        this.users = [];
        this.searchError = reduceError(error);
      }
    } finally {
      if (seq === this._searchSeq) {
        this.searching = false;
      }
    }
  }

  handleUserCheck(event) {
    const id = event.target.dataset.id;
    const checked = event.target.checked;
    const rest = this.selectedUserIds.filter((x) => x !== id);
    this.selectedUserIds = checked ? [...rest, id] : rest;
  }

  handleAssignAdmin() {
    this.assign("Admin");
  }

  handleAssignUser() {
    this.assign("User");
  }

  async assign(which) {
    const userIds = [...this.selectedUserIds];
    if (!userIds.length) {
      return;
    }
    this.assigning = true;
    try {
      await assignPermissionSet({ userIds, which });
      const n = userIds.length;
      this.toast(
        "Access given",
        `${n} user${n === 1 ? "" : "s"} now ${n === 1 ? "has" : "have"} Open Documents ${which} access.`,
        "success"
      );
      this.selectedUserIds = [];
      await Promise.all([this.runSearch(), this.loadStatus()]);
    } catch (error) {
      this.toast("Access not given", reduceError(error), "error");
    } finally {
      this.assigning = false;
    }
  }

  // ---------- generation log ----------

  async handleScheduleMaintenance() {
    this.scheduling = true;
    try {
      const info = (await scheduleMaintenance()) || {};
      this.status = { ...this.status, maintenance: info };
      this.toast(
        "Log maintenance scheduled",
        "It runs every day as you, and tidies the generation log.",
        "success"
      );
    } catch (error) {
      this.toast("Not scheduled", reduceError(error), "error");
    } finally {
      this.scheduling = false;
    }
  }

  // ---------- templates ----------

  async handleInstallSamples() {
    this.installing = true;
    try {
      const result = await installSamples();
      const n = Number(result && result.created) || 0;
      this.toast(
        n ? "Sample templates installed" : "Samples already installed",
        n
          ? `${n} sample template${n === 1 ? " is" : "s are"} ready in Template Studio.`
          : "Every sample template already exists.",
        "success"
      );
      await this.loadStatus();
      this.dispatchEvent(new CustomEvent("samplesinstalled"));
    } catch (error) {
      this.toast("Samples could not be installed", reduceError(error), "error");
    } finally {
      this.installing = false;
    }
  }

  toast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
  }

  // ---------- state ----------

  get counts() {
    const s = this.status || {};
    return {
      admins: Number(s.adminCount) || 0,
      users: Number(s.userCount) || 0,
      templates: Number(s.templateCount) || 0
    };
  }

  get settings() {
    return (this.status && this.status.settings) || {};
  }

  /**
   * Required steps: done | todo | manual (the Generate action).
   * Settings: default | custom.
   */
  get stepStates() {
    const c = this.counts;
    const done = {
      permissions: c.admins > 0 && c.admins + c.users > 1,
      templates: c.templates > 0 || !!(this.status && this.status.hasSamples),
      maintenance: this.maintenance.scheduled,
      generated: !!(this.status && this.status.hasGenerated)
    };
    const custom = customisedSections(this.settings);
    const steps = STEPS.filter(
      (step) => step.name !== "engine" || this.engineState === "error"
    );
    return steps.map((step) => {
      let state;
      if (step.name === "engine") {
        state = "error";
      } else if (!step.required) {
        state = custom[step.name] ? "custom" : "default";
      } else if (step.name === "action") {
        state = "manual";
      } else {
        state = done[step.name] ? "done" : "todo";
      }
      return { ...step, state };
    });
  }

  get navItems() {
    return this.stepStates.map((s) => ({
      ...s,
      key: s.name,
      ...STATE_VIEW[s.state]
    }));
  }

  get requiredItems() {
    return this.navItems.filter((s) => s.required);
  }

  get settingItems() {
    return this.navItems.filter((s) => !s.required);
  }

  /** Required steps that can be checked and are not done yet (a failing engine counts). */
  get todoCount() {
    return this.stepStates.filter(
      (s) => s.state === "todo" || s.state === "error"
    ).length;
  }

  /** Every required step is done (the Generate action is checked by hand). */
  get isComplete() {
    return !!this.status && this.todoCount === 0;
  }

  get progressLabel() {
    const n = this.todoCount;
    return n ? `${n} step${n === 1 ? "" : "s"} to do` : "Setup complete";
  }

  /** The render engine's one-line status in the header; a failure becomes a step instead. */
  get engineStatusLabel() {
    if (this.engineState === "checking") {
      return "Loading the render engine…";
    }
    return this.engineState === "done" ? this.engineDetail : "";
  }

  get currentStep() {
    return this.navItems.find((s) => s.name === this.activeStep);
  }

  get stepHeading() {
    const s = this.currentStep;
    return s ? s.label : "";
  }

  get stepStateLabel() {
    const s = this.currentStep;
    return s ? s.stateLabel : "";
  }

  get stepBadgeClass() {
    const s = this.currentStep;
    if (s && s.state === "done") {
      return "od-step-state slds-badge slds-theme_success";
    }
    if (s && s.state === "default") {
      return "od-step-state slds-badge slds-badge_lightest";
    }
    if (s && s.state === "error") {
      return "od-step-state slds-badge slds-theme_error";
    }
    return "od-step-state slds-badge";
  }

  get isPermissions() {
    return this.activeStep === "permissions";
  }

  get isTemplates() {
    return this.activeStep === "templates";
  }

  get isAction() {
    return this.activeStep === "action";
  }

  get isMaintenance() {
    return this.activeStep === "maintenance";
  }

  get isEngine() {
    return this.activeStep === "engine";
  }

  get isGenerated() {
    return this.activeStep === "generated";
  }

  get isCollapsed() {
    return this.collapsed === null ? this.isComplete : this.collapsed;
  }

  get hasStatus() {
    return !!this.status && !this.isCollapsed;
  }

  /** Setup is complete and folded to its one-line summary. */
  get showReview() {
    return this.isComplete && this.isCollapsed;
  }

  /** Complete and folded: Review opens the steps instead of the chevron. */
  get showToggle() {
    return !this.showReview;
  }

  get toggleIcon() {
    return this.isCollapsed ? "utility:chevrondown" : "utility:chevronup";
  }

  get toggleLabel() {
    return this.isCollapsed ? "Show setup steps" : "Hide setup steps";
  }

  // permissions view

  get generatedSummary() {
    return this.status && this.status.hasGenerated
      ? "Documents have been generated in this org."
      : "No document has been generated yet.";
  }

  get accessSummary() {
    const c = this.counts;
    return `${c.admins} admin${c.admins === 1 ? "" : "s"} and ${c.users} user${c.users === 1 ? "" : "s"} have Open Documents access.`;
  }

  get userRows() {
    const selected = new Set(this.selectedUserIds);
    return this.users.map((u) => ({
      ...u,
      checked: selected.has(u.id),
      checkLabel: `Select ${u.name}`
    }));
  }

  get hasUsers() {
    return this.users.length > 0;
  }

  get noUsersFound() {
    return (
      !this.searching &&
      !this.searchError &&
      this.searchTerm.trim().length >= 2 &&
      this.users.length === 0
    );
  }

  get assignDisabled() {
    return this.assigning || this.selectedUserIds.length === 0;
  }

  get selectedLabel() {
    const n = this.selectedUserIds.length;
    return n ? `${n} selected` : "Select people to give them access";
  }

  // templates view

  get templatesSummary() {
    const n = this.counts.templates;
    return n
      ? `${n} template${n === 1 ? "" : "s"} in Template Studio${this.status.hasSamples ? ", including the samples" : ""}.`
      : "No templates yet.";
  }

  get installLabel() {
    return this.status && this.status.hasSamples
      ? "Install missing samples"
      : "Install sample templates";
  }

  // generation log view

  get maintenance() {
    const m = (this.status && this.status.maintenance) || {};
    return { scheduled: !!m.scheduled, nextRun: m.nextRun || null };
  }

  get maintenanceSummary() {
    return this.maintenance.scheduled
      ? "Log maintenance is scheduled to run every day."
      : "Log maintenance is not scheduled.";
  }

  get hasNextRun() {
    return !!this.maintenance.nextRun;
  }

  get scheduleLabel() {
    return this.maintenance.scheduled ? "Scheduled" : "Schedule daily";
  }

  get scheduleDisabled() {
    return this.scheduling || this.maintenance.scheduled;
  }
}
