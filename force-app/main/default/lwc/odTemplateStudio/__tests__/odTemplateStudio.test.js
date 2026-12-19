import { createElement } from "lwc";
import OdTemplateStudio from "c/odTemplateStudio";
import { conflictMessage, normalizeTemplate } from "c/odStudioDraft";
import { normalizeWarnings } from "c/odStudioProblems";
import LightningConfirm from "lightning/confirm";
import getVersion from "@salesforce/apex/ODTemplateController.getVersion";
import { CurrentPageReference } from "lightning/navigation";
import { getRecord } from "lightning/uiRecordApi";
import getTemplate from "@salesforce/apex/ODTemplateController.getTemplate";
import saveDraft from "@salesforce/apex/ODTemplateController.saveDraft";
import publishReviewed from "@salesforce/apex/ODTemplateController.publishReviewed";
import OdStudioPublish from "c/odStudioPublish";
import OdStudioCommands from "c/odStudioCommands";
import validate from "@salesforce/apex/ODTemplateController.validate";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import previewDraft from "@salesforce/apex/ODTemplateController.previewDraft";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import saveSourceDocx from "@salesforce/apex/ODTemplateController.saveSourceDocx";
import saveTemplateImage from "@salesforce/apex/ODTemplateController.saveTemplateImage";
import saveThumbnail from "@salesforce/apex/ODTemplateController.saveThumbnail";
import checkWord from "@salesforce/apex/ODTemplateController.checkWord";
import { loadEngine, renderPngPages, engineInfo } from "c/odDocify";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import OdStudioWordImportReview from "c/odStudioWordImportReview";
import { pageThumbnail } from "../thumbnail";

const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
  const {
    createTestWireAdapter
  } = require("@salesforce/wire-service-jest-util");
  const Navigate = Symbol("Navigate");
  const GenerateUrl = Symbol("GenerateUrl");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate](pageReference, replace) {
        mockNavigate(pageReference, replace);
      }
      [GenerateUrl]() {
        return Promise.resolve("/generated");
      }
    };
  NavigationMixin.Navigate = Navigate;
  NavigationMixin.GenerateUrl = GenerateUrl;
  return {
    NavigationMixin,
    CurrentPageReference: createTestWireAdapter(jest.fn())
  };
});
jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  renderPdf: jest.fn(),
  renderDocx: jest.fn(),
  mergePdfs: jest.fn(),
  importDocx: jest.fn(),
  renderSvgPages: jest.fn(),
  renderPngPages: jest.fn(),
  engineInfo: jest.fn(),
  uploadPdf: jest.fn(),
  toBase64: jest.fn()
}));
jest.mock(
  "@salesforce/apex/ODTemplateController.getTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.getVersion",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock("c/odStudioNewTemplate", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));
jest.mock("c/odStudioCommands", () => ({
  __esModule: true,
  // The list is real; only the dialog is replaced.
  studioCommands: jest.requireActual("c/odStudioCommands").studioCommands,
  default: { open: jest.fn() }
}));
jest.mock("c/odStudioPublish", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));
jest.mock("lightning/confirm", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));
jest.mock(
  "@salesforce/apex/ODTemplateController.saveDraft",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.publishReviewed",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.validate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.listTemplates",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.searchRecords",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.previewDraft",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.saveSettings",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.saveSourceDocx",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.saveTemplateImage",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.saveThumbnail",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock("../thumbnail", () => ({ pageThumbnail: jest.fn() }));
jest.mock(
  "@salesforce/apex/ODTemplateController.checkWord",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.listObjects",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.createTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const TEMPLATE_ID = "a00000000000001AAA";
const STAMP = "2026-12-14T09:00:00.000Z";
const DETAIL = {
  template: {
    Id: TEMPLATE_ID,
    Name: "Quote",
    Root_Object__c: "Opportunity",
    Page_Size__c: "A4",
    Orientation__c: "Portrait",
    Margin_mm__c: 18,
    Preferred_Renderer__c: "Auto",
    Active__c: true,
    Active_Version__c: "a01000000000001AAA"
  },
  draft: {
    id: "a01000000000002AAA",
    versionNumber: 2,
    bodyHtml: "<p>Hello {{Name}}</p>",
    css: "p { margin: 0 }",
    stamp: STAMP,
    lastModifiedByName: "Ada Author"
  },
  versions: [
    {
      id: "a01000000000001AAA",
      versionNumber: 1,
      status: "Published",
      publishedDate: "2026-12-01T10:00:00.000Z"
    }
  ]
};

async function drain(times = 12) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

async function mountOpen() {
  const el = createElement("c-od-template-studio", { is: OdTemplateStudio });
  document.body.appendChild(el);
  CurrentPageReference.emit({
    type: "standard__navItemPage",
    attributes: { apiName: "OD_Template_Studio" },
    state: { c__templateId: TEMPLATE_ID }
  });
  await drain(20);
  return el;
}

/**
 * Finds in the Studio, then in its header (name, state and actions), then in its status bar
 * (problems, save state and the save conflict).
 */
const $ = (el, sel) => {
  const hit = el.shadowRoot.querySelector(sel);
  if (hit) {
    return hit;
  }
  for (const host of ["c-od-studio-header", "c-od-studio-status-bar"]) {
    const child = el.shadowRoot.querySelector(host);
    const found = child && child.shadowRoot.querySelector(sel);
    if (found) {
      return found;
    }
  }
  return null;
};
/** All matches in the status bar's shadow root. */
const $status = (el, sel) => {
  const bar = el.shadowRoot.querySelector("c-od-studio-status-bar");
  return bar ? Array.from(bar.shadowRoot.querySelectorAll(sel)) : [];
};
/** Opens the status bar's problems list. */
async function openProblems(el) {
  const bar = el.shadowRoot.querySelector("c-od-studio-status-bar");
  if (!bar.shadowRoot.querySelector(".od-problem-list")) {
    bar.shadowRoot.querySelector(".od-problems").click();
  }
  await drain();
}
/** True when the gallery is on screen (mounted and not hidden behind an open template). */
const galleryShown = (el) => {
  const view = $(el, ".od-gallery-view");
  return !!view && !view.classList.contains("slds-hide");
};
const editEvent = (value) => new CustomEvent("edit", { detail: { value } });
/** Ctrl+Z (or with shift, Ctrl+Shift+Z; key "y" for Ctrl+Y) from inside an element. */
const undoKey = (key = "z", shiftKey = false) =>
  new KeyboardEvent("keydown", {
    key,
    shiftKey,
    ctrlKey: true,
    bubbles: true,
    composed: true,
    cancelable: true
  });
/** The editor view shown in the canvas: "visual", "code" (HTML) or "css". */
const view = (el) => $(el, ".od-canvas").dataset.view;
/** True when the right panel is on screen (it stays in the page, hidden, to keep the settings form). */
const panelOnScreen = (el) => {
  const panel = $(el, ".od-panel");
  return !!panel && !panel.classList.contains("od-view_hidden");
};
/** True when the Details form is on screen; it stays mounted behind the other tabs. */
const settingsOnScreen = (el) =>
  panelOnScreen(el) &&
  !$(el, "c-od-studio-settings").classList.contains("od-view_hidden");
/** Switches the right panel to "preview", "details" or "history". */
async function showPanel(el, panel) {
  $(el, "c-od-studio-right-panel").dispatchEvent(
    new CustomEvent("select", { detail: { panel } })
  );
  await drain();
}

describe("c-od-template-studio", () => {
  beforeEach(() => {
    // The rail remembers its state in localStorage; each test starts from the default.
    window.localStorage.clear();
    getTemplate.mockResolvedValue(DETAIL);
    saveDraft.mockResolvedValue(DETAIL.draft.id);
    publishReviewed.mockResolvedValue({
      versionId: DETAIL.draft.id,
      warnings: []
    });
    // The publish review closes with a note unless a test says otherwise.
    OdStudioPublish.open.mockResolvedValue({
      action: "publish",
      note: "Note",
      makeActive: false
    });
    validate.mockResolvedValue({ valid: true, errors: [], warnings: [] });
    listTemplates.mockResolvedValue([
      {
        id: TEMPLATE_ID,
        name: "Quote",
        rootObject: "Opportunity",
        active: true,
        activeVersionNumber: 1
      }
    ]);
    describeFields.mockResolvedValue([
      { apiName: "Name", label: "Name", type: "string", path: "Name" }
    ]);
    searchRecords.mockResolvedValue([
      { id: "006000000000001AAA", name: "Big deal" }
    ]);
    previewDraft.mockResolvedValue({
      html: "<html></html>",
      warnings: [],
      queryMs: 5,
      mergeMs: 3
    });
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, loadMs: 300 });
    renderPngPages.mockResolvedValue({
      pages: ["data:image/png;base64,AAA"],
      pageCount: 1,
      ms: 40,
      diagnostics: [],
      warnings: []
    });
    pageThumbnail.mockResolvedValue("VEhVTUI=");
    saveThumbnail.mockResolvedValue("068000000000009AAA");
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("normalises template maps and inner classes", () => {
    expect(normalizeTemplate(DETAIL.template).rootObject).toBe("Opportunity");
    expect(
      normalizeTemplate({ name: "X", rootObject: "Case", marginMm: 5 }, "id1")
    ).toEqual(
      expect.objectContaining({
        id: "id1",
        name: "X",
        rootObject: "Case",
        marginMm: 5,
        pageSize: "A4"
      })
    );
  });

  it("opens on the gallery alone until a template is chosen", () => {
    const el = createElement("c-od-template-studio", {
      is: OdTemplateStudio
    });
    document.body.appendChild(el);
    expect(galleryShown(el)).toBe(true);
    expect($(el, ".od-toolbar")).toBeNull();
    expect($(el, "c-od-studio-field-picker")).toBeNull();
    expect($(el, "c-od-studio-preview")).toBeNull();
    expect($(el, "lightning-tabset")).toBeNull();
    // The app page draws the page header; no second title here.
    expect($(el, ".slds-page-header")).toBeNull();
    expect($(el, ".od-title")).toBeNull();
  });

  it("opens the template from the page state and wires every panel", async () => {
    const el = await mountOpen();
    expect(getTemplate).toHaveBeenCalledWith({ templateId: TEMPLATE_ID });
    expect($(el, ".od-title").textContent).toContain("Quote");
    const header = $(el, "c-od-studio-header");
    expect(header.objectName).toBe("Opportunity");
    expect(header.liveVersion).toBe(1);
    expect(header.hasDraft).toBe(true);
    expect($(el, ".od-state-chip").textContent).toContain(
      "Draft changes · v1 live"
    );
    expect($(el, "c-od-studio-visual-editor").value).toBe(
      "<p>Hello {{Name}}</p>"
    );
    expect($(el, "c-od-studio-code-editor").value).toBe(
      "<p>Hello {{Name}}</p>"
    );
    expect($(el, ".od-css-editor").value).toBe("p { margin: 0 }");
    expect(describeFields).toHaveBeenCalledWith({
      objectApiName: "Opportunity"
    });
    const preview = $(el, "c-od-studio-preview");
    expect(preview.rootObject).toBe("Opportunity");
    expect(preview.marginMm).toBe(18);
    expect(validate).toHaveBeenCalledWith({
      bodyHtml: "<p>Hello {{Name}}</p>",
      css: "p { margin: 0 }",
      templateId: TEMPLATE_ID
    });
    await showPanel(el, "history");
    const versions = $(el, "c-od-studio-versions").shadowRoot.querySelectorAll(
      ".od-versions li"
    );
    expect(versions).toHaveLength(2);
    expect(versions[0].dataset.version).toBe("2");
    expect(versions[1].textContent).toContain("Live");
  });

  it("shows the field picker without a Templates tab while a template is open", async () => {
    const el = await mountOpen();
    expect(galleryShown(el)).toBe(false);
    expect($(el, "c-od-studio-field-picker").rootObject).toBe("Opportunity");
    expect($(el, "lightning-tabset")).toBeNull();
    expect(view(el)).toBe("visual");
    expect($(el, "c-od-studio-right-panel").panel).toBe("preview");
  });

  it("autosaves 1.5 s after the last edit and shows Saved", async () => {
    const el = await mountOpen();
    jest.useFakeTimers();
    const code = $(el, "c-od-studio-code-editor");
    code.dispatchEvent(editEvent("<p>A</p>"));
    jest.advanceTimersByTime(1000);
    code.dispatchEvent(editEvent("<p>AB</p>"));
    await drain();
    expect($(el, ".od-save-state").textContent).toContain("Unsaved changes");
    jest.advanceTimersByTime(1499);
    expect(saveDraft).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await drain();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(saveDraft).toHaveBeenCalledWith({
      templateId: TEMPLATE_ID,
      bodyHtml: "<p>AB</p>",
      css: "p { margin: 0 }",
      expectedStamp: STAMP
    });
    // the header gets the save time, so it shows when the draft was saved
    expect($(el, ".od-save-state").textContent).toContain("Saved just now");
    expect($(el, ".od-save-state").title).toMatch(/^Draft saved \S/);
    // the visual editor sees the code edit
    expect($(el, "c-od-studio-visual-editor").value).toBe("<p>AB</p>");
  });

  it("validates 500 ms after an edit and shows errors in the code tab", async () => {
    const el = await mountOpen();
    jest.useFakeTimers();
    validate.mockResolvedValue({
      valid: false,
      errors: [{ message: "Unclosed {{#if}}", line: 1, column: 4 }],
      warnings: ["Unknown field Foo"]
    });
    $(el, "c-od-studio-code-editor").dispatchEvent(
      editEvent("<p>{{#if Name}}</p>")
    );
    jest.advanceTimersByTime(500);
    await drain();
    expect(validate).toHaveBeenLastCalledWith({
      bodyHtml: "<p>{{#if Name}}</p>",
      css: "p { margin: 0 }",
      templateId: TEMPLATE_ID
    });
    expect($(el, ".od-problems").textContent).toContain("2 problems");
    expect($(el, ".od-code-views")).toBeNull();
    $(el, "c-od-studio-header").dispatchEvent(
      new CustomEvent("mode", { detail: { mode: "code" } })
    );
    await drain();
    expect($(el, ".od-code-views").tabs[0].label).toBe("HTML (1)");
    await openProblems(el);
    expect($status(el, ".od-problem").map((r) => r.textContent)).toEqual([
      expect.stringContaining("Line 1, column 4: Unclosed {{#if}}"),
      expect.stringContaining("Unknown field Foo")
    ]);
  });

  describe("native renderer warnings", () => {
    const FLEX = {
      message: "display: flex is ignored by the native renderer.",
      line: 1,
      column: 15,
      source: "html",
      feature: "flexbox",
      severity: "warning",
      count: 1
    };
    const VARS = {
      message: "CSS variables are ignored by the native renderer.",
      line: 2,
      column: 6,
      source: "css",
      feature: "css-variables",
      severity: "warning",
      count: 3
    };

    it("lists located warnings in Problems", async () => {
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [FLEX, VARS]
      });
      const el = await mountOpen();
      expect($(el, ".od-problems").textContent).toContain("2 problems");
      await openProblems(el);
      const items = $status(el, ".od-problem");
      expect(items).toHaveLength(2);
      expect(items[0].textContent).toContain(
        "Line 1, column 15: display: flex is ignored"
      );
      expect(items[1].textContent).toContain(
        "Line 2, column 6 of the CSS: CSS variables are ignored by the native renderer. (3 places)"
      );
      expect(items[0].querySelector("lightning-icon").iconName).toBe(
        "utility:warning"
      );
      expect($(el, ".od-native-info")).toBeNull();
    });

    it("gives each code editor the problems of its own source to mark", async () => {
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [FLEX, VARS]
      });
      const el = await mountOpen();
      const html = $(el, "c-od-studio-code-editor:not(.od-css-editor)");
      const css = $(el, ".od-css-editor");
      expect(html.problems.map((p) => [p.source, p.line])).toEqual([
        ["html", 1]
      ]);
      expect(css.problems.map((p) => [p.source, p.line])).toEqual([["css", 2]]);
    });

    it("jumps to a CSS warning from Problems", async () => {
      getTemplate.mockResolvedValue({
        ...DETAIL,
        draft: {
          ...DETAIL.draft,
          css: "p { margin: 0 }\nh1 { color: var(--x) }"
        }
      });
      validate.mockResolvedValue({ valid: true, errors: [], warnings: [VARS] });
      const el = await mountOpen();
      await openProblems(el);
      const jump = $(el, ".od-problem-go");
      expect(jump.dataset.source).toBe("css");
      jump.click();
      await drain();
      expect(view(el)).toBe("css");
      const area = $(el, ".od-css-editor").shadowRoot.querySelector("textarea");
      expect(area.selectionStart).toBe("p { margin: 0 }\n".length + 5);
    });

    it("jumps to an HTML warning in the code editor", async () => {
      validate.mockResolvedValue({ valid: true, errors: [], warnings: [FLEX] });
      const el = await mountOpen();
      await openProblems(el);
      $(el, ".od-problem-go").click();
      await drain();
      expect(view(el)).toBe("code");
      const area = $(el, "c-od-studio-code-editor").shadowRoot.querySelector(
        "textarea"
      );
      expect(area.selectionStart).toBe(14);
    });

    it("jumps to the line of a preview merge error", async () => {
      const el = await mountOpen();
      $(el, "c-od-studio-preview").dispatchEvent(
        new CustomEvent("jump", { detail: { line: 1, column: 15 } })
      );
      await drain();
      expect(view(el)).toBe("code");
      const area = $(el, "c-od-studio-code-editor").shadowRoot.querySelector(
        "textarea"
      );
      expect(area.selectionStart).toBe(14);
    });

    it("jumps again when the editor tab is already open, and not on later edits", async () => {
      const SECOND = { ...FLEX, column: 4, feature: "grid" };
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [FLEX, SECOND]
      });
      const el = await mountOpen();
      await openProblems(el);
      expect($status(el, ".od-problem-go")).toHaveLength(2);
      $status(el, ".od-problem-go")[0].click();
      await drain();
      const area = $(el, "c-od-studio-code-editor").shadowRoot.querySelector(
        "textarea"
      );
      expect(area.selectionStart).toBe(14);
      // The code tab is open now; the second jump must move the caret too.
      await openProblems(el);
      $status(el, ".od-problem-go")[1].click();
      await drain();
      expect(area.selectionStart).toBe(3);
      // The author types elsewhere; the re-render must not move the caret back.
      jest.useFakeTimers();
      const typed = "<p>Hello {{Name}}!</p>";
      area.value = typed;
      area.setSelectionRange(18, 18);
      $(el, "c-od-studio-code-editor").dispatchEvent(editEvent(typed));
      await drain();
      expect($(el, ".od-save-state").textContent).toContain("Unsaved changes");
      expect(area.selectionStart).toBe(18);
    });

    it("marks downgraded warnings as notes", async () => {
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [{ ...FLEX, severity: "info" }]
      });
      const el = await mountOpen();
      await openProblems(el);
      expect($(el, ".od-native-info").textContent).toContain(
        "falls back to the native renderer"
      );
      expect($(el, ".od-problem lightning-icon").iconName).toBe("utility:info");
    });

    it("revalidates after CSS edits and settings changes", async () => {
      const el = await mountOpen();
      jest.useFakeTimers();
      $(el, ".od-css-editor").dispatchEvent(editEvent(".a { display: grid }"));
      jest.advanceTimersByTime(500);
      await drain();
      expect(validate).toHaveBeenLastCalledWith({
        bodyHtml: "<p>Hello {{Name}}</p>",
        css: ".a { display: grid }",
        templateId: TEMPLATE_ID
      });
      const calls = validate.mock.calls.length;
      await showPanel(el, "details");
      $(el, "c-od-studio-settings").dispatchEvent(
        new CustomEvent("saved", {
          detail: {
            settings: {
              preferredRenderer: "Native",
              pageSize: "A4",
              orientation: "Portrait",
              marginMm: 18
            }
          }
        })
      );
      await drain();
      expect(validate.mock.calls.length).toBe(calls + 1);
    });

    it("normalises string and object warnings", () => {
      expect(
        normalizeWarnings(["Old style", null, { message: "x", source: "css" }])
      ).toEqual([
        { message: "Old style", severity: "warning", source: "html" },
        { message: "x", severity: "warning", source: "css" }
      ]);
      expect(normalizeWarnings(undefined)).toEqual([]);
    });
  });

  it("saves on Ctrl+S and refreshes the preview on Ctrl+Enter", async () => {
    const el = await mountOpen();
    const root = $(el, ".od-studio");
    const save = new KeyboardEvent("keydown", {
      key: "s",
      ctrlKey: true,
      cancelable: true,
      bubbles: true
    });
    root.dispatchEvent(save);
    expect(save.defaultPrevented).toBe(true);
    await drain();
    expect(saveDraft).toHaveBeenCalledTimes(1);

    previewDraft.mockClear();
    root.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        cancelable: true,
        bubbles: true
      })
    );
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);
  });

  it("leaves Ctrl+S and Ctrl+Enter to the browser in the gallery", async () => {
    const el = createElement("c-od-template-studio", {
      is: OdTemplateStudio
    });
    document.body.appendChild(el);
    await drain();
    const root = $(el, ".od-studio");
    const save = new KeyboardEvent("keydown", {
      key: "s",
      ctrlKey: true,
      cancelable: true,
      bubbles: true
    });
    root.dispatchEvent(save);
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      cancelable: true,
      bubbles: true
    });
    root.dispatchEvent(enter);
    await drain();
    expect(save.defaultPrevented).toBe(false);
    expect(enter.defaultPrevented).toBe(false);
    expect(root.dataset.saveState).toBe("idle");
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("inserts picked fields into the active editor", async () => {
    const el = await mountOpen();
    $(el, "c-od-studio-field-picker").dispatchEvent(
      new CustomEvent("insert", {
        detail: { text: "{{Account.Name}}", isHtml: false }
      })
    );
    await drain();
    expect($(el, "c-od-studio-code-editor").value).toBe(
      "<p>Hello {{Name}}</p>{{Account.Name}}"
    );
    expect($(el, ".od-save-state").textContent).toContain("Unsaved changes");
  });

  it("publishes the saved draft and reloads versions", async () => {
    const toast = jest.fn();
    const el = await mountOpen();
    el.addEventListener("lightning__showtoast", toast);
    $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>New</p>"));
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(publishReviewed).toHaveBeenCalledWith({
      versionId: DETAIL.draft.id,
      expectedStamp: STAMP,
      note: "Note",
      makeActive: false
    });
    expect(LightningConfirm.open).not.toHaveBeenCalled();
    expect(OdStudioPublish.open).toHaveBeenCalledTimes(1);
    expect(OdStudioPublish.open.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        size: "small",
        label: "Publish version 2?",
        templateName: "Quote",
        versionNumber: 2,
        liveVersionNumber: 1,
        errors: [],
        warnings: [],
        showActivate: false,
        nothingToPublish: false
      })
    );
    expect(getTemplate).toHaveBeenCalledTimes(2);
    expect(toast.mock.calls[0][0].detail).toEqual(
      expect.objectContaining({
        title: "Published",
        message: "Version 2 of Quote is live.",
        variant: "success"
      })
    );
  });

  it("tells the publish review about the last test run", async () => {
    const el = await mountOpen();
    $(el, "c-od-studio-header").dispatchEvent(
      new CustomEvent("mode", { detail: { mode: "test" } })
    );
    await drain();
    $(el, "c-od-studio-test").dispatchEvent(
      new CustomEvent("testrun", {
        detail: {
          total: 2,
          ok: 1,
          warn: 0,
          failed: 1,
          bodyHtml: "<p>Hello {{Name}}</p>",
          css: "p { margin: 0 }"
        }
      })
    );
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(OdStudioPublish.open.mock.calls[0][0].testRun).toEqual({
      failed: true,
      warn: false,
      stale: false,
      text: "1 of 2 test records failed in the last test run."
    });
    // A failed run warns but doesn't block: the publish went ahead.
    expect(publishReviewed).toHaveBeenCalled();
  });

  it("passes no test run to the publish review before any test", async () => {
    const el = await mountOpen();
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(OdStudioPublish.open.mock.calls[0][0].testRun).toBeNull();
  });

  it("lists errors in the publish review and opens Problems from it", async () => {
    const toast = jest.fn();
    const el = await mountOpen();
    el.addEventListener("lightning__showtoast", toast);
    validate.mockResolvedValue({
      valid: false,
      errors: [{ message: "Unknown helper foo", line: 2, column: 1 }],
      warnings: []
    });
    OdStudioPublish.open.mockResolvedValue({ action: "review" });
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(OdStudioPublish.open.mock.calls[0][0].errors).toEqual([
      "Line 2, column 1: Unknown helper foo"
    ]);
    expect(publishReviewed).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    // The problems list opens with the error in it.
    expect($status(el, ".od-problem")[0].textContent).toContain(
      "Unknown helper foo"
    );
  });

  it("counts the lines that change against the live version", async () => {
    getVersion.mockResolvedValue({
      id: DETAIL.versions[0].id,
      versionNumber: 1,
      bodyHtml: "<p>Hello {{Name}}</p>",
      css: "p { margin: 0 }"
    });
    const el = await mountOpen();
    $(el, "c-od-studio-code-editor").dispatchEvent(
      editEvent("<p>Hello {{Name}}</p>\n<p>More</p>")
    );
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(getVersion).toHaveBeenCalledWith({
      versionId: DETAIL.versions[0].id
    });
    expect(OdStudioPublish.open.mock.calls[0][0].changes).toEqual([
      { label: "HTML", added: 1, removed: 0 },
      { label: "CSS", added: 0, removed: 0 }
    ]);
  });

  it("has nothing to publish when the draft matches the live version", async () => {
    getVersion.mockResolvedValue({
      id: DETAIL.versions[0].id,
      versionNumber: 1,
      bodyHtml: DETAIL.draft.bodyHtml,
      css: DETAIL.draft.css
    });
    OdStudioPublish.open.mockResolvedValue(undefined);
    const el = await mountOpen();
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    const review = OdStudioPublish.open.mock.calls[0][0];
    expect(review.nothingToPublish).toBe(true);
    expect(review.label).toBe("Nothing to publish");
    expect(publishReviewed).not.toHaveBeenCalled();
  });

  it("offers to activate an inactive template and passes the choice", async () => {
    getTemplate.mockResolvedValue({
      ...DETAIL,
      template: { ...DETAIL.template, Active__c: false }
    });
    OdStudioPublish.open.mockResolvedValue({
      action: "publish",
      note: "First release",
      makeActive: true
    });
    const el = await mountOpen();
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(OdStudioPublish.open.mock.calls[0][0].showActivate).toBe(true);
    expect(publishReviewed).toHaveBeenCalledWith({
      versionId: DETAIL.draft.id,
      expectedStamp: STAMP,
      note: "First release",
      makeActive: true
    });
  });

  it("cancelling the review publishes nothing", async () => {
    const toast = jest.fn();
    OdStudioPublish.open.mockResolvedValue(undefined);
    const el = await mountOpen();
    el.addEventListener("lightning__showtoast", toast);
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(publishReviewed).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("opens the publish review with Ctrl+Shift+Enter, and refreshes with Ctrl+Enter", async () => {
    const el = await mountOpen();
    const press = (shiftKey) =>
      $(el, ".od-studio").dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          shiftKey,
          bubbles: true,
          cancelable: true
        })
      );
    press(false);
    await drain(30);
    expect(OdStudioPublish.open).not.toHaveBeenCalled();
    press(true);
    await drain(30);
    expect(OdStudioPublish.open).toHaveBeenCalledTimes(1);
    expect(publishReviewed).toHaveBeenCalledTimes(1);
  });

  describe("field warnings and helper arguments", () => {
    // DETAIL's body is "<p>Hello {{Name}}</p>": column 12 is the N of Name.
    const UNKNOWN_FIELD = {
      message:
        '{{Nmae}}: field "Nmae" doesn\'t exist on Opportunity. It will be blank.',
      line: 1,
      column: 12,
      source: "html",
      feature: "field",
      severity: "warning",
      count: 1
    };
    const BAD_LOOP = {
      message: '"LineItems" is not a child relationship of Opportunity.',
      line: 3,
      column: 9,
      source: "html",
      feature: "relationship",
      severity: "warning",
      count: 1
    };

    it("lists field warnings with their position and jumps to them", async () => {
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [UNKNOWN_FIELD]
      });
      const el = await mountOpen();
      await openProblems(el);
      const items = $status(el, ".od-problem");
      expect(items).toHaveLength(1);
      expect(items[0].textContent).toContain(
        'Line 1, column 12: {{Nmae}}: field "Nmae" doesn\'t exist on Opportunity.'
      );
      const code = $(el, "c-od-studio-code-editor");
      const visual = $(el, "c-od-studio-visual-editor");
      expect(visual.rootObject).toBe("Opportunity");
      expect(visual.fieldWarnings).toEqual([UNKNOWN_FIELD]);
      expect(
        visual.shadowRoot.querySelector(".od-tag_warning").dataset.odTag
      ).toBe("{{Name}}");
      expect($(el, ".od-problems").title).toBe("1 warning");
      $(el, ".od-problem-go").click();
      await drain();
      expect(view(el)).toBe("code");
      const area = code.shadowRoot.querySelector("textarea");
      expect(area.selectionStart).toBe(11);
    });

    it("lists helper argument errors in Problems", async () => {
      const SUM = {
        message:
          'Put the field name in quotes: {{sum OpportunityLineItems "TotalPrice"}}',
        line: 1,
        column: 35
      };
      validate.mockResolvedValue({ valid: false, errors: [SUM], warnings: [] });
      const el = await mountOpen();
      await openProblems(el);
      const listed = $status(el, ".od-problem");
      expect(listed).toHaveLength(1);
      expect(listed[0].textContent).toContain(
        'Line 1, column 35: Put the field name in quotes: {{sum OpportunityLineItems "TotalPrice"}}'
      );
      $(el, "c-od-studio-header").dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "code" } })
      );
      await drain();
      expect($(el, ".od-code-views").tabs[0].label).toBe("HTML (1)");
    });

    it("lists field warnings in the publish review", async () => {
      const toast = jest.fn();
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [UNKNOWN_FIELD, BAD_LOOP]
      });
      const el = await mountOpen();
      el.addEventListener("lightning__showtoast", toast);
      publishReviewed.mockResolvedValue({
        versionId: DETAIL.draft.id,
        warnings: [UNKNOWN_FIELD, BAD_LOOP]
      });
      $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
      await drain(30);
      expect(LightningConfirm.open).not.toHaveBeenCalled();
      const review = OdStudioPublish.open.mock.calls[0][0];
      expect(review.warnings).toHaveLength(2);
      expect(review.warnings[1]).toContain(
        'Line 3, column 9: "LineItems" is not a child relationship'
      );
      expect(publishReviewed).toHaveBeenCalledWith({
        versionId: DETAIL.draft.id,
        expectedStamp: STAMP,
        note: "Note",
        makeActive: false
      });
      expect(toast.mock.calls[0][0].detail).toEqual(
        expect.objectContaining({
          title: "Published with warnings",
          variant: "warning"
        })
      );
      expect(toast.mock.calls[0][0].detail.message).toBe(
        "Version 2 of Quote is live. It has 2 field warnings, listed in Problems."
      );
    });

    it("does not list native renderer warnings in the review", async () => {
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [{ ...UNKNOWN_FIELD, feature: "flexbox" }]
      });
      const el = await mountOpen();
      $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
      await drain(30);
      expect(OdStudioPublish.open.mock.calls[0][0].warnings).toEqual([]);
      expect(publishReviewed).toHaveBeenCalled();
    });
  });

  describe("header", () => {
    const header = (el) => $(el, "c-od-studio-header");
    const tabValue = view;
    const panelValue = (el) => $(el, "c-od-studio-right-panel").panel;

    it("passes the template state to the header", async () => {
      const el = await mountOpen();
      const h = header(el);
      expect(h.templateName).toBe("Quote");
      expect(h.active).toBe(true);
      expect(h.ready).toBe(true);
      expect(h.saveState).toBe("idle");
      expect(h.mode).toBe("visual");
      expect(h.previewOpen).toBe(true);
    });

    it("switches Visual and Code from the header", async () => {
      const el = await mountOpen();
      header(el).dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "code" } })
      );
      await drain();
      expect(tabValue(el)).toBe("code");
      expect(header(el).mode).toBe("code");
      header(el).dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "visual" } })
      );
      await drain();
      expect(tabValue(el)).toBe("visual");
    });

    it("opens test mode from the header, keeping it mounted while editing", async () => {
      const el = await mountOpen();
      header(el).dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "test" } })
      );
      await drain();
      expect(tabValue(el)).toBe("test");
      expect(header(el).mode).toBe("test");
      expect($(el, ".od-body").classList).toContain("od-body_test");
      expect($(el, "c-od-studio-preview")).toBeNull();
      const test = $(el, "c-od-studio-test");
      expect(test.templateId).toBe(TEMPLATE_ID);
      expect(test.rootObject).toBe("Opportunity");
      expect(test.bodyHtml).toBe("<p>Hello {{Name}}</p>");
      expect(test.marginMm).toBe(18);
      expect(mockNavigate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          state: expect.objectContaining({ c__mode: "test" })
        }),
        true
      );
      // A block in the coverage list opens the HTML at its line.
      test.dispatchEvent(
        new CustomEvent("jump", { detail: { line: 1, column: 4 } })
      );
      await drain();
      expect(tabValue(el)).toBe("code");
      expect($(el, ".od-body").classList).not.toContain("od-body_test");
      expect($(el, ".od-test-view").classList).toContain("od-view_hidden");
      expect($(el, "c-od-studio-test")).toBe(test);
    });

    it("leaves test mode for the preview from the Preview button", async () => {
      const el = await mountOpen();
      header(el).dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "test" } })
      );
      await drain();
      header(el).dispatchEvent(
        new CustomEvent("preview", { detail: { open: false } })
      );
      await drain();
      expect(tabValue(el)).toBe("visual");
      expect(panelOnScreen(el)).toBe(true);
      expect($(el, "c-od-studio-preview")).not.toBeNull();
    });

    it("opens Details and History in the side panel from the header", async () => {
      const el = await mountOpen();
      header(el).dispatchEvent(new CustomEvent("settings"));
      await drain();
      expect(panelValue(el)).toBe("details");
      expect(settingsOnScreen(el)).toBe(true);
      expect($(el, "c-od-studio-preview")).toBeNull();
      header(el).dispatchEvent(new CustomEvent("history"));
      await drain();
      expect(panelValue(el)).toBe("history");
      expect(settingsOnScreen(el)).toBe(false);
      expect($(el, "c-od-studio-versions")).not.toBeNull();
      // The document stays on screen in its editor view.
      expect(tabValue(el)).toBe("visual");
      expect(header(el).mode).toBe("visual");
      expect(header(el).previewOpen).toBe(false);
    });

    it("hides the preview and shows it again from Refresh", async () => {
      const el = await mountOpen();
      header(el).dispatchEvent(
        new CustomEvent("preview", { detail: { open: false } })
      );
      await drain();
      expect($(el, "c-od-studio-preview")).toBeNull();
      expect(header(el).previewOpen).toBe(false);
      header(el).dispatchEvent(new CustomEvent("refresh"));
      await drain();
      expect($(el, "c-od-studio-preview")).not.toBeNull();
      expect(header(el).previewOpen).toBe(true);
    });

    it("publishes from the header", async () => {
      const el = await mountOpen();
      header(el).dispatchEvent(new CustomEvent("publish"));
      await drain(30);
      expect(publishReviewed).toHaveBeenCalledWith({
        versionId: DETAIL.draft.id,
        expectedStamp: STAMP,
        note: "Note",
        makeActive: false
      });
    });

    it("opens the Word file picker from the template menu", async () => {
      const el = await mountOpen();
      const importer = $(el, "c-od-studio-word-import");
      expect(importer.buttonless).toBe(true);
      const input = importer.shadowRoot.querySelector(".od-file-input");
      const click = jest.spyOn(input, "click").mockImplementation(() => {});
      header(el).dispatchEvent(new CustomEvent("importword"));
      expect(click).toHaveBeenCalledTimes(1);
    });
  });

  it("shows save failures with a retry", async () => {
    saveDraft.mockRejectedValueOnce({ body: { message: "Row locked" } });
    const el = await mountOpen();
    $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>x</p>"));
    $(el, ".od-studio").dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })
    );
    await drain();
    expect($(el, ".od-save-state").textContent).toContain("Not saved");
    expect($(el, ".od-save-state").title).toBe("Not saved: Row locked");
    $(el, ".od-retry-save").dispatchEvent(new CustomEvent("click"));
    await drain();
    expect(saveDraft).toHaveBeenCalledTimes(2);
    expect($(el, ".od-save-state").textContent).toContain("Saved");
  });

  it("loads the live version's body when there is no draft", async () => {
    getTemplate.mockResolvedValue({ ...DETAIL, draft: null });
    const el = await mountOpen();
    expect($(el, "c-od-studio-code-editor").value).toBe("");
    expect(getRecord.getLastConfig()).toEqual(
      expect.objectContaining({ recordId: "a01000000000001AAA" })
    );
    getRecord.emit({
      fields: {
        Body_Html__c: { value: "<p>Published body</p>" },
        Css__c: { value: "h1 { margin: 0 }" }
      }
    });
    await drain();
    expect($(el, "c-od-studio-code-editor").value).toBe(
      "<p>Published body</p>"
    );
    expect($(el, ".od-css-editor").value).toBe("h1 { margin: 0 }");
    expect($(el, ".od-save-state").textContent).toContain("Showing v1");
    expect($(el, ".od-save-state").title).toBe(
      "Showing version 1. Your first change starts a new draft."
    );
    expect(validate).toHaveBeenLastCalledWith({
      bodyHtml: "<p>Published body</p>",
      css: "h1 { margin: 0 }",
      templateId: TEMPLATE_ID
    });
  });

  describe("template in the URL", () => {
    const STUDIO = {
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" }
    };
    const OTHER_ID = "a00000000000002AAA";
    function at(id) {
      return id ? { ...STUDIO, state: { c__templateId: id } } : STUDIO;
    }

    it("navigates to c__templateId when a template is chosen", async () => {
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit(at(null));
      await drain();
      $(el, "c-od-studio-gallery").dispatchEvent(
        new CustomEvent("open", { detail: { id: TEMPLATE_ID } })
      );
      await drain();
      expect(mockNavigate).toHaveBeenCalledWith(at(TEMPLATE_ID), undefined);
      // The page reference, not the click, opens it.
      expect(getTemplate).not.toHaveBeenCalled();
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      expect(getTemplate).toHaveBeenCalledWith({ templateId: TEMPLATE_ID });
      expect($(el, ".od-title").textContent).toContain("Quote");
    });

    it("opens the import review for the Word file a new template was started from", async () => {
      // The LightningModal stub has no static open().
      const open = jest.fn().mockResolvedValue(undefined);
      OdStudioWordImportReview.open = open;
      try {
        const el = createElement("c-od-template-studio", {
          is: OdTemplateStudio
        });
        document.body.appendChild(el);
        CurrentPageReference.emit(at(null));
        await drain();
        const file = { name: "Quote.docx", size: 2048 };
        $(el, "c-od-studio-gallery").dispatchEvent(
          new CustomEvent("open", { detail: { id: TEMPLATE_ID, file } })
        );
        await drain();
        expect(open).not.toHaveBeenCalled();
        CurrentPageReference.emit(at(TEMPLATE_ID));
        await drain(20);
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(
          expect.objectContaining({ file, rootObject: "Opportunity" })
        );

        // Cancelling the review leaves the new template open, unchanged, and asks once.
        await drain(20);
        expect($(el, ".od-title").textContent).toContain("Quote");
        expect(saveDraft).not.toHaveBeenCalled();
        CurrentPageReference.emit(at(OTHER_ID));
        await drain(20);
        CurrentPageReference.emit(at(TEMPLATE_ID));
        await drain(20);
        expect(open).toHaveBeenCalledTimes(1);
      } finally {
        delete OdStudioWordImportReview.open;
      }
    });

    it("does not navigate to the template that is already open", async () => {
      const el = await mountOpen();
      $(el, "c-od-studio-gallery").dispatchEvent(
        new CustomEvent("open", { detail: { id: TEMPLATE_ID } })
      );
      await drain();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it("loads the template a new page reference names and ignores a repeat", async () => {
      const el = await mountOpen();
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      expect(getTemplate).toHaveBeenCalledTimes(1);
      getTemplate.mockResolvedValue({
        ...DETAIL,
        template: { ...DETAIL.template, Id: OTHER_ID, Name: "Invoice" }
      });
      CurrentPageReference.emit(at(OTHER_ID));
      await drain(20);
      expect(getTemplate).toHaveBeenLastCalledWith({ templateId: OTHER_ID });
      expect($(el, ".od-title").textContent).toContain("Invoice");
    });

    it("closes the template when c__templateId goes away", async () => {
      const el = await mountOpen();
      CurrentPageReference.emit(at(null));
      await drain(20);
      expect(galleryShown(el)).toBe(true);
      expect($(el, ".od-title")).toBeNull();
      // Forward opens it again.
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      expect(getTemplate).toHaveBeenCalledTimes(2);
      expect($(el, ".od-title").textContent).toContain("Quote");
    });

    it("saves pending edits before closing", async () => {
      const el = await mountOpen();
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Unsaved</p>")
      );
      await drain();
      CurrentPageReference.emit(at(null));
      await drain(20);
      expect(saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          templateId: TEMPLATE_ID,
          bodyHtml: "<p>Unsaved</p>"
        })
      );
      expect(galleryShown(el)).toBe(true);
    });

    it("saves pending edits before opening another template", async () => {
      const el = await mountOpen();
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Unsaved</p>")
      );
      await drain();
      CurrentPageReference.emit(at(OTHER_ID));
      await drain(20);
      expect(saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          templateId: TEMPLATE_ID,
          bodyHtml: "<p>Unsaved</p>"
        })
      );
      expect(getTemplate).toHaveBeenLastCalledWith({ templateId: OTHER_ID });
    });

    it("closes cleanly when the first save of a template without a draft refreshes late", async () => {
      getTemplate.mockResolvedValue({ ...DETAIL, draft: null });
      const el = await mountOpen();
      let answer;
      getTemplate.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        })
      );
      saveDraft.mockResolvedValue({ id: DETAIL.draft.id, stamp: STAMP });
      $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>New</p>"));
      await drain();
      CurrentPageReference.emit(at(null));
      await drain(20);
      expect(saveDraft).toHaveBeenCalledTimes(1);
      answer(DETAIL);
      await drain(20);
      expect(galleryShown(el)).toBe(true);
      expect($(el, ".od-title")).toBeNull();
    });

    it("drops an earlier navigation still waiting on its save", async () => {
      const el = await mountOpen();
      let finish;
      saveDraft.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Unsaved</p>")
      );
      await drain();
      CurrentPageReference.emit(at(OTHER_ID));
      await drain();
      CurrentPageReference.emit(at(null));
      await drain();
      finish({ id: DETAIL.draft.id, stamp: STAMP });
      await drain(20);
      expect(getTemplate).not.toHaveBeenCalledWith({ templateId: OTHER_ID });
      expect(galleryShown(el)).toBe(true);
    });

    it("keeps the template open when its edits cannot be saved", async () => {
      const el = await mountOpen();
      saveDraft.mockRejectedValue({ body: { message: "Offline" } });
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Unsaved</p>")
      );
      await drain();
      CurrentPageReference.emit(at(null));
      await drain(20);
      expect(mockNavigate).toHaveBeenCalledWith(at(TEMPLATE_ID), true);
      expect($(el, ".od-title").textContent).toContain("Quote");
      expect(galleryShown(el)).toBe(false);
      expect($(el, ".od-retry-save")).not.toBeNull();
      // The reference it navigated back to does not reload the template.
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      expect(getTemplate).toHaveBeenCalledTimes(1);
    });

    it("goes back to the gallery from the Templates button, keeping its search", async () => {
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit(at(null));
      await drain();
      const gallery = $(el, "c-od-studio-gallery");
      const search = gallery.shadowRoot.querySelector(".od-search");
      search.value = "quo";
      search.dispatchEvent(new CustomEvent("change"));
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      expect(galleryShown(el)).toBe(false);

      const back = $(el, ".od-back");
      expect(back.textContent).toContain("Templates");
      back.dispatchEvent(new CustomEvent("click"));
      // Navigates without the parameter (a new history entry, so Forward reopens).
      expect(mockNavigate).toHaveBeenLastCalledWith(STUDIO, undefined);
      CurrentPageReference.emit(at(null));
      await drain(20);
      expect(galleryShown(el)).toBe(true);
      expect($(el, ".od-toolbar")).toBeNull();
      expect($(el, "c-od-studio-gallery")).toBe(gallery);
      expect(gallery.shadowRoot.querySelector(".od-search").value).toBe("quo");
      // Nothing changed, so the gallery keeps its data.
      expect(listTemplates).toHaveBeenCalledTimes(1);
    });

    it("moves focus to the Templates button on open and to the search on Back", async () => {
      const focus = jest.spyOn(HTMLElement.prototype, "focus");
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit(at(null));
      await drain();
      $(el, "c-od-studio-gallery").dispatchEvent(
        new CustomEvent("open", { detail: { id: TEMPLATE_ID } })
      );
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      const back = $(el, ".od-back");
      expect(focus.mock.contexts).toContain(back);

      focus.mockClear();
      back.dispatchEvent(new CustomEvent("click"));
      CurrentPageReference.emit(at(null));
      await drain(20);
      const search = $(el, "c-od-studio-gallery").shadowRoot.querySelector(
        ".od-search"
      );
      expect(focus.mock.contexts).toContain(search);
      focus.mockRestore();
    });

    it("does not move focus when a link opens a template", async () => {
      const focus = jest.spyOn(HTMLElement.prototype, "focus");
      await mountOpen();
      expect(focus).not.toHaveBeenCalled();
      focus.mockRestore();
    });

    it("closes directly from the Templates button outside a Lightning page", async () => {
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      $(el, "c-od-studio-gallery").dispatchEvent(
        new CustomEvent("open", { detail: { id: TEMPLATE_ID } })
      );
      await drain(20);
      expect($(el, ".od-title").textContent).toContain("Quote");
      $(el, ".od-back").dispatchEvent(new CustomEvent("click"));
      await drain(20);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(galleryShown(el)).toBe(true);
    });

    it.each([
      [
        "an edit is saved",
        async (el) => {
          $(el, "c-od-studio-code-editor").dispatchEvent(
            editEvent("<p>Edited</p>")
          );
          $(el, ".od-studio").dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "s",
              ctrlKey: true,
              cancelable: true,
              bubbles: true
            })
          );
          await drain();
          expect(saveDraft).toHaveBeenCalledTimes(1);
        }
      ],
      [
        "publishing",
        async (el) => {
          $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
        }
      ],
      [
        "saving settings",
        async (el) => {
          await showPanel(el, "details");
          $(el, "c-od-studio-settings").dispatchEvent(
            new CustomEvent("saved", {
              detail: {
                settings: {
                  pageSize: "Letter",
                  orientation: "Portrait",
                  marginMm: 18
                }
              }
            })
          );
        }
      ]
    ])("reloads the gallery when shown again after %s", async (_, act) => {
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit(at(null));
      await drain();
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      expect(listTemplates).toHaveBeenCalledTimes(1);
      await act(el);
      await drain(30);
      // Not while it is hidden: the next time it is shown.
      expect(listTemplates).toHaveBeenCalledTimes(1);
      CurrentPageReference.emit(at(null));
      await drain(20);
      expect(listTemplates).toHaveBeenCalledTimes(2);
      CurrentPageReference.emit(at(TEMPLATE_ID));
      await drain(20);
      CurrentPageReference.emit(at(null));
      await drain(20);
      expect(listTemplates).toHaveBeenCalledTimes(2);
    });

    it("ignores page references for other pages", async () => {
      const el = await mountOpen();
      CurrentPageReference.emit({
        type: "standard__recordPage",
        attributes: { recordId: "006000000000001AAA", actionName: "view" }
      });
      await drain(20);
      expect($(el, ".od-title").textContent).toContain("Quote");
    });

    it("opens the New template dialog once from c__new with c__object", async () => {
      let answer;
      OdStudioNewTemplate.open.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        })
      );
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      const link = {
        ...STUDIO,
        state: { c__new: "1", c__object: "Opportunity" }
      };
      CurrentPageReference.emit(link);
      await drain();
      expect(OdStudioNewTemplate.open).toHaveBeenCalledWith(
        expect.objectContaining({ objectApiName: "Opportunity" })
      );
      // The state is cleared, replacing the history entry, so a reload does not reopen it.
      expect(mockNavigate).toHaveBeenCalledWith(STUDIO, true);
      CurrentPageReference.emit(link);
      CurrentPageReference.emit(STUDIO);
      await drain();
      expect(OdStudioNewTemplate.open).toHaveBeenCalledTimes(1);
      expect(getTemplate).not.toHaveBeenCalled();

      answer(TEMPLATE_ID);
      await drain();
      expect(mockNavigate).toHaveBeenLastCalledWith(at(TEMPLATE_ID), undefined);
      expect(galleryShown(el)).toBe(true);
    });

    it("does nothing more when the dialog from a link is cancelled", async () => {
      OdStudioNewTemplate.open.mockResolvedValue(undefined);
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit({ ...STUDIO, state: { c__new: "1" } });
      await drain();
      expect(OdStudioNewTemplate.open).toHaveBeenCalledWith(
        expect.objectContaining({ objectApiName: undefined })
      );
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(galleryShown(el)).toBe(true);
    });

    it("opens the template and not the dialog when the link names both", async () => {
      await mountOpen();
      CurrentPageReference.emit({
        ...STUDIO,
        state: { c__templateId: TEMPLATE_ID, c__new: "1" }
      });
      await drain(20);
      expect(OdStudioNewTemplate.open).not.toHaveBeenCalled();
    });

    it("retries a failed load from its Retry button", async () => {
      getTemplate.mockRejectedValueOnce({ body: { message: "Busy" } });
      const el = await mountOpen();
      expect($(el, ".od-load-error")).not.toBeNull();
      $(el, ".od-retry-load").dispatchEvent(new CustomEvent("click"));
      await drain(20);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(getTemplate).toHaveBeenCalledTimes(2);
      expect($(el, ".od-title").textContent).toContain("Quote");
    });
  });

  it("shows a readable error when the template cannot be opened", async () => {
    getTemplate.mockRejectedValue({ body: { message: "Deleted" } });
    const el = await mountOpen();
    expect($(el, ".od-load-error").textContent).toContain("Deleted");
    expect($(el, "c-od-studio-preview")).toBeNull();
    expect($(el, ".od-preview-note").textContent).toContain("No preview");
  });

  it("says the preview waits while the template loads", async () => {
    let finish;
    getTemplate.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const el = await mountOpen();
    expect($(el, ".od-preview-note").textContent).toContain("Loading");
    finish(DETAIL);
    await drain(20);
    expect($(el, ".od-preview-note")).toBeNull();
    expect($(el, "c-od-studio-preview")).not.toBeNull();
  });

  describe("Word import", () => {
    const IMPORT = {
      html: "<p>Dear {{FirstName}}</p>",
      css: "p { color: black }",
      fileName: "Welcome.docx",
      sizeBytes: 2048,
      importMs: 120,
      base64Docx: "UEsDBA==",
      pageSettings: {
        pageSize: "Letter",
        orientation: "Portrait",
        marginMm: 25
      },
      tagCount: 1
    };

    beforeEach(() => {
      saveSettings.mockResolvedValue(undefined);
      saveSourceDocx.mockResolvedValue("068000000000001AAA");
      saveTemplateImage.mockResolvedValue("068000000000002AAA");
    });

    it("replaces the draft, applies page settings and stores the original", async () => {
      const el = await mountOpen();
      const toast = jest.fn();
      el.addEventListener("lightning__showtoast", toast);
      const importer = $(el, "c-od-studio-word-import");
      expect(importer.rootObject).toBe("Opportunity");
      importer.dispatchEvent(new CustomEvent("import", { detail: IMPORT }));
      await drain(30);

      expect(saveDraft).toHaveBeenCalledWith({
        templateId: TEMPLATE_ID,
        bodyHtml: IMPORT.html,
        css: IMPORT.css,
        expectedStamp: STAMP
      });
      expect(saveSettings).toHaveBeenCalledWith({
        templateId: TEMPLATE_ID,
        settings: {
          Page_Size__c: "Letter",
          Orientation__c: "Portrait",
          Margin_mm__c: 25
        }
      });
      expect(saveSourceDocx).toHaveBeenCalledWith({
        versionId: DETAIL.draft.id,
        fileName: "Welcome.docx",
        base64Docx: "UEsDBA=="
      });
      // Storing the file changes the version: the stamp is reloaded.
      expect(getTemplate).toHaveBeenCalledTimes(2);
      expect(saveTemplateImage).not.toHaveBeenCalled();
      expect($(el, "c-od-studio-preview").pageSize).toBe("Letter");
      expect($(el, "c-od-studio-code-editor").value).toBe(IMPORT.html);
      const detail = toast.mock.calls[0][0].detail;
      expect(detail.variant).toBe("success");
      expect(detail.message).toContain("Welcome.docx is now the draft");
      expect(detail.message).toContain("1 merge field");
    });

    describe("pictures", () => {
      const picture = (sha8, mime, fill) => {
        const base64 = fill.repeat(4000);
        return {
          sha8,
          mime,
          base64,
          src: `data:${mime};base64,${base64}`,
          sizeBytes: 3000
        };
      };
      const LOGO = picture("0123abcd", "image/png", "QUJD");
      const SIGNATURE = picture("89abcdef", "image/jpeg", "/9j/");
      // A Word document with two pictures: the logo in the header and the body, and a signature.
      const WITH_PICTURES = {
        ...IMPORT,
        html:
          `<div class="od-header"><img src="${LOGO.src}" width="120" height="40" alt="Acme logo"></div>` +
          `<p>Dear {{FirstName}}</p><img src="${LOGO.src}" width="60" height="20" alt="Acme logo">` +
          `<p>Regards</p><img src="${SIGNATURE.src}" width="200" height="80" alt="">`,
        images: [LOGO, SIGNATURE]
      };
      const url = (id) => `/sfc/servlet.shepherd/version/download/${id}`;

      it("undoes an import in one step", async () => {
        saveTemplateImage
          .mockResolvedValueOnce("068000000000011AAA")
          .mockResolvedValueOnce("068000000000012AAA");
        const el = await mountOpen();
        $(el, "c-od-studio-word-import").dispatchEvent(
          new CustomEvent("import", { detail: WITH_PICTURES })
        );
        await drain(40);
        const code = $(el, "c-od-studio-code-editor");
        expect(code.value).toContain("<p>Dear {{FirstName}}</p>");
        code.dispatchEvent(undoKey());
        await drain();
        expect(code.value).toBe("<p>Hello {{Name}}</p>");
        expect($(el, ".od-css-editor").value).toBe("p { margin: 0 }");
      });

      it("stores each picture once as a File and saves no data URIs", async () => {
        saveTemplateImage
          .mockResolvedValueOnce("068000000000011AAA")
          .mockResolvedValueOnce("068000000000012AAA");
        const el = await mountOpen();
        const toast = jest.fn();
        el.addEventListener("lightning__showtoast", toast);
        $(el, "c-od-studio-word-import").dispatchEvent(
          new CustomEvent("import", { detail: WITH_PICTURES })
        );
        await drain(40);

        expect(saveTemplateImage).toHaveBeenCalledTimes(2);
        expect(saveTemplateImage).toHaveBeenNthCalledWith(1, {
          templateId: TEMPLATE_ID,
          fileName: "Welcome image 0123abcd",
          base64: LOGO.base64
        });
        expect(saveTemplateImage.mock.calls[1][0].base64).toBe(
          SIGNATURE.base64
        );
        const saved = saveDraft.mock.calls[0][0].bodyHtml;
        expect(saved).not.toContain("data:");
        expect(saved).toBe(
          `<div class="od-header"><img src="${url("068000000000011AAA")}" width="120" height="40" alt="Acme logo"></div>` +
            `<p>Dear {{FirstName}}</p><img src="${url("068000000000011AAA")}" width="60" height="20" alt="Acme logo">` +
            `<p>Regards</p><img src="${url("068000000000012AAA")}" width="200" height="80" alt="">`
        );
        expect(saveTemplateImage.mock.invocationCallOrder[1]).toBeLessThan(
          saveDraft.mock.invocationCallOrder[0]
        );
        expect(toast.mock.calls[0][0].detail.variant).toBe("success");
      });

      it("keeps a picture that could not be stored inline and says so", async () => {
        saveTemplateImage
          .mockResolvedValueOnce("068000000000011AAA")
          .mockRejectedValueOnce({
            body: { message: "The image is larger than 3 MB." }
          });
        const el = await mountOpen();
        const toast = jest.fn();
        el.addEventListener("lightning__showtoast", toast);
        $(el, "c-od-studio-word-import").dispatchEvent(
          new CustomEvent("import", { detail: WITH_PICTURES })
        );
        await drain(40);

        expect(saveTemplateImage).toHaveBeenCalledTimes(2);
        const saved = saveDraft.mock.calls[0][0].bodyHtml;
        expect(saved).not.toContain(LOGO.src);
        expect(saved.split(url("068000000000011AAA")).length - 1).toBe(2);
        expect(saved).toContain(`src="${SIGNATURE.src}"`);
        const detail = toast.mock.calls[0][0].detail;
        expect(detail.variant).toBe("warning");
        expect(detail.message).toContain(
          "1 picture was not stored as a File and stays inline in the HTML (The image is larger than 3 MB.)"
        );
      });
    });

    it("warns when the original file is too large to store", async () => {
      const el = await mountOpen();
      const toast = jest.fn();
      el.addEventListener("lightning__showtoast", toast);
      $(el, "c-od-studio-word-import").dispatchEvent(
        new CustomEvent("import", {
          detail: { ...IMPORT, base64Docx: null, pageSettings: null }
        })
      );
      await drain(30);
      expect(saveSourceDocx).not.toHaveBeenCalled();
      expect(saveSettings).not.toHaveBeenCalled();
      expect(toast.mock.calls[0][0].detail.variant).toBe("warning");
      expect(toast.mock.calls[0][0].detail.message).toContain("over 3 MB");
    });

    it("reports a draft that could not be saved", async () => {
      saveDraft.mockRejectedValue({ body: { message: "Locked" } });
      const el = await mountOpen();
      const toast = jest.fn();
      el.addEventListener("lightning__showtoast", toast);
      $(el, "c-od-studio-word-import").dispatchEvent(
        new CustomEvent("import", { detail: IMPORT })
      );
      await drain(30);
      expect(saveSourceDocx).not.toHaveBeenCalled();
      expect(toast.mock.calls[0][0].detail).toEqual(
        expect.objectContaining({
          title: "Import not saved",
          variant: "error"
        })
      );
    });
  });

  it("reads output format and email settings from the template", () => {
    expect(
      normalizeTemplate({
        Output_Format__c: "DOCX",
        Email_Subject__c: "Hi {{Name}}",
        Email_Body__c: "<p>Hello</p>"
      })
    ).toEqual(
      expect.objectContaining({
        outputFormat: "DOCX",
        emailSubject: "Hi {{Name}}",
        emailBody: "<p>Hello</p>"
      })
    );
    expect(normalizeTemplate({}).outputFormat).toBe("PDF");
  });

  it("reads the lock, the required permission and edit rights", () => {
    expect(normalizeTemplate({})).toEqual(
      expect.objectContaining({
        locked: false,
        requiredPermission: "",
        canEdit: true,
        canManageLocked: false
      })
    );
    expect(
      normalizeTemplate({
        locked: true,
        requiredPermission: "HR",
        canEdit: false,
        canManageLocked: false
      })
    ).toEqual(
      expect.objectContaining({
        locked: true,
        requiredPermission: "HR",
        canEdit: false
      })
    );
  });

  describe("concurrent edits", () => {
    const THEIR_STAMP = new Date().toISOString();
    const CONFLICT = {
      body: {
        message:
          "DRAFT_CONFLICT: Bo Other changed this draft at 14/12/2026 10:00."
      }
    };
    const theirs = (draft) => ({
      ...DETAIL,
      draft: {
        ...DETAIL.draft,
        bodyHtml: "<p>Theirs</p>",
        css: "p { color: red }",
        stamp: THEIR_STAMP,
        lastModifiedByName: "Bo Other",
        ...draft
      }
    });
    const ctrlS = () =>
      new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true });

    async function openWithConflict(their = theirs()) {
      const el = await mountOpen();
      saveDraft.mockRejectedValueOnce(CONFLICT);
      getTemplate.mockResolvedValueOnce(their);
      $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>Mine</p>"));
      $(el, ".od-studio").dispatchEvent(ctrlS());
      await drain(30);
      return el;
    }

    it("sends the stamp and keeps the one each save returns", async () => {
      const el = await mountOpen();
      const next = "2026-12-14T09:00:05.000Z";
      saveDraft.mockResolvedValueOnce({
        id: DETAIL.draft.id,
        versionNumber: 2,
        stamp: next
      });
      const code = $(el, "c-od-studio-code-editor");
      code.dispatchEvent(editEvent("<p>1</p>"));
      $(el, ".od-studio").dispatchEvent(ctrlS());
      await drain();
      expect(saveDraft).toHaveBeenLastCalledWith(
        expect.objectContaining({ bodyHtml: "<p>1</p>", expectedStamp: STAMP })
      );
      code.dispatchEvent(editEvent("<p>2</p>"));
      $(el, ".od-studio").dispatchEvent(ctrlS());
      await drain();
      expect(saveDraft).toHaveBeenLastCalledWith(
        expect.objectContaining({ bodyHtml: "<p>2</p>", expectedStamp: next })
      );
    });

    it("stops autosaving and shows who changed the draft", async () => {
      const el = await openWithConflict();
      const banner = $(el, ".od-conflict");
      expect(banner).not.toBeNull();
      expect($(el, ".od-conflict-text").textContent.trim()).toBe(
        "Bo Other saved a newer draft just now. Autosave paused."
      );
      // The conflict takes the save state's place in the status bar.
      expect($(el, ".od-save-state")).toBeNull();
      expect($(el, ".od-publish").disabled).toBe(true);
      expect($(el, ".od-publish").title).toMatch(
        /Choose a version in the status bar first/
      );
      // The editor keeps the author's text, and nothing autosaves.
      expect($(el, "c-od-studio-code-editor").value).toBe("<p>Mine</p>");
      jest.useFakeTimers();
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Mine too</p>")
      );
      jest.advanceTimersByTime(5000);
      await drain();
      expect(saveDraft).toHaveBeenCalledTimes(1);
    });

    it("says the draft was published when no draft is left", async () => {
      const el = await openWithConflict(theirs({ id: null }));
      expect($(el, ".od-conflict").textContent).toContain(
        "Bo Other published a newer version"
      );
    });

    it("reviews the changes side by side without resolving the conflict", async () => {
      const el = await openWithConflict();
      $(el, ".od-review-conflict").click();
      await drain();
      const diff = $(el, "c-od-studio-diff");
      expect(diff).not.toBeNull();
      expect(diff.title).toBe("Your draft compared with Bo Other's draft");
      expect(diff.sources[0]).toEqual(
        expect.objectContaining({
          label: "HTML",
          oldText: "<p>Mine</p>",
          newText: "<p>Theirs</p>"
        })
      );
      expect(diff.sources[1].newText).toBe("p { color: red }");
      $(el, ".od-back-to-editing").click();
      await drain();
      expect($(el, "c-od-studio-diff")).toBeNull();
      expect($(el, ".od-conflict")).not.toBeNull();
      expect($(el, "c-od-studio-code-editor").value).toBe("<p>Mine</p>");
    });

    it("falls back to the server's message when their version can't be loaded", async () => {
      const el = await mountOpen();
      saveDraft.mockRejectedValueOnce(CONFLICT);
      getTemplate.mockRejectedValueOnce({ body: { message: "Offline" } });
      $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>Mine</p>"));
      $(el, ".od-studio").dispatchEvent(ctrlS());
      await drain(30);
      expect($(el, ".od-conflict").textContent).toContain(
        "Bo Other changed this draft at 14/12/2026 10:00."
      );
      // Keep mine overwrites without a check.
      $(el, ".od-keep-mine").dispatchEvent(new CustomEvent("click"));
      await drain(30);
      expect(saveDraft).toHaveBeenLastCalledWith(
        expect.objectContaining({
          bodyHtml: "<p>Mine</p>",
          expectedStamp: null
        })
      );
      expect($(el, ".od-conflict")).toBeNull();
    });

    it("loads their version and resumes autosave with their stamp", async () => {
      const el = await openWithConflict();
      $(el, ".od-load-theirs").dispatchEvent(new CustomEvent("click"));
      await drain(30);
      expect($(el, ".od-conflict")).toBeNull();
      expect($(el, "c-od-studio-code-editor").value).toBe("<p>Theirs</p>");
      expect($(el, ".od-css-editor").value).toBe("p { color: red }");
      expect(saveDraft).toHaveBeenCalledTimes(1);
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Theirs, edited</p>")
      );
      $(el, ".od-studio").dispatchEvent(ctrlS());
      await drain();
      expect(saveDraft).toHaveBeenLastCalledWith(
        expect.objectContaining({
          bodyHtml: "<p>Theirs, edited</p>",
          expectedStamp: THEIR_STAMP
        })
      );
    });

    it("keeps mine by saving over their version", async () => {
      const el = await openWithConflict();
      $(el, ".od-keep-mine").dispatchEvent(new CustomEvent("click"));
      await drain(30);
      expect(saveDraft).toHaveBeenCalledTimes(2);
      expect(saveDraft).toHaveBeenLastCalledWith({
        templateId: TEMPLATE_ID,
        bodyHtml: "<p>Mine</p>",
        css: "p { margin: 0 }",
        expectedStamp: THEIR_STAMP
      });
      expect($(el, ".od-conflict")).toBeNull();
      expect($(el, "c-od-studio-code-editor").value).toBe("<p>Mine</p>");
      expect($(el, ".od-save-state").textContent).toContain("Saved");
    });

    it("refuses to publish a draft that changed elsewhere", async () => {
      const toast = jest.fn();
      const el = await mountOpen();
      el.addEventListener("lightning__showtoast", toast);
      publishReviewed.mockRejectedValueOnce(CONFLICT);
      getTemplate.mockResolvedValueOnce(theirs());
      $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
      await drain(30);
      expect(publishReviewed).toHaveBeenCalledWith({
        versionId: DETAIL.draft.id,
        expectedStamp: STAMP,
        note: "Note",
        makeActive: false
      });
      expect(toast.mock.calls[0][0].detail).toEqual(
        expect.objectContaining({ title: "Not published", variant: "error" })
      );
      expect($(el, ".od-conflict").textContent).toContain(
        "Bo Other saved a newer draft"
      );
    });

    it("recognises conflict errors", () => {
      expect(conflictMessage(CONFLICT)).toBe(
        "Bo Other changed this draft at 14/12/2026 10:00."
      );
      expect(conflictMessage({ body: { message: "Row locked" } })).toBeNull();
    });
  });

  describe("versions", () => {
    const V1 = {
      id: "a01000000000001AAA",
      versionNumber: 1,
      status: "Published",
      bodyHtml: "<p>Hello</p>",
      css: "p { margin: 0 }",
      lastModifiedByName: "Ada Author"
    };
    const V2 = {
      ...DETAIL.draft,
      status: "Draft"
    };
    const versionList = (el) => $(el, "c-od-studio-versions");
    const panel = (el) => $(el, "c-od-studio-diff");
    const inPanel = (el, sel) => panel(el).shadowRoot.querySelector(sel);
    const fire = async (el, name, detail) => {
      if (!versionList(el)) {
        await showPanel(el, "history");
      }
      versionList(el).dispatchEvent(new CustomEvent(name, { detail }));
    };

    beforeEach(() => {
      getVersion.mockImplementation(({ versionId }) =>
        Promise.resolve(versionId === V1.id ? V1 : V2)
      );
      LightningConfirm.open.mockResolvedValue(true);
    });

    it("passes the versions, the draft and the live version to the list", async () => {
      const el = await mountOpen();
      await showPanel(el, "history");
      const list = versionList(el);
      expect(list.versions).toEqual(DETAIL.versions);
      expect(list.draftId).toBe(DETAIL.draft.id);
      expect(list.draftVersionNumber).toBe(2);
      expect(list.activeVersionId).toBe(DETAIL.template.Active_Version__c);
      expect(list.readOnly).toBe(false);
      expect(list.busy).toBe(false);
    });

    it("views a version's HTML and CSS read-only", async () => {
      const el = await mountOpen();
      await fire(el, "view", { versionId: V1.id });
      await drain();
      expect(getVersion).toHaveBeenCalledWith({ versionId: V1.id });
      expect(inPanel(el, ".od-version-panel-title").textContent).toContain(
        "Version 1"
      );
      const html = inPanel(el, ".od-version-html");
      expect(html.value).toBe("<p>Hello</p>");
      expect(html.readOnly).toBe(true);
      expect(inPanel(el, ".od-version-css").value).toBe("p { margin: 0 }");
      panel(el).dispatchEvent(new CustomEvent("close"));
      await drain();
      expect(panel(el)).toBeNull();
    });

    it("compares a version with the current draft", async () => {
      const el = await mountOpen();
      await fire(el, "compare", { versionId: V1.id, target: "draft" });
      await drain();
      expect(panel(el).title).toBe("Version 1 compared with the current draft");
      expect(panel(el).sources).toEqual([
        {
          label: "HTML",
          oldText: "<p>Hello</p>",
          newText: "<p>Hello {{Name}}</p>"
        },
        { label: "CSS", oldText: "p { margin: 0 }", newText: DETAIL.draft.css }
      ]);
      const diffs = panel(el).shadowRoot.querySelectorAll(".od-diff");
      expect(diffs[0].textContent).toContain("1 line added, 1 removed");
      expect(diffs[1].textContent).toContain("No differences");
      const del = diffs[0].querySelector('[data-type="del"]');
      const add = diffs[0].querySelector('[data-type="add"]');
      expect(del.textContent).toContain("<p>Hello</p>");
      expect(add.textContent).toContain("<p>Hello {{Name}}</p>");
    });

    it("compares the draft with the live version", async () => {
      const el = await mountOpen();
      await fire(el, "compare", { versionId: V2.id, target: "live" });
      await drain();
      expect(getVersion).toHaveBeenCalledWith({ versionId: V2.id });
      expect(getVersion).toHaveBeenCalledWith({ versionId: V1.id });
      expect(inPanel(el, ".od-version-panel-title").textContent).toContain(
        "Version 2 compared with the live version"
      );
      expect(inPanel(el, '.od-diff [data-type="add"]').textContent).toContain(
        "<p>Hello</p>"
      );
    });

    it("restores a version as the draft after confirming", async () => {
      const toast = jest.fn();
      const el = await mountOpen();
      el.addEventListener("lightning__showtoast", toast);
      saveDraft.mockResolvedValueOnce({
        id: DETAIL.draft.id,
        versionNumber: 2,
        stamp: "2026-12-14T09:01:00.000Z"
      });
      await fire(el, "restore", { versionId: V1.id });
      await drain(30);
      expect(LightningConfirm.open).toHaveBeenCalledWith(
        expect.objectContaining({ label: "Restore version 1?" })
      );
      expect(saveDraft).toHaveBeenCalledWith({
        templateId: TEMPLATE_ID,
        bodyHtml: "<p>Hello</p>",
        css: "p { margin: 0 }",
        expectedStamp: STAMP
      });
      expect($(el, "c-od-studio-code-editor").value).toBe("<p>Hello</p>");
      expect(toast.mock.calls[0][0].detail).toEqual(
        expect.objectContaining({
          title: "Version restored",
          message:
            "Version 1 is now draft version 2. Publish it to make it live.",
          variant: "success"
        })
      );
    });

    it("undoes a restore with Ctrl+Z", async () => {
      const el = await mountOpen();
      saveDraft.mockResolvedValue({
        id: DETAIL.draft.id,
        versionNumber: 2,
        stamp: "2026-12-14T09:01:00.000Z"
      });
      await fire(el, "restore", { versionId: V1.id });
      await drain(30);
      const code = $(el, "c-od-studio-code-editor");
      expect(code.value).toBe("<p>Hello</p>");
      code.dispatchEvent(undoKey());
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>");
      expect($(el, ".od-studio").dataset.saveState).toBe("dirty");
    });

    it("keeps the draft when the restore is cancelled", async () => {
      LightningConfirm.open.mockResolvedValue(false);
      const el = await mountOpen();
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Unsaved</p>")
      );
      await fire(el, "restore", { versionId: V1.id });
      await drain(30);
      expect(LightningConfirm.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Your unsaved changes will be replaced by version 1."
        })
      );
      expect(saveDraft).not.toHaveBeenCalled();
      expect($(el, "c-od-studio-code-editor").value).toBe("<p>Unsaved</p>");
    });

    it("restores without asking when there is no draft", async () => {
      getTemplate.mockResolvedValue({
        ...DETAIL,
        draft: {
          id: null,
          versionNumber: null,
          bodyHtml: "<p>Live</p>",
          css: "",
          stamp: STAMP
        }
      });
      saveDraft.mockResolvedValueOnce({
        id: "a01000000000003AAA",
        versionNumber: 2,
        stamp: "2026-12-14T09:01:00.000Z"
      });
      const el = await mountOpen();
      await fire(el, "restore", { versionId: V1.id });
      await drain(30);
      expect(LightningConfirm.open).not.toHaveBeenCalled();
      expect(saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyHtml: "<p>Hello</p>",
          expectedStamp: STAMP
        })
      );
    });
  });

  describe("locked templates", () => {
    const lockedDetail = (canEdit) => ({
      ...DETAIL,
      template: {
        ...DETAIL.template,
        locked: true,
        canEdit,
        canManageLocked: canEdit
      }
    });

    it("opens a locked template read-only for users who can't change it", async () => {
      getTemplate.mockResolvedValue(lockedDetail(false));
      const el = await mountOpen();
      expect($(el, ".od-lock-badge").textContent).toContain("Locked");
      expect($(el, ".od-locked-note")).not.toBeNull();
      expect($(el, ".od-publish").disabled).toBe(true);
      expect($(el, "c-od-studio-word-import").disabled).toBe(true);
      expect($(el, "c-od-studio-visual-editor").readOnly).toBe(true);
      expect($(el, "c-od-studio-code-editor").readOnly).toBe(true);
      expect($(el, ".od-css-editor").readOnly).toBe(true);
      await showPanel(el, "history");
      expect($(el, "c-od-studio-versions").readOnly).toBe(true);

      jest.useFakeTimers();
      $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>X</p>"));
      jest.advanceTimersByTime(2000);
      await drain();
      expect(saveDraft).not.toHaveBeenCalled();
      expect($(el, ".od-save-state").textContent).not.toContain(
        "Unsaved changes"
      );
    });

    it("lets a template manager edit a locked template", async () => {
      getTemplate.mockResolvedValue(lockedDetail(true));
      const el = await mountOpen();
      expect($(el, ".od-lock-badge")).not.toBeNull();
      expect($(el, ".od-locked-note")).toBeNull();
      expect($(el, "c-od-studio-code-editor").readOnly).toBe(false);
      expect($(el, ".od-publish").disabled).toBe(false);
    });
  });
  describe("thumbnail", () => {
    const withThumbnail = {
      ...DETAIL,
      template: {
        ...DETAIL.template,
        Thumbnail_Version_Id__c: "068000000000001AAA"
      }
    };

    it("reads the thumbnail Id from the template", () => {
      expect(normalizeTemplate(withThumbnail.template).thumbnailVersionId).toBe(
        "068000000000001AAA"
      );
      expect(
        normalizeTemplate({ thumbnailVersionId: "068000000000002AAA" })
          .thumbnailVersionId
      ).toBe("068000000000002AAA");
      expect(normalizeTemplate(DETAIL.template).thumbnailVersionId).toBeNull();
    });

    it("saves the preview's first page after a publish, without another render", async () => {
      getTemplate.mockResolvedValue(withThumbnail);
      const el = await mountOpen();
      await drain(20);
      expect($(el, "c-od-studio-preview").firstPage()).toBe(
        "data:image/png;base64,AAA"
      );
      // The template already has a thumbnail: opening it saves none.
      expect(saveThumbnail).not.toHaveBeenCalled();
      const renders = renderPngPages.mock.calls.length;

      $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
      await drain(40);
      expect(publishReviewed).toHaveBeenCalled();
      expect(pageThumbnail).toHaveBeenCalledWith("data:image/png;base64,AAA");
      expect(saveThumbnail).toHaveBeenCalledTimes(1);
      expect(saveThumbnail).toHaveBeenCalledWith({
        templateId: TEMPLATE_ID,
        base64Png: "VEhVTUI="
      });
      expect(renderPngPages).toHaveBeenCalledTimes(renders);
    });

    it("saves one once per session when the template has none", async () => {
      const el = await mountOpen();
      await drain(20);
      expect(saveThumbnail).toHaveBeenCalledTimes(1);
      expect(saveThumbnail).toHaveBeenCalledWith({
        templateId: TEMPLATE_ID,
        base64Png: "VEhVTUI="
      });
      // Later previews don't save it again.
      const preview = $(el, "c-od-studio-preview");
      await preview.refresh();
      await drain(20);
      preview.dispatchEvent(new CustomEvent("rendered"));
      await drain(20);
      expect(saveThumbnail).toHaveBeenCalledTimes(1);
    });

    it("takes the thumbnail again when the author picks a preview record", async () => {
      getTemplate.mockResolvedValue(withThumbnail);
      const el = await mountOpen();
      await drain(20);
      expect(saveThumbnail).not.toHaveBeenCalled();
      const preview = $(el, "c-od-studio-preview");
      preview.dispatchEvent(
        new CustomEvent("rendered", { detail: { picked: false } })
      );
      await drain(20);
      expect(saveThumbnail).not.toHaveBeenCalled();

      preview.dispatchEvent(
        new CustomEvent("rendered", { detail: { picked: true } })
      );
      await drain(20);
      expect(saveThumbnail).toHaveBeenCalledTimes(1);
      expect(saveThumbnail).toHaveBeenCalledWith({
        templateId: TEMPLATE_ID,
        base64Png: "VEhVTUI="
      });
    });

    it("tries once and stays quiet when saving fails", async () => {
      const toast = jest.fn();
      saveThumbnail.mockRejectedValue({ body: { message: "Too large" } });
      const el = await mountOpen();
      el.addEventListener("lightning__showtoast", toast);
      await drain(20);
      expect(saveThumbnail).toHaveBeenCalledTimes(1);
      $(el, "c-od-studio-preview").dispatchEvent(new CustomEvent("rendered"));
      await drain(20);
      expect(saveThumbnail).toHaveBeenCalledTimes(1);
      expect(toast).not.toHaveBeenCalled();
    });

    it("saves nothing where the browser can't draw the thumbnail", async () => {
      pageThumbnail.mockResolvedValue(null);
      await mountOpen();
      await drain(20);
      expect(pageThumbnail).toHaveBeenCalled();
      expect(saveThumbnail).not.toHaveBeenCalled();
    });

    it("saves nothing for a read-only template", async () => {
      getTemplate.mockResolvedValue({
        ...DETAIL,
        template: { ...DETAIL.template, locked: true, canEdit: false }
      });
      const el = await mountOpen();
      await drain(20);
      $(el, "c-od-studio-preview").dispatchEvent(
        new CustomEvent("rendered", { detail: { picked: true } })
      );
      await drain(20);
      expect(pageThumbnail).not.toHaveBeenCalled();
      expect(saveThumbnail).not.toHaveBeenCalled();
    });
  });

  describe("right panel and editor views (#142)", () => {
    const at = (state) => ({
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" },
      state: { c__templateId: TEMPLATE_ID, ...state }
    });

    it("opens the panel and view named in the URL", async () => {
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit(at({ c__panel: "history", c__mode: "css" }));
      await drain(20);
      expect($(el, "c-od-studio-right-panel").panel).toBe("history");
      expect($(el, "c-od-studio-versions")).not.toBeNull();
      expect($(el, "c-od-studio-preview")).toBeNull();
      expect(view(el)).toBe("css");
      expect($(el, "c-od-studio-header").mode).toBe("code");
      // Unknown values fall back to the defaults.
      CurrentPageReference.emit(at({ c__panel: "nope", c__mode: "nope" }));
      await drain();
      expect($(el, "c-od-studio-right-panel").panel).toBe("preview");
      expect(view(el)).toBe("visual");
    });

    it("records panel and view switches in the URL, replacing the entry", async () => {
      const el = await mountOpen();
      mockNavigate.mockClear();
      await showPanel(el, "details");
      expect(mockNavigate).toHaveBeenLastCalledWith(
        {
          type: "standard__navItemPage",
          attributes: { apiName: "OD_Template_Studio" },
          state: { c__templateId: TEMPLATE_ID, c__panel: "details" }
        },
        true
      );
      $(el, "c-od-studio-header").dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "code" } })
      );
      await drain();
      expect(mockNavigate.mock.calls.at(-1)[0].state).toEqual({
        c__templateId: TEMPLATE_ID,
        c__panel: "details",
        c__mode: "html"
      });
      $(el, ".od-code-views").dispatchEvent(
        new CustomEvent("select", { detail: { value: "css" } })
      );
      await drain();
      expect(view(el)).toBe("css");
      expect(mockNavigate.mock.calls.at(-1)[0].state.c__mode).toBe("css");
      // Visual, then Code again, returns to the last source tab.
      const header = $(el, "c-od-studio-header");
      header.dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "visual" } })
      );
      await drain();
      header.dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "code" } })
      );
      await drain();
      expect(view(el)).toBe("css");
    });

    it("keeps every editor mounted and shows only the active one", async () => {
      const el = await mountOpen();
      const hidden = (sel) =>
        $(el, sel).parentElement.classList.contains("od-view_hidden");
      expect(hidden("c-od-studio-visual-editor")).toBe(false);
      expect(hidden("c-od-studio-code-editor")).toBe(true);
      expect(hidden(".od-css-editor")).toBe(true);
      $(el, "c-od-studio-header").dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "code" } })
      );
      await drain();
      expect(hidden("c-od-studio-visual-editor")).toBe(true);
      expect(hidden("c-od-studio-code-editor")).toBe(false);
    });

    it("hides the panel from its own button and returns focus to Preview", async () => {
      const el = await mountOpen();
      const header = $(el, "c-od-studio-header");
      const focus = jest.spyOn(header, "focusPreview");
      $(el, "c-od-studio-right-panel").dispatchEvent(new CustomEvent("hide"));
      await drain();
      expect(panelOnScreen(el)).toBe(false);
      // A hidden preview is not rendered, so it calls no Apex.
      expect($(el, "c-od-studio-preview")).toBeNull();
      expect(focus).toHaveBeenCalled();
      expect(header.previewOpen).toBe(false);
      // Template settings opens the panel again, on Details.
      header.dispatchEvent(new CustomEvent("settings"));
      await drain();
      expect(settingsOnScreen(el)).toBe(true);
    });

    it("keeps unsaved settings while another tab shows or the panel is hidden", async () => {
      const el = await mountOpen();
      const nameInput = () =>
        $(el, "c-od-studio-settings").shadowRoot.querySelector(
          '[data-field="name"]'
        );
      const saveButton = () =>
        [
          ...$(el, "c-od-studio-settings").shadowRoot.querySelectorAll(
            "lightning-button"
          )
        ].find((button) => button.label === "Save settings");
      await showPanel(el, "details");
      expect(saveButton().disabled).toBe(true);
      const input = nameInput();
      input.value = "Renamed, not saved";
      input.dispatchEvent(new CustomEvent("change"));
      await drain();
      expect(saveButton().disabled).toBe(false);

      await showPanel(el, "preview");
      expect(settingsOnScreen(el)).toBe(false);
      await showPanel(el, "history");
      $(el, "c-od-studio-right-panel").dispatchEvent(new CustomEvent("hide"));
      await drain();
      expect(panelOnScreen(el)).toBe(false);
      $(el, "c-od-studio-header").dispatchEvent(new CustomEvent("settings"));
      await drain();

      expect(settingsOnScreen(el)).toBe(true);
      expect(nameInput().value).toBe("Renamed, not saved");
      expect(saveButton().disabled).toBe(false);
    });

    it("shows View and Compare over the editor until Back to editing", async () => {
      getVersion.mockResolvedValue({
        id: "a01000000000001AAA",
        bodyHtml: "<p>Old</p>",
        css: ""
      });
      const el = await mountOpen();
      await showPanel(el, "history");
      $(el, "c-od-studio-versions").dispatchEvent(
        new CustomEvent("compare", {
          detail: { versionId: "a01000000000001AAA", target: "draft" }
        })
      );
      await drain();
      const overlay = $(el, ".od-canvas .od-compare");
      expect(overlay.querySelector("c-od-studio-diff")).not.toBeNull();
      // The editors stay underneath, and History stays open beside it.
      expect($(el, "c-od-studio-visual-editor")).not.toBeNull();
      expect($(el, "c-od-studio-versions")).not.toBeNull();
      $(el, ".od-back-to-editing").click();
      await drain();
      expect($(el, ".od-compare")).toBeNull();
    });

    it("goes back to editing when a field is inserted or a problem opened", async () => {
      getVersion.mockResolvedValue({ id: "v", bodyHtml: "", css: "" });
      const el = await mountOpen();
      const openCompare = async () => {
        await showPanel(el, "history");
        $(el, "c-od-studio-versions").dispatchEvent(
          new CustomEvent("view", {
            detail: { versionId: "a01000000000001AAA" }
          })
        );
        await drain();
        expect($(el, ".od-compare")).not.toBeNull();
      };
      await openCompare();
      $(el, "c-od-studio-field-picker").dispatchEvent(
        new CustomEvent("insert", { detail: { text: "{{Name}}" } })
      );
      await drain();
      expect($(el, ".od-compare")).toBeNull();
      await openCompare();
      await showPanel(el, "preview");
      $(el, "c-od-studio-preview").dispatchEvent(
        new CustomEvent("jump", { detail: { line: 1, column: 1 } })
      );
      await drain();
      expect($(el, ".od-compare")).toBeNull();
      expect(view(el)).toBe("code");
    });
  });

  describe("preview layout (#200)", () => {
    const splitter = (el) => $(el, "c-od-studio-splitter");
    const backslash = () =>
      new KeyboardEvent("keydown", {
        key: "\\",
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      });

    it("toggles the panel with Ctrl+\\ and calls no preview while hidden", async () => {
      const el = await mountOpen();
      expect($(el, "aside.od-panel")).not.toBeNull();
      $(el, ".od-studio").dispatchEvent(backslash());
      await drain();
      // The panel stays in the page, hidden, to keep unsaved settings; the preview is gone.
      expect(panelOnScreen(el)).toBe(false);
      expect($(el, "c-od-studio-preview")).toBeNull();
      expect(splitter(el)).toBeNull();
      previewDraft.mockClear();
      jest.useFakeTimers();
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Hidden</p>")
      );
      jest.advanceTimersByTime(5000);
      await drain();
      expect(previewDraft).not.toHaveBeenCalled();
      jest.useRealTimers();
      $(el, ".od-studio").dispatchEvent(backslash());
      await drain(20);
      expect($(el, "c-od-studio-preview")).not.toBeNull();
    });

    it("resizes the panel from the separator and remembers the width", async () => {
      const el = await mountOpen();
      const sep = splitter(el);
      expect(sep.min).toBe(240);
      expect(sep.value).toBeGreaterThan(0);
      sep.dispatchEvent(
        new CustomEvent("resize", { detail: { width: 400, done: false } })
      );
      await drain();
      expect($(el, "aside.od-panel").getAttribute("style")).toContain(
        "--od-panel-width: 400px"
      );
      expect(splitter(el).value).toBe(400);
      expect(window.localStorage.getItem("od.studio.panel")).toBeNull();
      sep.dispatchEvent(
        new CustomEvent("resize", { detail: { width: 420, done: true } })
      );
      await drain();
      expect(
        JSON.parse(window.localStorage.getItem("od.studio.panel"))
      ).toEqual({ open: true, width: 420 });
      document.body.removeChild(el);
      const again = await mountOpen();
      expect(splitter(again).value).toBe(420);
    });

    it("sets preset widths from the layout menu", async () => {
      const el = await mountOpen();
      const panel = $(el, "c-od-studio-right-panel");
      panel.dispatchEvent(
        new CustomEvent("layout", { detail: { value: "narrow" } })
      );
      await drain();
      expect(splitter(el).value).toBe(320);
      panel.dispatchEvent(
        new CustomEvent("layout", { detail: { value: "standard" } })
      );
      await drain();
      expect($(el, "aside.od-panel").getAttribute("style") || "").toBe("");
    });

    it("focuses the panel alone, keeping the editors mounted, and goes back", async () => {
      const el = await mountOpen();
      const panel = $(el, "c-od-studio-right-panel");
      panel.dispatchEvent(
        new CustomEvent("layout", { detail: { value: "focus" } })
      );
      await drain();
      expect($(el, ".od-body").classList).toContain("od-body_focus");
      expect(panel.focused).toBe(true);
      expect(splitter(el)).toBeNull();
      expect($(el, "c-od-studio-code-editor")).not.toBeNull();
      panel.dispatchEvent(
        new CustomEvent("layout", { detail: { value: "split" } })
      );
      await drain();
      expect($(el, ".od-body").classList).not.toContain("od-body_focus");
      expect(splitter(el)).not.toBeNull();
    });

    it("leaves focus when the panel is hidden", async () => {
      const el = await mountOpen();
      $(el, "c-od-studio-right-panel").dispatchEvent(
        new CustomEvent("layout", { detail: { value: "focus" } })
      );
      await drain();
      $(el, "c-od-studio-header").dispatchEvent(
        new CustomEvent("preview", { detail: { open: false } })
      );
      await drain();
      expect($(el, ".od-body").classList).not.toContain("od-body_focus");
      $(el, "c-od-studio-header").dispatchEvent(
        new CustomEvent("preview", { detail: { open: true } })
      );
      await drain();
      expect($(el, ".od-body").classList).not.toContain("od-body_focus");
      expect(
        JSON.parse(window.localStorage.getItem("od.studio.panel")).open
      ).toBe(true);
    });
  });

  describe("undo and redo (A8)", () => {
    it("undoes typing a pause at a time and redoes it", async () => {
      const el = await mountOpen();
      const code = $(el, "c-od-studio-code-editor");
      jest.useFakeTimers();
      code.dispatchEvent(editEvent("<p>Hello {{Name}}</p>1"));
      code.dispatchEvent(editEvent("<p>Hello {{Name}}</p>12"));
      jest.advanceTimersByTime(600);
      code.dispatchEvent(editEvent("<p>Hello {{Name}}</p>123"));
      await drain();
      code.dispatchEvent(undoKey());
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>12");
      code.dispatchEvent(undoKey());
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>");
      code.dispatchEvent(undoKey("z", true));
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>12");
      code.dispatchEvent(undoKey("y"));
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>123");
    });

    it("undoes an insert from the field picker as one step", async () => {
      const el = await mountOpen();
      const code = $(el, "c-od-studio-code-editor");
      code.dispatchEvent(editEvent("<p>Hello {{Name}}</p>x"));
      await drain();
      $(el, "c-od-studio-field-picker").dispatchEvent(
        new CustomEvent("insert", {
          detail: { text: "{{Account.Name}}", isHtml: false }
        })
      );
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>x{{Account.Name}}");
      code.dispatchEvent(undoKey());
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>x");
    });

    it("undoes across the Visual, HTML and CSS views", async () => {
      const el = await mountOpen();
      $(el, ".od-css-editor").dispatchEvent(editEvent("p { color: red }"));
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>Changed</p>")
      );
      await drain();
      const visual = $(el, "c-od-studio-visual-editor");
      visual.dispatchEvent(undoKey());
      await drain();
      expect(visual.value).toBe("<p>Hello {{Name}}</p>");
      expect($(el, ".od-css-editor").value).toBe("p { color: red }");
      visual.dispatchEvent(undoKey());
      await drain();
      expect($(el, ".od-css-editor").value).toBe("p { margin: 0 }");
    });

    it("leaves Ctrl+Z alone outside the editors and in read-only templates", async () => {
      const el = await mountOpen();
      $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>New</p>"));
      await drain();
      const outside = undoKey();
      $(el, "c-od-studio-field-picker").dispatchEvent(outside);
      await drain();
      expect(outside.defaultPrevented).toBe(false);
      expect($(el, "c-od-studio-code-editor").value).toBe("<p>New</p>");
      const inside = undoKey();
      $(el, "c-od-studio-code-editor").dispatchEvent(inside);
      expect(inside.defaultPrevented).toBe(true);
    });

    it("starts a fresh history for each template", async () => {
      const el = await mountOpen();
      const code = $(el, "c-od-studio-code-editor");
      code.dispatchEvent(undoKey());
      await drain();
      expect(code.value).toBe("<p>Hello {{Name}}</p>");
      expect($(el, ".od-studio").dataset.saveState).toBe("idle");
    });
  });

  describe("left rail (#201)", () => {
    const rail = (el) => $(el, "c-od-studio-rail");
    const shown = (el, tag) =>
      !rail(el)
        .querySelector(tag)
        .parentElement.classList.contains("od-view_hidden");

    it("opens on Fields and switches to Blocks, keeping the field tree mounted", async () => {
      const el = await mountOpen();
      expect(rail(el).open).toBe(true);
      expect(rail(el).tab).toBe("fields");
      expect(shown(el, "c-od-studio-field-picker")).toBe(true);
      expect(shown(el, "c-od-studio-blocks")).toBe(false);
      rail(el).dispatchEvent(
        new CustomEvent("select", { detail: { tab: "blocks" } })
      );
      await drain();
      expect(rail(el).tab).toBe("blocks");
      expect(shown(el, "c-od-studio-blocks")).toBe(true);
      expect(rail(el).querySelector("c-od-studio-field-picker")).not.toBeNull();
    });

    it("closes to the icon strip and gives the canvas the room", async () => {
      const el = await mountOpen();
      expect($(el, "aside.od-rail").classList).not.toContain("od-rail_closed");
      rail(el).dispatchEvent(new CustomEvent("hide"));
      await drain();
      expect(rail(el).open).toBe(false);
      expect($(el, "aside.od-rail").classList).toContain("od-rail_closed");
    });

    it("remembers the rail for the next visit", async () => {
      const first = await mountOpen();
      rail(first).dispatchEvent(
        new CustomEvent("select", { detail: { tab: "blocks" } })
      );
      rail(first).dispatchEvent(new CustomEvent("hide"));
      await drain();
      document.body.removeChild(first);
      const el = await mountOpen();
      expect(rail(el).open).toBe(false);
      expect(rail(el).tab).toBe("blocks");
    });

    it("inserts a snippet from Blocks into the active editor", async () => {
      const el = await mountOpen();
      rail(el)
        .querySelector("c-od-studio-blocks")
        .dispatchEvent(
          new CustomEvent("insert", {
            detail: { text: "{{upper Name}}", isHtml: false }
          })
        );
      await drain();
      expect($(el, "c-od-studio-code-editor").value).toBe(
        "<p>Hello {{Name}}</p>{{upper Name}}"
      );
    });
  });

  describe("workspace", () => {
    it("lays out the rail, canvas, preview panel and status bar", async () => {
      const el = await mountOpen();
      const body = $(el, ".od-body");
      expect(
        body.querySelector("aside.od-rail c-od-studio-field-picker")
      ).not.toBeNull();
      expect(
        body.querySelector(".od-canvas c-od-studio-visual-editor")
      ).not.toBeNull();
      expect(
        body.querySelector(
          "aside.od-panel c-od-studio-right-panel c-od-studio-preview"
        )
      ).not.toBeNull();
      expect($(el, ".od-statusbar")).not.toBeNull();
      // Regions are separated by hairlines, not cards.
      expect(el.shadowRoot.querySelector(".slds-card")).toBeNull();
    });

    it("drops the preview panel when the preview is hidden", async () => {
      const el = await mountOpen();
      $(el, "c-od-studio-header").dispatchEvent(
        new CustomEvent("preview", { detail: { open: false } })
      );
      await drain();
      expect(panelOnScreen(el)).toBe(false);
      expect($(el, "c-od-studio-preview")).toBeNull();
      expect($(el, ".od-canvas")).not.toBeNull();
    });

    it("sizes the workspace to the viewport and again on resize", async () => {
      const height = window.innerHeight;
      try {
        const el = await mountOpen();
        const workspace = $(el, ".od-workspace");
        // jsdom has no layout: getBoundingClientRect().top is 0.
        expect(workspace.style.getPropertyValue("--od-workspace-height")).toBe(
          `${Math.max(480, height - 12)}px`
        );
        window.innerHeight = 1200;
        window.dispatchEvent(new CustomEvent("resize"));
        expect(workspace.style.getPropertyValue("--od-workspace-height")).toBe(
          "1188px"
        );
      } finally {
        window.innerHeight = height;
      }
    });

    it("fits again when content above moves the workspace", async () => {
      const observers = [];
      window.IntersectionObserver = class {
        constructor(callback) {
          this.callback = callback;
          this.disconnect = jest.fn();
          observers.push(this);
        }
        observe() {}
      };
      try {
        const el = await mountOpen();
        const workspace = $(el, ".od-workspace");
        expect(observers).toHaveLength(1);
        // An org banner arrives and pushes the workspace 48 px down.
        workspace.getBoundingClientRect = () => ({ top: 48 });
        observers[0].callback([{ intersectionRatio: 0.9 }]);
        expect(workspace.style.getPropertyValue("--od-workspace-height")).toBe(
          `${Math.max(480, window.innerHeight - 48 - 12)}px`
        );
        document.body.removeChild(el);
        expect(observers[0].disconnect).toHaveBeenCalled();
      } finally {
        delete window.IntersectionObserver;
      }
    });

    it("stops listening for resize once removed", async () => {
      const el = await mountOpen();
      const remove = jest.spyOn(window, "removeEventListener");
      document.body.removeChild(el);
      expect(remove).toHaveBeenCalledWith("resize", expect.any(Function));
      remove.mockRestore();
    });

    it("shows the problem count and page setup in the status bar", async () => {
      const el = await mountOpen();
      const bar = $(el, "c-od-studio-status-bar");
      expect($(el, ".od-problems").textContent).toContain("No problems");
      expect($(el, ".od-page-setup").textContent.trim()).toBe(
        "A4 portrait, 18 mm margins"
      );
      expect(bar.versionNumber).toBe(2);
      jest.useFakeTimers();
      validate.mockResolvedValue({
        valid: false,
        errors: [{ message: "Unclosed {{#if}}", line: 1, column: 4 }],
        warnings: ["Unknown field Foo", "Unknown field Bar"]
      });
      $(el, "c-od-studio-code-editor").dispatchEvent(
        editEvent("<p>{{#if Name}}</p>")
      );
      jest.advanceTimersByTime(500);
      await drain();
      expect($(el, ".od-problems").title).toBe("1 error, 2 warnings");
      expect($(el, ".od-problems lightning-icon").iconName).toBe(
        "utility:error"
      );
    });

    it("lists the preview's merge error in Problems until a preview works", async () => {
      const el = await mountOpen();
      const message = "The merge failed: Line 1, column 4: Unknown helper";
      $(el, "c-od-studio-preview").dispatchEvent(
        new CustomEvent("problem", {
          detail: { error: { message, line: 1, column: 4 } }
        })
      );
      await drain();
      await openProblems(el);
      expect($status(el, ".od-problem")[0].textContent).toContain(message);
      $(el, ".od-problem-go").click();
      await drain();
      expect(view(el)).toBe("code");
      $(el, "c-od-studio-preview").dispatchEvent(
        new CustomEvent("problem", { detail: { error: null } })
      );
      await drain();
      expect($(el, ".od-problems").textContent).toContain("No problems");
    });

    it("drops the preview's error from Problems while the preview is not showing", async () => {
      const el = await mountOpen();
      const message = "The merge failed: Line 1, column 4: Unknown helper";
      $(el, "c-od-studio-preview").dispatchEvent(
        new CustomEvent("problem", {
          detail: { error: { message, line: 1, column: 4 } }
        })
      );
      await drain();
      expect($(el, ".od-problems").textContent).toContain("1 problem");
      // On Details the preview is gone, so it can never report that the error was fixed.
      await showPanel(el, "details");
      expect($(el, "c-od-studio-preview")).toBeNull();
      expect($(el, ".od-problems").textContent).toContain("No problems");
      $(el, "c-od-studio-right-panel").dispatchEvent(new CustomEvent("hide"));
      await drain();
      expect($(el, ".od-problems").textContent).toContain("No problems");
    });

    it("shows the preview's page count and the caret of the code view", async () => {
      const el = await mountOpen();
      const bar = $(el, "c-od-studio-status-bar");
      $(el, "c-od-studio-preview").dispatchEvent(
        new CustomEvent("rendered", { detail: { picked: false, pageCount: 3 } })
      );
      await drain();
      expect(bar.pageCount).toBe(3);
      expect(bar.caret).toBeNull();
      $(el, "c-od-studio-code-editor").dispatchEvent(
        new CustomEvent("caret", { detail: { line: 2, column: 5 } })
      );
      $(el, ".od-css-editor").dispatchEvent(
        new CustomEvent("caret", { detail: { line: 7, column: 1 } })
      );
      $(el, "c-od-studio-header").dispatchEvent(
        new CustomEvent("mode", { detail: { mode: "code" } })
      );
      await drain();
      expect(bar.caret).toEqual({ line: 2, column: 5 });
      $(el, ".od-code-views").dispatchEvent(
        new CustomEvent("select", { detail: { value: "css" } })
      );
      await drain();
      expect(bar.caret).toEqual({ line: 7, column: 1 });
    });

    it("opens Details from page setup and History from the version", async () => {
      const el = await mountOpen();
      $(el, ".od-page-setup").click();
      await drain();
      expect($(el, "c-od-studio-right-panel").panel).toBe("details");
      $(el, ".od-version").click();
      await drain();
      expect($(el, "c-od-studio-right-panel").panel).toBe("history");
    });
  });
  describe("command palette (#210)", () => {
    const ctrlK = (target) =>
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "k",
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      );
    const offered = () => OdStudioCommands.open.mock.calls[0][0].commands;
    const byId = (id) => offered().find((c) => c.id === id);

    it("opens with Ctrl+K and offers every header action", async () => {
      OdStudioCommands.open.mockResolvedValue(undefined);
      const el = await mountOpen();
      const event = new KeyboardEvent("keydown", {
        key: "k",
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      });
      $(el, ".od-studio").dispatchEvent(event);
      await drain();
      expect(event.defaultPrevented).toBe(true);
      expect(OdStudioCommands.open).toHaveBeenCalledTimes(1);
      expect(OdStudioCommands.open.mock.calls[0][0]).toEqual(
        expect.objectContaining({ size: "small", label: "Command palette" })
      );
      expect(offered().map((c) => c.id)).toEqual([
        "visual",
        "html",
        "css",
        "test",
        "find",
        "undo",
        "redo",
        "save",
        "refresh",
        "panel",
        "download",
        "publish",
        "compare",
        "problems",
        "details",
        "history",
        "word",
        "back",
        "new"
      ]);
      // The dialog gets plain data, not the functions that run the commands.
      expect(offered().every((c) => !("run" in c))).toBe(true);
      expect(byId("publish").shortcut).toBe("Ctrl+Shift+Enter");
      expect(byId("panel").label).toBe("Hide side panel");
      expect(byId("undo")).toEqual(
        expect.objectContaining({ disabled: true, hint: "Nothing to undo." })
      );
      expect(byId("compare").disabled).toBe(false);
    });

    it("opens from the header's Command palette button and runs the choice", async () => {
      OdStudioCommands.open.mockResolvedValue("history");
      const el = await mountOpen();
      $(el, ".od-commands").click();
      await drain();
      expect(OdStudioCommands.open).toHaveBeenCalledTimes(1);
      expect($(el, "c-od-studio-right-panel").panel).toBe("history");
    });

    it("runs view, compare and editor commands", async () => {
      const el = await mountOpen();
      OdStudioCommands.open.mockResolvedValue("css");
      ctrlK($(el, ".od-studio"));
      await drain();
      expect($(el, "c-od-studio-code-editor")).not.toBeNull();
      expect($(el, ".od-code-views").value).toBe("css");

      OdStudioCommands.open.mockResolvedValue("compare");
      getVersion.mockResolvedValue({
        id: DETAIL.versions[0].id,
        versionNumber: 1,
        bodyHtml: "<p>Old</p>",
        css: ""
      });
      ctrlK($(el, ".od-studio"));
      await drain(20);
      expect(getVersion).toHaveBeenCalledWith({
        versionId: DETAIL.versions[0].id
      });
    });

    it("switches to test mode and leaves it for a panel command", async () => {
      const el = await mountOpen();
      OdStudioCommands.open.mockResolvedValue("test");
      ctrlK($(el, ".od-studio"));
      await drain();
      expect($(el, ".od-body").classList).toContain("od-body_test");
      expect($(el, "c-od-studio-test")).not.toBeNull();

      OdStudioCommands.open.mockClear();
      OdStudioCommands.open.mockResolvedValue("history");
      ctrlK($(el, ".od-studio"));
      await drain();
      expect(byId("refresh").label).toBe("Run tests");
      expect($(el, ".od-body").classList).not.toContain("od-body_test");
      expect($(el, "c-od-studio-right-panel").panel).toBe("history");
    });

    it("opens find and replace, and undoes a Replace all in one step", async () => {
      const el = await mountOpen();
      OdStudioCommands.open.mockResolvedValue("find");
      ctrlK($(el, ".od-studio"));
      await drain();
      expect(view(el)).toBe("code");
      const code = $(el, "c-od-studio-code-editor:not(.od-css-editor)");
      const bar = code.shadowRoot.querySelector(".od-find");
      expect(bar).not.toBeNull();
      const before = code.value;
      const word = before.match(/[A-Za-z]{3,}/)[0];
      const query = bar.querySelector(".od-find-query");
      query.value = word;
      query.dispatchEvent(
        new CustomEvent("change", { detail: { value: word } })
      );
      const replace = bar.querySelector(".od-find-replace");
      replace.dispatchEvent(
        new CustomEvent("change", { detail: { value: "Zz" } })
      );
      await drain();
      bar.querySelector(".od-find-replace-all").click();
      await drain();
      expect(code.value).not.toBe(before);
      expect(code.value).not.toContain(word);

      code.shadowRoot.querySelector("textarea").dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          ctrlKey: true,
          bubbles: true,
          composed: true,
          cancelable: true
        })
      );
      await drain();
      expect(code.value).toBe(before);
    });

    it("never runs a disabled command", async () => {
      const el = await mountOpen();
      OdStudioCommands.open.mockResolvedValue("undo");
      const before = $(
        el,
        "c-od-studio-code-editor, c-od-studio-visual-editor"
      );
      ctrlK($(el, ".od-studio"));
      await drain();
      expect(byId("undo").disabled).toBe(true);
      expect(saveDraft).not.toHaveBeenCalled();
      expect($(el, "c-od-studio-code-editor, c-od-studio-visual-editor")).toBe(
        before
      );
    });

    it("does not open a second palette while one is open", async () => {
      let answer;
      OdStudioCommands.open.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        })
      );
      const el = await mountOpen();
      ctrlK($(el, ".od-studio"));
      ctrlK($(el, ".od-studio"));
      await drain();
      expect(OdStudioCommands.open).toHaveBeenCalledTimes(1);
      answer(undefined);
      await drain();
      OdStudioCommands.open.mockResolvedValue(undefined);
      ctrlK($(el, ".od-studio"));
      await drain();
      expect(OdStudioCommands.open).toHaveBeenCalledTimes(2);
    });

    it("offers New template in the gallery", async () => {
      OdStudioCommands.open.mockResolvedValue("new");
      OdStudioNewTemplate.open.mockResolvedValue(undefined);
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit({
        type: "standard__navItemPage",
        attributes: { apiName: "OD_Template_Studio" },
        state: {}
      });
      await drain();
      ctrlK($(el, ".od-studio"));
      await drain();
      expect(offered().map((c) => c.id)).toEqual(["new"]);
      expect(OdStudioNewTemplate.open).toHaveBeenCalledWith(
        expect.objectContaining({ label: "New template" })
      );
    });
  });

  describe("Word templates (#163)", () => {
    const WORD_DETAIL = {
      ...DETAIL,
      template: { ...DETAIL.template, Template_Type__c: "Word" },
      draft: { ...DETAIL.draft, bodyHtml: null, css: null }
    };
    const CLEAN = {
      hasFile: true,
      contentDocumentId: "069000000000001AAA",
      fileName: "Quote.docx",
      fileSize: 2048,
      findings: [
        {
          severity: "warning",
          code: "UNKNOWN_FIELD",
          tag: "{{Nope__c}}",
          part: "Body",
          message: "Opportunity has no field Nope__c."
        }
      ],
      fields: [{ tag: "{{Name}}", context: null }]
    };
    const BROKEN = {
      ...CLEAN,
      fields: [],
      findings: [
        {
          severity: "error",
          code: "BLOCK_NOT_CLOSED",
          tag: "{{#if Amount}}",
          part: "Body",
          message: "Not closed. Add {{/if}}."
        }
      ]
    };
    /** Finds inside the Word template view. */
    const $word = (el, sel) => {
      const wordView = el.shadowRoot.querySelector("c-od-studio-word-template");
      return wordView && wordView.shadowRoot.querySelector(sel);
    };

    beforeEach(() => {
      getTemplate.mockResolvedValue(WORD_DETAIL);
      checkWord.mockResolvedValue(CLEAN);
    });

    it("shows the Word template view instead of the editors, rail and view switch", async () => {
      const el = await mountOpen();
      expect($(el, "c-od-studio-word-template")).not.toBeNull();
      expect(checkWord).toHaveBeenCalledWith({ versionId: DETAIL.draft.id });
      expect($(el, "c-od-studio-visual-editor")).toBeNull();
      expect($(el, "c-od-studio-code-editor")).toBeNull();
      expect($(el, "c-od-studio-rail")).toBeNull();
      expect($(el, ".od-modes")).toBeNull();
      expect($(el, ".od-preview-toggle")).toBeNull();
      expect($(el, ".od-refresh-preview")).toBeNull();
      expect($(el, ".od-history")).not.toBeNull();
      expect($word(el, ".od-word-file-name").textContent.trim()).toBe(
        "Quote.docx"
      );
      expect($(el, ".od-publish").disabled).toBe(false);
    });

    it("shows the Word view when the URL names Test or Code", async () => {
      const el = createElement("c-od-template-studio", {
        is: OdTemplateStudio
      });
      document.body.appendChild(el);
      CurrentPageReference.emit({
        type: "standard__navItemPage",
        attributes: { apiName: "OD_Template_Studio" },
        state: { c__templateId: TEMPLATE_ID, c__mode: "test" }
      });
      await drain(20);
      expect($(el, "c-od-studio-word-template")).not.toBeNull();
      expect($(el, "c-od-studio-test")).toBeNull();
      expect($(el, ".od-canvas-body").className).not.toContain(
        "od-view_hidden"
      );
    });

    it("says there is no preview, and keeps Details and History", async () => {
      const el = await mountOpen();
      await showPanel(el, "preview");
      expect($(el, ".od-word-preview-note")).not.toBeNull();
      expect($(el, "c-od-studio-preview")).toBeNull();
      await showPanel(el, "details");
      expect(settingsOnScreen(el)).toBe(true);
      await showPanel(el, "history");
      expect($(el, "c-od-studio-versions")).not.toBeNull();
    });

    it("disables Publish while the file has an error", async () => {
      checkWord.mockResolvedValue(BROKEN);
      const el = await mountOpen();
      const publish = $(el, ".od-publish");
      expect(publish.disabled).toBe(true);
      expect(publish.title).toBe("Fix the errors in the Word file first.");
      expect($word(el, ".od-word-publish").disabled).toBe(true);
      // The status bar counts the file's findings.
      await openProblems(el);
      expect($status(el, ".od-problem-text").map((t) => t.textContent)).toEqual(
        ["{{#if Amount}}: Not closed. Add {{/if}}. (Body)"]
      );
      // The keyboard shortcut is refused too.
      $(el, ".od-studio").dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          composed: true,
          cancelable: true
        })
      );
      await drain(30);
      expect(OdStudioPublish.open).not.toHaveBeenCalled();
      expect(publishReviewed).not.toHaveBeenCalled();
    });

    it("publishes from the view through the review, listing the file's warnings", async () => {
      const el = await mountOpen();
      $word(el, ".od-word-publish").click();
      await drain(30);
      expect(validate).not.toHaveBeenCalled();
      expect(OdStudioPublish.open.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          label: "Publish version 2?",
          changes: [],
          errors: [],
          warnings: ["{{Nope__c}}: Opportunity has no field Nope__c. (Body)"],
          nothingToPublish: false
        })
      );
      expect(publishReviewed).toHaveBeenCalledWith(
        expect.objectContaining({ versionId: DETAIL.draft.id })
      );
    });

    it("replaces the file on the draft and checks it again", async () => {
      const toast = jest.fn();
      const el = await mountOpen();
      el.addEventListener("lightning__showtoast", toast);
      checkWord.mockClear();
      checkWord.mockResolvedValue(BROKEN);
      $(el, "c-od-studio-word-template").dispatchEvent(
        new CustomEvent("replace", {
          detail: { fileName: "New.docx", base64Docx: "UEs=" }
        })
      );
      await drain(30);
      expect(saveSourceDocx).toHaveBeenCalledWith({
        versionId: DETAIL.draft.id,
        fileName: "New.docx",
        base64Docx: "UEs="
      });
      expect(saveDraft).not.toHaveBeenCalled();
      expect(checkWord).toHaveBeenCalled();
      expect(toast.mock.calls[0][0].detail.title).toBe("Word file replaced");
      expect($(el, ".od-publish").disabled).toBe(true);
    });

    it("makes a draft first when the template has none", async () => {
      getTemplate.mockResolvedValueOnce({ ...WORD_DETAIL, draft: null });
      // After the save, the server lists the new draft.
      getTemplate.mockResolvedValue({
        ...WORD_DETAIL,
        draft: {
          ...WORD_DETAIL.draft,
          id: "a01000000000003AAA",
          versionNumber: 3
        }
      });
      saveDraft.mockResolvedValue({
        id: "a01000000000003AAA",
        versionNumber: 3,
        stamp: STAMP
      });
      const el = await mountOpen();
      expect(checkWord).toHaveBeenCalledWith({
        versionId: "a01000000000001AAA"
      });
      $(el, "c-od-studio-word-template").dispatchEvent(
        new CustomEvent("replace", {
          detail: { fileName: "New.docx", base64Docx: "UEs=" }
        })
      );
      await drain(30);
      expect(saveDraft).toHaveBeenCalledTimes(1);
      expect(saveSourceDocx).toHaveBeenCalledWith(
        expect.objectContaining({ versionId: "a01000000000003AAA" })
      );
    });

    it("keeps the old file and says why when the new one is refused", async () => {
      const toast = jest.fn();
      saveSourceDocx.mockRejectedValueOnce({
        body: { message: "The Word file can't be used as a template." }
      });
      const el = await mountOpen();
      el.addEventListener("lightning__showtoast", toast);
      $(el, "c-od-studio-word-template").dispatchEvent(
        new CustomEvent("replace", {
          detail: { fileName: "Bad.docx", base64Docx: "UEs=" }
        })
      );
      await drain(30);
      expect(toast.mock.calls[0][0].detail).toEqual(
        expect.objectContaining({
          title: "Word file not replaced",
          message: "The Word file can't be used as a template.",
          variant: "error"
        })
      );
      expect($word(el, ".od-word-replace").disabled).toBe(false);
    });

    it("still opens HTML templates in the editors", async () => {
      getTemplate.mockResolvedValue(DETAIL);
      const el = await mountOpen();
      expect($(el, "c-od-studio-word-template")).toBeNull();
      expect($(el, "c-od-studio-code-editor")).not.toBeNull();
      expect($(el, ".od-modes")).not.toBeNull();
      expect(checkWord).not.toHaveBeenCalled();
    });
  });
});
