import { LightningElement, wire } from "lwc";
import { CurrentPageReference, NavigationMixin } from "lightning/navigation";
import { getRecord, getFieldValue } from "lightning/uiRecordApi";
import BODY_FIELD from "@salesforce/schema/Document_Template_Version__c.Body_Html__c";
import CSS_FIELD from "@salesforce/schema/Document_Template_Version__c.Css__c";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import LightningConfirm from "lightning/confirm";
import getTemplate from "@salesforce/apex/ODTemplateController.getTemplate";
import getVersion from "@salesforce/apex/ODTemplateController.getVersion";
import saveDraft from "@salesforce/apex/ODTemplateController.saveDraft";
import publishReviewed from "@salesforce/apex/ODTemplateController.publishReviewed";
import validate from "@salesforce/apex/ODTemplateController.validate";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import saveSourceDocx from "@salesforce/apex/ODTemplateController.saveSourceDocx";
import saveTemplateImage from "@salesforce/apex/ODTemplateController.saveTemplateImage";
import saveThumbnail from "@salesforce/apex/ODTemplateController.saveThumbnail";
import { pageThumbnail } from "./thumbnail";
import { storeImages } from "c/odStudioWordImport";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import OdStudioPublish from "c/odStudioPublish";
import OdStudioCommands, { studioCommands } from "c/odStudioCommands";
import { summarize } from "c/odStudioDiff";
import { DraftSession, normalizeTemplate } from "c/odStudioDraft";
import {
  Validator,
  fieldWarningsOf,
  locatedFieldWarnings,
  normalizeWarnings,
  problemList,
  warningText
} from "c/odStudioProblems";
import {
  PANEL_PRESETS,
  clampPanelWidth,
  defaultPanelWidth,
  fitWorkspace,
  loadPanelLayout,
  panelBounds,
  savePanelLayout,
  viewFromUrl,
  viewUrlState,
  watchWorkspace
} from "c/odStudioLayout";
import { panelOf } from "c/odStudioRightPanel";
import { loadRailState, saveRailState } from "c/odStudioRail";
import { VersionPanel } from "c/odStudioVersionPanel";
import { testRunNote } from "c/odStudioTest";
import {
  StudioHistory,
  firstDifference,
  lineColumnAt
} from "c/odStudioHistory";
import { formatMs, now, reduceError, templateStudioPageRef } from "c/odUtils";

const EDITOR_TABS = new Set(["visual", "code"]);

export default class OdTemplateStudio extends NavigationMixin(
  LightningElement
) {
  templateId;
  template;
  versions = [];
  bodyHtml = "";
  css = "";
  loadingTemplate = false;
  loadError;

  /** Editor view: "visual", "code" (HTML), "css" or "test" (test mode). */
  activeTab = "visual";
  /** Last of Visual or HTML, where field inserts go. */
  mode = "visual";
  /** Right panel tab: "preview", "details" or "history" (#142). */
  panel = "preview";
  /**
   * The right panel (#200): hidden, split (with a width the separator sets, or null for the
   * default) or focused (the panel alone). Open and width are remembered in this browser. A
   * hidden or inactive preview is not rendered, so it calls no Apex.
   */
  _layout = loadPanelLayout();
  panelOpen = this._layout.open;
  panelWidth = this._layout.width;
  panelFocus = false;
  viewportWidth = window.innerWidth;
  /** Left rail (#201): open or the icon strip, and its tab, remembered in this browser. */
  rail = loadRailState();

  errors = [];
  validationWarnings = [];
  /** The preview's failure, shown in Problems (#202). */
  previewError = null;
  /** Pages in the latest preview, for the status bar. */
  previewPageCount = null;
  /** Last caret position per code view: { code, css }. */
  _carets = { code: { line: 1, column: 1 }, css: { line: 1, column: 1 } };
  publishing = false;
  importing = false;
  /** The Word template view's last check ({ hasFile, errors, warnings, findings }). */
  wordCheck;
  wordReplacing = false;
  pageSettings = {};
  /** Version whose body is loaded when the template has no draft (getTemplate returns draft: null). */
  baseVersionId;
  baseVersionNumber;
  baseLoaded = false;

  /** Autosave, draft Id and stamp, conflicts and the version cache; `_draftView` is its state. */
  _draft = new DraftSession({
    saveDraft,
    getTemplate,
    getVersion,
    publishVersion: publishReviewed,
    getContent: () => ({ bodyHtml: this.bodyHtml, css: this.css }),
    onChange: (state) => {
      this._draftView = state;
    },
    onSaved: () => {
      // The gallery card shows the draft state and last edit.
      this._galleryStale = true;
    },
    reloadDetail: () => this.reloadDetail()
  });
  _draftView = this._draft.state;
  _validator = new Validator({
    validate,
    getInput: () => ({
      bodyHtml: this.bodyHtml,
      css: this.css,
      templateId: this.templateId
    }),
    onResult: ({ errors, warnings }) => {
      this.errors = errors;
      if (warnings) {
        this.validationWarnings = warnings;
      }
    }
  });
  /** History's View, Compare and Restore; `_versionView` is its state. */
  _versions = new VersionPanel({
    host: this,
    onChange: (state) => {
      this._versionView = state;
    }
  });
  _versionView = this._versions.state;
  _pendingInsert;
  _pendingJump;
  /** { id, file }: a Word file to import once the new template it was chosen for has loaded. */
  _pendingImport;
  _loadSeq = 0;
  /** Template Id whose thumbnail is due after a publish, saved from the next finished preview. */
  _thumbnailDue = null;
  /** Templates whose thumbnail this session already saved or tried to save. */
  _thumbnailTried = new Set();

  /** The current page reference; without one (outside a Lightning page) selecting opens directly. */
  _pageRef;
  /** The template the last select or close asked for (null: none), so a repeated page reference is ignored. */
  _routeId = null;
  /** "type/apiName" of the page the Studio sits on; other pages' references are ignored. */
  _hostKey;
  /** True while the New template dialog that a link (c__new) asked for is open. */
  _newFromLink = false;
  /** True while the command palette is open, so Ctrl/Cmd+K does not stack a second one. */
  _commandsOpen = false;
  /** Set once the gallery has been shown; it then stays mounted (hidden while a template is open). */
  _galleryMounted = false;
  /** Studio undo and redo over the HTML and CSS (plan row A8). */
  _history = new StudioHistory();
  /** The next edit event is an insert: its own undo step, not typing. */
  _historyStep = false;
  /** Test mode, once opened, stays mounted (hidden) so its results last while editing. */
  testMounted = false;
  /** Totals of the last test run (odStudioTest `testrun`), for the publish review. */
  lastTestRun = null;

  /** Stops the workspace fit watcher (watchWorkspace). */
  _unwatchWorkspace = () => {};
  /** Set when a template changed (draft save, publish, settings, new), so the gallery reloads when shown again. */
  _galleryStale = false;
  /** Where focus goes after the next render: "back" (a template opened) or "gallery" (one closed). */
  _focusAfterRender;

  @wire(CurrentPageReference)
  wiredPageRef(ref) {
    if (ref) {
      // Only the page the Studio sits on (the first reference) may open or close a template.
      const host = `${ref.type}/${(ref.attributes && ref.attributes.apiName) || ""}`;
      if (this._hostKey && host !== this._hostKey) {
        return;
      }
      this._hostKey = host;
    }
    this._pageRef = ref;
    const state = (ref && ref.state) || {};
    const id = state.c__templateId || null;
    if (id) {
      this.applyViewState(state);
    }
    if (!id && (state.c__new === "1" || state.c__new === "true")) {
      this.openNewFromLink(state.c__object);
    }
    if (id === this._routeId) {
      return;
    }
    if (id) {
      this.selectTemplate(id);
    } else {
      this.closeTemplate();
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
    this._history.reset(this.content);
    this.validateNow();
  }

  /** Panel and editor view from the URL (c__panel, c__mode); absent values mean the defaults. */
  applyViewState(state) {
    const { panel, view } = viewFromUrl(state);
    this.panel = panel;
    if (view !== this.activeTab) {
      this.showTab(view, false);
    }
  }

  /** Records the panel and editor view in the URL (replacing the entry), so reload keeps them. */
  syncViewState() {
    const state =
      this._pageRef &&
      this.templateId &&
      viewUrlState(this.panel, this.activeTab, this._pageRef.state);
    if (state) {
      const ref = templateStudioPageRef(this.templateId);
      Object.assign(ref.state, state);
      this[NavigationMixin.Navigate](ref, true);
    }
  }

  connectedCallback() {
    this._onResize = () => {
      this.viewportWidth = window.innerWidth;
      this.fitWorkspace();
    };
    window.addEventListener("resize", this._onResize);
  }

  disconnectedCallback() {
    window.removeEventListener("resize", this._onResize);
    this._unwatchWorkspace();
    this._validator.stop();
    this._draft.dispose();
  }

  /**
   * The workspace fills the viewport below its top edge; only its regions scroll.
   * Measured when the workspace mounts, on resize, and when content above it moves it
   * (watchWorkspace), not on every render, so typing never forces a layout read.
   */
  fitWorkspace(force = true) {
    const workspace = this.refs && this.refs.workspace;
    if (!force && workspace === this._fittedWorkspace) {
      return;
    }
    if (workspace !== this._fittedWorkspace) {
      this._unwatchWorkspace();
      this._unwatchWorkspace = watchWorkspace(workspace, () =>
        this.fitWorkspace()
      );
    }
    this._fittedWorkspace = workspace;
    fitWorkspace(workspace);
  }

  renderedCallback() {
    if (!this._galleryMounted && !this.templateId) {
      this._galleryMounted = true;
    }
    this.fitWorkspace(false);
    this.moveFocus();
    this.startPendingImport();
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

  /**
   * Opens the chosen template through the URL (c__templateId), so Back, Forward, reload and
   * copied links work; wiredPageRef then loads it. Outside a Lightning page it opens directly.
   */
  handleTemplateSelect(event) {
    const { id, file } = event.detail;
    if (!id) {
      return;
    }
    // A template created from a Word file: run the import review once it has loaded.
    this._pendingImport = file ? { id, file } : null;
    if (id === this._routeId) {
      if (this.loadError) {
        // The URL already names it: retry the failed load.
        this.selectTemplate(id);
      }
      return;
    }
    // The opened card is hidden next, so focus moves to the toolbar's Templates button.
    this._focusAfterRender = "back";
    if (!this._pageRef) {
      this.selectTemplate(id);
      return;
    }
    this[NavigationMixin.Navigate](templateStudioPageRef(id));
  }

  /** Moves focus once the view it targets has rendered (see _focusAfterRender). */
  moveFocus() {
    const target = this._focusAfterRender;
    if (target === "back" && this.templateId) {
      const header = this.refs.header;
      if (header) {
        this._focusAfterRender = null;
        header.focusBack();
      }
    } else if (target === "gallery" && !this.templateId) {
      const gallery = this.refs.gallery;
      if (gallery) {
        this._focusAfterRender = null;
        gallery.focus();
      }
    }
  }

  /**
   * Opens the New template dialog for a link with c__new (and optional c__object), once: the
   * Studio first replaces the URL with the plain tab, so a reload or Back does not reopen it.
   * A created template then opens through the URL like a chosen one.
   */
  async openNewFromLink(objectApiName) {
    if (this._newFromLink) {
      return;
    }
    this._newFromLink = true;
    try {
      this[NavigationMixin.Navigate](templateStudioPageRef(), true);
      await this.newTemplate(objectApiName);
    } finally {
      this._newFromLink = false;
    }
  }

  /** Opens the New template dialog and then the template it creates. */
  async newTemplate(objectApiName) {
    const result = await OdStudioNewTemplate.open({
      size: "small",
      label: "New template",
      description: "Create a document template",
      objectApiName: objectApiName || undefined
    });
    // The dialog closes with an Id, or with { id, file } when started from a Word file.
    const id = result && typeof result === "object" ? result.id : result;
    if (id) {
      this._galleryStale = true;
      const file =
        result && typeof result === "object" ? result.file : undefined;
      this.handleTemplateSelect({ detail: file ? { id, file } : { id } });
    }
  }

  /**
   * Opens the Word import review for the file a new template was started from, once that
   * template is open and editable. Cancelling the review leaves the blank template open.
   */
  startPendingImport() {
    const pending = this._pendingImport;
    if (!pending) {
      return;
    }
    if (this.templateId !== pending.id || this.loadingTemplate) {
      return;
    }
    const importer = this.refs.wordImport;
    if (this.loadError || !this.template || !importer) {
      // The new template did not load: drop the file rather than import it later.
      this._pendingImport = null;
      return;
    }
    this._pendingImport = null;
    if (!this.importDisabled) {
      importer.importFile(pending.file);
    }
  }

  async selectTemplate(id) {
    if (!id) {
      return;
    }
    this._routeId = id;
    const seq = ++this._loadSeq;
    if (this.saveState === "dirty" || this.saveState === "saving") {
      await this.saveNow();
      if (seq !== this._loadSeq) {
        return;
      }
    }
    this._draft.stop();
    this._validator.stop();
    this.templateId = id;
    this._draft.open(id);
    this.loadingTemplate = true;
    this.loadError = null;
    try {
      const detail = await getTemplate({ templateId: id });
      if (seq !== this._loadSeq) {
        return;
      }
      this.applyDetail(detail, id);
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

  /** The toolbar's Templates button: back to the gallery through the URL, so Forward reopens. */
  handleBack() {
    if (!this._pageRef) {
      this.closeTemplate();
      return;
    }
    this[NavigationMixin.Navigate](templateStudioPageRef());
  }

  handleRetryLoad() {
    this.selectTemplate(this.templateId);
  }

  /**
   * Back to the gallery (the URL lost c__templateId), saving pending edits first. If they
   * cannot be saved (error or conflict), the template stays open and the URL names it again.
   */
  async closeTemplate() {
    this._routeId = null;
    const seq = ++this._loadSeq;
    // Edits typed while saving leave it dirty: save those too.
    while (
      this.saveState === "dirty" ||
      this.saveState === "saving" ||
      this.saveState === "error"
    ) {
      // eslint-disable-next-line no-await-in-loop
      await this.saveNow();
      if (seq !== this._loadSeq) {
        return;
      }
      if (this.saveState === "error") {
        break;
      }
    }
    if (
      this.templateId &&
      (this.saveState === "error" || this.saveState === "conflict")
    ) {
      this._routeId = this.templateId;
      if (this._pageRef) {
        this[NavigationMixin.Navigate](
          templateStudioPageRef(this.templateId),
          true
        );
      }
      return;
    }
    this._validator.cancel();
    if (this.templateId) {
      // The Templates button goes away with the toolbar, so focus moves to the gallery search.
      this._focusAfterRender = "gallery";
    }
    this.templateId = null;
    this.template = null;
    this.loadingTemplate = false;
    this.loadError = null;
    this._draft.reset();
    this._versions.reset();
    this.versions = [];
    this.bodyHtml = "";
    this.css = "";
    this._history.reset();
    this.baseVersionId = null;
    this.baseVersionNumber = null;
    this.baseLoaded = false;
    this.errors = [];
    this.validationWarnings = [];
    this.previewError = null;
    this.previewPageCount = null;
    this.pageSettings = {};
    this.lastTestRun = null;
    const gallery = this.refs.gallery;
    if (this._galleryStale && gallery) {
      gallery.refresh();
    }
    this._galleryStale = false;
  }

  applyDetail(detail, id) {
    const d = detail || {};
    if (!this.template || this.template.id !== id) {
      this.lastTestRun = null;
    }
    this.template = normalizeTemplate(d.template, id);
    this.wordCheck = undefined;
    if (this.isWordTemplate) {
      // The URL may have named a view (c__mode) before the template said it is Word.
      this.activeTab = "visual";
      this.mode = "visual";
      this.testMounted = false;
    }
    const draft = d.draft || {};
    this._draft.load(d);
    this._versions.close();
    this.bodyHtml = draft.bodyHtml || "";
    this.css = draft.css || "";
    this._history.reset(this.content);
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
    this.errors = [];
    this.validationWarnings = [];
    this.previewError = null;
    this.previewPageCount = null;
    this.pageSettings = {
      pageSize: this.template.pageSize,
      orientation: this.template.orientation,
      marginMm: this.template.marginMm
    };
  }

  /**
   * Refreshes the template, the version list and the draft Id without touching the editors.
   * @param {boolean} takeStamp also adopt the server's stamp: only after this tab changed the
   *   version itself (publish, storing the Word file), never to paper over someone else's save.
   */
  async reloadDetail(takeStamp = false) {
    const templateId = this.templateId;
    const seq = this._loadSeq;
    const detail = await getTemplate({ templateId });
    if (templateId !== this.templateId || seq !== this._loadSeq) {
      // The template was closed or another one opened meanwhile.
      return;
    }
    const d = detail || {};
    this.template = normalizeTemplate(d.template, templateId);
    this.versions = d.versions || [];
    this._draft.adopt(d, takeStamp);
  }

  // ---------- editing ----------

  handleBodyChange(event) {
    if (this.readOnly) {
      return;
    }
    this.bodyHtml = event.detail.value;
    // A replace from the find bar is its own undo step (`step: true`).
    this.remember(this._historyStep || !!event.detail.step);
    this.markDirty();
    this.scheduleValidate();
  }

  handleCssChange(event) {
    if (this.readOnly) {
      return;
    }
    this.css = event.detail.value;
    this.remember(this._historyStep || !!event.detail.step);
    this.markDirty();
    this.scheduleValidate();
  }

  get content() {
    return { bodyHtml: this.bodyHtml, css: this.css };
  }

  /** Records the editors' content in the undo history: typing, or one step. */
  remember(step = this._historyStep) {
    this._history.record(this.content, { step });
    this._historyStep = false;
  }

  /** Undo (Ctrl/Cmd+Z) or redo (Ctrl/Cmd+Shift+Z, Ctrl+Y) across both editors. */
  undoRedo(redo) {
    const next = redo ? this._history.redo() : this._history.undo();
    if (!next || this.readOnly) {
      return;
    }
    const view = this.activeTab;
    const before = view === "css" ? this.css : this.bodyHtml;
    this.bodyHtml = next.bodyHtml;
    this.css = next.css;
    this.baseLoaded = false;
    this.markDirty();
    this.scheduleValidate();
    // Best effort: in the code view the caret goes to the first change.
    const editor = view === "css" ? this.refs.css : this.refs.code;
    const text = view === "css" ? this.css : this.bodyHtml;
    const at = firstDifference(before, text);
    if (view !== "visual" && editor && at >= 0) {
      const { line, column } = lineColumnAt(text, at);
      Promise.resolve().then(() => editor.jumpTo(line, column));
    }
  }

  /** True when a key event comes from one of the editors (not the field search or a form). */
  fromEditor(event) {
    const t = event.target;
    return [this.refs.visual, this.refs.code, this.refs.css].some(
      (el) => el && (el === t || el.contains(t))
    );
  }

  markDirty() {
    if (!this.readOnly) {
      this._draft.markDirty();
    }
  }

  /** Saves pending edits (see DraftSession.saveNow); resolves to the draft Id. */
  saveNow() {
    return this._draft.saveNow();
  }

  handleRetrySave() {
    this.saveNow();
  }

  // ---------- concurrent edits ----------

  /** Replaces the editor with the other author's version and resumes autosave. */
  async handleLoadTheirs() {
    const conflict = this.conflict;
    if (!conflict || conflict.loading) {
      return;
    }
    let detail = conflict.detail;
    try {
      if (!detail) {
        detail = await getTemplate({ templateId: this.templateId });
      }
      this.applyDetail(detail, this.templateId);
      this.validateNow();
      this._galleryStale = true;
    } catch (error) {
      this.toast("Not loaded", reduceError(error), "error");
    }
  }

  /** Saves the editor's content over the other version. */
  handleKeepMine() {
    return this._draft.keepMine((d) => {
      this.template = normalizeTemplate(d.template, this.templateId);
      this.versions = d.versions || [];
    });
  }

  get conflictText() {
    return this._draft.conflictText;
  }

  /** Review changes: your draft against the newer one, over the editor (#202). */
  handleReviewConflict() {
    const conflict = this.conflict;
    if (!conflict || conflict.loading) {
      return;
    }
    const theirs = conflict.detail && conflict.detail.draft;
    if (!theirs) {
      this.toast(
        "Not loaded",
        "The newer version could not be loaded. Keep mine or Load theirs still work.",
        "error"
      );
      return;
    }
    const what = conflict.published ? "published version" : "draft";
    this._versions.showComparison(
      conflict.who
        ? `Your draft compared with ${conflict.who}'s ${what}`
        : `Your draft compared with the newer ${what}`,
      { bodyHtml: this.bodyHtml, css: this.css },
      theirs
    );
  }

  /** HTML and CSS checks; a Word template is checked by its view (checkWord) instead. */
  scheduleValidate() {
    if (!this.isWordTemplate) {
      this._validator.schedule();
    }
  }

  validateNow() {
    return this.isWordTemplate ? Promise.resolve() : this._validator.now();
  }

  // ---------- inserting from the field picker ----------

  handleInsert(event) {
    if (this.readOnly) {
      return;
    }
    const snippet = event.detail;
    // Inserting goes back to editing.
    this._versions.close();
    if (EDITOR_TABS.has(this.activeTab)) {
      this.insertInto(this.activeTab, snippet);
    } else {
      this._pendingInsert = snippet;
      this.showTab(this.mode);
    }
  }

  insertInto(tab, snippet) {
    this._historyStep = true;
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

  // ---------- views and panels ----------

  /** The header's Visual / Code / Test switch; Code opens the last of HTML and CSS. */
  handleModeChange(event) {
    const mode = event.detail.mode;
    this.showTab(mode === "code" ? this._codeView || "code" : mode);
  }

  /** The HTML / CSS tabs above the code editor. */
  handleCodeView(event) {
    this.showTab(event.detail.value);
  }

  get codeViews() {
    return [
      {
        value: "code",
        label: this.errors.length ? `HTML (${this.errors.length})` : "HTML"
      },
      { value: "css", label: "CSS" }
    ];
  }

  /** @param {boolean} record also record the view in the URL (false when it came from there) */
  showTab(value, record = true) {
    if (this.isWordTemplate && value !== "visual") {
      // A Word template has one view, which odStudioWordTemplate fills.
      return;
    }
    if (this._pendingJump && this._pendingJump.tab !== value) {
      this._pendingJump = null;
    }
    this.activeTab = value;
    if (EDITOR_TABS.has(value)) {
      this.mode = value;
    }
    if (value === "code" || value === "css") {
      this._codeView = value;
    }
    if (value === "test") {
      this.testMounted = true;
    }
    if (record) {
      this.syncViewState();
    }
  }

  /** Shows the right panel on a tab ("preview", "details" or "history"). */
  openPanel(panel) {
    if (this.testActive) {
      // The panel sits beside the editors: leave test mode to show it.
      this.showTab(this.mode, false);
    }
    this.panel = panelOf(panel);
    this.setPanelOpen(true);
    this.syncViewState();
  }

  /** Shows or hides the right panel and remembers it; hiding also leaves focus. */
  setPanelOpen(open) {
    this.panelOpen = open;
    if (!open) {
      this.panelFocus = false;
    }
    savePanelLayout({ open, width: this.panelWidth });
  }

  /** The layout menu: focus or split, or a preset width (narrow, standard, wide). */
  handlePanelLayout(event) {
    const value = event.detail.value;
    if (value === "focus" || value === "split") {
      this.panelFocus = value === "focus";
      return;
    }
    this.setPanelWidth(PANEL_PRESETS[value] || null, true);
  }

  handlePanelResize(event) {
    this.setPanelWidth(event.detail.width, event.detail.done);
  }

  setPanelWidth(width, remember) {
    this.panelWidth = width && clampPanelWidth(width, this.panelBounds);
    if (remember) {
      savePanelLayout({ open: this.panelOpen, width: this.panelWidth });
    }
  }

  get panelBounds() {
    return panelBounds(this.viewportWidth);
  }

  /** The panel's width now, for the separator's value. */
  get panelPx() {
    return this.panelWidth
      ? clampPanelWidth(this.panelWidth, this.panelBounds)
      : defaultPanelWidth(this.viewportWidth);
  }

  get panelStyle() {
    return this.panelWidth && !this.panelFocus
      ? `--od-panel-width: ${this.panelPx}px`
      : "";
  }

  get showSplitter() {
    return this.panelOpen && !this.panelFocus;
  }

  get bodyClass() {
    if (this.testActive) {
      return "od-body od-body_test";
    }
    return `od-body${this.panelOpen && this.panelFocus ? " od-body_focus" : ""}`;
  }

  handlePanelSelect(event) {
    this.openPanel(event.detail.panel);
  }

  handlePanelHide() {
    this.setPanelOpen(false);
    const header = this.refs.header;
    if (header) {
      header.focusPreview();
    }
  }

  handleShowSettings() {
    this.openPanel("details");
  }

  handleShowHistory() {
    this.openPanel("history");
  }

  /** The header's Preview button: shows the preview, or hides the panel while it shows it. */
  handlePreviewToggle(event) {
    if (event.detail.open || this.testActive) {
      this.openPanel("preview");
    } else {
      this.setPanelOpen(false);
    }
  }

  handleRailSelect(event) {
    this.rail = { open: true, tab: event.detail.tab };
    saveRailState(this.rail);
  }

  handleRailHide() {
    this.rail = { ...this.rail, open: false };
    saveRailState(this.rail);
  }

  get railClass() {
    return `od-rail od-region${this.rail.open ? "" : " od-rail_closed"}`;
  }

  /** The Fields tree stays mounted while Blocks shows, keeping its open lookups and search. */
  get railView() {
    const hidden = (tab) => (this.rail.tab === tab ? "" : "od-view_hidden");
    return { fields: hidden("fields"), blocks: hidden("blocks") };
  }

  get previewOpen() {
    return this.panelOpen && this.panel === "preview" && !this.testActive;
  }

  /**
   * `{ preview, history }`: which of the two to render. Neither is rendered while the panel
   * is hidden, so a hidden preview calls no Apex.
   */
  get panelShown() {
    // Test mode hides the panel, so the preview is not rendered behind it.
    return this.panelOpen && !this.testActive ? { [this.panel]: true } : {};
  }

  /**
   * The panel element stays in the page once a template is open, hidden by CSS: the
   * settings form in it holds unsaved edits until Save settings.
   */
  get hasPanel() {
    return this.panelOpen || this.hasTemplate;
  }

  get panelClass() {
    return this.panelOpen
      ? "od-panel od-region"
      : "od-panel od-region od-view_hidden";
  }

  get settingsClass() {
    return this.panelOpen && this.panel === "details" ? "" : "od-view_hidden";
  }

  /** Editors stay mounted (keeping caret and scroll); only the active one shows. */
  get viewClass() {
    const cls = {};
    for (const view of ["visual", "code", "css"]) {
      cls[view] = `od-view${this.activeTab === view ? "" : " od-view_hidden"}`;
    }
    return cls;
  }

  get codeActive() {
    return (
      !this.isWordTemplate &&
      (this.activeTab === "code" || this.activeTab === "css")
    );
  }

  get testActive() {
    return this.activeTab === "test";
  }

  get canvasBodyClass() {
    return `od-region-body od-canvas-body slds-is-relative${this.testActive ? " od-view_hidden" : ""}`;
  }

  get testViewClass() {
    return this.testActive ? "od-test-view" : "od-test-view od-view_hidden";
  }

  // ---------- test mode ----------

  /** odStudioTest finished a run: its totals and the content it tested. */
  handleTestRun(event) {
    this.lastTestRun = event.detail || null;
  }

  /** A block in the coverage list: show it in the HTML. */
  handleTestJump(event) {
    const { line, column } = event.detail || {};
    this.jumpToSource("html", line, column);
  }

  // ---------- Word templates (#163) ----------

  /** A Word template's content is its Word file: odStudioWordTemplate replaces the editors. */
  get isWordTemplate() {
    return !!(this.template && this.template.templateType === "Word");
  }

  get showWordView() {
    return this.hasTemplate && this.isWordTemplate;
  }

  /** The field and block rail inserts into the editors, so a Word template has none. */
  get showRail() {
    return !this.isWordTemplate;
  }

  get wordPreviewNote() {
    return this.isWordTemplate && !!this.panelShown.preview;
  }

  /** The draft, else the live version, else the latest one: the version whose file shows. */
  get wordVersionId() {
    if (this.draftId) {
      return this.draftId;
    }
    if (this.activeVersionId) {
      return this.activeVersionId;
    }
    const latest = [...(this.versions || [])].sort(
      (a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)
    )[0];
    return latest ? latest.id : undefined;
  }

  /** Why Publish is off for this Word template's file, or "" (the header's other reasons still apply). */
  get wordPublishBlocked() {
    if (!this.isWordTemplate) {
      return "";
    }
    const check = this.wordCheck;
    if (!check || this.wordReplacing) {
      return "Checking the Word file…";
    }
    if (!check.hasFile) {
      return "Upload the Word file first.";
    }
    return check.errors ? "Fix the errors in the Word file first." : "";
  }

  handleWordChecked(event) {
    this.wordCheck = event.detail;
  }

  /**
   * Stores a new Word file on the draft (making the draft first when the template has none), then
   * checks it again. A refused file keeps the old one and says why.
   */
  async handleWordReplace(event) {
    if (this.readOnly || this.wordReplacing) {
      return;
    }
    const { fileName, base64Docx } = event.detail || {};
    this.wordReplacing = true;
    try {
      let draftId = this.draftId;
      if (!draftId) {
        draftId = await this._draft.forceSave();
      }
      if (!draftId) {
        throw new Error(`The draft could not be saved: ${this.saveError}`);
      }
      await saveSourceDocx({ versionId: draftId, fileName, base64Docx });
      // Storing the file changed the version, so take its new stamp.
      await this.reloadDetail(true);
      this.toast(
        "Word file replaced",
        `${fileName} is the draft's file.`,
        "success"
      );
    } catch (error) {
      this.toast("Word file not replaced", reduceError(error), "error");
    } finally {
      this.wordReplacing = false;
      this.wordCheck = undefined;
      const word = this.refs.word;
      if (word) {
        word.refresh();
      }
    }
  }

  /** "<tag>: <message> (<part>)" for a Word finding, as ODDocxLint.describe writes it. */
  wordFindingText(f) {
    return (
      (f.tag ? `${f.tag}: ` : "") +
      (f.message || "") +
      (f.part ? ` (${f.part})` : "")
    );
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
    this._galleryStale = true;
  }

  // ---------- Word import ----------

  /**
   * Replaces the draft with an imported Word document (odStudioWordImport `import` event):
   * stores each picture once as a File on the template and points the HTML at it, saves the
   * draft, applies the document's page settings if asked, then stores the original .docx on
   * the draft version.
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
      const html = await this.storeImportedImages(d, notes);
      this.bodyHtml = html;
      this.css = d.css || "";
      this.baseLoaded = false;
      this.remember(true);
      this._draft.contentReplaced();
      const draftId = await this.saveNow();
      if (this.saveState === "conflict") {
        throw new Error(
          `The draft was not saved: ${this.conflictText} Choose a version in the status bar, then import again.`
        );
      }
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
          // Storing the file changed the version, so take its new stamp.
          await this.reloadDetail(true).catch(() => {
            // The next save reports a conflict and the status bar offers both versions.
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

  /** The header's template menu: Import Word… opens the file picker. */
  handleImportWordChoose() {
    const importer = this.refs.wordImport;
    if (importer && !this.importDisabled) {
      importer.choose();
    }
  }

  /** Uploads the import's pictures as Files; returns the HTML pointing at them. */
  async storeImportedImages(d, notes) {
    const images = d.images || [];
    if (!images.length) {
      return d.html || "";
    }
    const baseName =
      String(d.fileName || "Word import").replace(/\.docx$/i, "") || "image";
    const result = await storeImages(d.html || "", images, (img) =>
      saveTemplateImage({
        templateId: this.templateId,
        fileName: `${baseName} image ${img.sha8}`,
        base64: img.base64
      })
    );
    const n = result.failed.length;
    if (n) {
      const reasons = result.failed.map((f) => f.reason).join("; ");
      notes.push(
        `${n} picture${n === 1 ? " was" : "s were"} not stored as ${n === 1 ? "a File" : "Files"} and ${n === 1 ? "stays" : "stay"} inline in the HTML (${reasons}).`
      );
    }
    return result.html;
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
      this._draft.assertSaved("publish");
      if (this.isWordTemplate) {
        if (this.wordPublishBlocked) {
          throw new Error(this.wordPublishBlocked);
        }
      } else {
        await this.validateNow();
      }
      if (!this.draftId) {
        throw new Error("There are no changes to publish.");
      }
      // Every publish passes through the review (#205); it returns the author's choices.
      const review = await this.publishReview();
      const choice = await OdStudioPublish.open({
        size: "small",
        label: review.nothingToPublish
          ? "Nothing to publish"
          : `Publish version ${review.versionNumber}?`,
        ...review
      });
      if (choice && choice.action === "review") {
        this.refs.status.openProblems();
        return;
      }
      if (!choice || choice.action !== "publish") {
        return;
      }
      const number = this.draftVersionNumber;
      const result = await this._draft.publish({
        note: choice.note,
        makeActive: !!choice.makeActive
      });
      const warnings = normalizeWarnings(result && result.warnings);
      // Publishing changed the version, so take its new stamp.
      await this.reloadDetail(true);
      this._draft.markPublished();
      this._galleryStale = true;
      const live = number
        ? `Version ${number} of ${this.template.name} is live.`
        : `${this.template.name} is live.`;
      if (warnings.length) {
        const n = warnings.length;
        // Toast messages treat braces as placeholders, so the warnings stay in Problems
        // instead of being quoted here.
        this.toast(
          "Published with warnings",
          `${live} It has ${n} field warning${n === 1 ? "" : "s"}, listed in Problems.`,
          "warning"
        );
      } else {
        this.toast("Published", live, "success");
      }
      this._thumbnailDue = this.template.id;
      this.maybeSaveThumbnail();
    } catch (error) {
      this.toast("Not published", reduceError(error), "error");
    } finally {
      this.publishing = false;
    }
  }

  /**
   * What the publish review shows: line counts against the live version, problems, and whether
   * the draft differs at all. A live version that can't load counts as no changes listed.
   */
  async publishReview() {
    if (this.isWordTemplate) {
      // The file is the content: no line counts, and the problems are the file's findings.
      const findings = (this.wordCheck && this.wordCheck.findings) || [];
      return {
        templateName: this.template.name,
        versionNumber: this.draftVersionNumber,
        liveVersionNumber: this.activeVersionId ? this.liveVersionNumber : null,
        changes: [],
        errors: findings
          .filter((f) => f.severity === "error")
          .map((f) => this.wordFindingText(f)),
        warnings: findings
          .filter((f) => f.severity === "warning")
          .map((f) => this.wordFindingText(f)),
        showActivate: !this.templateActive,
        nothingToPublish: false
      };
    }
    const content = this.content;
    const liveId = this.activeVersionId;
    let changes = [];
    let nothingToPublish = false;
    if (liveId) {
      try {
        const live = await this._draft.loadVersion(liveId);
        changes = [
          {
            label: "HTML",
            ...summarize(live.bodyHtml || "", content.bodyHtml)
          },
          { label: "CSS", ...summarize(live.css || "", content.css) }
        ];
        nothingToPublish = changes.every((c) => !c.added && !c.removed);
      } catch {
        changes = [];
      }
    }
    return {
      templateName: this.template.name,
      versionNumber: this.draftVersionNumber,
      liveVersionNumber: liveId ? this.liveVersionNumber : null,
      changes,
      errors: this.errors.map((e) => warningText({ ...e, source: "html" })),
      warnings: fieldWarningsOf(this.validationWarnings).map(warningText),
      showActivate: !this.templateActive,
      nothingToPublish,
      testRun: testRunNote(this.lastTestRun, content)
    };
  }

  // ---------- thumbnail ----------

  /**
   * Saves page 1 of the preview as the gallery thumbnail when one is due: after a publish, after
   * the author picks a preview record, and once per session while an editable template has none.
   * It reuses the preview's image, so no extra render runs. Without a current preview page it
   * waits for the next `rendered` event.
   */
  maybeSaveThumbnail() {
    const t = this.template;
    if (!t || !t.id || this.readOnly) {
      return;
    }
    const due =
      this._thumbnailDue === t.id ||
      (!t.thumbnailVersionId && !this._thumbnailTried.has(t.id));
    const preview = this.refs.preview;
    const page = due && preview ? preview.firstPage() : null;
    if (!page) {
      return;
    }
    this._thumbnailDue = null;
    this._thumbnailTried.add(t.id);
    this.storeThumbnail(t.id, page);
  }

  /** Failures are ignored: the gallery shows its placeholder instead. */
  async storeThumbnail(templateId, page) {
    try {
      const base64Png = await pageThumbnail(page);
      if (!base64Png) {
        return;
      }
      const versionId = await saveThumbnail({ templateId, base64Png });
      if (this.template && this.template.id === templateId) {
        this.template = { ...this.template, thumbnailVersionId: versionId };
      }
    } catch {
      // Not worth interrupting the author for.
    }
  }

  /** After the author picks a preview record, the thumbnail is taken again from that record. */
  handlePreviewRendered(event) {
    const pages = event && event.detail && event.detail.pageCount;
    if (pages) {
      this.previewPageCount = pages;
    }
    const t = this.template;
    if (
      event &&
      event.detail &&
      event.detail.picked &&
      t &&
      t.id &&
      !this.readOnly
    ) {
      this._thumbnailDue = t.id;
    }
    this.maybeSaveThumbnail();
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
    const key = event.key.toLowerCase();
    // Ctrl/Cmd+K opens the command palette, in the gallery too (#210).
    if (key === "k" && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      this.openCommands();
      return;
    }
    // The other shortcuts act on an open template; in the gallery the browser keeps them.
    if (!this.templateId) {
      return;
    }
    if ((key === "z" || key === "y") && !event.altKey) {
      // In the editors the Studio's history replaces the browser's undo, which cannot
      // follow inserts, restores and imports. Other fields keep their own undo.
      if (this.fromEditor(event)) {
        event.preventDefault();
        this.undoRedo(key === "y" || event.shiftKey);
      }
      return;
    }
    if (event.key === "s" || event.key === "S") {
      event.preventDefault();
      if (this.readOnly) {
        return;
      }
      this._draft.forceSave();
    } else if (event.key === "Enter" && event.shiftKey) {
      // Ctrl/Cmd+Shift+Enter opens the publish review (#205).
      event.preventDefault();
      this.handlePublish();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.handleRefreshPreview();
    } else if (event.key === "\\") {
      // Ctrl/Cmd+\ shows or hides the right panel (#200).
      event.preventDefault();
      this.togglePanel();
    }
  }

  /** Hides the right panel, or shows it on its last tab. */
  togglePanel() {
    if (this.panelOpen && !this.testActive) {
      this.setPanelOpen(false);
    } else {
      this.openPanel(this.panel);
    }
  }

  // ---------- command palette ----------

  /** What the command palette needs to know to list and disable commands (#210). */
  get commandState() {
    return {
      open: !!this.templateId,
      readOnly: this.readOnly,
      canUndo: this._history.canUndo,
      canRedo: this._history.canRedo,
      panelOpen: this.panelOpen,
      previewShown: !!this.refs.preview,
      hasDraft: this.hasDraft,
      hasLive: !!this.liveVersionId,
      testing: this.testActive,
      wordTemplate: this.isWordTemplate
    };
  }

  /** Opens the command palette and runs the enabled command it closes with. */
  async openCommands() {
    if (this._commandsOpen) {
      return;
    }
    this._commandsOpen = true;
    try {
      const commands = studioCommands(this.commandState);
      const id = await OdStudioCommands.open({
        size: "small",
        label: "Command palette",
        commands
      });
      if (commands.some((c) => c.id === id && !c.disabled)) {
        this.runCommand(id);
      }
    } finally {
      this._commandsOpen = false;
    }
  }

  /** Runs one palette command by its id (odStudioCommands studioCommands). */
  runCommand(id) {
    const actions = {
      visual: () => this.showTab("visual"),
      html: () => this.showTab("code"),
      css: () => this.showTab("css"),
      test: () => this.showTab("test"),
      find: () => this.openFind(),
      undo: () => this.undoRedo(false),
      redo: () => this.undoRedo(true),
      save: () => this._draft.forceSave(),
      refresh: () => this.handleRefreshPreview(),
      panel: () => this.togglePanel(),
      download: () => this.refs.preview.downloadPdf(),
      publish: () => this.handlePublish(),
      compare: () =>
        this._versions.open(this.liveVersionId, "compare", "draft"),
      problems: () => this.refs.status.openProblems(),
      details: () => this.openPanel("details"),
      history: () => this.openPanel("history"),
      word: () => this.handleImportWordChoose(),
      back: () => this.handleBack(),
      new: () => this.newTemplate()
    };
    if (actions[id]) {
      actions[id]();
    }
  }

  /** Opens find and replace in the code editor shown, or the last one (HTML or CSS). */
  openFind() {
    const tab =
      this.activeTab === "code" || this.activeTab === "css"
        ? this.activeTab
        : this._codeView || "code";
    if (this.activeTab !== tab) {
      this.showTab(tab);
    }
    const editor = tab === "css" ? this.refs.css : this.refs.code;
    if (editor) {
      // After the switch renders, so the bar's field can take focus.
      Promise.resolve().then(() => editor.openFind());
    }
  }

  /** Refreshes the preview; a hidden preview opens instead, and renders as it mounts. */
  handleRefreshPreview() {
    if (this.testActive) {
      // Ctrl/Cmd+Enter in test mode runs the tests again.
      const test = this.refs.test;
      if (test) {
        test.runAll();
      }
      return;
    }
    if (!this.previewOpen) {
      this.openPanel("preview");
      return;
    }
    const preview = this.refs.preview;
    if (preview) {
      preview.refresh();
    }
  }

  // ---------- view ----------

  get hasTemplate() {
    return !!this.template && !this.loadingTemplate;
  }

  /** The gallery shows when no template is open and, once shown, stays mounted to keep its search. */
  get galleryShown() {
    return this._galleryMounted || !this.templateId;
  }

  /** Stands in for the preview while the template loads or after it failed to load. */
  get previewNote() {
    return this.loadingTemplate
      ? "Loading the template…"
      : "No preview: the template is not open.";
  }

  get galleryClass() {
    return this.templateId ? "od-gallery-view slds-hide" : "od-gallery-view";
  }

  get title() {
    return this.template ? this.template.name : "";
  }

  /** Number of the live (active) version, or null. */
  get liveVersionNumber() {
    if (!this.template) {
      return null;
    }
    const live = this.versions.find(
      (v) => v.id === this.template.activeVersionId
    );
    return live ? live.versionNumber : null;
  }

  get templateActive() {
    return !!this.template && this.template.active;
  }

  get hasDraft() {
    return !!this.draftId;
  }

  /** The version shown while no draft exists yet; the header says the first change starts one. */
  get baseNoteVersion() {
    return this.baseLoaded && !this.draftId && this.saveState === "idle"
      ? this.baseVersionNumber
      : null;
  }

  /** The header's Visual / Code / Test switch: CSS counts as Code. */
  get editorMode() {
    if (this.activeTab === "test") {
      return "test";
    }
    return this.activeTab === "css" ? "code" : this.mode;
  }

  /**
   * The status bar's problems: validation errors and warnings, and the preview's error. A
   * preview that is not showing is not rendered and can't say its error is gone, so its
   * error is listed only while the preview shows.
   */
  get problems() {
    if (this.isWordTemplate) {
      // The Word file's findings: no line to go to, so they are listed only.
      const findings = (this.wordCheck && this.wordCheck.findings) || [];
      return problemList({
        warnings: findings.map((f) => ({
          severity: ["error", "warning"].includes(f.severity)
            ? f.severity
            : "info",
          message: this.wordFindingText(f),
          source: "word"
        }))
      });
    }
    return problemList({
      errors: this.errors,
      warnings: this.validationWarnings,
      previewError: this.previewOpen ? this.previewError : null
    });
  }

  /** The problems the HTML editor marks in its text. */
  get htmlProblems() {
    return this.problems.filter((p) => p.source === "html");
  }

  /** The problems the CSS editor marks in its text. */
  get cssProblems() {
    return this.problems.filter((p) => p.source === "css");
  }

  /** Line and column in the HTML or CSS editor; none in Visual. */
  get caretPosition() {
    return this.codeActive ? this._carets[this.activeTab] : null;
  }

  handleCaret(event) {
    const view = event.currentTarget === this.refs.css ? "css" : "code";
    this._carets = { ...this._carets, [view]: event.detail };
  }

  /** The draft's version number, else the live one. */
  get statusVersion() {
    return this.draftVersionNumber || this.liveVersionNumber;
  }

  /** The preview's merge or render failure ({ message, line, column }), or null when it works. */
  handlePreviewProblem(event) {
    this.previewError = (event.detail && event.detail.error) || null;
  }

  handleProblemGoTo(event) {
    const { source, line, column } = event.detail;
    this.jumpToSource(source, line, column);
  }

  /** Status bar: page size, orientation and margin, as the preview renders them. */
  get pageSetupText() {
    const { pageSize, orientation, marginMm } = this.pageSettings;
    if (!pageSize) {
      return "";
    }
    const parts = [`${pageSize} ${(orientation || "portrait").toLowerCase()}`];
    if (marginMm !== undefined && marginMm !== null && marginMm !== "") {
      parts.push(`${marginMm} mm margins`);
    }
    return parts.join(", ");
  }

  // Draft state (DraftSession); reading _draftView makes the template re-render on changes.

  get saveState() {
    return this._draftView.saveState;
  }

  get draftId() {
    return this._draftView.draftId;
  }

  get draftVersionNumber() {
    return this._draftView.draftVersionNumber;
  }

  get saveError() {
    return this._draftView.saveError;
  }

  /** When the draft was last saved; the header shows it as a relative time. */
  get savedAt() {
    return this._draftView.savedAt;
  }

  get conflict() {
    return this._draftView.conflict;
  }

  /** True when the template is locked and the user lacks Manage Locked Templates. */
  get readOnly() {
    return !!this.template && this.template.canEdit === false;
  }

  get isLocked() {
    return !!this.template && this.template.locked;
  }

  get importDisabled() {
    return this.importing || this.readOnly || this.isWordTemplate;
  }

  /** Located field and relationship warnings, shown on the visual editor's chips. */
  get fieldWarnings() {
    return locatedFieldWarnings(this.validationWarnings);
  }

  /** The preview's merge error names a line and column in the template HTML. */
  handlePreviewJump(event) {
    const { line, column } = event.detail || {};
    this.jumpToSource("html", line, column);
  }

  jumpToSource(source, line, column) {
    const tab = source === "css" ? "css" : "code";
    const target = { tab, line: Number(line), column: Number(column) };
    const editor = tab === "css" ? this.refs.css : this.refs.code;
    this._versions.close();
    if (this.activeTab === tab && editor) {
      // The tab is already open, so nothing re-renders: jump now and drop
      // any older jump so a later render cannot move the caret back.
      this._pendingJump = null;
      editor.jumpTo(target.line, target.column);
      return;
    }
    this.showTab(tab);
    // The editor's tab opens on the next render; renderedCallback jumps then.
    this._pendingJump = target;
  }

  get activeVersionId() {
    return this.template ? this.template.activeVersionId : null;
  }

  /** Disables Restore as draft while a restore runs or the draft is in conflict. */
  get versionsBusy() {
    return this._versionView.restoring || this.saveState === "conflict";
  }

  // ---------- History: view, compare, restore (odStudioVersionPanel) ----------

  get liveVersionId() {
    return this.activeVersionId;
  }

  versionNumberOf(versionId) {
    if (versionId && versionId === this.draftId) {
      return this.draftVersionNumber;
    }
    const version = this.versions.find((v) => v.id === versionId);
    return version ? version.versionNumber : null;
  }

  get draft() {
    return this._draft;
  }

  confirm(options) {
    return LightningConfirm.open(options);
  }

  /** Replaces the editors' content (a restored version). */
  applyContent({ bodyHtml, css }) {
    this.bodyHtml = bodyHtml;
    this.css = css;
    this.baseLoaded = false;
    this.remember(true);
  }

  handleVersionView(event) {
    this._versions.open(event.detail.versionId, "view");
  }

  handleVersionCompare(event) {
    const { versionId, target } = event.detail;
    this._versions.open(versionId, "compare", target);
  }

  handleCloseVersionPanel() {
    this._versions.close();
  }

  handleVersionRestore(event) {
    return this._versions.restore(event.detail.versionId);
  }

  get versionPanel() {
    return this._versionView.panel;
  }

  get hasVersionPanel() {
    return !!this.versionPanel;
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
