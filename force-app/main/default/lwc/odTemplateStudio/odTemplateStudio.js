import { LightningElement, wire } from "lwc";
import { CurrentPageReference } from "lightning/navigation";
import { getRecord, getFieldValue } from "lightning/uiRecordApi";
import BODY_FIELD from "@salesforce/schema/Document_Template_Version__c.Body_Html__c";
import CSS_FIELD from "@salesforce/schema/Document_Template_Version__c.Css__c";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import getTemplate from "@salesforce/apex/ODTemplateController.getTemplate";
import saveDraft from "@salesforce/apex/ODTemplateController.saveDraft";
import publish from "@salesforce/apex/ODTemplateController.publish";
import validate from "@salesforce/apex/ODTemplateController.validate";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import saveSourceDocx from "@salesforce/apex/ODTemplateController.saveSourceDocx";
import { formatMs, normalizeFormat, now, pick, reduceError } from "c/odUtils";

export const AUTOSAVE_MS = 1500;
export const VALIDATE_MS = 500;

const EDITOR_TABS = new Set(["visual", "code"]);

/**
 * Accepts TemplateDetail.template as an SObject-style map (API names) or an inner class (camelCase).
 * @param {object} t
 * @param {string} fallbackId
 */
export function normalizeTemplate(t, fallbackId) {
  const src = t || {};
  const margin = pick(src, ["Margin_mm__c", "marginMm"]);
  return {
    id: pick(src, ["Id", "id"]) || fallbackId,
    name: pick(src, ["Name", "name"]) || "",
    rootObject: pick(src, ["Root_Object__c", "rootObject"]),
    description: pick(src, ["Description__c", "description"]) || "",
    pageSize: pick(src, ["Page_Size__c", "pageSize"]) || "A4",
    orientation: pick(src, ["Orientation__c", "orientation"]) || "Portrait",
    marginMm: margin === undefined ? null : Number(margin),
    fileNamePattern:
      pick(src, ["File_Name_Pattern__c", "fileNamePattern"]) || "",
    preferredRenderer:
      pick(src, ["Preferred_Renderer__c", "preferredRenderer"]) || "Auto",
    active: !!pick(src, ["Active__c", "active"]),
    outputFormat: normalizeFormat(
      pick(src, ["Output_Format__c", "outputFormat"])
    ),
    emailSubject: pick(src, ["Email_Subject__c", "emailSubject"]) || "",
    emailBody: pick(src, ["Email_Body__c", "emailBody"]) || "",
    activeVersionId: pick(src, ["Active_Version__c", "activeVersionId"]),
    locked: !!pick(src, ["Locked__c", "locked"]),
    requiredPermission:
      pick(src, ["Required_Permission__c", "requiredPermission"]) || "",
    // Older servers don't send canEdit: treat the template as editable.
    canEdit: pick(src, ["canEdit"]) !== false,
    canManageLocked: !!pick(src, ["canManageLocked"])
  };
}

/**
 * ValidationResult.warnings as objects ({ message, line, column, source, feature, severity,
 * count }); plain strings are accepted too.
 * @param {Array<object|string>} list
 */
export function normalizeWarnings(list) {
  return (Array.isArray(list) ? list : [])
    .filter((w) => w)
    .map((w) => {
      if (typeof w === "string") {
        return { message: w, severity: "warning", source: "html" };
      }
      return {
        ...w,
        source: w.source === "css" ? "css" : "html",
        severity: w.severity === "info" ? "info" : "warning"
      };
    });
}

/**
 * Text for one warning in the summary under the editor tabs.
 * @param {object} w normalised warning
 */
function warningText(w) {
  const where = w.line
    ? `Line ${w.line}, column ${w.column || 1}${w.source === "css" ? " of the CSS" : ""}: `
    : "";
  const more = w.count > 1 ? ` (${w.count} places)` : "";
  return `${where}${w.message}${more}`;
}

export default class OdTemplateStudio extends LightningElement {
  templateId;
  template;
  versions = [];
  draftId;
  draftVersionNumber;
  bodyHtml = "";
  css = "";
  loadingTemplate = false;
  loadError;

  activeTab = "visual";
  mode = "visual";
  leftTab = "templates";

  saveState = "idle";
  savedAt;
  saveError;
  errors = [];
  validationWarnings = [];
  publishing = false;
  importing = false;
  pageSettings = {};
  /** Version whose body is loaded when the template has no draft (getTemplate returns draft: null). */
  baseVersionId;
  baseVersionNumber;
  baseLoaded = false;

  _saveTimer;
  _validateTimer;
  _savePromise;
  _validateSeq = 0;
  _pendingInsert;
  _pendingJump;
  _loadSeq = 0;

  @wire(CurrentPageReference)
  wiredPageRef(ref) {
    const id = ref && ref.state && ref.state.c__templateId;
    if (id && id !== this.templateId) {
      this.selectTemplate(id);
    }
  }

  @wire(getRecord, {
    recordId: "$baseVersionId",
    fields: [BODY_FIELD, CSS_FIELD]
  })
  wiredBaseVersion({ data }) {
    // Only fill the editors if the user has not started typing.
    if (!data || this.draftId || this.saveState !== "idle") {
      return;
    }
    this.bodyHtml = getFieldValue(data, BODY_FIELD) || "";
    this.css = getFieldValue(data, CSS_FIELD) || "";
    this.baseLoaded = true;
    this.validateNow();
  }

  disconnectedCallback() {
    clearTimeout(this._saveTimer);
    clearTimeout(this._validateTimer);
    if (this.saveState === "dirty") {
      this.saveNow();
    }
  }

  renderedCallback() {
    if (this._pendingInsert && EDITOR_TABS.has(this.activeTab)) {
      const snippet = this._pendingInsert;
      this._pendingInsert = null;
      this.insertInto(this.activeTab, snippet);
    }
    if (this._pendingJump) {
      const { tab, line, column } = this._pendingJump;
      const editor = tab === "css" ? this.refs.css : this.refs.code;
      if (editor && this.activeTab === tab) {
        this._pendingJump = null;
        editor.jumpTo(line, column);
      }
    }
  }

  // ---------- loading ----------

  handleTemplateSelect(event) {
    this.selectTemplate(event.detail.id);
  }

  async selectTemplate(id) {
    if (!id) {
      return;
    }
    if (this.saveState === "dirty" || this.saveState === "saving") {
      await this.saveNow();
    }
    clearTimeout(this._saveTimer);
    clearTimeout(this._validateTimer);
    const seq = ++this._loadSeq;
    this.templateId = id;
    this.loadingTemplate = true;
    this.loadError = null;
    try {
      const detail = await getTemplate({ templateId: id });
      if (seq !== this._loadSeq) {
        return;
      }
      this.applyDetail(detail, id);
      this.leftTab = "fields";
      this.validateNow();
    } catch (error) {
      if (seq === this._loadSeq) {
        this.loadError = reduceError(error);
        this.template = null;
      }
    } finally {
      if (seq === this._loadSeq) {
        this.loadingTemplate = false;
      }
    }
  }

  applyDetail(detail, id) {
    const d = detail || {};
    this.template = normalizeTemplate(d.template, id);
    const draft = d.draft || {};
    this.draftId = draft.id || null;
    this.draftVersionNumber = draft.versionNumber;
    this.bodyHtml = draft.bodyHtml || "";
    this.css = draft.css || "";
    this.versions = d.versions || [];
    this.baseLoaded = false;
    this.baseVersionId = null;
    this.baseVersionNumber = null;
    if (!d.draft && this.versions.length) {
      const base =
        this.versions.find((v) => v.id === this.template.activeVersionId) ||
        [...this.versions].sort(
          (a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)
        )[0];
      this.baseVersionId = base.id;
      this.baseVersionNumber = base.versionNumber;
    }
    this.saveState = "idle";
    this.saveError = null;
    this.errors = [];
    this.validationWarnings = [];
    this.pageSettings = {
      pageSize: this.template.pageSize,
      orientation: this.template.orientation,
      marginMm: this.template.marginMm
    };
  }

  async reloadDetail() {
    const detail = await getTemplate({ templateId: this.templateId });
    const d = detail || {};
    this.template = normalizeTemplate(d.template, this.templateId);
    this.versions = d.versions || [];
    const draft = d.draft || {};
    this.draftId = draft.id || null;
    this.draftVersionNumber = draft.versionNumber;
  }

  // ---------- editing ----------

  handleBodyChange(event) {
    if (this.readOnly) {
      return;
    }
    this.bodyHtml = event.detail.value;
    this.markDirty();
    this.scheduleValidate();
  }

  handleCssChange(event) {
    if (this.readOnly) {
      return;
    }
    this.css = event.detail.value;
    this.markDirty();
    this.scheduleValidate();
  }

  markDirty() {
    if (!this.templateId || this.readOnly) {
      return;
    }
    this.saveState = "dirty";
    clearTimeout(this._saveTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._saveTimer = setTimeout(() => this.saveNow(), AUTOSAVE_MS);
  }

  async saveNow() {
    clearTimeout(this._saveTimer);
    if (!this.templateId) {
      return undefined;
    }
    if (this._savePromise) {
      // A save is running: save again when it finishes if anything changed.
      await this._savePromise;
      if (this.saveState === "dirty") {
        return this.saveNow();
      }
      return undefined;
    }
    if (this.saveState !== "dirty" && this.saveState !== "error") {
      return undefined;
    }
    const body = this.bodyHtml;
    const css = this.css;
    const hadDraft = !!this.draftId;
    this.saveState = "saving";
    this._savePromise = (async () => {
      try {
        const id = await saveDraft({
          templateId: this.templateId,
          bodyHtml: body,
          css
        });
        this.draftId = id || this.draftId;
        this.savedAt = new Date();
        this.saveError = null;
        const changed = body !== this.bodyHtml || css !== this.css;
        this.saveState = changed ? "dirty" : "saved";
        if (changed) {
          this.markDirty();
        }
        if (!hadDraft) {
          this.reloadDetail().catch(() => {
            // The version list refreshes on the next load.
          });
        }
      } catch (error) {
        this.saveState = "error";
        this.saveError = reduceError(error);
      }
    })();
    try {
      await this._savePromise;
    } finally {
      this._savePromise = null;
    }
    return this.draftId;
  }

  handleRetrySave() {
    this.saveNow();
  }

  scheduleValidate() {
    clearTimeout(this._validateTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._validateTimer = setTimeout(() => this.validateNow(), VALIDATE_MS);
  }

  async validateNow() {
    clearTimeout(this._validateTimer);
    const seq = ++this._validateSeq;
    try {
      const res = await validate({
        bodyHtml: this.bodyHtml,
        css: this.css,
        templateId: this.templateId
      });
      if (seq !== this._validateSeq) {
        return;
      }
      this.errors = (res && res.errors) || [];
      this.validationWarnings = normalizeWarnings(res && res.warnings);
    } catch {
      // Validation is advisory here; publish validates again on the server.
      if (seq === this._validateSeq) {
        this.errors = [];
      }
    }
  }

  // ---------- inserting from the field picker ----------

  handleInsert(event) {
    if (this.readOnly) {
      return;
    }
    const snippet = event.detail;
    if (EDITOR_TABS.has(this.activeTab)) {
      this.insertInto(this.activeTab, snippet);
    } else {
      this._pendingInsert = snippet;
      this.activeTab = this.mode;
    }
  }

  insertInto(tab, snippet) {
    if (tab === "visual") {
      const visual = this.refs.visual;
      if (visual) {
        visual.insertSnippet(snippet);
      }
    } else {
      const code = this.refs.code;
      if (code) {
        code.insertText(snippet.text);
      }
    }
  }

  // ---------- tabs ----------

  handleTabActive(event) {
    const value = event.target.value;
    if (this._pendingJump && this._pendingJump.tab !== value) {
      this._pendingJump = null;
    }
    this.activeTab = value;
    if (EDITOR_TABS.has(value)) {
      this.mode = value;
    }
  }

  handleLeftTab(event) {
    this.leftTab = event.target.value;
  }

  // ---------- settings ----------

  handleSettingsChange(event) {
    const s = event.detail.settings;
    this.pageSettings = {
      pageSize: s.pageSize,
      orientation: s.orientation,
      marginMm: s.marginMm
    };
  }

  handleSettingsSaved(event) {
    const s = event.detail.settings;
    this.template = { ...this.template, ...s };
    this.pageSettings = {
      pageSize: s.pageSize,
      orientation: s.orientation,
      marginMm: s.marginMm
    };
    // The preferred renderer sets the severity of native renderer warnings.
    this.validateNow();
    const list = this.refs.list;
    if (list) {
      list.refresh();
    }
  }

  // ---------- Word import ----------

  /**
   * Replaces the draft with an imported Word document (odStudioWordImport `import` event),
   * saves it, applies the document's page settings if asked, then stores the original
   * .docx on the draft version.
   */
  async handleWordImport(event) {
    const d = event.detail || {};
    if (!this.templateId || this.importing || this.readOnly) {
      return;
    }
    this.importing = true;
    const started = now();
    const notes = [];
    try {
      this.bodyHtml = d.html || "";
      this.css = d.css || "";
      this.baseLoaded = false;
      this.saveState = "dirty";
      const draftId = await this.saveNow();
      if (this.saveState === "error" || !draftId) {
        throw new Error(`The draft could not be saved: ${this.saveError}`);
      }
      this.validateNow();
      const page = d.pageSettings;
      if (page) {
        await this.applyImportedPageSettings(page, notes);
      }
      if (d.base64Docx) {
        try {
          await saveSourceDocx({
            versionId: draftId,
            fileName: d.fileName,
            base64Docx: d.base64Docx
          });
        } catch (error) {
          notes.push(
            `The original Word file was not stored: ${reduceError(error)}`
          );
        }
      } else if (d.fileName) {
        notes.push(
          "The original Word file is over 3 MB, so it was not stored."
        );
      }
      const n = d.tagCount || 0;
      this.toast(
        "Word document imported",
        [
          `${d.fileName} is now the draft (${n} merge field${n === 1 ? "" : "s"}, converted in ${formatMs(d.importMs)}, saved in ${formatMs(now() - started)}).`,
          ...notes
        ].join(" "),
        notes.length ? "warning" : "success"
      );
    } catch (error) {
      this.toast("Import not saved", reduceError(error), "error");
    } finally {
      this.importing = false;
    }
  }

  async applyImportedPageSettings(page, notes) {
    const settings = {};
    if (page.pageSize) {
      settings.Page_Size__c = page.pageSize;
    }
    if (page.orientation) {
      settings.Orientation__c = page.orientation;
    }
    if (page.marginMm !== null && page.marginMm !== undefined) {
      settings.Margin_mm__c = page.marginMm;
    }
    if (!Object.keys(settings).length) {
      return;
    }
    try {
      await saveSettings({ templateId: this.templateId, settings });
      const next = {
        pageSize: page.pageSize || this.pageSettings.pageSize,
        orientation: page.orientation || this.pageSettings.orientation,
        marginMm:
          page.marginMm !== null && page.marginMm !== undefined
            ? page.marginMm
            : this.pageSettings.marginMm
      };
      this.pageSettings = next;
      this.template = { ...this.template, ...next };
    } catch (error) {
      notes.push(`Page settings were not changed: ${reduceError(error)}`);
    }
  }

  // ---------- publish ----------

  async handlePublish() {
    if (!this.templateId || this.publishing || this.readOnly) {
      return;
    }
    this.publishing = true;
    try {
      await this.saveNow();
      if (this.saveState === "error") {
        throw new Error(`The draft could not be saved: ${this.saveError}`);
      }
      await this.validateNow();
      if (this.errors.length) {
        const n = this.errors.length;
        this.activeTab = "code";
        this.mode = "code";
        throw new Error(
          `Fix ${n} template error${n === 1 ? "" : "s"} before publishing.`
        );
      }
      if (!this.draftId) {
        throw new Error("There are no changes to publish.");
      }
      const number = this.draftVersionNumber;
      await publish({ versionId: this.draftId });
      await this.reloadDetail();
      this.saveState = "saved";
      const list = this.refs.list;
      if (list) {
        list.refresh();
      }
      this.toast(
        "Published",
        number
          ? `Version ${number} of ${this.template.name} is live.`
          : `${this.template.name} is live.`,
        "success"
      );
    } catch (error) {
      this.toast("Not published", reduceError(error), "error");
    } finally {
      this.publishing = false;
    }
  }

  toast(title, message, variant) {
    this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
  }

  // ---------- keyboard ----------

  handleKeydown(event) {
    const mod = event.ctrlKey || event.metaKey;
    if (!mod) {
      return;
    }
    if (event.key === "s" || event.key === "S") {
      event.preventDefault();
      if (this.readOnly) {
        return;
      }
      if (this.saveState === "idle" || this.saveState === "saved") {
        this.saveState = "dirty";
      }
      this.saveNow();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.handleRefreshPreview();
    }
  }

  handleRefreshPreview() {
    const preview = this.refs.preview;
    if (preview) {
      preview.refresh();
    }
  }

  // ---------- view ----------

  get hasTemplate() {
    return !!this.template && !this.loadingTemplate;
  }

  get showPlaceholder() {
    return !this.templateId && !this.loadingTemplate;
  }

  get title() {
    return this.template ? this.template.name : "";
  }

  get subtitle() {
    if (!this.template) {
      return "Design document templates";
    }
    const live = this.versions.find(
      (v) => v.id === this.template.activeVersionId
    );
    const status = live ? `v${live.versionNumber} live` : "Not published";
    return `${this.template.rootObject} · ${status}`;
  }

  get baseNote() {
    return this.baseLoaded && !this.draftId && this.saveState === "idle"
      ? `Showing version ${this.baseVersionNumber}. Your first change starts a new draft.`
      : "";
  }

  get saveLabel() {
    switch (this.saveState) {
      case "dirty":
        return "Unsaved changes";
      case "saving":
        return "Saving…";
      case "saved":
        return `Saved ${this.savedAt ? this.savedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : ""}`.trim();
      case "error":
        return `Save failed: ${this.saveError}`;
      default:
        return this.draftId ? "Draft" : "No unpublished changes";
    }
  }

  get saveIcon() {
    switch (this.saveState) {
      case "saved":
        return "utility:check";
      case "error":
        return "utility:error";
      case "saving":
        return "utility:sync";
      case "dirty":
        return "utility:edit";
      default:
        return "utility:file";
    }
  }

  get saveIconVariant() {
    if (this.saveState === "error") {
      return "error";
    }
    return this.saveState === "saved" ? "success" : "";
  }

  get isSaveError() {
    return this.saveState === "error";
  }

  /** True when the template is locked and the user lacks Manage Locked Templates. */
  get readOnly() {
    return !!this.template && this.template.canEdit === false;
  }

  get isLocked() {
    return !!this.template && this.template.locked;
  }

  get importDisabled() {
    return this.importing || this.readOnly;
  }

  get publishDisabled() {
    return (
      this.readOnly ||
      this.publishing ||
      !this.templateId ||
      (!this.draftId && this.saveState !== "dirty")
    );
  }

  get publishLabel() {
    return this.publishing ? "Publishing…" : "Publish";
  }

  get codeTabLabel() {
    return this.errors.length ? `Code (${this.errors.length})` : "Code";
  }

  get hasValidationWarnings() {
    return this.validationWarnings.length > 0;
  }

  get validationWarningItems() {
    return this.validationWarnings.map((w, index) => {
      const info = w.severity === "info";
      return {
        key: `v${index}`,
        text: warningText(w),
        located: !!w.line,
        source: w.source,
        line: w.line,
        column: w.column || 1,
        icon: info ? "utility:info" : "utility:warning",
        variant: info ? "" : "warning",
        alt: info ? "Note" : "Warning"
      };
    });
  }

  get htmlWarnings() {
    return this.validationWarnings.filter((w) => w.source === "html");
  }

  get cssWarnings() {
    return this.validationWarnings.filter((w) => w.source === "css");
  }

  /** Some warnings are downgraded: the template normally renders in the browser or hosted. */
  get hasNativeInfo() {
    return this.validationWarnings.some((w) => w.severity === "info");
  }

  /** Opens the editor that holds the warning and moves the caret to it. */
  handleWarningJump(event) {
    const { source, line, column } = event.currentTarget.dataset;
    const tab = source === "css" ? "css" : "code";
    const target = { tab, line: Number(line), column: Number(column) };
    const editor = tab === "css" ? this.refs.css : this.refs.code;
    if (this.activeTab === tab && editor) {
      // The tab is already open, so nothing re-renders: jump now and drop
      // any older jump so a later render cannot move the caret back.
      this._pendingJump = null;
      editor.jumpTo(target.line, target.column);
      return;
    }
    this.activeTab = tab;
    if (tab === "code") {
      this.mode = "code";
    }
    // The editor's tab opens on the next render; renderedCallback jumps then.
    this._pendingJump = target;
  }

  get versionRows() {
    const activeId = this.template && this.template.activeVersionId;
    const rows = [...this.versions];
    // getTemplate lists the draft separately from published and archived versions.
    if (this.draftId && !rows.some((v) => v.id === this.draftId)) {
      rows.push({
        id: this.draftId,
        versionNumber: this.draftVersionNumber,
        status: "Draft"
      });
    }
    return rows
      .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0))
      .map((v) => ({
        ...v,
        label: `Version ${v.versionNumber}`,
        isLive: v.id === activeId,
        badgeClass:
          v.status === "Published"
            ? "slds-badge slds-theme_success"
            : v.status === "Draft"
              ? "slds-badge slds-badge_inverse"
              : "slds-badge"
      }));
  }

  get hasVersions() {
    return this.versions.length > 0 || !!this.draftId;
  }

  get previewPageSize() {
    return this.pageSettings.pageSize;
  }

  get previewOrientation() {
    return this.pageSettings.orientation;
  }

  get previewMargin() {
    return this.pageSettings.marginMm;
  }

  get rootObject() {
    return this.template ? this.template.rootObject : null;
  }
}
