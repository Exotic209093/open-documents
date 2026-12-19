import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import searchUsers from "@salesforce/apex/ODSetupController.searchUsers";
import assignPermissionSet from "@salesforce/apex/ODSetupController.assignPermissionSet";
import saveSettings from "@salesforce/apex/ODSetupController.saveSettings";
import getDeploymentStatus from "@salesforce/apex/ODSetupController.getDeploymentStatus";
import testHostedConnection from "@salesforce/apex/ODSetupController.testHostedConnection";
import scheduleMaintenance from "@salesforce/apex/ODSetupController.scheduleMaintenance";
import getActionPlacement from "@salesforce/apex/ODSetupController.getActionPlacement";
import addActionToLayouts from "@salesforce/apex/ODSetupController.addActionToLayouts";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import { loadEngine, engineInfo } from "c/odDocify";
import {
  formatMs,
  now,
  objectLayoutsUrl,
  reduceError,
  samplesInstalledToast
} from "c/odUtils";

export const SEARCH_DELAY_MS = 300;
export const POLL_MS = 1000;
export const POLL_LIMIT = 90;

/** Objects that ship with the Generate Document quick action. */
export const ACTION_OBJECTS = [
  { apiName: "Account", label: "Account" },
  { apiName: "Contact", label: "Contact" },
  { apiName: "Opportunity", label: "Opportunity" },
  { apiName: "Case", label: "Case" }
];

/** The object's home in Object Manager (its Search Layouts for Salesforce Classic hold the list button). */
export function objectManagerUrl(objectApiName) {
  return `/lightning/setup/ObjectManager/${encodeURIComponent(objectApiName)}/view`;
}

/**
 * Required steps count towards progress. The Generate action is detected from the standard page
 * layouts (ODSetupController.getActionPlacement); when they can't be read it is checked by hand.
 * The render engine is a step only while it fails to load; otherwise it is
 * a status line in the card header. Settings are optional: they read Default or Customised,
 * never Not done.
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

/** Limits for the generation log settings (ODSetupController.saveSettings checks them too). */
export const RETENTION_MAX_DAYS = 3650;
export const ABANDONED_MIN_MINUTES = 5;
export const ABANDONED_MAX_MINUTES = 10080;

const HEX = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const DOMAIN =
  /^\.?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Allowed recipient domains as the server stores them: lowercase, no blanks or duplicates,
 * separated by ", ". Commas, semicolons, spaces and new lines separate entries.
 * @param {string} text
 * @returns {string[]}
 */
export function parseDomains(text) {
  const seen = new Set();
  return String(text || "")
    .split(/[,;\s]+/)
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter((d) => d && !seen.has(d) && seen.add(d));
}
/** ODBranding's fallback colour; only compared against, never used for styling. */
const SLDS_DEFAULT_BRAND = "#0176d3";

/**
 * Setup card on the Open Documents home page (docs/contracts.md, "Setup"), the only setup
 * checklist there. Required steps: permissions, templates, the Generate action, the generation
 * log (retention and the scheduled maintenance job) and a first generated document, plus the
 * render engine while it fails to load. Optional settings: branding, rendering and email.
 * States come from ODSetupController.getStatus and odDocify.loadEngine. When every required
 * step is done the card shows one line, "Setup complete", with a Review button.
 */
export default class OdSetupWizard extends LightningElement {
  /**
   * Whether the user can generate documents, as the host page found out (odHome: whether
   * getMetrics succeeded); undefined while unknown. Only changes the text shown when
   * getStatus fails, so a user with Open Documents User is not told to get it.
   */
  @api canGenerate;

  brandTag = "{{$Brand.*}}";
  actionObjects = ACTION_OBJECTS.map((o) => ({
    ...o,
    url: objectLayoutsUrl(o.apiName),
    objectUrl: objectManagerUrl(o.apiName)
  }));

  /**
   * getActionPlacement rows ({ objectName, layoutFullName, layoutName, hasAction }), or null
   * when they could not be read (no Customize Application, or the call failed).
   */
  placements = null;
  /** Layouts without the action that "Add to selected layouts" covers; all of them by default. */
  unselectedLayouts = [];
  addingAction = false;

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

  // branding, rendering and email forms
  brandForm = {};
  renderForm = {};
  emailForm = {};
  savingSection;
  deployState;
  deployMessage;

  // connection test
  testing = false;
  testResult;

  // samples
  installing = false;

  // generation log
  logForm = {};
  scheduling = false;

  _searchTimer;
  _pollTimer;
  _searchSeq = 0;

  connectedCallback() {
    this.loadStatus();
    this.checkEngine();
  }

  disconnectedCallback() {
    clearTimeout(this._searchTimer);
    clearTimeout(this._pollTimer);
  }

  async loadStatus() {
    this.loading = true;
    try {
      const [status] = await Promise.all([getStatus(), this.loadPlacements()]);
      this.status = status || {};
      this.statusError = null;
      this.resetForms();
      this.openFirstUnfinished();
    } catch (error) {
      this.status = null;
      this.statusError = reduceError(error);
    } finally {
      this.loading = false;
    }
  }

  /** Where the Generate action is. A failure leaves the step to be checked by hand. */
  async loadPlacements() {
    try {
      const rows = await getActionPlacement();
      this.placements = Array.isArray(rows) ? rows : null;
    } catch {
      this.placements = null;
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

  resetForms() {
    const s = (this.status && this.status.settings) || {};
    this.brandForm = {
      brandPrimaryColor: s.brandPrimaryColor || "",
      brandLogoUrl: s.brandLogoUrl || "",
      brandCompanyName: s.brandCompanyName || ""
    };
    this.renderForm = {
      hostedEnabled: !!s.hostedEnabled,
      namedCredential: s.namedCredential || "",
      warnOnNativeFallback: !!s.warnOnNativeFallback,
      publishEvents: s.publishEvents !== false
    };
    this.logForm = {
      retentionDays: s.retentionDays == null ? "" : String(s.retentionDays),
      abandonedAfterMinutes:
        s.abandonedAfterMinutes == null ? "" : String(s.abandonedAfterMinutes)
    };
    this.emailForm = {
      emailFromAddress: s.emailFromAddress || "",
      emailAllowedDomains: s.emailAllowedDomains || "",
      emailFromAutomation: s.emailFromAutomation !== false,
      emailLogActivity: !!s.emailLogActivity
    };
  }

  // ---------- navigation ----------

  handleStepSelect(event) {
    this._stepChosen = true;
    this.activeStep = event.detail.name;
  }

  handleToggle() {
    this.collapsed = !this.isCollapsed;
  }

  handleReview() {
    this.collapsed = false;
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

  // ---------- settings: branding and rendering ----------

  handleBrandField(event) {
    const field = event.target.dataset.field;
    this.brandForm = { ...this.brandForm, [field]: event.target.value };
  }

  handleRenderField(event) {
    const field = event.target.dataset.field;
    const value =
      event.target.type === "toggle" || event.target.type === "checkbox"
        ? event.target.checked
        : event.target.value;
    this.renderForm = { ...this.renderForm, [field]: value };
    this.testResult = null;
  }

  handleSaveBranding() {
    const f = this.brandForm;
    const color = String(f.brandPrimaryColor || "").trim();
    if (color && !HEX.test(color)) {
      this.deployState = "error";
      this.savingSection = "branding";
      this.deployMessage = "Use a colour like #1b5e20.";
      return;
    }
    const logo = String(f.brandLogoUrl || "").trim();
    if (logo && !/^(https:\/\/|\/)/i.test(logo)) {
      this.deployState = "error";
      this.savingSection = "branding";
      this.deployMessage =
        "Use an https:// address or a Salesforce path that starts with /.";
      return;
    }
    this.save("branding", {
      brandPrimaryColor: color || null,
      brandLogoUrl: logo || null,
      brandCompanyName: String(f.brandCompanyName || "").trim() || null
    });
  }

  handleClearBranding() {
    this.brandForm = {
      brandPrimaryColor: "",
      brandLogoUrl: "",
      brandCompanyName: ""
    };
    this.save("branding", {
      brandPrimaryColor: null,
      brandLogoUrl: null,
      brandCompanyName: null
    });
  }

  handleSaveRendering() {
    const f = this.renderForm;
    const nc = String(f.namedCredential || "").trim();
    if (f.hostedEnabled && !nc) {
      this.deployState = "error";
      this.savingSection = "rendering";
      this.deployMessage =
        "Enter the Named Credential that points at your hosted renderer.";
      return;
    }
    if (nc && !/^[A-Za-z][A-Za-z0-9_]*$/.test(nc)) {
      this.deployState = "error";
      this.savingSection = "rendering";
      this.deployMessage =
        "Use the Named Credential's API name: letters, numbers and underscores.";
      return;
    }
    this.save("rendering", {
      hostedEnabled: !!f.hostedEnabled,
      namedCredential: nc || null,
      warnOnNativeFallback: !!f.warnOnNativeFallback,
      publishEvents: !!f.publishEvents
    });
  }

  // ---------- settings: email ----------

  handleEmailField(event) {
    const field = event.target.dataset.field;
    const value =
      event.target.type === "checkbox" || event.target.type === "toggle"
        ? event.target.checked
        : event.target.value;
    this.emailForm = { ...this.emailForm, [field]: value };
  }

  handleSaveEmail() {
    const f = this.emailForm;
    const from = String(f.emailFromAddress || "").trim();
    if (from && !EMAIL.test(from)) {
      this.emailError("Enter one email address, such as billing@example.com.");
      return;
    }
    const domains = parseDomains(f.emailAllowedDomains);
    const bad = domains.find((d) => !DOMAIN.test(d));
    if (bad) {
      this.emailError(
        `"${bad}" is not a domain. Use domains such as example.com, or .example.com to allow its subdomains too.`
      );
      return;
    }
    this.save("email", {
      emailFromAddress: from || null,
      emailAllowedDomains: domains.length ? domains.join(", ") : null,
      emailFromAutomation: !!f.emailFromAutomation,
      emailLogActivity: !!f.emailLogActivity
    });
  }

  emailError(message) {
    this.deployState = "error";
    this.savingSection = "email";
    this.deployMessage = message;
  }

  /**
   * Saves Document_Settings.Default through a metadata deployment and polls until it
   * finishes. Custom metadata changes take a few seconds to deploy.
   */
  async save(section, values) {
    clearTimeout(this._pollTimer);
    this.savingSection = section;
    this.deployState = "saving";
    this.deployMessage = "Saving…";
    const started = now();
    try {
      const deploymentId = await saveSettings({ values });
      this.deployState = "deploying";
      this.deployMessage = "Deploying the settings…";
      await this.poll(deploymentId, started, 0);
    } catch (error) {
      this.deployState = "error";
      this.deployMessage = `The settings were not saved: ${reduceError(error)}`;
    }
  }

  poll(deploymentId, started, attempt, what = "The settings were not saved") {
    return new Promise((resolve) => {
      const tick = async (n) => {
        let result;
        try {
          result = await getDeploymentStatus({ deploymentId });
        } catch (error) {
          result = `Failed: ${reduceError(error)}`;
        }
        const text = String(result || "Pending");
        if (text === "Succeeded") {
          this.deployState = "done";
          this.deployMessage = `Saved in ${formatMs(now() - started)}.`;
          await this.loadStatus();
          resolve();
        } else if (text.startsWith("Failed")) {
          this.deployState = "error";
          this.deployMessage = `${what}: ${text.replace(/^Failed:?\s*/, "") || "the deployment failed."}`;
          resolve();
        } else if (n + 1 >= POLL_LIMIT) {
          this.deployState = "error";
          this.deployMessage =
            "The deployment is taking longer than usual. Check Deployment Status in Setup, then refresh.";
          resolve();
        } else {
          // eslint-disable-next-line @lwc/lwc/no-async-operation
          this._pollTimer = setTimeout(() => tick(n + 1), POLL_MS);
        }
      };
      tick(attempt);
    });
  }

  async handleTestConnection() {
    this.testing = true;
    this.testResult = null;
    try {
      const r = (await testHostedConnection()) || {};
      this.testResult = {
        ok: !!r.ok,
        text: r.ok
          ? `Connected in ${formatMs(r.ms)}${r.message ? `: ${r.message}` : "."}`
          : `Not connected${r.status ? ` (HTTP ${r.status})` : ""}: ${r.message || "no response."}`
      };
    } catch (error) {
      this.testResult = {
        ok: false,
        text: `Not connected: ${reduceError(error)}`
      };
    } finally {
      this.testing = false;
    }
  }

  // ---------- generation log ----------

  handleLogField(event) {
    const field = event.target.dataset.field;
    this.logForm = { ...this.logForm, [field]: event.target.value };
  }

  handleSaveLog() {
    const retention = String(this.logForm.retentionDays ?? "").trim();
    const abandoned = String(this.logForm.abandonedAfterMinutes ?? "").trim();
    const days = Number(retention);
    const minutes = Number(abandoned);
    let problem;
    if (
      retention &&
      !(Number.isInteger(days) && days >= 1 && days <= RETENTION_MAX_DAYS)
    ) {
      problem = `Keep generations for 1 to ${RETENTION_MAX_DAYS.toLocaleString("en-US")} days, or leave it blank to keep them all.`;
    } else if (
      abandoned &&
      !(
        Number.isInteger(minutes) &&
        minutes >= ABANDONED_MIN_MINUTES &&
        minutes <= ABANDONED_MAX_MINUTES
      )
    ) {
      problem = `Use ${ABANDONED_MIN_MINUTES} to ${ABANDONED_MAX_MINUTES.toLocaleString("en-US")} minutes, or leave it blank for 60.`;
    }
    if (problem) {
      this.deployState = "error";
      this.savingSection = "log";
      this.deployMessage = problem;
      return;
    }
    this.save("log", {
      retentionDays: retention ? days : null,
      abandonedAfterMinutes: abandoned ? minutes : null
    });
  }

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

  // ---------- Generate action ----------

  handleLayoutCheck(event) {
    const name = event.target.dataset.layout;
    const rest = this.unselectedLayouts.filter((n) => n !== name);
    this.unselectedLayouts = event.target.checked ? rest : [...rest, name];
  }

  /** Adds the action to the selected layouts in one deployment and polls it like a settings save. */
  async handleAddAction() {
    const layoutFullNames = this.selectedLayouts;
    if (!layoutFullNames.length) {
      return;
    }
    clearTimeout(this._pollTimer);
    this.addingAction = true;
    this.savingSection = "action";
    this.deployState = "saving";
    this.deployMessage = "Adding the action…";
    const started = now();
    try {
      const deploymentId = await addActionToLayouts({ layoutFullNames });
      if (deploymentId) {
        this.deployState = "deploying";
        this.deployMessage = "Deploying the page layouts…";
        await this.poll(deploymentId, started, 0, "The action was not added");
      } else {
        // Every layout already had it.
        this.deployState = "done";
        this.deployMessage = "The layouts already have the action.";
        await this.loadStatus();
      }
    } catch (error) {
      this.deployState = "error";
      this.deployMessage = `The action was not added: ${reduceError(error)}`;
    } finally {
      this.addingAction = false;
    }
  }

  // ---------- templates ----------

  async handleInstallSamples() {
    this.installing = true;
    try {
      const result = await installSamples();
      this.dispatchEvent(new ShowToastEvent(samplesInstalledToast(result)));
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
   * ODBranding.get() values. Accepts camelCase or lower-case keys (Brand.toMap()).
   * Without a `source` key, the source is inferred: overrides saved here, else a
   * colour that differs from the SLDS default means a custom theme was found.
   */
  get branding() {
    const raw = (this.status && this.status.branding) || {};
    const read = (key) => {
      return raw[key] !== undefined ? raw[key] : raw[key.toLowerCase()];
    };
    const s = this.settings;
    let source = read("source");
    if (!source) {
      if (s.brandPrimaryColor || s.brandLogoUrl || s.brandCompanyName) {
        source = "settings";
      } else {
        const color = String(read("primaryColor") || "").toLowerCase();
        source = color && color !== SLDS_DEFAULT_BRAND ? "theme" : "default";
      }
    }
    return {
      primaryColor: read("primaryColor"),
      textColor: read("textColor"),
      logoUrl: read("logoUrl"),
      companyName: read("companyName"),
      source
    };
  }

  /**
   * Required steps: done | todo | manual (the Generate action when its layouts can't be read).
   * Settings: default | custom.
   */
  get stepStates() {
    const c = this.counts;
    const s = this.settings;
    const done = {
      permissions: c.admins > 0 && c.admins + c.users > 1,
      templates: c.templates > 0 || !!(this.status && this.status.hasSamples),
      maintenance: this.maintenance.scheduled,
      generated: !!(this.status && this.status.hasGenerated)
    };
    const custom = {
      // Any saved override; ODBranding sets source to "settings" only for the colour.
      branding: !!(s.brandPrimaryColor || s.brandLogoUrl || s.brandCompanyName),
      rendering:
        !!s.hostedEnabled ||
        !!s.namedCredential ||
        s.warnOnNativeFallback === false ||
        s.publishEvents === false,
      email:
        !!s.emailFromAddress ||
        !!s.emailAllowedDomains ||
        s.emailFromAutomation === false ||
        !!s.emailLogActivity
    };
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
        state = this.hasPlacements
          ? this.placements.every((p) => p.hasAction)
            ? "done"
            : "todo"
          : "manual";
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

  /** Every required step is done (a hand-checked Generate action doesn't count against it). */
  get isComplete() {
    return !!this.status && this.todoCount === 0;
  }

  /** Required steps that can't be detected (the Generate action, when its layouts can't be read). */
  get manualCount() {
    return this.stepStates.filter((s) => s.state === "manual").length;
  }

  /** "3 steps to do, 1 to check by hand"; the hand-checked step is never counted as done. */
  get progressLabel() {
    const n = this.todoCount;
    const m = this.manualCount;
    const checked = n
      ? `${n} step${n === 1 ? "" : "s"} to do`
      : "Setup complete";
    return m ? `${checked}, ${m} to check by hand` : checked;
  }

  /**
   * Why the steps are not shown when getStatus fails. A user who can generate but not run
   * setup (Open Documents User) is told so; the permission set hint is only for users the
   * host page found cannot generate either.
   */
  get setupErrorMessage() {
    const prefix = "Setup is for Open Documents admins.";
    if (this.canGenerate === true) {
      return /ODSetupController/.test(this.statusError || "")
        ? `${prefix} You can generate documents; ask an admin if a setting needs to change.`
        : `${prefix} ${this.statusError}`;
    }
    const hint =
      this.canGenerate === false
        ? " To generate documents, you need the Open Documents User or Open Documents Admin permission set."
        : "";
    return `${prefix} ${this.statusError}${hint}`;
  }

  /** An engine failure outside the steps, for when they are not shown (no setup access, or folded). */
  get showEngineError() {
    return this.engineState === "error" && !this.hasStatus;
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

  get isBranding() {
    return this.activeStep === "branding";
  }

  get isRendering() {
    return this.activeStep === "rendering";
  }

  get isTemplates() {
    return this.activeStep === "templates";
  }

  get isEmail() {
    return this.activeStep === "email";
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

  // branding view

  get swatchStyle() {
    const b = this.branding;
    // The sample shows the org's own resolved brand values, not package colours.
    return HEX.test(b.primaryColor || "")
      ? `background-color: ${b.primaryColor}`
      : "";
  }

  get swatchTextStyle() {
    const b = this.branding;
    return HEX.test(b.textColor || "") ? `color: ${b.textColor}` : "";
  }

  get brandSourceLabel() {
    switch (this.branding.source) {
      case "settings":
        return "From the overrides below";
      case "theme":
        return "From your org's Lightning theme";
      default:
        return "Salesforce defaults: no theme or overrides found";
    }
  }

  get brandColorLabel() {
    return this.branding.primaryColor || "";
  }

  get hasLogo() {
    return !!this.branding.logoUrl;
  }

  // rendering view

  get hostedFieldsDisabled() {
    return !this.renderForm.hostedEnabled;
  }

  get testDisabled() {
    return (
      this.testing ||
      !this.settings.hostedEnabled ||
      !this.settings.namedCredential
    );
  }

  /** The hosted renderer is on but has no Named Credential, so automation can't use it. */
  get hostedMissingCredential() {
    return !!this.settings.hostedEnabled && !this.settings.namedCredential;
  }

  get testHint() {
    return this.testDisabled && !this.testing
      ? "Save a Named Credential with the hosted renderer switched on to test it."
      : "";
  }

  get testClass() {
    if (!this.testResult) {
      return "";
    }
    return this.testResult.ok
      ? "od-test-result slds-text-color_success slds-m-top_x-small"
      : "od-test-result slds-text-color_error slds-m-top_x-small";
  }

  // deployment status per section

  get isSaving() {
    return this.deployState === "saving" || this.deployState === "deploying";
  }

  get brandingSaveState() {
    return this.savingSection === "branding" ? this.deployView : null;
  }

  get renderingSaveState() {
    return this.savingSection === "rendering" ? this.deployView : null;
  }

  get logSaveState() {
    return this.savingSection === "log" ? this.deployView : null;
  }

  get emailSaveState() {
    return this.savingSection === "email" ? this.deployView : null;
  }

  get actionSaveState() {
    return this.savingSection === "action" ? this.deployView : null;
  }

  get deployView() {
    if (!this.deployState) {
      return null;
    }
    return {
      busy: this.isSaving,
      message: this.deployMessage,
      className:
        this.deployState === "error"
          ? "od-deploy slds-text-color_error slds-m-top_x-small"
          : "od-deploy slds-text-color_weak slds-m-top_x-small",
      state: this.deployState
    };
  }

  // Generate action view

  /** The standard layouts could be read and at least one exists. */
  get hasPlacements() {
    return Array.isArray(this.placements) && this.placements.length > 0;
  }

  get placementRows() {
    const unselected = new Set(this.unselectedLayouts);
    return (this.placements || []).map((p) => ({
      ...p,
      hasAction: !!p.hasAction,
      checked: !p.hasAction && !unselected.has(p.layoutFullName),
      stateLabel: p.hasAction ? "Added" : "Not added",
      title: `${p.objectName}: ${p.layoutName}`,
      checkLabel: `Add the action to ${p.layoutName}`
    }));
  }

  get selectedLayouts() {
    return this.placementRows
      .filter((r) => r.checked)
      .map((r) => r.layoutFullName);
  }

  get hasMissingLayouts() {
    return this.placementRows.some((r) => !r.hasAction);
  }

  get addActionDisabled() {
    return this.addingAction || this.selectedLayouts.length === 0;
  }

  get actionSummary() {
    const rows = this.placementRows;
    const added = rows.filter((r) => r.hasAction).length;
    return added === rows.length
      ? `Every listed page layout has the Generate Document action (${rows.length} of ${rows.length}).`
      : `${added} of ${rows.length} page layouts have the Generate Document action. Add it to the rest in one step:`;
  }

  /** Without the layouts (no access, or none of the standard names) the manual steps stay open. */
  get actionManualIntro() {
    return Array.isArray(this.placements)
      ? "None of the standard page layouts of Account, Contact, Opportunity or Case were found. Add the Generate Document action to your own layouts by hand:"
      : "The page layouts could not be checked from here. Add the Generate Document action to each layout your users work with:";
  }

  get showOtherWays() {
    return !this.hasPlacements;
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

  get emailNote() {
    return this.status && this.status.emailDeliverability === false
      ? "E-mail deliverability is off in this org, so users can't e-mail documents yet. An admin can change it in Setup, Deliverability."
      : "";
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
