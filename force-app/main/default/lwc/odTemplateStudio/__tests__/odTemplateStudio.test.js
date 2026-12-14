import { createElement } from "lwc";
import OdTemplateStudio, {
  normalizeTemplate,
  normalizeWarnings
} from "c/odTemplateStudio";
import { CurrentPageReference } from "lightning/navigation";
import { getRecord } from "lightning/uiRecordApi";
import getTemplate from "@salesforce/apex/ODTemplateController.getTemplate";
import saveDraft from "@salesforce/apex/ODTemplateController.saveDraft";
import publish from "@salesforce/apex/ODTemplateController.publish";
import validate from "@salesforce/apex/ODTemplateController.validate";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import previewDraft from "@salesforce/apex/ODTemplateController.previewDraft";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import saveSourceDocx from "@salesforce/apex/ODTemplateController.saveSourceDocx";
import { loadEngine, renderPngPages, engineInfo } from "c/odDocify";

jest.mock(
  "c/odDocify",
  () => ({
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
  }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.getTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.saveDraft",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.publish",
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
    css: "p { margin: 0 }"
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

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const editEvent = (value) => new CustomEvent("edit", { detail: { value } });

describe("c-od-template-studio", () => {
  beforeEach(() => {
    getTemplate.mockResolvedValue(DETAIL);
    saveDraft.mockResolvedValue(DETAIL.draft.id);
    publish.mockResolvedValue(DETAIL.draft.id);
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

  it("shows a placeholder until a template is chosen", () => {
    const el = createElement("c-od-template-studio", {
      is: OdTemplateStudio
    });
    document.body.appendChild(el);
    expect($(el, ".od-placeholder")).not.toBeNull();
    // The app page draws the page header; no second title here.
    expect($(el, ".slds-page-header")).toBeNull();
    expect($(el, ".od-title")).toBeNull();
  });

  it("opens the template from the page state and wires every panel", async () => {
    const el = await mountOpen();
    expect(getTemplate).toHaveBeenCalledWith({ templateId: TEMPLATE_ID });
    expect($(el, ".od-title").textContent).toContain("Quote");
    expect($(el, ".od-subtitle").textContent).toContain(
      "Opportunity · v1 live"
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
    const versions = el.shadowRoot.querySelectorAll(".od-versions li");
    expect(versions).toHaveLength(2);
    expect(versions[0].dataset.version).toBe("2");
    expect(versions[1].textContent).toContain("Live");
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
      css: "p { margin: 0 }"
    });
    expect($(el, ".od-save-state").textContent).toContain("Saved");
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
    expect($(el, "c-od-studio-code-editor").errors).toHaveLength(1);
    const codeTab = el.shadowRoot.querySelectorAll("lightning-tab")[3];
    expect(codeTab.label).toBe("Code (1)");
    expect($(el, ".od-validation-warnings").textContent).toContain(
      "Unknown field Foo"
    );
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

    it("shows located warnings under the matching editor and in the summary", async () => {
      validate.mockResolvedValue({
        valid: true,
        errors: [],
        warnings: [FLEX, VARS]
      });
      const el = await mountOpen();
      expect($(el, "c-od-studio-code-editor").warnings).toEqual([FLEX]);
      expect($(el, ".od-css-editor").warnings).toEqual([VARS]);
      const items = el.shadowRoot.querySelectorAll(".od-validation-warning");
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

    it("jumps to a CSS warning from the summary", async () => {
      getTemplate.mockResolvedValue({
        ...DETAIL,
        draft: {
          ...DETAIL.draft,
          css: "p { margin: 0 }\nh1 { color: var(--x) }"
        }
      });
      validate.mockResolvedValue({ valid: true, errors: [], warnings: [VARS] });
      const el = await mountOpen();
      const jump = $(el, ".od-warning-jump");
      expect(jump.dataset.source).toBe("css");
      jump.click();
      await drain();
      expect(
        el.shadowRoot.querySelectorAll("lightning-tabset")[1].activeTabValue
      ).toBe("css");
      const area = $(el, ".od-css-editor").shadowRoot.querySelector("textarea");
      expect(area.selectionStart).toBe("p { margin: 0 }\n".length + 5);
    });

    it("jumps to an HTML warning in the code editor", async () => {
      validate.mockResolvedValue({ valid: true, errors: [], warnings: [FLEX] });
      const el = await mountOpen();
      $(el, ".od-warning-jump").click();
      await drain();
      expect(
        el.shadowRoot.querySelectorAll("lightning-tabset")[1].activeTabValue
      ).toBe("code");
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
      const jumps = el.shadowRoot.querySelectorAll(".od-warning-jump");
      expect(jumps).toHaveLength(2);
      jumps[0].click();
      await drain();
      const area = $(el, "c-od-studio-code-editor").shadowRoot.querySelector(
        "textarea"
      );
      expect(area.selectionStart).toBe(14);
      // The code tab is open now; the second jump must move the caret too.
      jumps[1].click();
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
      expect($(el, ".od-native-info").textContent).toContain(
        "falls back to the native renderer"
      );
      expect($(el, ".od-validation-warning lightning-icon").iconName).toBe(
        "utility:info"
      );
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
    expect(publish).toHaveBeenCalledWith({ versionId: DETAIL.draft.id });
    expect(getTemplate).toHaveBeenCalledTimes(2);
    expect(toast.mock.calls[0][0].detail).toEqual(
      expect.objectContaining({
        title: "Published",
        message: "Version 2 of Quote is live.",
        variant: "success"
      })
    );
  });

  it("refuses to publish a template with errors", async () => {
    const toast = jest.fn();
    const el = await mountOpen();
    el.addEventListener("lightning__showtoast", toast);
    validate.mockResolvedValue({
      valid: false,
      errors: [{ message: "Unknown helper foo", line: 2, column: 1 }],
      warnings: []
    });
    $(el, ".od-publish").dispatchEvent(new CustomEvent("click"));
    await drain(30);
    expect(publish).not.toHaveBeenCalled();
    expect(toast.mock.calls[0][0].detail.message).toBe(
      "Fix 1 template error before publishing."
    );
  });

  it("shows save failures with a retry", async () => {
    saveDraft.mockRejectedValueOnce({ body: { message: "Row locked" } });
    const el = await mountOpen();
    $(el, "c-od-studio-code-editor").dispatchEvent(editEvent("<p>x</p>"));
    $(el, ".od-studio").dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })
    );
    await drain();
    expect($(el, ".od-save-state").textContent).toContain(
      "Save failed: Row locked"
    );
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
    expect($(el, ".od-base-note").textContent).toContain(
      "Showing version 1. Your first change starts a new draft."
    );
    expect(validate).toHaveBeenLastCalledWith({
      bodyHtml: "<p>Published body</p>",
      css: "h1 { margin: 0 }",
      templateId: TEMPLATE_ID
    });
  });

  it("shows a readable error when the template cannot be opened", async () => {
    getTemplate.mockRejectedValue({ body: { message: "Deleted" } });
    const el = await mountOpen();
    expect($(el, ".od-load-error").textContent).toContain("Deleted");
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
        css: IMPORT.css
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
      expect($(el, "c-od-studio-preview").pageSize).toBe("Letter");
      expect($(el, "c-od-studio-code-editor").value).toBe(IMPORT.html);
      const detail = toast.mock.calls[0][0].detail;
      expect(detail.variant).toBe("success");
      expect(detail.message).toContain("Welcome.docx is now the draft");
      expect(detail.message).toContain("1 merge field");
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
});
