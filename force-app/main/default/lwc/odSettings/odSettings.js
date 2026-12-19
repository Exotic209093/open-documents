import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import saveSettings from "@salesforce/apex/ODSetupController.saveSettings";
import getDeploymentStatus from "@salesforce/apex/ODSetupController.getDeploymentStatus";
import testHostedConnection from "@salesforce/apex/ODSetupController.testHostedConnection";
import scheduleMaintenance from "@salesforce/apex/ODSetupController.scheduleMaintenance";
import {
  customisedSettings,
  formatLabel,
  formatMs,
  now,
  reduceError
} from "c/odUtils";
import LABEL_TITLE from "@salesforce/label/c.OD_Settings_Title";
import LABEL_LOADING from "@salesforce/label/c.OD_Settings_Loading";
import LABEL_SECTION_BRANDING from "@salesforce/label/c.OD_Settings_SectionBranding";
import LABEL_SECTION_RENDERING from "@salesforce/label/c.OD_Settings_SectionRendering";
import LABEL_SECTION_EMAIL from "@salesforce/label/c.OD_Settings_SectionEmail";
import LABEL_SECTION_LOG from "@salesforce/label/c.OD_Settings_SectionLog";
import LABEL_STATE_DEFAULT from "@salesforce/label/c.OD_Settings_StateDefault";
import LABEL_STATE_CUSTOMISED from "@salesforce/label/c.OD_Settings_StateCustomised";
import LABEL_ADMINS_ONLY from "@salesforce/label/c.OD_Settings_AdminsOnly";
import LABEL_ADMINS_ONLY_ASK from "@salesforce/label/c.OD_Settings_AdminsOnlyAsk";
import LABEL_SAVING from "@salesforce/label/c.OD_Settings_Saving";
import LABEL_DEPLOYING from "@salesforce/label/c.OD_Settings_Deploying";
import LABEL_SAVED_IN from "@salesforce/label/c.OD_Settings_SavedIn";
import LABEL_NOT_SAVED from "@salesforce/label/c.OD_Settings_NotSaved";
import LABEL_DEPLOYMENT_FAILED from "@salesforce/label/c.OD_Settings_DeploymentFailed";
import LABEL_DEPLOYMENT_SLOW from "@salesforce/label/c.OD_Settings_DeploymentSlow";
import LABEL_BRAND_INTRO from "@salesforce/label/c.OD_Settings_BrandIntro";
import LABEL_BRAND_LOGO_ALT from "@salesforce/label/c.OD_Settings_BrandLogoAlt";
import LABEL_BRAND_OVERRIDES from "@salesforce/label/c.OD_Settings_BrandOverrides";
import LABEL_BRAND_COLOR from "@salesforce/label/c.OD_Settings_BrandColor";
import LABEL_BRAND_COMPANY from "@salesforce/label/c.OD_Settings_BrandCompany";
import LABEL_BRAND_LOGO_URL from "@salesforce/label/c.OD_Settings_BrandLogoUrl";
import LABEL_BRAND_LOGO_URL_PLACEHOLDER from "@salesforce/label/c.OD_Settings_BrandLogoUrlPlaceholder";
import LABEL_BRAND_SAVE from "@salesforce/label/c.OD_Settings_BrandSave";
import LABEL_BRAND_CLEAR from "@salesforce/label/c.OD_Settings_BrandClear";
import LABEL_BRAND_BAD_COLOR from "@salesforce/label/c.OD_Settings_BrandBadColor";
import LABEL_BRAND_BAD_LOGO from "@salesforce/label/c.OD_Settings_BrandBadLogo";
import LABEL_BRAND_FROM_SETTINGS from "@salesforce/label/c.OD_Settings_BrandFromSettings";
import LABEL_BRAND_FROM_THEME from "@salesforce/label/c.OD_Settings_BrandFromTheme";
import LABEL_BRAND_FROM_DEFAULT from "@salesforce/label/c.OD_Settings_BrandFromDefault";
import LABEL_RENDER_INTRO from "@salesforce/label/c.OD_Settings_RenderIntro";
import LABEL_HOSTED_NO_CREDENTIAL from "@salesforce/label/c.OD_Settings_HostedNoCredential";
import LABEL_HOSTED from "@salesforce/label/c.OD_Settings_Hosted";
import LABEL_TOGGLE_ON from "@salesforce/label/c.OD_Settings_ToggleOn";
import LABEL_TOGGLE_OFF from "@salesforce/label/c.OD_Settings_ToggleOff";
import LABEL_NAMED_CREDENTIAL from "@salesforce/label/c.OD_Settings_NamedCredential";
import LABEL_NAMED_CREDENTIAL_HELP from "@salesforce/label/c.OD_Settings_NamedCredentialHelp";
import LABEL_WARN_FALLBACK from "@salesforce/label/c.OD_Settings_WarnFallback";
import LABEL_PUBLISH_EVENTS from "@salesforce/label/c.OD_Settings_PublishEvents";
import LABEL_PUBLISH_EVENTS_HELP from "@salesforce/label/c.OD_Settings_PublishEventsHelp";
import LABEL_RENDER_SAVE from "@salesforce/label/c.OD_Settings_RenderSave";
import LABEL_TEST_CONNECTION from "@salesforce/label/c.OD_Settings_TestConnection";
import LABEL_TESTING from "@salesforce/label/c.OD_Settings_Testing";
import LABEL_TEST_HINT from "@salesforce/label/c.OD_Settings_TestHint";
import LABEL_CONNECTED_IN from "@salesforce/label/c.OD_Settings_ConnectedIn";
import LABEL_CONNECTED_IN_MESSAGE from "@salesforce/label/c.OD_Settings_ConnectedInMessage";
import LABEL_NOT_CONNECTED from "@salesforce/label/c.OD_Settings_NotConnected";
import LABEL_NOT_CONNECTED_STATUS from "@salesforce/label/c.OD_Settings_NotConnectedStatus";
import LABEL_NO_RESPONSE from "@salesforce/label/c.OD_Settings_NoResponse";
import LABEL_NO_CREDENTIAL from "@salesforce/label/c.OD_Settings_NoCredential";
import LABEL_BAD_CREDENTIAL from "@salesforce/label/c.OD_Settings_BadCredential";
import LABEL_EMAIL_OK from "@salesforce/label/c.OD_Settings_EmailOk";
import LABEL_EMAIL_OFF from "@salesforce/label/c.OD_Settings_EmailOff";
import LABEL_EMAIL_FROM from "@salesforce/label/c.OD_Settings_EmailFrom";
import LABEL_EMAIL_FROM_HELP from "@salesforce/label/c.OD_Settings_EmailFromHelp";
import LABEL_EMAIL_DOMAINS from "@salesforce/label/c.OD_Settings_EmailDomains";
import LABEL_EMAIL_DOMAINS_PLACEHOLDER from "@salesforce/label/c.OD_Settings_EmailDomainsPlaceholder";
import LABEL_EMAIL_DOMAINS_HELP from "@salesforce/label/c.OD_Settings_EmailDomainsHelp";
import LABEL_EMAIL_AUTOMATION from "@salesforce/label/c.OD_Settings_EmailAutomation";
import LABEL_EMAIL_ACTIVITY from "@salesforce/label/c.OD_Settings_EmailActivity";
import LABEL_EMAIL_SAVE from "@salesforce/label/c.OD_Settings_EmailSave";
import LABEL_EMAIL_BAD_FROM from "@salesforce/label/c.OD_Settings_EmailBadFrom";
import LABEL_EMAIL_BAD_DOMAIN from "@salesforce/label/c.OD_Settings_EmailBadDomain";
import LABEL_LOG_INTRO from "@salesforce/label/c.OD_Settings_LogIntro";
import LABEL_LOG_RETENTION from "@salesforce/label/c.OD_Settings_LogRetention";
import LABEL_LOG_RETENTION_PLACEHOLDER from "@salesforce/label/c.OD_Settings_LogRetentionPlaceholder";
import LABEL_LOG_RETENTION_HELP from "@salesforce/label/c.OD_Settings_LogRetentionHelp";
import LABEL_LOG_ABANDONED from "@salesforce/label/c.OD_Settings_LogAbandoned";
import LABEL_LOG_ABANDONED_HELP from "@salesforce/label/c.OD_Settings_LogAbandonedHelp";
import LABEL_LOG_SAVE from "@salesforce/label/c.OD_Settings_LogSave";
import LABEL_LOG_BAD_RETENTION from "@salesforce/label/c.OD_Settings_LogBadRetention";
import LABEL_LOG_BAD_ABANDONED from "@salesforce/label/c.OD_Settings_LogBadAbandoned";
import LABEL_LOG_SCHEDULED from "@salesforce/label/c.OD_Settings_LogScheduled";
import LABEL_LOG_NOT_SCHEDULED from "@salesforce/label/c.OD_Settings_LogNotScheduled";
import LABEL_LOG_NEXT_RUN from "@salesforce/label/c.OD_Settings_LogNextRun";
import LABEL_LOG_SCHEDULE_DONE from "@salesforce/label/c.OD_Settings_LogScheduleDone";
import LABEL_LOG_SCHEDULE_DAILY from "@salesforce/label/c.OD_Settings_LogScheduleDaily";
import LABEL_LOG_JOB_HELP from "@salesforce/label/c.OD_Settings_LogJobHelp";
import LABEL_LOG_SCHEDULED_TITLE from "@salesforce/label/c.OD_Settings_LogScheduledTitle";
import LABEL_LOG_SCHEDULED_MESSAGE from "@salesforce/label/c.OD_Settings_LogScheduledMessage";
import LABEL_LOG_NOT_SCHEDULED_TITLE from "@salesforce/label/c.OD_Settings_LogNotScheduledTitle";

/** Text the template reads as {label.name}. */
const LABELS = {
  title: LABEL_TITLE,
  loading: LABEL_LOADING,
  brandLogoAlt: LABEL_BRAND_LOGO_ALT,
  brandOverrides: LABEL_BRAND_OVERRIDES,
  brandColor: LABEL_BRAND_COLOR,
  brandCompany: LABEL_BRAND_COMPANY,
  brandLogoUrl: LABEL_BRAND_LOGO_URL,
  brandLogoUrlPlaceholder: LABEL_BRAND_LOGO_URL_PLACEHOLDER,
  brandSave: LABEL_BRAND_SAVE,
  brandClear: LABEL_BRAND_CLEAR,
  renderIntro: LABEL_RENDER_INTRO,
  hostedNoCredential: LABEL_HOSTED_NO_CREDENTIAL,
  hosted: LABEL_HOSTED,
  toggleOn: LABEL_TOGGLE_ON,
  toggleOff: LABEL_TOGGLE_OFF,
  namedCredential: LABEL_NAMED_CREDENTIAL,
  namedCredentialHelp: LABEL_NAMED_CREDENTIAL_HELP,
  warnFallback: LABEL_WARN_FALLBACK,
  publishEvents: LABEL_PUBLISH_EVENTS,
  publishEventsHelp: LABEL_PUBLISH_EVENTS_HELP,
  renderSave: LABEL_RENDER_SAVE,
  testConnection: LABEL_TEST_CONNECTION,
  testing: LABEL_TESTING,
  emailOk: LABEL_EMAIL_OK,
  emailFrom: LABEL_EMAIL_FROM,
  emailFromHelp: LABEL_EMAIL_FROM_HELP,
  emailDomains: LABEL_EMAIL_DOMAINS,
  emailDomainsPlaceholder: LABEL_EMAIL_DOMAINS_PLACEHOLDER,
  emailDomainsHelp: LABEL_EMAIL_DOMAINS_HELP,
  emailAutomation: LABEL_EMAIL_AUTOMATION,
  emailActivity: LABEL_EMAIL_ACTIVITY,
  emailSave: LABEL_EMAIL_SAVE,
  logIntro: LABEL_LOG_INTRO,
  logRetention: LABEL_LOG_RETENTION,
  logRetentionPlaceholder: LABEL_LOG_RETENTION_PLACEHOLDER,
  logRetentionHelp: LABEL_LOG_RETENTION_HELP,
  logAbandoned: LABEL_LOG_ABANDONED,
  logAbandonedHelp: LABEL_LOG_ABANDONED_HELP,
  logSave: LABEL_LOG_SAVE,
  logNextRun: LABEL_LOG_NEXT_RUN,
  logJobHelp: LABEL_LOG_JOB_HELP
};

export const POLL_MS = 1000;
export const POLL_LIMIT = 90;

/** The sections, in order; `name` is the `c__section` value on the Home tab. */
export const SECTIONS = [
  { name: "branding", label: LABEL_SECTION_BRANDING },
  { name: "rendering", label: LABEL_SECTION_RENDERING },
  { name: "email", label: LABEL_SECTION_EMAIL },
  { name: "log", label: LABEL_SECTION_LOG }
];

const STATE_VIEW = {
  default: { iconName: "utility:settings", stateLabel: LABEL_STATE_DEFAULT },
  custom: { iconName: "utility:edit", stateLabel: LABEL_STATE_CUSTOMISED }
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
  label = LABELS;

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
      this.formError("branding", LABEL_BRAND_BAD_COLOR);
      return;
    }
    const logo = String(f.brandLogoUrl || "").trim();
    if (logo && !/^(https:\/\/|\/)/i.test(logo)) {
      this.formError("branding", LABEL_BRAND_BAD_LOGO);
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
      this.formError("rendering", LABEL_NO_CREDENTIAL);
      return;
    }
    if (nc && !/^[A-Za-z][A-Za-z0-9_]*$/.test(nc)) {
      this.formError("rendering", LABEL_BAD_CREDENTIAL);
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
      this.formError("email", LABEL_EMAIL_BAD_FROM);
      return;
    }
    const domains = parseDomains(f.emailAllowedDomains);
    const bad = domains.find((d) => !DOMAIN.test(d));
    if (bad) {
      this.formError("email", formatLabel(LABEL_EMAIL_BAD_DOMAIN, bad));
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
    this.deployMessage = LABEL_SAVING;
    const started = now();
    try {
      const deploymentId = await saveSettings({ values });
      this.deployState = "deploying";
      this.deployMessage = LABEL_DEPLOYING;
      await this.poll(deploymentId, started, 0);
    } catch (error) {
      this.deployState = "error";
      this.deployMessage = formatLabel(LABEL_NOT_SAVED, reduceError(error));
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
          this.deployMessage = formatLabel(
            LABEL_SAVED_IN,
            formatMs(now() - started)
          );
          await this.loadStatus();
          this.dispatchEvent(new CustomEvent("saved"));
          resolve();
        } else if (text.startsWith("Failed")) {
          this.deployState = "error";
          this.deployMessage = formatLabel(
            LABEL_NOT_SAVED,
            text.replace(/^Failed:?\s*/, "") || LABEL_DEPLOYMENT_FAILED
          );
          resolve();
        } else if (n + 1 >= POLL_LIMIT) {
          this.deployState = "error";
          this.deployMessage = LABEL_DEPLOYMENT_SLOW;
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
      let text;
      if (r.ok) {
        text = r.message
          ? formatLabel(LABEL_CONNECTED_IN_MESSAGE, formatMs(r.ms), r.message)
          : formatLabel(LABEL_CONNECTED_IN, formatMs(r.ms));
      } else {
        const reason = r.message || LABEL_NO_RESPONSE;
        text = r.status
          ? formatLabel(LABEL_NOT_CONNECTED_STATUS, r.status, reason)
          : formatLabel(LABEL_NOT_CONNECTED, reason);
      }
      this.testResult = { ok: !!r.ok, text };
    } catch (error) {
      this.testResult = {
        ok: false,
        text: formatLabel(LABEL_NOT_CONNECTED, reduceError(error))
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
      problem = formatLabel(
        LABEL_LOG_BAD_RETENTION,
        RETENTION_MAX_DAYS.toLocaleString("en-US")
      );
    } else if (
      abandoned &&
      !(
        Number.isInteger(minutes) &&
        minutes >= ABANDONED_MIN_MINUTES &&
        minutes <= ABANDONED_MAX_MINUTES
      )
    ) {
      problem = formatLabel(
        LABEL_LOG_BAD_ABANDONED,
        ABANDONED_MIN_MINUTES,
        ABANDONED_MAX_MINUTES.toLocaleString("en-US")
      );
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
        LABEL_LOG_SCHEDULED_TITLE,
        LABEL_LOG_SCHEDULED_MESSAGE,
        "success"
      );
      this.dispatchEvent(new CustomEvent("saved"));
    } catch (error) {
      this.toast(LABEL_LOG_NOT_SCHEDULED_TITLE, reduceError(error), "error");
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
    return /ODSetupController/.test(this.statusError || "")
      ? LABEL_ADMINS_ONLY_ASK
      : formatLabel(LABEL_ADMINS_ONLY, this.statusError);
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
        return LABEL_BRAND_FROM_SETTINGS;
      case "theme":
        return LABEL_BRAND_FROM_THEME;
      default:
        return LABEL_BRAND_FROM_DEFAULT;
    }
  }

  /** The intro sentence around the brand tag, which the template shows as code. */
  get brandIntro() {
    const [before, after = ""] = LABEL_BRAND_INTRO.split("{0}");
    return { before, after };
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
    return this.testDisabled && !this.testing ? LABEL_TEST_HINT : "";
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
      ? LABEL_EMAIL_OFF
      : "";
  }

  get maintenance() {
    const m = (this.status && this.status.maintenance) || {};
    return { scheduled: !!m.scheduled, nextRun: m.nextRun || null };
  }

  get maintenanceSummary() {
    return this.maintenance.scheduled
      ? LABEL_LOG_SCHEDULED
      : LABEL_LOG_NOT_SCHEDULED;
  }

  get hasNextRun() {
    return !!this.maintenance.nextRun;
  }

  get scheduleLabel() {
    return this.maintenance.scheduled
      ? LABEL_LOG_SCHEDULE_DONE
      : LABEL_LOG_SCHEDULE_DAILY;
  }

  get scheduleDisabled() {
    return this.scheduling || this.maintenance.scheduled;
  }
}
