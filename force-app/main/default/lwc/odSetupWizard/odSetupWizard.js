import { LightningElement, api } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import searchUsers from "@salesforce/apex/ODSetupController.searchUsers";
import assignPermissionSet from "@salesforce/apex/ODSetupController.assignPermissionSet";
import getDeploymentStatus from "@salesforce/apex/ODSetupController.getDeploymentStatus";
import scheduleMaintenance from "@salesforce/apex/ODSetupController.scheduleMaintenance";
import getActionPlacement from "@salesforce/apex/ODSetupController.getActionPlacement";
import addActionToLayouts from "@salesforce/apex/ODSetupController.addActionToLayouts";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import { loadEngine, engineInfo } from "c/odDocify";
import {
  customisedSettings,
  formatLabel,
  formatMs,
  now,
  objectLayoutsUrl,
  reduceError,
  samplesInstalledToast
} from "c/odUtils";
import LABEL_TITLE from "@salesforce/label/c.OD_Setup_Title";
import LABEL_REVIEW from "@salesforce/label/c.OD_Setup_Review";
import LABEL_CHECK_AGAIN from "@salesforce/label/c.OD_Setup_CheckAgain";
import LABEL_CHECKING from "@salesforce/label/c.OD_Setup_Checking";
import LABEL_REQUIRED_STEPS from "@salesforce/label/c.OD_Setup_RequiredSteps";
import LABEL_SETTINGS from "@salesforce/label/c.OD_Setup_Settings";
import LABEL_ENGINE_HELP from "@salesforce/label/c.OD_Setup_EngineHelp";
import LABEL_OWN_ACCESS from "@salesforce/label/c.OD_Setup_OwnAccess";
import LABEL_FIND_PEOPLE from "@salesforce/label/c.OD_Setup_FindPeople";
import LABEL_FIND_PEOPLE_PLACEHOLDER from "@salesforce/label/c.OD_Setup_FindPeoplePlaceholder";
import LABEL_NO_USERS from "@salesforce/label/c.OD_Setup_NoUsers";
import LABEL_BADGE_ADMIN from "@salesforce/label/c.OD_Setup_BadgeAdmin";
import LABEL_BADGE_USER from "@salesforce/label/c.OD_Setup_BadgeUser";
import LABEL_GIVE_USER from "@salesforce/label/c.OD_Setup_GiveUser";
import LABEL_GIVE_ADMIN from "@salesforce/label/c.OD_Setup_GiveAdmin";
import LABEL_ACCESS_HELP from "@salesforce/label/c.OD_Setup_AccessHelp";
import LABEL_SAMPLES_HELP from "@salesforce/label/c.OD_Setup_SamplesHelp";
import LABEL_LAYOUT_ADDED from "@salesforce/label/c.OD_Setup_LayoutAdded";
import LABEL_LAYOUT_NOT_ADDED from "@salesforce/label/c.OD_Setup_LayoutNotAdded";
import LABEL_ADD_TO_LAYOUTS from "@salesforce/label/c.OD_Setup_AddToLayouts";
import LABEL_OTHER_WAYS from "@salesforce/label/c.OD_Setup_OtherWays";
import LABEL_OTHER_STEP1 from "@salesforce/label/c.OD_Setup_OtherStep1";
import LABEL_OTHER_STEP2 from "@salesforce/label/c.OD_Setup_OtherStep2";
import LABEL_OTHER_STEP3 from "@salesforce/label/c.OD_Setup_OtherStep3";
import LABEL_PAGE_LAYOUTS from "@salesforce/label/c.OD_Setup_PageLayouts";
import LABEL_DYNAMIC_ACTIONS_HELP from "@salesforce/label/c.OD_Setup_DynamicActionsHelp";
import LABEL_BULK_HEADING from "@salesforce/label/c.OD_Setup_BulkHeading";
import LABEL_BULK_HELP from "@salesforce/label/c.OD_Setup_BulkHelp";
import LABEL_OBJECT_MANAGER from "@salesforce/label/c.OD_Setup_ObjectManager";
import LABEL_FIRST_DOCUMENT_HELP from "@salesforce/label/c.OD_Setup_FirstDocumentHelp";
import LABEL_LOG_HELP from "@salesforce/label/c.OD_Setup_LogHelp";
import LABEL_NEXT_RUN from "@salesforce/label/c.OD_Setup_NextRun";
import LABEL_JOB_HELP from "@salesforce/label/c.OD_Setup_JobHelp";
import LABEL_CHANGE_RETENTION from "@salesforce/label/c.OD_Setup_ChangeRetention";
import LABEL_STEP_ENGINE from "@salesforce/label/c.OD_Setup_StepEngine";
import LABEL_STEP_PERMISSIONS from "@salesforce/label/c.OD_Setup_StepPermissions";
import LABEL_STEP_TEMPLATES from "@salesforce/label/c.OD_Setup_StepTemplates";
import LABEL_STEP_ACTION from "@salesforce/label/c.OD_Setup_StepAction";
import LABEL_STEP_LOG from "@salesforce/label/c.OD_Setup_StepLog";
import LABEL_STEP_FIRST_DOCUMENT from "@salesforce/label/c.OD_Setup_StepFirstDocument";
import LABEL_STEP_BRANDING from "@salesforce/label/c.OD_Setup_StepBranding";
import LABEL_STEP_RENDERING from "@salesforce/label/c.OD_Setup_StepRendering";
import LABEL_STEP_EMAIL from "@salesforce/label/c.OD_Setup_StepEmail";
import LABEL_STATE_DONE from "@salesforce/label/c.OD_Setup_StateDone";
import LABEL_STATE_NOT_DONE from "@salesforce/label/c.OD_Setup_StateNotDone";
import LABEL_STATE_PROBLEM from "@salesforce/label/c.OD_Setup_StateProblem";
import LABEL_STATE_MANUAL from "@salesforce/label/c.OD_Setup_StateManual";
import LABEL_STATE_DEFAULT from "@salesforce/label/c.OD_Setup_StateDefault";
import LABEL_STATE_CUSTOMISED from "@salesforce/label/c.OD_Setup_StateCustomised";
import LABEL_ENGINE_LOADING from "@salesforce/label/c.OD_Setup_EngineLoading";
import LABEL_ENGINE_LOADED from "@salesforce/label/c.OD_Setup_EngineLoaded";
import LABEL_ENGINE_FAILED from "@salesforce/label/c.OD_Setup_EngineFailed";
import LABEL_ACCESS_GIVEN_TITLE from "@salesforce/label/c.OD_Setup_AccessGivenTitle";
import LABEL_ACCESS_USER_ONE from "@salesforce/label/c.OD_Setup_AccessUserOne";
import LABEL_ACCESS_USER_MANY from "@salesforce/label/c.OD_Setup_AccessUserMany";
import LABEL_ACCESS_ADMIN_ONE from "@salesforce/label/c.OD_Setup_AccessAdminOne";
import LABEL_ACCESS_ADMIN_MANY from "@salesforce/label/c.OD_Setup_AccessAdminMany";
import LABEL_ACCESS_NOT_GIVEN from "@salesforce/label/c.OD_Setup_AccessNotGiven";
import LABEL_SAVED_IN from "@salesforce/label/c.OD_Setup_SavedIn";
import LABEL_ACTION_NOT_ADDED from "@salesforce/label/c.OD_Setup_ActionNotAdded";
import LABEL_DEPLOYMENT_FAILED from "@salesforce/label/c.OD_Setup_DeploymentFailed";
import LABEL_DEPLOYMENT_SLOW from "@salesforce/label/c.OD_Setup_DeploymentSlow";
import LABEL_ADDING_ACTION from "@salesforce/label/c.OD_Setup_AddingAction";
import LABEL_DEPLOYING_LAYOUTS from "@salesforce/label/c.OD_Setup_DeployingLayouts";
import LABEL_ALREADY_HAS_ACTION from "@salesforce/label/c.OD_Setup_AlreadyHasAction";
import LABEL_SCHEDULED_TITLE from "@salesforce/label/c.OD_Setup_ScheduledTitle";
import LABEL_SCHEDULED_MESSAGE from "@salesforce/label/c.OD_Setup_ScheduledMessage";
import LABEL_NOT_SCHEDULED from "@salesforce/label/c.OD_Setup_NotScheduled";
import LABEL_SAMPLES_FAILED from "@salesforce/label/c.OD_Setup_SamplesFailed";
import LABEL_SETTING_LINK from "@salesforce/label/c.OD_Setup_SettingLink";
import LABEL_TO_DO_ONE from "@salesforce/label/c.OD_Setup_ToDoOne";
import LABEL_TO_DO_MANY from "@salesforce/label/c.OD_Setup_ToDoMany";
import LABEL_COMPLETE from "@salesforce/label/c.OD_Setup_Complete";
import LABEL_TO_DO_ONE_MANUAL from "@salesforce/label/c.OD_Setup_ToDoOneManual";
import LABEL_TO_DO_MANY_MANUAL from "@salesforce/label/c.OD_Setup_ToDoManyManual";
import LABEL_COMPLETE_MANUAL from "@salesforce/label/c.OD_Setup_CompleteManual";
import LABEL_ADMINS_ONLY from "@salesforce/label/c.OD_Setup_AdminsOnly";
import LABEL_ADMINS_ONLY_CAN_GENERATE from "@salesforce/label/c.OD_Setup_AdminsOnlyCanGenerate";
import LABEL_ADMINS_ONLY_NEEDS_ACCESS from "@salesforce/label/c.OD_Setup_AdminsOnlyNeedsAccess";
import LABEL_SHOW_STEPS from "@salesforce/label/c.OD_Setup_ShowSteps";
import LABEL_HIDE_STEPS from "@salesforce/label/c.OD_Setup_HideSteps";
import LABEL_GENERATED_YES from "@salesforce/label/c.OD_Setup_GeneratedYes";
import LABEL_GENERATED_NO from "@salesforce/label/c.OD_Setup_GeneratedNo";
import LABEL_ACCESS_ONE_ONE from "@salesforce/label/c.OD_Setup_AccessOneOne";
import LABEL_ACCESS_ONE_MANY from "@salesforce/label/c.OD_Setup_AccessOneMany";
import LABEL_ACCESS_MANY_ONE from "@salesforce/label/c.OD_Setup_AccessManyOne";
import LABEL_ACCESS_MANY_MANY from "@salesforce/label/c.OD_Setup_AccessManyMany";
import LABEL_SELECT_USER from "@salesforce/label/c.OD_Setup_SelectUser";
import LABEL_SELECTED_COUNT from "@salesforce/label/c.OD_Setup_SelectedCount";
import LABEL_SELECT_PEOPLE from "@salesforce/label/c.OD_Setup_SelectPeople";
import LABEL_ADD_ACTION_TO from "@salesforce/label/c.OD_Setup_AddActionTo";
import LABEL_ACTION_ALL from "@salesforce/label/c.OD_Setup_ActionAll";
import LABEL_ACTION_SOME from "@salesforce/label/c.OD_Setup_ActionSome";
import LABEL_ACTION_MANUAL_NONE from "@salesforce/label/c.OD_Setup_ActionManualNone";
import LABEL_ACTION_MANUAL_UNREAD from "@salesforce/label/c.OD_Setup_ActionManualUnread";
import LABEL_TEMPLATES_ONE from "@salesforce/label/c.OD_Setup_TemplatesOne";
import LABEL_TEMPLATES_MANY from "@salesforce/label/c.OD_Setup_TemplatesMany";
import LABEL_TEMPLATES_ONE_SAMPLES from "@salesforce/label/c.OD_Setup_TemplatesOneSamples";
import LABEL_TEMPLATES_MANY_SAMPLES from "@salesforce/label/c.OD_Setup_TemplatesManySamples";
import LABEL_NO_TEMPLATES from "@salesforce/label/c.OD_Setup_NoTemplates";
import LABEL_INSTALL_MISSING from "@salesforce/label/c.OD_Setup_InstallMissing";
import LABEL_INSTALL_SAMPLES from "@salesforce/label/c.OD_Setup_InstallSamples";
import LABEL_LOG_SCHEDULED from "@salesforce/label/c.OD_Setup_LogScheduled";
import LABEL_LOG_NOT_SCHEDULED from "@salesforce/label/c.OD_Setup_LogNotScheduled";
import LABEL_SCHEDULE_DONE from "@salesforce/label/c.OD_Setup_ScheduleDone";
import LABEL_SCHEDULE_DAILY from "@salesforce/label/c.OD_Setup_ScheduleDaily";

/** Text the template reads as {label.name}. */
const LABELS = {
  title: LABEL_TITLE,
  review: LABEL_REVIEW,
  checkAgain: LABEL_CHECK_AGAIN,
  checking: LABEL_CHECKING,
  requiredSteps: LABEL_REQUIRED_STEPS,
  settings: LABEL_SETTINGS,
  engineHelp: LABEL_ENGINE_HELP,
  ownAccess: LABEL_OWN_ACCESS,
  findPeople: LABEL_FIND_PEOPLE,
  findPeoplePlaceholder: LABEL_FIND_PEOPLE_PLACEHOLDER,
  noUsers: LABEL_NO_USERS,
  badgeAdmin: LABEL_BADGE_ADMIN,
  badgeUser: LABEL_BADGE_USER,
  giveUser: LABEL_GIVE_USER,
  giveAdmin: LABEL_GIVE_ADMIN,
  accessHelp: LABEL_ACCESS_HELP,
  samplesHelp: LABEL_SAMPLES_HELP,
  layoutAdded: LABEL_LAYOUT_ADDED,
  addToLayouts: LABEL_ADD_TO_LAYOUTS,
  otherWays: LABEL_OTHER_WAYS,
  otherStep1: LABEL_OTHER_STEP1,
  otherStep2: LABEL_OTHER_STEP2,
  otherStep3: LABEL_OTHER_STEP3,
  pageLayouts: LABEL_PAGE_LAYOUTS,
  dynamicActionsHelp: LABEL_DYNAMIC_ACTIONS_HELP,
  bulkHeading: LABEL_BULK_HEADING,
  bulkHelp: LABEL_BULK_HELP,
  objectManager: LABEL_OBJECT_MANAGER,
  firstDocumentHelp: LABEL_FIRST_DOCUMENT_HELP,
  logHelp: LABEL_LOG_HELP,
  nextRun: LABEL_NEXT_RUN,
  jobHelp: LABEL_JOB_HELP,
  changeRetention: LABEL_CHANGE_RETENTION
};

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
 * a status line in the card header. Settings are optional and are edited on the Settings tab
 * (odSettings); here each is a link that reads Default or Customised, never Not done.
 */
const STEPS = [
  { name: "engine", label: LABEL_STEP_ENGINE, required: true },
  { name: "permissions", label: LABEL_STEP_PERMISSIONS, required: true },
  { name: "templates", label: LABEL_STEP_TEMPLATES, required: true },
  { name: "action", label: LABEL_STEP_ACTION, required: true },
  { name: "maintenance", label: LABEL_STEP_LOG, required: true },
  { name: "generated", label: LABEL_STEP_FIRST_DOCUMENT, required: true },
  { name: "branding", label: LABEL_STEP_BRANDING, required: false },
  { name: "rendering", label: LABEL_STEP_RENDERING, required: false },
  { name: "email", label: LABEL_STEP_EMAIL, required: false }
];

const STATE_VIEW = {
  done: { iconName: "utility:success", stateLabel: LABEL_STATE_DONE },
  todo: {
    iconName: "utility:routing_offline",
    stateLabel: LABEL_STATE_NOT_DONE
  },
  error: { iconName: "utility:error", stateLabel: LABEL_STATE_PROBLEM },
  manual: { iconName: "utility:info", stateLabel: LABEL_STATE_MANUAL },
  default: { iconName: "utility:settings", stateLabel: LABEL_STATE_DEFAULT },
  custom: { iconName: "utility:edit", stateLabel: LABEL_STATE_CUSTOMISED }
};

/**
 * Setup card on the Open Documents home page (docs/contracts.md, "Setup"), the only setup
 * checklist there. Required steps: permissions, templates, the Generate action, the generation
 * log (retention and the scheduled maintenance job) and a first generated document, plus the
 * render engine while it fails to load. Optional settings (branding, rendering and email) and
 * the retention settings are links that fire `opensettings` ({ section }) for the host page.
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

  label = LABELS;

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

  // page layout deployment (the Generate action)
  savingSection;
  deployState;
  deployMessage;

  // samples
  installing = false;

  // generation log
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
      this.engineDetail = formatLabel(LABEL_ENGINE_LOADED, formatMs(ms));
      if (this.activeStep === "engine") {
        // The step goes away once the engine loads.
        this.activeStep = "permissions";
      }
    } catch (error) {
      this.engineState = "error";
      this.engineDetail = formatLabel(LABEL_ENGINE_FAILED, reduceError(error));
      if (!this._stepChosen) {
        this._stepChosen = true;
        this.activeStep = "engine";
      }
    }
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

  /** Checks setup again without telling the host, for when a setting was saved elsewhere. */
  @api
  refresh() {
    return this.loadStatus();
  }

  /** A settings link: the host page opens that section of its Settings tab. */
  handleOpenSettings(event) {
    const section = event.currentTarget.dataset.section;
    this.dispatchEvent(
      new CustomEvent("opensettings", { detail: { section } })
    );
  }

  handleRefresh() {
    this.loadStatus();
    this.checkEngine();
    // The home page reloads its Activity card too.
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
      const given =
        which === "Admin"
          ? n === 1
            ? LABEL_ACCESS_ADMIN_ONE
            : LABEL_ACCESS_ADMIN_MANY
          : n === 1
            ? LABEL_ACCESS_USER_ONE
            : LABEL_ACCESS_USER_MANY;
      this.toast(LABEL_ACCESS_GIVEN_TITLE, formatLabel(given, n), "success");
      this.selectedUserIds = [];
      await Promise.all([this.runSearch(), this.loadStatus()]);
    } catch (error) {
      this.toast(LABEL_ACCESS_NOT_GIVEN, reduceError(error), "error");
    } finally {
      this.assigning = false;
    }
  }

  /**
   * Polls a page layout deployment until it finishes, then checks setup again. `failed` is the
   * label for a failure, with {0} for the reason.
   */
  poll(deploymentId, started, attempt, failed) {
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
          resolve();
        } else if (text.startsWith("Failed")) {
          this.deployState = "error";
          this.deployMessage = formatLabel(
            failed,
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

  async handleScheduleMaintenance() {
    this.scheduling = true;
    try {
      const info = (await scheduleMaintenance()) || {};
      this.status = { ...this.status, maintenance: info };
      this.toast(LABEL_SCHEDULED_TITLE, LABEL_SCHEDULED_MESSAGE, "success");
    } catch (error) {
      this.toast(LABEL_NOT_SCHEDULED, reduceError(error), "error");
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
    this.deployMessage = LABEL_ADDING_ACTION;
    const started = now();
    try {
      const deploymentId = await addActionToLayouts({ layoutFullNames });
      if (deploymentId) {
        this.deployState = "deploying";
        this.deployMessage = LABEL_DEPLOYING_LAYOUTS;
        await this.poll(deploymentId, started, 0, LABEL_ACTION_NOT_ADDED);
      } else {
        // Every layout already had it.
        this.deployState = "done";
        this.deployMessage = LABEL_ALREADY_HAS_ACTION;
        await this.loadStatus();
      }
    } catch (error) {
      this.deployState = "error";
      this.deployMessage = formatLabel(
        LABEL_ACTION_NOT_ADDED,
        reduceError(error)
      );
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
      this.toast(LABEL_SAMPLES_FAILED, reduceError(error), "error");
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
    const custom = customisedSettings(s);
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
    return this.navItems
      .filter((s) => !s.required)
      .map((s) => ({
        ...s,
        linkLabel: formatLabel(LABEL_SETTING_LINK, s.label, s.stateLabel)
      }));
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
    if (!n) {
      return m ? formatLabel(LABEL_COMPLETE_MANUAL, m) : LABEL_COMPLETE;
    }
    if (m) {
      return formatLabel(
        n === 1 ? LABEL_TO_DO_ONE_MANUAL : LABEL_TO_DO_MANY_MANUAL,
        n,
        m
      );
    }
    return formatLabel(n === 1 ? LABEL_TO_DO_ONE : LABEL_TO_DO_MANY, n);
  }

  /**
   * Why the steps are not shown when getStatus fails. A user who can generate but not run
   * setup (Open Documents User) is told so; the permission set hint is only for users the
   * host page found cannot generate either.
   */
  get setupErrorMessage() {
    if (this.canGenerate === true) {
      return /ODSetupController/.test(this.statusError || "")
        ? LABEL_ADMINS_ONLY_CAN_GENERATE
        : formatLabel(LABEL_ADMINS_ONLY, this.statusError);
    }
    return formatLabel(
      this.canGenerate === false
        ? LABEL_ADMINS_ONLY_NEEDS_ACCESS
        : LABEL_ADMINS_ONLY,
      this.statusError
    );
  }

  /** An engine failure outside the steps, for when they are not shown (no setup access, or folded). */
  get showEngineError() {
    return this.engineState === "error" && !this.hasStatus;
  }

  /** The render engine's one-line status in the header; a failure becomes a step instead. */
  get engineStatusLabel() {
    if (this.engineState === "checking") {
      return LABEL_ENGINE_LOADING;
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
    return this.isCollapsed ? LABEL_SHOW_STEPS : LABEL_HIDE_STEPS;
  }

  // permissions view

  get generatedSummary() {
    return this.status && this.status.hasGenerated
      ? LABEL_GENERATED_YES
      : LABEL_GENERATED_NO;
  }

  get accessSummary() {
    const c = this.counts;
    const oneUser = c.users === 1;
    const summary =
      c.admins === 1
        ? oneUser
          ? LABEL_ACCESS_ONE_ONE
          : LABEL_ACCESS_ONE_MANY
        : oneUser
          ? LABEL_ACCESS_MANY_ONE
          : LABEL_ACCESS_MANY_MANY;
    return formatLabel(summary, c.admins, c.users);
  }

  get userRows() {
    const selected = new Set(this.selectedUserIds);
    return this.users.map((u) => ({
      ...u,
      checked: selected.has(u.id),
      checkLabel: formatLabel(LABEL_SELECT_USER, u.name)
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
    return n ? formatLabel(LABEL_SELECTED_COUNT, n) : LABEL_SELECT_PEOPLE;
  }

  // deployment status

  get isSaving() {
    return this.deployState === "saving" || this.deployState === "deploying";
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
      stateLabel: p.hasAction ? LABEL_LAYOUT_ADDED : LABEL_LAYOUT_NOT_ADDED,
      title: `${p.objectName}: ${p.layoutName}`,
      checkLabel: formatLabel(LABEL_ADD_ACTION_TO, p.layoutName)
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
      ? formatLabel(LABEL_ACTION_ALL, rows.length)
      : formatLabel(LABEL_ACTION_SOME, added, rows.length);
  }

  /** Without the layouts (no access, or none of the standard names) the manual steps stay open. */
  get actionManualIntro() {
    return Array.isArray(this.placements)
      ? LABEL_ACTION_MANUAL_NONE
      : LABEL_ACTION_MANUAL_UNREAD;
  }

  get showOtherWays() {
    return !this.hasPlacements;
  }

  // templates view

  get templatesSummary() {
    const n = this.counts.templates;
    if (!n) {
      return LABEL_NO_TEMPLATES;
    }
    const one = n === 1;
    const summary = this.status.hasSamples
      ? one
        ? LABEL_TEMPLATES_ONE_SAMPLES
        : LABEL_TEMPLATES_MANY_SAMPLES
      : one
        ? LABEL_TEMPLATES_ONE
        : LABEL_TEMPLATES_MANY;
    return formatLabel(summary, n);
  }

  get installLabel() {
    return this.status && this.status.hasSamples
      ? LABEL_INSTALL_MISSING
      : LABEL_INSTALL_SAMPLES;
  }

  // generation log view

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
      ? LABEL_SCHEDULE_DONE
      : LABEL_SCHEDULE_DAILY;
  }

  get scheduleDisabled() {
    return this.scheduling || this.maintenance.scheduled;
  }
}
