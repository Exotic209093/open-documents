import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import start from "@salesforce/apex/ODGenerateController.start";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import generateWord from "@salesforce/apex/ODGenerateController.generateWord";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import { loadEngine, renderDocx, renderPngPages } from "c/odDocify";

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
const WORD = {
  id: "a00000000000003AAA",
  name: "Contract",
  description: "Word contract",
  preferredRenderer: "Auto",
  pageSize: "A4",
  orientation: "Portrait",
  outputFormat: "PDF",
  templateType: "Word"
};
const HTML = {
  id: "a00000000000001AAA",
  name: "Quote",
  pageSize: "A4",
  orientation: "Portrait",
  outputFormat: "PDF",
  templateType: "HTML"
};
const WORD_RESULT = {
  generationId: "a02000000000005AAA",
  contentVersionId: "068000000000005AAA",
  contentDocumentId: "069000000000005AAA",
  durationMs: 420,
  fileName: "Contract Acme.docx"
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
  // The record page card: the quick action starts the engine on open, before templates load.
  Object.assign(el, { recordId: RECORD_ID, variant: "card", ...props });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const step = (el, key) => $(el, `[data-step="${key}"]`);
const root = (el) => $(el, "[data-od-state]");
const clickGenerate = (el) =>
  $(el, "lightning-button.od-generate").dispatchEvent(new CustomEvent("click"));

describe("c-od-generate-document with a Word template", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    getTemplates.mockResolvedValue([WORD]);
    getPacks.mockResolvedValue([]);
    generateWord.mockResolvedValue(WORD_RESULT);
    URL.createObjectURL = jest.fn(() => "blob:local-file");
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("fills the Word file on the server without the engine", async () => {
    const el = mount();
    await settle();

    // Nothing is merged in the browser before Generate, and no format choice is offered.
    expect(prepare).not.toHaveBeenCalled();
    expect($(el, "lightning-radio-group")).toBeNull();
    expect(root(el).dataset.format).toBe("DOCX");
    expect($(el, "lightning-button.od-generate").label).toBe(
      "Generate Word file"
    );

    clickGenerate(el);
    await settle();

    expect(generateWord).toHaveBeenCalledWith({
      templateId: WORD.id,
      recordId: RECORD_ID
    });
    expect(loadEngine).not.toHaveBeenCalled();
    expect(renderDocx).not.toHaveBeenCalled();
    expect(renderPngPages).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(generateNative).not.toHaveBeenCalled();

    expect(root(el).dataset.odState).toBe("done");
    expect(root(el).dataset.renderer).toBe("Native");
    expect(root(el).dataset.savePath).toBe("native");
    expect(root(el).dataset.contentVersion).toBe(WORD_RESULT.contentVersionId);
    expect(step(el, "merge").dataset.status).toBe("done");
    expect(step(el, "save").dataset.status).toBe("done");
    expect(step(el, "total").dataset.status).toBe("done");
    expect(step(el, "render")).toBeNull();
    expect(step(el, "engine")).toBeNull();
    expect($(el, ".od-file-name").textContent).toContain("Contract Acme.docx");
  });

  it("does not start the engine on intent or when the Word template is chosen", async () => {
    getTemplates.mockResolvedValue([HTML, WORD]);
    const el = mount();
    await settle();
    const picker = $(el, "lightning-combobox");
    // Pointer over the picker with no template chosen yet may start the engine for an HTML template.
    picker.dispatchEvent(
      new CustomEvent("change", { detail: { value: WORD.id } })
    );
    await settle();
    $(el, "lightning-button.od-generate").dispatchEvent(
      new CustomEvent("pointerenter")
    );
    clickGenerate(el);
    await settle();

    expect(loadEngine).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(generateWord).toHaveBeenCalledTimes(1);
  });

  it("shows the server's message when the Word file can't be made", async () => {
    generateWord.mockRejectedValue({
      body: {
        message: 'Template "Contract" has no Word file that you can read.'
      }
    });
    const failed = jest.fn();
    const el = mount();
    el.addEventListener("failed", failed);
    await settle();
    clickGenerate(el);
    await settle();

    expect(root(el).dataset.odState).toBe("error");
    expect(step(el, "merge").dataset.status).toBe("error");
    expect(el.shadowRoot.textContent).toContain("has no Word file");
    expect(failed).toHaveBeenCalled();
    expect(loadEngine).not.toHaveBeenCalled();
  });
});
