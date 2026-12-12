import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import completeUploaded from "@salesforce/apex/ODGenerateController.completeUploaded";
import fail from "@salesforce/apex/ODGenerateController.fail";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import {
  loadEngine,
  renderPdf,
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
jest.mock(
  "c/odDocify",
  () => ({
    loadEngine: jest.fn(),
    renderPdf: jest.fn(),
    renderSvgPages: jest.fn(),
    renderPngPages: jest.fn(),
    engineInfo: jest.fn(),
    uploadPdf: jest.fn(),
    toBase64: jest.fn()
  }),
  { virtual: true }
);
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
  "@salesforce/apex/ODGenerateController.generateNative",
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
    generateNative.mockResolvedValue({
      ...COMPLETE,
      generationId: "a02000000000009AAA"
    });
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
      { pageSize: "A4", orientation: "Portrait", marginMm: 15 },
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
  });

  it("generates in the browser, saves base64 and reports timings", async () => {
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();

    expect(renderPdf).toHaveBeenCalledWith(PREPARED.merge.html, {
      pageSize: "A4",
      orientation: "Portrait",
      marginMm: 15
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
    ["merge", "render", "save", "total"].forEach((key) => {
      expect(step(el, key).dataset.status).toBe("done");
      expect(step(el, key).dataset.ms).toMatch(/^\d+$/);
    });
    expect(step(el, "render").dataset.ms).toBe("55");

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
    expect($(el, ".od-root").dataset.odState).toBe("done");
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
      recordId: RECORD_ID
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

  it("shows an empty state that links to Template Studio", async () => {
    getTemplates.mockResolvedValue([]);
    const el = mount();
    await settle();

    expect($(el, ".od-empty")).not.toBeNull();
    expect($(el, "lightning-button.od-generate").disabled).toBe(true);
    $(el, "lightning-button.od-open-studio").dispatchEvent(
      new CustomEvent("click")
    );
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" }
    });
  });

  it("shows a readable error when templates cannot load", async () => {
    getTemplates.mockRejectedValue({ body: { message: "No access" } });
    const el = mount();
    await settle();
    expect($(el, ".od-templates-error").textContent).toContain("No access");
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
  });

  it("shows a spinner with the engine load time while the engine is slow", async () => {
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
    expect(wait.textContent).toMatch(/Loading render engine… 1\.\d s/);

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
    const handler = jest.fn();
    el.addEventListener("closeactionscreen", handler);
    $(el, "lightning-button.od-close").dispatchEvent(new CustomEvent("click"));
    expect(handler).toHaveBeenCalled();
  });

  it("uses the card layout on record pages, without a close button", async () => {
    const el = mount({ variant: "card" });
    await settle();
    expect($(el, ".od-root").classList.contains("slds-card")).toBe(true);
    expect($(el, "lightning-button.od-close")).toBeNull();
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

  it("cancels an unused prepared generation when closed", async () => {
    const el = mount();
    await settle();
    document.body.removeChild(el);
    expect(fail).toHaveBeenCalledWith({
      generationId: PREPARED.generationId,
      error: "Cancelled: Closed before generating."
    });
  });
});
