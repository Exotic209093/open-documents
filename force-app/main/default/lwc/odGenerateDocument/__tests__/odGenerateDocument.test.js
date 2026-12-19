import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import getAuthoringInfo from "@salesforce/apex/ODGenerateController.getAuthoringInfo";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import completeUploaded from "@salesforce/apex/ODGenerateController.completeUploaded";
import fail from "@salesforce/apex/ODGenerateController.fail";
import start from "@salesforce/apex/ODGenerateController.start";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import preparePack from "@salesforce/apex/ODGenerateController.preparePack";
import {
  loadEngine,
  engineStarted,
  renderPdf,
  renderDocx,
  mergePdfs,
  renderPngPages,
  engineInfo,
  uploadPdf,
  toBase64
} from "c/odDocify";

const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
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
  return { NavigationMixin };
});
jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  engineStarted: jest.fn(),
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
  "lightning/actions",
  () => ({
    CloseActionScreenEvent: class extends CustomEvent {
      constructor() {
        super("closeactionscreen", { bubbles: true, composed: true });
      }
    }
  }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.getTemplates",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.getAuthoringInfo",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.prepare",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.complete",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.completeUploaded",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.fail",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.start",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.generateNative",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.getPacks",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.preparePack",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.getEmailDefaults",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.emailDocument",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const RECORD_ID = "001000000000001AAA";
const TEMPLATE = {
  id: "a00000000000001AAA",
  name: "Quote",
  description: "Customer quote",
  preferredRenderer: "Auto",
  pageSize: "A4",
  orientation: "Portrait"
};
const TEMPLATE_2 = { ...TEMPLATE, id: "a00000000000002AAA", name: "Invoice" };
const PREPARED = {
  generationId: "a02000000000001AAA",
  merge: {
    html: "<!doctype html><html><body>Hi</body></html>",
    fileName: "Quote-Acme.pdf",
    templateName: "Quote",
    author: "Zoë Example",
    language: "en-GB",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 15,
    warnings: ["Field Foo__c is not accessible", "Bar is blank"],
    queryMs: 12,
    mergeMs: 8
  }
};
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const COMPLETE = {
  generationId: PREPARED.generationId,
  contentVersionId: "068000000000001AAA",
  contentDocumentId: "069000000000001AAA",
  durationMs: 140
};

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(times = 4) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await flush();
  }
}

function mount(props = {}) {
  const el = createElement("c-od-generate-document", {
    is: OdGenerateDocument
  });
  Object.assign(el, { recordId: RECORD_ID, ...props });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => el.shadowRoot.querySelectorAll(sel);
const step = (el, key) => $(el, `[data-step="${key}"]`);
const statusText = (el) => {
  const text = $(el, ".od-status-text");
  return text ? text.textContent : "";
};
/** Text a user sees with Details closed: everything outside the disclosure body. */
function visibleText(el) {
  const collect = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return ` ${node.textContent}`;
    }
    if (node.tagName === "DETAILS" && !node.open) {
      const summary = node.querySelector("summary");
      return summary ? collect(summary) : "";
    }
    return Array.from(node.childNodes).map(collect).join("");
  };
  return collect(el.shadowRoot).replace(/\s+/g, " ");
}
const MS_PATTERN = /\d+(\.\d+)? m?s\b/;
const clickGenerate = (el) =>
  $(el, "lightning-button.od-generate").dispatchEvent(new CustomEvent("click"));

describe("c-od-generate-document", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, version: "1.2.0", loadMs: 42 });
    renderPngPages.mockResolvedValue({
      pages: [PNG],
      pageCount: 2,
      ms: 31,
      diagnostics: ["unknown property: mix-blend-mode"],
      warnings: []
    });
    renderPdf.mockResolvedValue({
      bytes: new Uint8Array([37, 80, 68, 70]),
      pageCount: 2,
      ms: 55,
      diagnostics: [],
      warnings: ["Image /logo.png could not be loaded"]
    });
    toBase64.mockReturnValue("JVBERg==");
    getTemplates.mockResolvedValue([TEMPLATE]);
    prepare.mockResolvedValue(PREPARED);
    complete.mockResolvedValue(COMPLETE);
    completeUploaded.mockResolvedValue(COMPLETE);
    fail.mockResolvedValue(undefined);
    start.mockResolvedValue(undefined);
    generateNative.mockResolvedValue({
      ...COMPLETE,
      generationId: "a02000000000009AAA"
    });
    getPacks.mockResolvedValue([]);
    engineStarted.mockReturnValue(false);
    URL.createObjectURL = jest.fn(() => "blob:local-file");
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("auto-selects a single template, prepares it and previews page one", async () => {
    const el = mount();
    await settle();

    expect(getTemplates).toHaveBeenCalledWith({ recordId: RECORD_ID });
    expect(prepare).toHaveBeenCalledWith({
      templateId: TEMPLATE.id,
      recordId: RECORD_ID
    });
    expect(renderPngPages).toHaveBeenCalledWith(
      PREPARED.merge.html,
      { pageSize: "A4", orientation: "Portrait", marginMm: 15, watermark: "" },
      { maxPages: 1 }
    );
    const img = $(el, ".od-preview img");
    expect(img.getAttribute("src")).toBe(PNG);
    expect(img.getAttribute("alt")).toBe("Page 1 preview");
    expect($(el, ".od-preview-area").textContent).toContain("Page 1 of 2");

    const merge = step(el, "merge");
    expect(merge.dataset.status).toBe("done");
    expect(merge.dataset.ms).toBe("20");
    expect(step(el, "render").dataset.status).toBe("pending");
    expect(step(el, "render").hasAttribute("data-ms")).toBe(false);
    expect($(el, ".od-engine").textContent).toContain("1.2.0");
    expect($(el, ".od-engine").textContent).toContain("42 ms");
    await expect(el).toBeAccessible();
  });

  it("lets the user choose when there are several templates", async () => {
    getTemplates.mockResolvedValue([TEMPLATE, TEMPLATE_2]);
    const el = mount();
    await settle();
    expect(prepare).not.toHaveBeenCalled();

    const picker = $(el, "lightning-combobox.od-template-picker");
    expect(picker.options).toHaveLength(2);
    picker.dispatchEvent(
      new CustomEvent("change", { detail: { value: TEMPLATE_2.id } })
    );
    await settle();
    expect(prepare).toHaveBeenCalledWith({
      templateId: TEMPLATE_2.id,
      recordId: RECORD_ID
    });

    // switching template cancels the first prepared generation
    picker.dispatchEvent(
      new CustomEvent("change", { detail: { value: TEMPLATE.id } })
    );
    await settle();
    expect(fail).toHaveBeenCalledWith({
      generationId: PREPARED.generationId,
      error: "Cancelled: Another template was chosen."
    });
    await expect(el).toBeAccessible();
  });

  it("generates in the browser, saves base64 and reports timings", async () => {
    const el = mount();
    await settle();
    expect(start).not.toHaveBeenCalled();
    clickGenerate(el);
    await settle();

    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith({ generationId: PREPARED.generationId });

    // The page options, and the document properties: the file name without its extension, the
    // person generating, the template and the language.
    expect(renderPdf).toHaveBeenCalledWith(PREPARED.merge.html, {
      pageSize: "A4",
      orientation: "Portrait",
      marginMm: 15,
      watermark: "",
      title: "Quote-Acme",
      author: "Zoë Example",
      subject: "Quote",
      lang: "en-GB"
    });
    expect(complete).toHaveBeenCalledWith({
      generationId: PREPARED.generationId,
      fileName: "Quote-Acme.pdf",
      base64Pdf: "JVBERg==",
      renderMs: 55,
      pageCount: 2
    });
    expect(uploadPdf).not.toHaveBeenCalled();

    const root = $(el, ".od-root");
    expect(root.dataset.odState).toBe("done");
    expect(root.dataset.renderer).toBe("In_Browser");
    expect(root.dataset.pages).toBe("2");
    expect(root.dataset.bytes).toBe("4");
    expect(root.dataset.savePath).toBe("complete");
    expect(root.dataset.contentVersion).toBe("068000000000001AAA");
    const keys = ["merge", "engine", "render", "offer", "save", "total"];
    keys.forEach((key) => {
      expect(step(el, key).dataset.status).toBe("done");
      expect(step(el, key).dataset.ms).toMatch(/^\d+$/);
    });
    expect(step(el, "render").dataset.ms).toBe("55");
    expect([...$$(el, "[data-step]")].map((li) => li.dataset.step)).toEqual(
      keys
    );

    expect($(el, ".od-file-name").textContent).toContain("Quote-Acme.pdf");
    expect($(el, ".od-file-meta").textContent).toContain("2 pages");
    expect($(el, ".od-file-meta").textContent).toContain("4 B");
    expect($(el, "a.od-download").getAttribute("href")).toBe(
      "/sfc/servlet.shepherd/document/download/069000000000001AAA"
    );
    expect($(el, ".od-fallback")).toBeNull();

    $(el, "lightning-button.od-preview-file").dispatchEvent(
      new CustomEvent("click")
    );
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__namedPage",
      attributes: { pageName: "filePreview" },
      state: { selectedRecordId: "069000000000001AAA" }
    });
    await expect(el).toBeAccessible();
  });

  it("uploads PDFs over 3 MB through odDocify instead of base64", async () => {
    const big = new Uint8Array(3 * 1024 * 1024 + 1);
    renderPdf.mockResolvedValue({ bytes: big, pageCount: 90, ms: 900 });
    uploadPdf.mockResolvedValue("068000000000002AAA");
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();

    expect(complete).not.toHaveBeenCalled();
    expect(uploadPdf.mock.calls[0][0]).toBe(big);
    expect(uploadPdf.mock.calls[0].slice(1)).toEqual([
      "Quote-Acme.pdf",
      RECORD_ID
    ]);
    expect(toBase64).not.toHaveBeenCalled();
    expect($(el, ".od-file-meta").textContent).toContain("3.0 MB");
    expect(completeUploaded).toHaveBeenCalledWith({
      generationId: PREPARED.generationId,
      contentVersionId: "068000000000002AAA",
      renderMs: 900,
      pageCount: 90
    });
    expect(step(el, "save").textContent).toContain("over 3 MB");
    const root = $(el, ".od-root");
    expect(root.dataset.odState).toBe("done");
    expect(root.dataset.bytes).toBe(String(3 * 1024 * 1024 + 1));
    expect(root.dataset.savePath).toBe("upload");
  });

  it("keeps base64 for a PDF of exactly 3 MB", async () => {
    renderPdf.mockResolvedValue({
      bytes: new Uint8Array(3 * 1024 * 1024),
      pageCount: 80,
      ms: 700
    });
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();
    expect(complete).toHaveBeenCalled();
    expect(uploadPdf).not.toHaveBeenCalled();
  });

  it("falls back to the basic renderer when the engine fails to load", async () => {
    loadEngine.mockRejectedValue(new Error("wasm blocked"));
    const el = mount();
    await settle();

    expect($(el, ".od-preview-note").textContent).toContain("wasm blocked");
    expect(renderPngPages).not.toHaveBeenCalled();

    clickGenerate(el);
    await settle();

    expect(renderPdf).not.toHaveBeenCalled();
    expect(generateNative).toHaveBeenCalledWith({
      templateId: TEMPLATE.id,
      recordId: RECORD_ID,
      watermark: null
    });
    expect(fail).toHaveBeenCalledWith({
      generationId: PREPARED.generationId,
      error: expect.stringContaining("wasm blocked")
    });
    const fallback = $(el, ".od-fallback").textContent;
    expect(fallback).toContain(
      "Generated with the basic renderer because the in-browser engine did not load (wasm blocked)"
    );
    const root = $(el, ".od-root");
    expect(root.dataset.odState).toBe("done");
    expect(root.dataset.renderer).toBe("Native");
    expect(root.hasAttribute("data-pages")).toBe(false);
    expect(root.hasAttribute("data-bytes")).toBe(false);
    expect(root.dataset.savePath).toBe("native");
  });

  it("falls back to the basic renderer when rendering throws", async () => {
    renderPdf.mockRejectedValue(new Error("layout overflow"));
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();

    expect(generateNative).toHaveBeenCalled();
    expect($(el, ".od-fallback").textContent).toContain("layout overflow");
    expect(step(el, "save").dataset.status).toBe("done");
    // The server saves the file, so there is no local copy to prepare.
    expect(step(el, "offer").dataset.status).toBe("done");
    expect(step(el, "offer").dataset.ms).toBe("0");
  });

  it("reports an error when the basic renderer also fails", async () => {
    renderPdf.mockRejectedValue(new Error("layout overflow"));
    generateNative.mockRejectedValue({ body: { message: "Too big" } });
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();

    expect($(el, ".od-root").dataset.odState).toBe("error");
    expect(step(el, "render").dataset.status).toBe("error");
    expect($(el, ".od-generate-error").textContent).toContain("Too big");
    await expect(el).toBeAccessible();
  });

  it("marks the generation failed when saving throws", async () => {
    complete.mockRejectedValue({ body: { message: "Storage full" } });
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();

    expect($(el, ".od-root").dataset.odState).toBe("error");
    expect(step(el, "save").dataset.status).toBe("error");
    expect($(el, ".od-generate-error").textContent).toContain("Storage full");
    expect(fail).toHaveBeenCalledWith({
      generationId: PREPARED.generationId,
      error: "Storage full"
    });
  });

  it("offers authors a link that opens the New template dialog for the object", async () => {
    getTemplates.mockResolvedValue([]);
    getAuthoringInfo.mockResolvedValue({
      canCreateTemplates: true,
      objectApiName: "Opportunity",
      objectLabel: "Opportunity"
    });
    const el = mount();
    await settle();

    expect(getAuthoringInfo).toHaveBeenCalledWith({ recordId: RECORD_ID });
    expect($(el, ".od-empty")).not.toBeNull();
    expect($(el, ".od-ask-admin")).toBeNull();
    expect($(el, "lightning-button.od-generate").disabled).toBe(true);
    const button = $(el, "lightning-button.od-open-studio");
    expect(button.label).toBe("Create a template for Opportunity");
    button.dispatchEvent(new CustomEvent("click"));
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" },
      state: { c__new: "1", c__object: "Opportunity" }
    });
    await expect(el).toBeAccessible();
  });

  it("tells users who cannot author templates to ask an admin", async () => {
    getTemplates.mockResolvedValue([]);
    getAuthoringInfo.mockResolvedValue({
      canCreateTemplates: false,
      objectApiName: "Opportunity",
      objectLabel: "Opportunity"
    });
    const el = mount();
    await settle();

    expect($(el, ".od-empty")).not.toBeNull();
    expect($(el, "lightning-button.od-open-studio")).toBeNull();
    expect($(el, ".od-ask-admin").textContent).toContain(
      "Ask your Open Documents admin to publish a template for Opportunity."
    );
    await expect(el).toBeAccessible();
  });

  it("offers no Studio link when authoring access cannot be read", async () => {
    getTemplates.mockResolvedValue([]);
    getAuthoringInfo.mockRejectedValue({ body: { message: "No access" } });
    const el = mount();
    await settle();

    expect($(el, "lightning-button.od-open-studio")).toBeNull();
    expect($(el, ".od-ask-admin").textContent).toContain("this object");
  });

  it("does not ask about authoring when the record has templates", async () => {
    mount();
    await settle();
    expect(getAuthoringInfo).not.toHaveBeenCalled();
  });

  it("shows a readable error when templates cannot load", async () => {
    getTemplates.mockRejectedValue({ body: { message: "No access" } });
    const el = mount();
    await settle();
    expect($(el, ".od-templates-error").textContent).toContain("No access");
    await expect(el).toBeAccessible();
  });

  it("shows a readable error when prepare fails and can retry", async () => {
    prepare.mockRejectedValueOnce({
      body: { message: "Field Secret__c is not accessible" }
    });
    const el = mount();
    await settle();

    expect($(el, ".od-prepare-error").textContent).toContain(
      "Field Secret__c is not accessible"
    );
    expect($(el, ".od-root").dataset.odState).toBe("error");
    expect($(el, "lightning-button.od-generate").disabled).toBe(true);

    $(el, ".od-prepare-error lightning-button").dispatchEvent(
      new CustomEvent("click")
    );
    await settle();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect($(el, ".od-prepare-error")).toBeNull();
  });

  it("lists merge warnings and engine notes in a collapsible section", async () => {
    const el = mount();
    await settle();
    const toggle = $(el, ".od-warnings-toggle");
    expect(toggle.textContent).toContain("3 warnings");
    expect($(el, ".od-warning-list")).toBeNull();
    toggle.click();
    await settle(1);
    const items = Array.from($$(el, ".od-warning-list li")).map(
      (li) => li.textContent
    );
    expect(items).toEqual([
      "Field Foo__c is not accessible",
      "Bar is blank",
      "CSS: unknown property: mix-blend-mode"
    ]);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    clickGenerate(el);
    await settle();
    expect($(el, ".od-warnings-toggle").textContent).toContain("4 warnings");
    await expect(el).toBeAccessible();
  });

  it("shows a spinner while the engine is slow, with the time only under Details", async () => {
    jest.useFakeTimers();
    let resolveEngine;
    loadEngine.mockReturnValue(
      new Promise((resolve) => {
        resolveEngine = resolve;
      })
    );
    engineInfo.mockReturnValue({ loaded: true, version: "1.2.0" });
    const el = mount();
    await Promise.resolve();
    jest.advanceTimersByTime(1200);
    // let prepare resolve and re-render
    for (let i = 0; i < 10; i++) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.resolve();
    }
    const wait = $(el, ".od-wait-label");
    expect(wait).not.toBeNull();
    expect(wait.textContent).toBe("Loading render engine…");
    expect($(el, ".od-engine").textContent).toMatch(
      /Loading render engine… 1\.\d s/
    );

    resolveEngine();
    for (let i = 0; i < 10; i++) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.resolve();
    }
    jest.useRealTimers();
    await settle();
    expect($(el, ".od-preview img")).not.toBeNull();
  });

  it("closes the quick action and uses the action layout", async () => {
    const el = mount();
    await settle();
    expect($(el, ".od-root").classList.contains("od-root_action")).toBe(true);
    expect($(el, "h2").textContent.trim()).toBe("Generate document");
    const handler = jest.fn();
    el.addEventListener("closeactionscreen", handler);
    $(el, "lightning-button.od-close").dispatchEvent(new CustomEvent("click"));
    expect(handler).toHaveBeenCalled();
  });

  it("uses the card layout on record pages, without a close button", async () => {
    const el = mount({ variant: "card" });
    await settle();
    expect($(el, ".od-root").classList.contains("slds-card")).toBe(true);
    expect($(el, ".slds-card__header-title").textContent).toBe(
      "Generate document"
    );
    expect($(el, "lightning-button.od-close")).toBeNull();
    await expect(el).toBeAccessible();
  });

  it("loads templates when the quick action sets recordId after connecting", async () => {
    const el = createElement("c-od-generate-document", {
      is: OdGenerateDocument
    });
    document.body.appendChild(el);
    await settle(1);
    expect(getTemplates).not.toHaveBeenCalled();
    el.recordId = RECORD_ID;
    await settle();
    expect(getTemplates).toHaveBeenCalledWith({ recordId: RECORD_ID });
  });

  it("still saves when marking the generation started fails", async () => {
    start.mockRejectedValue({ body: { message: "row locked" } });
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();
    expect(complete).toHaveBeenCalledTimes(1);
    expect($(el, ".od-root").dataset.odState).toBe("done");
  });

  it("cancels an unused prepared generation when closed", async () => {
    const el = mount();
    await settle();
    document.body.removeChild(el);
    expect(fail).toHaveBeenCalledWith({
      generationId: PREPARED.generationId,
      error: "Cancelled: Closed before generating."
    });
  });

  describe("Word output", () => {
    const DOCX_BYTES = new Uint8Array([80, 75, 3, 4, 20]);

    beforeEach(() => {
      renderDocx.mockResolvedValue({
        bytes: DOCX_BYTES,
        ms: 40,
        diagnostics: [],
        warnings: []
      });
    });

    it("defaults to the template's output format and saves a .docx", async () => {
      getTemplates.mockResolvedValue([{ ...TEMPLATE, outputFormat: "DOCX" }]);
      const el = mount();
      await settle();

      const format = $(el, "lightning-radio-group.od-format");
      expect(format.value).toBe("DOCX");
      expect($(el, "lightning-button.od-generate").label).toBe(
        "Generate Word file"
      );
      // The preview stays PNG.
      expect(renderPngPages).toHaveBeenCalled();

      clickGenerate(el);
      await settle();
      expect(renderDocx).toHaveBeenCalledWith(PREPARED.merge.html, {
        pageSize: "A4",
        orientation: "Portrait",
        marginMm: 15,
        watermark: "",
        title: "Quote-Acme",
        author: "Zoë Example",
        subject: "Quote",
        lang: "en-GB"
      });
      expect(renderPdf).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledWith({
        generationId: PREPARED.generationId,
        fileName: "Quote-Acme.docx",
        base64Pdf: "JVBERg==",
        renderMs: 40,
        pageCount: null
      });
      const root = $(el, ".od-root");
      expect(root.dataset.odState).toBe("done");
      expect(root.dataset.format).toBe("DOCX");
      expect($(el, ".od-file-name").textContent).toContain("Quote-Acme.docx");
      expect($(el, "lightning-icon.od-file-icon").iconName).toBe(
        "doctype:word"
      );
      expect($(el, "lightning-radio-group.od-format")).toBeNull();
    });

    it("lets the user switch a PDF template to Word", async () => {
      const el = mount();
      await settle();
      const format = $(el, "lightning-radio-group.od-format");
      expect(format.value).toBe("PDF");
      format.dispatchEvent(
        new CustomEvent("change", { detail: { value: "DOCX" } })
      );
      await settle(1);
      expect($(el, ".od-root").dataset.format).toBe("DOCX");
      clickGenerate(el);
      await settle();
      expect(renderDocx).toHaveBeenCalled();
      expect(complete.mock.calls[0][0].fileName).toBe("Quote-Acme.docx");
      await expect(el).toBeAccessible();
    });

    it("uploads Word files over 3 MB through the bridge", async () => {
      const big = new Uint8Array(3 * 1024 * 1024 + 1);
      renderDocx.mockResolvedValue({ bytes: big, ms: 300 });
      uploadPdf.mockResolvedValue("068000000000003AAA");
      getTemplates.mockResolvedValue([{ ...TEMPLATE, outputFormat: "DOCX" }]);
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      expect(uploadPdf.mock.calls[0].slice(1)).toEqual([
        "Quote-Acme.docx",
        RECORD_ID
      ]);
      expect(completeUploaded).toHaveBeenCalledWith({
        generationId: PREPARED.generationId,
        contentVersionId: "068000000000003AAA",
        renderMs: 300,
        pageCount: null
      });
    });

    it("explains that the basic renderer makes a PDF when Word was chosen", async () => {
      loadEngine.mockRejectedValue(new Error("wasm blocked"));
      getTemplates.mockResolvedValue([{ ...TEMPLATE, outputFormat: "DOCX" }]);
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      expect(generateNative).toHaveBeenCalled();
      expect($(el, ".od-fallback").textContent).toContain(
        "the basic renderer makes PDFs only"
      );
      expect($(el, ".od-file-name").textContent).toContain("Quote-Acme.pdf");
      expect($(el, ".od-root").dataset.odState).toBe("done");
    });

    it("keeps the chosen format when generating again", async () => {
      const el = mount();
      await settle();
      $(el, "lightning-radio-group.od-format").dispatchEvent(
        new CustomEvent("change", { detail: { value: "DOCX" } })
      );
      clickGenerate(el);
      await settle();
      $(el, "lightning-button.od-again").dispatchEvent(
        new CustomEvent("click")
      );
      await settle();
      expect($(el, "lightning-radio-group.od-format").value).toBe("DOCX");
    });
  });

  describe("packs", () => {
    const PACK = {
      id: "a05000000000001AAA",
      name: "Onboarding pack",
      description: "Welcome letter and terms"
    };
    const PART = (n, html) => ({
      ...PREPARED.merge,
      html,
      fileName: `Part-${n}.pdf`,
      warnings: n === 2 ? ["Part two warning"] : [],
      queryMs: 5,
      mergeMs: 3
    });
    const PACK_PREPARED = {
      generationId: "a02000000000005AAA",
      fileName: "Onboarding-Acme.pdf",
      parts: [PART(1, "<p>one</p>"), PART(2, "<p>two</p>")]
    };
    const JOINED = new Uint8Array([37, 80, 68, 70, 45, 49]);

    beforeEach(() => {
      getPacks.mockResolvedValue([PACK]);
      preparePack.mockResolvedValue(PACK_PREPARED);
      renderPdf
        .mockResolvedValueOnce({
          bytes: new Uint8Array([1]),
          pageCount: 1,
          ms: 11
        })
        .mockResolvedValueOnce({
          bytes: new Uint8Array([2]),
          pageCount: 3,
          ms: 22
        });
      mergePdfs.mockResolvedValue(JOINED);
    });

    it("lists packs after templates and does not auto-select", async () => {
      const el = mount();
      await settle();
      const picker = $(el, "lightning-combobox.od-template-picker");
      expect(picker.options.map((o) => o.label)).toEqual([
        "Quote",
        "Pack: Onboarding pack"
      ]);
      expect(picker.label).toBe("Template or pack");
      expect(prepare).not.toHaveBeenCalled();
      await expect(el).toBeAccessible();
    });

    it("renders each part, joins them and saves one PDF", async () => {
      const el = mount();
      await settle();
      $(el, "lightning-combobox.od-template-picker").dispatchEvent(
        new CustomEvent("change", { detail: { value: PACK.id } })
      );
      await settle();
      expect(preparePack).toHaveBeenCalledWith({
        packId: PACK.id,
        recordId: RECORD_ID
      });
      expect(step(el, "merge").dataset.ms).toBe("16");
      expect($(el, "lightning-radio-group.od-format")).toBeNull();
      expect($(el, ".od-preview-area").textContent).toContain("Part 1, page 1");
      expect($(el, "lightning-button.od-generate").label).toBe("Generate pack");

      clickGenerate(el);
      await settle();
      expect(renderPdf.mock.calls.map((c) => c[0])).toEqual([
        "<p>one</p>",
        "<p>two</p>"
      ]);
      expect(mergePdfs).toHaveBeenCalledTimes(1);
      expect(mergePdfs.mock.calls[0][0]).toEqual([
        new Uint8Array([1]),
        new Uint8Array([2])
      ]);
      expect(mergePdfs.mock.calls[0][1]).toBeTruthy();
      // One bookmark per part, named like the part; the pack's file name is the title.
      expect(mergePdfs.mock.calls[0][2]).toEqual({
        titles: ["Part-1", "Part-2"],
        properties: {
          title: "Onboarding-Acme",
          author: "Zoë Example",
          lang: "en-GB"
        }
      });
      expect(renderPdf.mock.calls[1][1]).toMatchObject({
        title: "Part-2",
        subject: "Quote"
      });
      expect(complete).toHaveBeenCalledWith({
        generationId: PACK_PREPARED.generationId,
        fileName: "Onboarding-Acme.pdf",
        base64Pdf: "JVBERg==",
        renderMs: expect.any(Number),
        pageCount: 4
      });
      expect(complete.mock.calls[0][0].renderMs).toBeGreaterThanOrEqual(33);

      const parts = $$(el, "[data-part]");
      expect(parts).toHaveLength(2);
      expect(parts[0].dataset.ms).toBe("11");
      expect(parts[1].dataset.ms).toBe("22");
      expect(parts[1].dataset.status).toBe("done");
      expect(parts[0].textContent).toContain("Part-1");
      expect(step(el, "render").dataset.status).toBe("done");
      expect($(el, ".od-root").dataset.odState).toBe("done");
      expect($(el, ".od-root").dataset.pages).toBe("4");
      // part warnings are collected
      $(el, ".od-warnings-toggle").click();
      await settle(1);
      expect($(el, ".od-warning-list").textContent).toContain(
        "Part two warning"
      );
    });

    it("stops with a clear error when a part fails to render", async () => {
      renderPdf.mockReset();
      renderPdf
        .mockResolvedValueOnce({ bytes: new Uint8Array([1]), pageCount: 1 })
        .mockRejectedValueOnce(new Error("bad table"));
      const el = mount();
      await settle();
      $(el, "lightning-combobox.od-template-picker").dispatchEvent(
        new CustomEvent("change", { detail: { value: PACK.id } })
      );
      await settle();
      clickGenerate(el);
      await settle();
      expect(mergePdfs).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
      expect($(el, ".od-generate-error").textContent).toContain(
        "Part 2 (Part-2) could not be rendered: bad table"
      );
      expect(fail).toHaveBeenCalledWith({
        generationId: PACK_PREPARED.generationId,
        error: expect.stringContaining("Part 2")
      });
      expect($(el, ".od-root").dataset.odState).toBe("error");
    });

    it("needs the in-browser engine for packs", async () => {
      loadEngine.mockRejectedValue(new Error("wasm blocked"));
      const el = mount();
      await settle();
      $(el, "lightning-combobox.od-template-picker").dispatchEvent(
        new CustomEvent("change", { detail: { value: PACK.id } })
      );
      await settle();
      clickGenerate(el);
      await settle();
      expect(generateNative).not.toHaveBeenCalled();
      expect($(el, ".od-generate-error").textContent).toContain(
        "Packs are generated in this browser"
      );
    });

    it("reports a join failure", async () => {
      mergePdfs.mockRejectedValue(new Error("pdf-lib missing"));
      const el = mount();
      await settle();
      $(el, "lightning-combobox.od-template-picker").dispatchEvent(
        new CustomEvent("change", { detail: { value: PACK.id } })
      );
      await settle();
      clickGenerate(el);
      await settle();
      expect($(el, ".od-generate-error").textContent).toContain(
        "could not be joined into one PDF: pdf-lib missing"
      );
    });

    it("rejects a pack with no usable parts", async () => {
      preparePack.mockResolvedValue({ ...PACK_PREPARED, parts: [] });
      const el = mount();
      await settle();
      $(el, "lightning-combobox.od-template-picker").dispatchEvent(
        new CustomEvent("change", { detail: { value: PACK.id } })
      );
      await settle();
      expect($(el, ".od-prepare-error").textContent).toContain(
        "This pack has no templates the record can use."
      );
      expect(fail).toHaveBeenCalledWith({
        generationId: PACK_PREPARED.generationId,
        error: "The pack has no parts."
      });
    });

    it("still lists templates when packs cannot load", async () => {
      getPacks.mockRejectedValue(new Error("no access"));
      const el = mount();
      await settle();
      expect($(el, ".od-templates-error")).toBeNull();
      expect(prepare).toHaveBeenCalled();
    });
  });

  describe("email", () => {
    async function openComposer(el) {
      clickGenerate(el);
      await settle();
      $(el, "lightning-button.od-email").dispatchEvent(
        new CustomEvent("click")
      );
      await settle(1);
      return $(el, "c-od-email-composer");
    }

    it("puts the composer in place of the preview and status area", async () => {
      const el = mount();
      await settle();
      expect($(el, "lightning-button.od-email")).toBeNull();
      expect($(el, ".od-work-area").classList).not.toContain("slds-hide");

      const composer = await openComposer(el);
      expect(composer).not.toBeNull();
      expect(composer.generationId).toBe(COMPLETE.generationId);
      expect(composer.fileName).toBe("Quote-Acme.pdf");
      expect($(el, ".od-root").dataset.email).toBe("open");
      // The file row stays on top; preview, status and details make way.
      expect($(el, ".od-file-name").textContent).toContain("Quote-Acme.pdf");
      expect($(el, ".od-work-area").classList).toContain("slds-hide");
      expect($(el, "lightning-button.od-email")).toBeNull();
      expect($(el, "lightning-button.od-again")).toBeNull();
      // Bench attributes stay in the DOM while hidden.
      expect($(el, '[data-step="total"]')).not.toBeNull();
      await expect(el).toBeAccessible();
    });

    it("moves focus into the composer on open", async () => {
      const el = mount();
      await settle();
      const composer = await openComposer(el);
      const toInput = composer.shadowRoot.querySelector("input.od-to-input");
      expect(composer.shadowRoot.activeElement).toBe(toInput);
    });

    it("returns to the done state with focus on Email after cancel", async () => {
      const focus = jest.spyOn(HTMLElement.prototype, "focus");
      const el = mount();
      await settle();
      const composer = await openComposer(el);
      focus.mockClear();
      composer.dispatchEvent(new CustomEvent("cancel"));
      await settle(1);
      expect($(el, "c-od-email-composer")).toBeNull();
      expect($(el, ".od-work-area").classList).not.toContain("slds-hide");
      const emailButton = $(el, "lightning-button.od-email");
      expect(emailButton.label).toBe("Email");
      expect(focus.mock.contexts).toContain(emailButton);
      expect($(el, ".od-email-sent")).toBeNull();
      focus.mockRestore();
    });

    it("closes after sending, marks the file row and shows a toast", async () => {
      const focus = jest.spyOn(HTMLElement.prototype, "focus");
      const toast = jest.fn();
      const el = mount();
      el.addEventListener("lightning__showtoast", toast);
      await settle();
      const composer = await openComposer(el);
      focus.mockClear();
      composer.dispatchEvent(
        new CustomEvent("sent", { detail: { to: ["a@b.co"], cc: ["c@d.co"] } })
      );
      await settle(1);
      expect($(el, ".od-root").dataset.email).toBe("sent");
      expect($(el, "c-od-email-composer")).toBeNull();
      expect($(el, ".od-work-area").classList).not.toContain("slds-hide");
      expect($(el, ".od-email-sent").textContent).toContain(
        "Emailed to a@b.co, c@d.co"
      );
      const emailButton = $(el, "lightning-button.od-email");
      expect(emailButton.label).toBe("Email again");
      expect(focus.mock.contexts).toContain(emailButton);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][0].detail).toMatchObject({
        title: "Email sent",
        message: "Emailed to a@b.co, c@d.co",
        variant: "success"
      });
      focus.mockRestore();
    });
  });

  describe("presets and events (screen flows)", () => {
    const PACK = { id: "a05000000000001AAA", name: "Onboarding pack" };

    it("preselects a template by 15-character Id and hides the picker", async () => {
      getTemplates.mockResolvedValue([TEMPLATE, TEMPLATE_2]);
      const el = mount({ templateId: TEMPLATE_2.id.slice(0, 15) });
      await settle();
      expect(prepare).toHaveBeenCalledWith({
        templateId: TEMPLATE_2.id,
        recordId: RECORD_ID
      });
      expect($(el, "lightning-combobox.od-template-picker")).toBeNull();
      expect($(el, ".od-preset-name").textContent).toBe("Invoice");
      // Without autoGenerate the user still presses Generate: nothing is started or saved.
      expect(start).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
      expect($(el, "lightning-button.od-generate").disabled).toBe(false);
    });

    it("preselects a pack by name, ignoring case", async () => {
      getPacks.mockResolvedValue([PACK]);
      preparePack.mockResolvedValue({
        generationId: "a02000000000005AAA",
        fileName: "Onboarding.pdf",
        parts: [PREPARED.merge]
      });
      const el = mount({ templateName: "  ONBOARDING pack " });
      await settle();
      expect(preparePack).toHaveBeenCalledWith({
        packId: PACK.id,
        recordId: RECORD_ID
      });
      expect($(el, ".od-preset-name").textContent).toBe(
        "Pack: Onboarding pack"
      );
    });

    it("says so and fires failed when the preset matches nothing", async () => {
      const failed = jest.fn();
      getTemplates.mockResolvedValue([]);
      const el = createElement("c-od-generate-document", {
        is: OdGenerateDocument
      });
      el.addEventListener("failed", failed);
      Object.assign(el, { recordId: RECORD_ID, templateName: "Contract" });
      document.body.appendChild(el);
      await settle();
      expect(prepare).not.toHaveBeenCalled();
      expect($(el, ".od-preset-error").textContent).toContain(
        '"Contract" is not available for this record'
      );
      // The preset error replaces the empty state.
      expect($(el, ".od-empty")).toBeNull();
      expect(failed).toHaveBeenCalledTimes(1);
      expect(failed.mock.calls[0][0].detail).toEqual({
        message: expect.stringContaining("Contract"),
        generationId: null
      });
    });

    it("replaces the template's format with defaultFormat and hides the choice", async () => {
      renderDocx.mockResolvedValue({
        bytes: new Uint8Array([80, 75]),
        ms: 9
      });
      const el = mount({ defaultFormat: "docx" });
      await settle();
      expect($(el, "lightning-radio-group.od-format")).toBeNull();
      expect($(el, ".od-root").dataset.format).toBe("DOCX");
      clickGenerate(el);
      await settle();
      expect(renderDocx).toHaveBeenCalled();
      expect(complete.mock.calls[0][0].fileName).toBe("Quote-Acme.docx");
    });

    it("auto-generates once and fires generated with the file Ids", async () => {
      const generated = jest.fn();
      const el = createElement("c-od-generate-document", {
        is: OdGenerateDocument
      });
      el.addEventListener("generated", generated);
      Object.assign(el, {
        recordId: RECORD_ID,
        templateId: TEMPLATE.id,
        autoGenerate: true
      });
      document.body.appendChild(el);
      await settle();

      expect(renderPdf).toHaveBeenCalledTimes(1);
      expect(step(el, "save").dataset.status).toBe("done");
      expect($(el, ".od-root").dataset.odState).toBe("done");
      expect(generated).toHaveBeenCalledTimes(1);
      expect(generated.mock.calls[0][0].detail).toEqual({
        generationId: COMPLETE.generationId,
        contentDocumentId: COMPLETE.contentDocumentId,
        contentVersionId: COMPLETE.contentVersionId,
        renderer: "In_Browser",
        format: "PDF"
      });

      // "Generate again" prepares a fresh run but waits for the user.
      $(el, "lightning-button.od-again").dispatchEvent(
        new CustomEvent("click")
      );
      await settle();
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(start).toHaveBeenCalledTimes(1);
      expect(complete).toHaveBeenCalledTimes(1);
      expect($(el, ".od-root").dataset.odState).toBe("idle");
    });

    it("reports busy while merging and generating", async () => {
      let finishPrepare;
      prepare.mockReturnValue(
        new Promise((resolve) => {
          finishPrepare = resolve;
        })
      );
      const el = mount();
      await settle();
      expect(el.busy).toBe(true);
      finishPrepare(PREPARED);
      await settle();
      expect(el.busy).toBe(false);
    });

    it("fires failed when the merge fails", async () => {
      const failed = jest.fn();
      prepare.mockRejectedValue({ body: { message: "No access to Amount" } });
      const el = createElement("c-od-generate-document", {
        is: OdGenerateDocument
      });
      el.addEventListener("failed", failed);
      el.recordId = RECORD_ID;
      document.body.appendChild(el);
      await settle();
      expect(failed.mock.calls[0][0].detail.message).toBe(
        "The record data could not be merged: No access to Amount"
      );
    });

    it("keeps the record page layout unchanged", async () => {
      const el = mount({ variant: "card" });
      await settle();
      expect($(el, ".slds-card__header")).not.toBeNull();
      expect($(el, "lightning-combobox.od-template-picker")).not.toBeNull();
      expect($(el, ".od-preset-name")).toBeNull();
    });
  });

  describe("engine warm-up on intent (record page)", () => {
    const card = () => mount({ variant: "card" });
    const root = (el) => $(el, ".od-root");

    it("downloads nothing until the user shows intent, then previews", async () => {
      const el = card();
      await settle();

      // The single template is chosen and merged, but that is not the user's intent.
      expect(prepare).toHaveBeenCalled();
      expect(loadEngine).not.toHaveBeenCalled();
      expect(renderPngPages).not.toHaveBeenCalled();
      expect(root(el).dataset.engine).toBe("idle");
      expect(root(el).hasAttribute("data-engine-ms")).toBe(false);
      expect($(el, ".od-preview-deferred")).not.toBeNull();
      expect($(el, ".od-engine").textContent).toContain(
        "Engine loads when you are ready to generate"
      );

      $(el, "lightning-button.od-generate").dispatchEvent(
        new CustomEvent("pointerenter")
      );
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect(root(el).dataset.engine).toBe("ready");
      expect(root(el).dataset.engineMs).toBe("42");
      expect($(el, ".od-preview-deferred")).toBeNull();
      expect($(el, ".od-preview img").getAttribute("src")).toBe(PNG);

      // Further signals reuse the same load.
      $(el, "lightning-button.od-generate").dispatchEvent(
        new CustomEvent("focusin")
      );
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["focus on the template picker", "lightning-combobox", "focusin"],
      [
        "pointer over the template picker",
        "lightning-combobox",
        "pointerenter"
      ],
      ["pointer over the preview", ".od-preview-area", "pointerenter"],
      ["Show preview", "lightning-button.od-show-preview", "click"]
    ])("starts the engine on %s", async (_, selector, type) => {
      const el = card();
      await settle();
      expect(loadEngine).not.toHaveBeenCalled();
      $(el, selector).dispatchEvent(new CustomEvent(type));
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect($(el, ".od-preview img")).not.toBeNull();
    });

    it("starts the engine when the user chooses a template", async () => {
      getTemplates.mockResolvedValue([TEMPLATE, TEMPLATE_2]);
      const el = card();
      await settle();
      expect(loadEngine).not.toHaveBeenCalled();
      $(el, "lightning-combobox.od-template-picker").dispatchEvent(
        new CustomEvent("change", { detail: { value: TEMPLATE_2.id } })
      );
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect(renderPngPages).toHaveBeenCalled();
    });

    it("still loads the engine on a click with no earlier signal", async () => {
      const el = card();
      await settle();
      // No hover or focus first, as with a programmatic click: the click itself starts the engine.
      expect(loadEngine).not.toHaveBeenCalled();
      expect($(el, ".od-preview-deferred")).not.toBeNull();
      clickGenerate(el);
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect(renderPdf).toHaveBeenCalled();
      expect(root(el).dataset.odState).toBe("done");
      expect(root(el).dataset.renderer).toBe("In_Browser");
      // The deferred preview renders only after the document is done.
      expect(renderPngPages).toHaveBeenCalledTimes(1);
      expect(renderPdf.mock.invocationCallOrder[0]).toBeLessThan(
        renderPngPages.mock.invocationCallOrder[0]
      );
    });

    it("puts the document before the preview when the click follows a hover at once", async () => {
      const el = card();
      await settle();
      $(el, "lightning-button.od-generate").dispatchEvent(
        new CustomEvent("pointerenter")
      );
      clickGenerate(el);
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect(renderPdf).toHaveBeenCalled();
      expect(root(el).dataset.odState).toBe("done");
      expect(root(el).dataset.renderer).toBe("In_Browser");
      // The preview waited until the document was done, so it did not delay the click.
      expect(renderPngPages).toHaveBeenCalledTimes(1);
      expect(renderPdf.mock.invocationCallOrder[0]).toBeLessThan(
        renderPngPages.mock.invocationCallOrder[0]
      );
    });

    it("uses an engine another component on the page already loaded", async () => {
      engineStarted.mockReturnValue(true);
      const el = card();
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect($(el, ".od-preview img")).not.toBeNull();
    });

    it("starts at once in the quick action, which is itself the intent", async () => {
      const el = mount();
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect(root(el).dataset.engine).toBe("ready");
    });
  });

  describe("file in hand before it is saved", () => {
    beforeEach(() => {
      // Earlier tests may leave one-off render results queued.
      renderPdf.mockReset();
      renderPdf.mockResolvedValue({
        bytes: new Uint8Array([37, 80, 68, 70]),
        pageCount: 2,
        ms: 55,
        diagnostics: [],
        warnings: []
      });
    });

    function deferredComplete() {
      let resolve;
      let reject;
      complete.mockReturnValue(
        new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        })
      );
      return {
        resolve: (v) => resolve(v),
        reject: (e) => reject(e)
      };
    }

    it("offers the PDF while saving, then the saved File", async () => {
      const pending = deferredComplete();
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();

      expect($(el, ".od-root").dataset.odState).toBe("saving");
      expect(step(el, "render").dataset.status).toBe("done");
      // The file is on screen before the save ends; the offer step says how long that took.
      expect(step(el, "offer").dataset.status).toBe("done");
      expect(step(el, "offer").dataset.ms).toMatch(/^\d+$/);
      expect(step(el, "save").dataset.status).toBe("running");
      expect(step(el, "save").textContent).toContain(
        "saving it to Salesforce Files"
      );
      expect(statusText(el)).toBe("Saving to Files…");
      const blob = URL.createObjectURL.mock.calls[0][0];
      expect(blob.type).toBe("application/pdf");
      expect(blob.size).toBe(4);
      expect($(el, "a.od-open-local").getAttribute("href")).toBe(
        "blob:local-file"
      );
      const download = $(el, "a.od-download-local");
      expect(download.getAttribute("href")).toBe("blob:local-file");
      expect(download.getAttribute("download")).toBe("Quote-Acme.pdf");
      expect($(el, "a.od-download")).toBeNull();
      expect($(el, "lightning-button.od-email")).toBeNull();

      pending.resolve(COMPLETE);
      await settle();
      expect($(el, ".od-root").dataset.odState).toBe("done");
      expect(statusText(el)).toBe("Saved to Files");
      expect($(el, "a.od-download-local")).toBeNull();
      expect($(el, "a.od-download").getAttribute("href")).toBe(
        "/sfc/servlet.shepherd/document/download/069000000000001AAA"
      );

      // Generating again frees the local copy.
      $(el, "lightning-button.od-again").dispatchEvent(
        new CustomEvent("click")
      );
      await settle();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:local-file");
    });

    it("keeps the local copy and the generation log when saving fails", async () => {
      const pending = deferredComplete();
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      pending.reject({ body: { message: "Storage full" } });
      await settle();

      expect($(el, ".od-root").dataset.odState).toBe("error");
      expect($(el, ".od-generate-error").textContent).toContain(
        "could not be saved to Salesforce: Storage full You can still download this copy."
      );
      expect(statusText(el)).toBe("Failed");
      expect($(el, "a.od-download-local").getAttribute("href")).toBe(
        "blob:local-file"
      );
      expect(fail).toHaveBeenCalledWith({
        generationId: PREPARED.generationId,
        error: "Storage full"
      });
    });

    it("offers a Word file for download only", async () => {
      deferredComplete();
      renderDocx.mockResolvedValue({
        bytes: new Uint8Array([80, 75, 3, 4, 20]),
        pageCount: 1,
        ms: 12,
        diagnostics: [],
        warnings: []
      });
      getTemplates.mockResolvedValue([{ ...TEMPLATE, outputFormat: "DOCX" }]);
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      expect(URL.createObjectURL.mock.calls[0][0].type).toBe(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      expect($(el, "a.od-open-local")).toBeNull();
      expect($(el, "a.od-download-local").getAttribute("download")).toBe(
        "Quote-Acme.docx"
      );
    });

    it("copies a large PDF before the upload bridge takes its buffer", async () => {
      const big = new Uint8Array(3 * 1024 * 1024 + 1);
      renderPdf.mockResolvedValue({ bytes: big, pageCount: 90, ms: 900 });
      uploadPdf.mockResolvedValue("068000000000002AAA");
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      expect(URL.createObjectURL.mock.invocationCallOrder[0]).toBeLessThan(
        uploadPdf.mock.invocationCallOrder[0]
      );
      expect(URL.createObjectURL.mock.calls[0][0].size).toBe(big.length);
      expect($(el, ".od-root").dataset.odState).toBe("done");
    });

    it("still saves where the browser cannot make a local URL", async () => {
      URL.createObjectURL = jest.fn(() => {
        throw new Error("blocked");
      });
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      expect($(el, "a.od-download-local")).toBeNull();
      expect($(el, ".od-root").dataset.odState).toBe("done");
      expect(complete).toHaveBeenCalled();
    });

    it("frees the local copy when closed, and lets the save finish", async () => {
      const pending = deferredComplete();
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      document.body.removeChild(el);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:local-file");
      // The generation is still saving: it must not be logged as cancelled.
      expect(fail).not.toHaveBeenCalled();
      pending.resolve(COMPLETE);
      await settle();
      expect(fail).not.toHaveBeenCalled();
    });
  });

  describe("last template used on this object", () => {
    const KEY = "od.generate.lastTemplate.Opportunity";
    const card = (props = {}) =>
      mount({ variant: "card", objectApiName: "Opportunity", ...props });
    const picker = (el) => $(el, "lightning-combobox.od-template-picker");

    beforeEach(() => {
      getTemplates.mockResolvedValue([TEMPLATE, TEMPLATE_2]);
      window.localStorage.clear();
    });

    afterEach(() => {
      jest.restoreAllMocks();
      window.localStorage.clear();
    });

    it("remembers the template after a successful generate and preselects it next time", async () => {
      const first = card();
      await settle();
      expect(picker(first).value).toBeFalsy();
      picker(first).dispatchEvent(
        new CustomEvent("change", { detail: { value: TEMPLATE_2.id } })
      );
      await settle();
      clickGenerate(first);
      await settle();
      expect($(first, ".od-root").dataset.odState).toBe("done");
      expect(window.localStorage.getItem(KEY)).toBe(TEMPLATE_2.id);
      document.body.removeChild(first);
      jest.clearAllMocks();

      // Second visit: selected, but no merge and no engine until a signal of intent.
      const el = card({ recordId: "006000000000002AAA" });
      await settle();
      expect(picker(el).value).toBe(TEMPLATE_2.id);
      expect(prepare).not.toHaveBeenCalled();
      expect(loadEngine).not.toHaveBeenCalled();
      expect($(el, ".od-root").dataset.engine).toBe("idle");
      expect($(el, ".od-preview-deferred")).not.toBeNull();
      expect($(el, "lightning-button.od-generate").disabled).toBe(false);

      $(el, "lightning-button.od-generate").dispatchEvent(
        new CustomEvent("pointerenter")
      );
      await settle();
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(prepare).toHaveBeenCalledWith({
        templateId: TEMPLATE_2.id,
        recordId: "006000000000002AAA"
      });
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect($(el, ".od-preview img").getAttribute("src")).toBe(PNG);
      expect(statusText(el)).toBe("Ready");
    });

    it("merges and generates on one click when the remembered template is waiting", async () => {
      window.localStorage.setItem(KEY, TEMPLATE_2.id);
      const el = card();
      await settle();
      expect(prepare).not.toHaveBeenCalled();
      clickGenerate(el);
      await settle(8);
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(complete).toHaveBeenCalledTimes(1);
      expect($(el, ".od-root").dataset.odState).toBe("done");
    });

    it("queues a click on Generate while the remembered template merges", async () => {
      window.localStorage.setItem(KEY, TEMPLATE_2.id);
      let resolvePrepare;
      prepare.mockReturnValue(
        new Promise((resolve) => {
          resolvePrepare = resolve;
        })
      );
      const el = card();
      await settle();
      const button = $(el, "lightning-button.od-generate");
      button.dispatchEvent(new CustomEvent("pointerenter"));
      await settle();
      expect(statusText(el)).toBe("Preparing…");
      expect(button.disabled).toBe(false);
      clickGenerate(el);
      await settle();
      expect(renderPdf).not.toHaveBeenCalled();

      resolvePrepare(PREPARED);
      await settle(8);
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(complete).toHaveBeenCalledTimes(1);
      expect($(el, ".od-root").dataset.odState).toBe("done");
    });

    it("does not merge the remembered template on intent on the picker", async () => {
      window.localStorage.setItem(KEY, TEMPLATE_2.id);
      const el = card();
      await settle();
      expect(statusText(el)).toBe("");
      picker(el).dispatchEvent(new CustomEvent("pointerenter"));
      picker(el).dispatchEvent(new CustomEvent("focusin"));
      await settle();
      expect(loadEngine).toHaveBeenCalledTimes(1);
      expect(prepare).not.toHaveBeenCalled();

      picker(el).dispatchEvent(
        new CustomEvent("change", { detail: { value: TEMPLATE.id } })
      );
      await settle();
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(prepare).toHaveBeenCalledWith({
        templateId: TEMPLATE.id,
        recordId: RECORD_ID
      });
      expect(fail).not.toHaveBeenCalled();
      expect(statusText(el)).toBe("Ready");
    });

    it("preselects a remembered pack as PDF and merges it on intent", async () => {
      const PACK = { id: "a05000000000001AAA", name: "Onboarding pack" };
      getTemplates.mockResolvedValue([
        { ...TEMPLATE, outputFormat: "DOCX" },
        TEMPLATE_2
      ]);
      getPacks.mockResolvedValue([PACK]);
      preparePack.mockResolvedValue({
        generationId: "a02000000000005AAA",
        fileName: "Onboarding-Acme.pdf",
        parts: [PREPARED.merge]
      });
      window.localStorage.setItem(KEY, PACK.id);
      const el = card();
      await settle();
      expect(picker(el).value).toBe(PACK.id);
      expect($(el, ".od-root").dataset.format).toBe("PDF");
      expect($(el, "lightning-radio-group.od-format")).toBeNull();
      expect($(el, "lightning-button.od-generate").label).toBe("Generate pack");
      expect(preparePack).not.toHaveBeenCalled();

      $(el, ".od-show-preview").dispatchEvent(new CustomEvent("click"));
      await settle();
      expect(preparePack).toHaveBeenCalledTimes(1);
      expect(preparePack).toHaveBeenCalledWith({
        packId: PACK.id,
        recordId: RECORD_ID
      });
      expect(prepare).not.toHaveBeenCalled();
      expect(statusText(el)).toBe("Ready");
    });

    it("falls back to the empty picker when the remembered template is no longer available", async () => {
      window.localStorage.setItem(KEY, "a00000000000009AAA");
      const el = card();
      await settle();
      expect(picker(el).value).toBeFalsy();
      expect($(el, ".od-preview-area")).toBeNull();
      expect($(el, "lightning-button.od-generate").disabled).toBe(true);
    });

    it("remembers per object", async () => {
      window.localStorage.setItem(
        "od.generate.lastTemplate.Account",
        TEMPLATE_2.id
      );
      const el = card();
      await settle();
      expect(picker(el).value).toBeFalsy();
    });

    it("does not remember a failed generation", async () => {
      complete.mockRejectedValue({ body: { message: "Too big" } });
      const el = card();
      await settle();
      picker(el).dispatchEvent(
        new CustomEvent("change", { detail: { value: TEMPLATE_2.id } })
      );
      await settle();
      clickGenerate(el);
      await settle();
      expect($(el, ".od-root").dataset.odState).toBe("error");
      expect(window.localStorage.getItem(KEY)).toBeNull();
    });

    it("lets a preset win over the remembered template", async () => {
      window.localStorage.setItem(KEY, TEMPLATE_2.id);
      const el = card({ templateId: TEMPLATE.id });
      await settle();
      expect(picker(el)).toBeNull();
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(prepare).toHaveBeenCalledWith({
        templateId: TEMPLATE.id,
        recordId: RECORD_ID
      });
    });

    it("merges the remembered template straight away in the quick action", async () => {
      window.localStorage.setItem(KEY, TEMPLATE_2.id);
      const el = mount({ objectApiName: "Opportunity" });
      await settle();
      expect(prepare).toHaveBeenCalledWith({
        templateId: TEMPLATE_2.id,
        recordId: RECORD_ID
      });
      expect($(el, ".od-preview img")).not.toBeNull();
    });

    it("works when storage throws", async () => {
      jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      const setItem = jest
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(() => {
          throw new Error("blocked");
        });
      const el = card();
      await settle();
      expect(picker(el).value).toBeFalsy();
      picker(el).dispatchEvent(
        new CustomEvent("change", { detail: { value: TEMPLATE_2.id } })
      );
      await settle();
      clickGenerate(el);
      await settle();
      expect(setItem).toHaveBeenCalledWith(KEY, TEMPLATE_2.id);
      expect($(el, ".od-root").dataset.odState).toBe("done");
      expect(statusText(el)).toBe("Saved to Files");
    });
  });

  describe("status line", () => {
    it("reads Ready before a click, with timings closed under Details", async () => {
      const el = mount();
      await settle();

      const live = $(el, ".od-status");
      expect(live.getAttribute("role")).toBe("status");
      expect(live.getAttribute("aria-live")).toBe("polite");
      expect(statusText(el)).toBe("Ready");
      const details = $(el, "details.od-details");
      expect(details.open).toBe(false);
      expect($(el, "summary").textContent.trim()).toBe("Details");
      expect(visibleText(el)).toContain("Ready");
      expect(visibleText(el)).not.toMatch(MS_PATTERN);
      expect(visibleText(el)).not.toContain("Waiting");
      // Still in the DOM for scripts/bench/bench-browser.mjs.
      expect(details.contains(step(el, "merge"))).toBe(true);
      expect(step(el, "merge").dataset.ms).toBe("20");
      expect($(el, ".od-root").dataset.engineMs).toBe("42");

      details.open = true;
      expect(visibleText(el)).toMatch(MS_PATTERN);
      expect($(el, ".od-preview-ms").textContent).toBe(
        "Preview rendered in 31 ms"
      );
      await expect(el).toBeAccessible();
    });

    it("reads Preparing while the record data merges", async () => {
      prepare.mockReturnValue(new Promise(() => {}));
      const el = mount();
      await settle();
      expect(statusText(el)).toBe("Preparing…");
    });

    it("reads Generating, then Saved to Files, without visible timings", async () => {
      let resolveRender;
      renderPdf.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRender = resolve;
        })
      );
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      expect(statusText(el)).toBe("Generating…");

      resolveRender({ bytes: new Uint8Array([37, 80]), pageCount: 1, ms: 9 });
      await settle();
      expect($(el, ".od-root").dataset.odState).toBe("done");
      expect(statusText(el)).toBe("Saved to Files");
      expect($(el, ".od-status lightning-icon").iconName).toBe(
        "utility:success"
      );
      expect(visibleText(el)).not.toMatch(MS_PATTERN);
      for (const key of ["merge", "render", "save", "total"]) {
        expect(step(el, key).dataset.ms).toMatch(/^\d+$/);
      }
    });

    it("reads Failed with the reason in an alert", async () => {
      complete.mockRejectedValue({ body: { message: "Too big" } });
      URL.createObjectURL = undefined;
      const el = mount();
      await settle();
      clickGenerate(el);
      await settle();
      expect(statusText(el)).toBe("Failed");
      expect($(el, ".od-generate-error").getAttribute("role")).toBe("alert");
      expect($(el, ".od-generate-error").textContent).toContain("Too big");
      await expect(el).toBeAccessible();
    });
  });
});
