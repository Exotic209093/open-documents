import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import start from "@salesforce/apex/ODGenerateController.start";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import generateInBackground from "@salesforce/apex/ODGenerateController.generateInBackground";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import { loadEngine, renderPngPages } from "c/odDocify";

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
  "@salesforce/apex/ODGenerateController.generateWord",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.generateInBackground",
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
const HTML = {
  id: "a00000000000001AAA",
  name: "Statement",
  pageSize: "A4",
  orientation: "Portrait",
  outputFormat: "PDF",
  templateType: "HTML"
};
const LARGE = {
  generationId: null,
  background: true,
  message: "This document is large. It will be generated in the background."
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
  Object.assign(el, { recordId: RECORD_ID, variant: "card", ...props });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const step = (el, key) => $(el, `[data-step="${key}"]`);
const root = (el) => $(el, "[data-od-state]");
const generateButton = (el) => $(el, "lightning-button.od-generate");

async function prepared(el) {
  await settle();
  if (!prepare.mock.calls.length) {
    generateButton(el).dispatchEvent(new CustomEvent("pointerenter"));
    await settle();
  }
  expect(prepare).toHaveBeenCalledWith({
    templateId: HTML.id,
    recordId: RECORD_ID
  });
}

describe("c-od-generate-document with a record too large for a click", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    renderPngPages.mockResolvedValue({ pages: [], pageCount: 0 });
    getTemplates.mockResolvedValue([HTML]);
    getPacks.mockResolvedValue([]);
    prepare.mockResolvedValue(LARGE);
    URL.createObjectURL = jest.fn(() => "blob:local-file");
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("offers background generation and shows the queued message", async () => {
    generateInBackground.mockResolvedValue({
      generationId: "a02000000000009AAA",
      status: "Queued",
      message:
        "Queued: this record's data is too large for one transaction here, so the document will be generated in the background."
    });
    const el = mount();
    await prepared(el);

    expect(generateButton(el).label).toBe("Generate in background");
    expect(el.shadowRoot.textContent).toContain("This document is large.");
    expect(renderPngPages).not.toHaveBeenCalled();
    expect(step(el, "merge").dataset.status).toBe("done");

    generateButton(el).dispatchEvent(new CustomEvent("click"));
    await settle();

    expect(generateInBackground).toHaveBeenCalledWith({
      templateId: HTML.id,
      recordId: RECORD_ID,
      watermark: null,
      format: "PDF"
    });
    expect(start).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(generateNative).not.toHaveBeenCalled();
    expect(root(el).dataset.odState).toBe("queued");
    expect($(el, ".od-queued").textContent).toContain(
      "will be generated in the background"
    );
    expect(generateButton(el)).toBeNull();
  });

  it("sends the Draft watermark with a document generated in the background", async () => {
    generateInBackground.mockResolvedValue({
      generationId: "a02000000000009AAA",
      status: "Queued",
      message: "Queued."
    });
    const el = mount();
    await prepared(el);
    const box = $(el, "lightning-input.od-watermark");
    box.checked = true;
    box.dispatchEvent(new CustomEvent("change"));
    await settle();
    // Nothing to redraw: a document this large has no preview.
    expect(renderPngPages).not.toHaveBeenCalled();

    generateButton(el).dispatchEvent(new CustomEvent("click"));
    await settle();

    expect(generateInBackground).toHaveBeenCalledWith({
      templateId: HTML.id,
      recordId: RECORD_ID,
      watermark: "DRAFT",
      format: "PDF"
    });
  });

  it("sends the format chosen on the card with a document generated in the background", async () => {
    generateInBackground.mockResolvedValue({
      generationId: "a02000000000009AAA",
      status: "Queued",
      message: "Queued."
    });
    const el = mount();
    await prepared(el);
    $(el, ".od-format").dispatchEvent(
      new CustomEvent("change", { detail: { value: "DOCX" } })
    );
    await settle();

    generateButton(el).dispatchEvent(new CustomEvent("click"));
    await settle();

    expect(generateInBackground).toHaveBeenCalledWith({
      templateId: HTML.id,
      recordId: RECORD_ID,
      watermark: null,
      format: "DOCX"
    });
  });

  it("reports the format the server saved, not the one asked for", async () => {
    // Word output from an HTML template with the native renderer is saved as a PDF.
    generateInBackground.mockResolvedValue({
      generationId: "a02000000000009AAA",
      contentVersionId: "068000000000009AAA",
      contentDocumentId: "069000000000009AAA",
      durationMs: 900,
      status: "Succeeded",
      message: "Generated Statement.pdf.",
      fileName: "Statement.pdf"
    });
    const el = mount();
    await prepared(el);
    $(el, ".od-format").dispatchEvent(
      new CustomEvent("change", { detail: { value: "DOCX" } })
    );
    await settle();
    const generated = jest.fn();
    el.addEventListener("generated", generated);

    generateButton(el).dispatchEvent(new CustomEvent("click"));
    await settle();

    expect(root(el).dataset.odState).toBe("done");
    expect(generated.mock.calls[0][0].detail.format).toBe("PDF");
  });

  it("shows the file when the server could generate it at once", async () => {
    generateInBackground.mockResolvedValue({
      generationId: "a02000000000009AAA",
      contentVersionId: "068000000000009AAA",
      contentDocumentId: "069000000000009AAA",
      durationMs: 900,
      status: "Succeeded",
      message: "Generated Statement.pdf."
    });
    const el = mount();
    await prepared(el);
    generateButton(el).dispatchEvent(new CustomEvent("click"));
    await settle();

    expect(root(el).dataset.odState).toBe("done");
    expect(root(el).dataset.savePath).toBe("native");
    expect(root(el).dataset.contentVersion).toBe("068000000000009AAA");
    expect($(el, ".od-queued")).toBeNull();
  });

  it("reports a failure from the server", async () => {
    generateInBackground.mockRejectedValue({
      body: { message: "You don't have permission to use template." }
    });
    const el = mount();
    await prepared(el);
    generateButton(el).dispatchEvent(new CustomEvent("click"));
    await settle();

    expect(root(el).dataset.odState).toBe("error");
    expect(el.shadowRoot.textContent).toContain("could not be generated");
  });
});
