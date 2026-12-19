import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import saveSettings from "@salesforce/apex/ODSetupController.saveSettings";
import getDeploymentStatus from "@salesforce/apex/ODSetupController.getDeploymentStatus";
import testHostedConnection from "@salesforce/apex/ODSetupController.testHostedConnection";
import scheduleMaintenance from "@salesforce/apex/ODSetupController.scheduleMaintenance";
import { customisedSettings, formatMs, now, reduceError } from "c/odUtils";

export const POLL_MS = 1000;
export const POLL_LIMIT = 90;

/** The sections, in order; `name` is the `c__section` value on the Home tab. */
export const SECTIONS = [
  { name: "branding", label: "Branding" },
  { name: "rendering", label: "Rendering" },
  { name: "email", label: "Email" },
  { name: "log", label: "Generation log" }
];

const STATE_VIEW = {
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

/** The section a `c__section` value names, or the first one. */
export function sectionName(value) {
  const name = String(value || "").toLowerCase();
  return SECTIONS.some((s) => s.name === name) ? name : SECTIONS[0].name;
}

/** ODBranding's fallback colour; only compared against, never used for styling. */
const SLDS_DEFAULT_BRAND = "#0176d3";

/**
 * The Settings tab of the Open Documents home page (docs/contracts.md, "Setup"): Branding,
 * Rendering, Email and Generation log, one section at a time. Values come from
 * ODSetupController.getStatus; each section saves Document_Settings.Default through
 * ODSetupController.saveSettings and polls the deployment. Fires `sectionchange`
 * ({ section }) when the user picks a section and `saved` after a save or a new schedule.
 */
export default class OdSettings extends LightningElement {
  brandTag = "{{$Brand.*}}";

  status;
  statusError;
  loading = true;
  activeSection = SECTIONS[0].name;

  brandForm = {};
  renderForm = {};
  emailForm = {};
  logForm = {};
  savingSection;
  deployState;
  deployMessage;

  // connection test
  testing = false;
  testResult;

  scheduling = false;

  _pollTimer;

  /** The section to show: branding, rendering, email or log. Anything else shows the first. */
  @api
  get section() {
    return this.activeSection;
  }

  set section(value) {
    this.activeSection = sectionName(value);
  }

  connectedCallback() {
    this.loadStatus();
  }

  disconnectedCallback() {
    clearTimeout(this._pollTimer);
  }

  async loadStatus() {
    this.loading = true;
    try {
      this.status = (await getStatus()) || {};
      this.statusError = null;
      this.resetForms();
    } catch (error) {
      this.status = null;
      this.statusError = reduceError(error);
    } finally {
      this.loading = false;
    }
  }

  resetForms() {
    const s = this.settings;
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

  handleSectionSelect(event) {
    const section = sectionName(event.detail.name);
    this.activeSection = section;
    this.dispatchEvent(
      new CustomEvent("sectionchange", { detail: { section } })
    );
  }

  // ---------- branding and rendering ----------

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
      this.formError("branding", "Use a colour like #1b5e20.");
      return;
    }
    const logo = String(f.brandLogoUrl || "").trim();
    if (logo && !/^(https:\/\/|\/)/i.test(logo)) {
      this.formError(
        "branding",
        "Use an https:// address or a Salesforce path that starts with /."
      );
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
      this.formError(
        "rendering",
        "Enter the Named Credential that points at your hosted renderer."
      );
      return;
    }
    if (nc && !/^[A-Za-z][A-Za-z0-9_]*$/.test(nc)) {
      this.formError(
        "rendering",
        "Use the Named Credential's API name: letters, numbers and underscores."
      );
      return;
    }
    this.save("rendering", {
      hostedEnabled: !!f.hostedEnabled,
      namedCredential: nc || null,
      warnOnNativeFallback: !!f.warnOnNativeFallback,
      publishEvents: !!f.publishEvents
    });
  }

  // ---------- email ----------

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
      this.formError(
        "email",
        "Enter one email address, such as billing@example.com."
      );
      return;
    }
    const domains = parseDomains(f.emailAllowedDomains);
    const bad = domains.find((d) => !DOMAIN.test(d));
    if (bad) {
      this.formError(
        "email",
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

  /** A value the form refuses before anything is sent. */
  formError(section, message) {
    this.deployState = "error";
    this.savingSection = section;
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

  poll(deploymentId, started, attempt) {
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
          this.dispatchEvent(new CustomEvent("saved"));
          resolve();
        } else if (text.startsWith("Failed")) {
          this.deployState = "error";
          this.deployMessage = `The settings were not saved: ${text.replace(/^Failed:?\s*/, "") || "the deployment failed."}`;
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
      this.formError("log", problem);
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
      this.dispatchEvent(new CustomEvent("saved"));
    } catch (error) {
      this.toast("Not scheduled", reduceError(error), "error");
    } finally {
      this.scheduling = false;
    }
  }

  toast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
  }

  // ---------- view ----------

  get hasStatus() {
    return !!this.status;
  }

  get settings() {
    return (this.status && this.status.settings) || {};
  }

  /** Users without ODSetupController access (Open Documents User) are told who can change settings. */
  get errorMessage() {
    const prefix = "Settings are for Open Documents admins.";
    return /ODSetupController/.test(this.statusError || "")
      ? `${prefix} Ask an admin if a setting needs to change.`
      : `${prefix} ${this.statusError}`;
  }

  get navItems() {
    const custom = customisedSettings(this.settings);
    return SECTIONS.map((s) => {
      const state = custom[s.name] ? "custom" : "default";
      return { ...s, state, ...STATE_VIEW[state] };
    });
  }

  get currentSection() {
    return this.navItems.find((s) => s.name === this.activeSection);
  }

  get sectionHeading() {
    return this.currentSection.label;
  }

  get sectionStateLabel() {
    return this.currentSection.stateLabel;
  }

  get sectionBadgeClass() {
    return this.currentSection.state === "default"
      ? "od-section-state slds-badge slds-badge_lightest"
      : "od-section-state slds-badge";
  }

  get isBranding() {
    return this.activeSection === "branding";
  }

  get isRendering() {
    return this.activeSection === "rendering";
  }

  get isEmail() {
    return this.activeSection === "email";
  }

  get isLog() {
    return this.activeSection === "log";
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

  get isSaving() {
    return this.deployState === "saving" || this.deployState === "deploying";
  }

  /** The save or validation message of the section on screen, or null. */
  get saveState() {
    if (!this.deployState || this.savingSection !== this.activeSection) {
      return null;
    }
    return {
      message: this.deployMessage,
      className:
        this.deployState === "error"
          ? "od-deploy slds-text-color_error slds-m-top_x-small"
          : "od-deploy slds-text-color_weak slds-m-top_x-small",
      state: this.deployState
    };
  }

  get emailNote() {
    return this.status && this.status.emailDeliverability === false
      ? "E-mail deliverability is off in this org, so users can't e-mail documents yet. An admin can change it in Setup, Deliverability."
      : "";
  }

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
