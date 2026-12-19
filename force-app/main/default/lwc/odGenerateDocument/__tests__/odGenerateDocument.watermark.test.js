import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import start from "@salesforce/apex/ODGenerateController.start";
import fail from "@salesforce/apex/ODGenerateController.fail";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import preparePack from "@salesforce/apex/ODGenerateController.preparePack";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import generateWord from "@salesforce/apex/ODGenerateController.generateWord";
import {
  loadEngine,
  engineInfo,
  renderPdf,
  renderPngPages,
  renderDocx,
  mergePdfs,
  toBase64
} from "c/odDocify";

jest.mock("lightning/navigation", () => {
  const Navigate = Symbol("Navigate");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate]() {}
    };
  NavigationMixin.Navigate = Navigate;
  return { NavigationMixin };
});
jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  engineStarted: jest.fn(() => false),
  renderPdf: jest.fn(),
  renderDocx: jest.fn(),
  mergePdfs: jest.fn(),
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
const TEMPLATE = {
  id: "a00000000000001AAA",
  name: "Quote",
  pageSize: "A4",
  orientation: "Portrait",
  outputFormat: "PDF",
  templateType: "HTML"
};
const WORD = { ...TEMPLATE, id: "a00000000000003AAA", templateType: "Word" };
const PACK = { id: "a05000000000001AAA", name: "Pack", description: "" };
const PREPARED = {
  generationId: "a02000000000001AAA",
  merge: {
    html: "<html><body>Hi</body></html>",
    fileName: "Quote-Acme.pdf",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 15,
    warnings: []
  }
};
const COMPLETE = {
  generationId: PREPARED.generationId,
  contentVersionId: "068000000000001AAA",
  contentDocumentId: "069000000000001AAA"
};
const DRAFT_OPTS = {
  pageSize: "A4",
  orientation: "Portrait",
  marginMm: 15,
  watermark: "DRAFT"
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
const checkbox = (el) => $(el, "lightning-input.od-watermark");
async function tick(el) {
  const box = checkbox(el);
  box.checked = true;
  box.dispatchEvent(new CustomEvent("change"));
  await settle();
}
const clickGenerate = (el) =>
  $(el, "lightning-button.od-generate").dispatchEvent(new CustomEvent("click"));

describe("c-od-generate-document draft watermark", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, version: "1", loadMs: 1 });
    renderPngPages.mockResolvedValue({
      pages: ["data:image/png;base64,AA=="],
      pageCount: 1,
      ms: 1
    });
    renderPdf.mockResolvedValue({
      bytes: new Uint8Array([37, 80, 68, 70]),
      pageCount: 1,
      ms: 5
    });
    toBase64.mockReturnValue("JVBERg==");
    getTemplates.mockResolvedValue([TEMPLATE]);
    getPacks.mockResolvedValue([]);
    prepare.mockResolvedValue(PREPARED);
    start.mockResolvedValue(undefined);
    fail.mockResolvedValue(undefined);
    complete.mockResolvedValue(COMPLETE);
    generateNative.mockResolvedValue(COMPLETE);
    URL.createObjectURL = jest.fn(() => "blob:local-file");
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("is off by default and renders without a watermark", async () => {
    const el = mount({ variant: "card" });
    await settle();
    expect(checkbox(el).label).toBe("Draft watermark");
    expect(checkbox(el).checked).toBe(false);
    expect($(el, ".od-root").dataset.watermark).toBe("none");
  });

  it("redraws the preview with DRAFT and renders the PDF with it", async () => {
    const el = mount();
    await settle();
    expect(renderPngPages).toHaveBeenCalledTimes(1);
    await tick(el);
    expect(renderPngPages).toHaveBeenCalledTimes(2);
    expect(renderPngPages).toHaveBeenLastCalledWith(
      PREPARED.merge.html,
      DRAFT_OPTS,
      { maxPages: 1 }
    );
    expect($(el, ".od-root").dataset.watermark).toBe("DRAFT");

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledWith(
      PREPARED.merge.html,
      expect.objectContaining(DRAFT_OPTS)
    );
    expect(complete).toHaveBeenCalled();
  });

  it("passes it to Word output from an HTML template", async () => {
    renderDocx.mockResolvedValue({
      bytes: new Uint8Array([80, 75]),
      ms: 5
    });
    const el = mount({ defaultFormat: "DOCX" });
    await settle();
    await tick(el);
    clickGenerate(el);
    await settle();
    expect(renderDocx).toHaveBeenCalledWith(
      PREPARED.merge.html,
      expect.objectContaining(DRAFT_OPTS)
    );
  });

  it("sends it to the basic renderer when the engine is unavailable", async () => {
    loadEngine.mockRejectedValue(new Error("wasm blocked"));
    const el = mount();
    await settle();
    await tick(el);
    clickGenerate(el);
    await settle();
    expect(generateNative).toHaveBeenCalledWith({
      templateId: TEMPLATE.id,
      recordId: RECORD_ID,
      watermark: "DRAFT"
    });
  });

  it("marks every part of a pack", async () => {
    getPacks.mockResolvedValue([PACK]);
    preparePack.mockResolvedValue({
      generationId: "a02000000000005AAA",
      fileName: "Pack.pdf",
      parts: [
        { ...PREPARED.merge, html: "<p>one</p>" },
        { ...PREPARED.merge, html: "<p>two</p>" }
      ]
    });
    mergePdfs.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
    const el = mount();
    await settle();
    const picker = $(el, "lightning-combobox.od-template-picker");
    picker.dispatchEvent(
      new CustomEvent("change", { detail: { value: PACK.id } })
    );
    await settle();
    await tick(el);
    clickGenerate(el);
    await settle(6);
    expect(renderPdf).toHaveBeenCalledWith(
      "<p>one</p>",
      expect.objectContaining(DRAFT_OPTS)
    );
    expect(renderPdf).toHaveBeenCalledWith(
      "<p>two</p>",
      expect.objectContaining(DRAFT_OPTS)
    );
  });

  it("is not offered for Word templates, which are filled on the server", async () => {
    getTemplates.mockResolvedValue([WORD]);
    generateWord.mockResolvedValue(COMPLETE);
    const el = mount();
    await settle();
    expect(checkbox(el)).toBeNull();
  });

  it("is hidden once the file is generated and disabled while it runs", async () => {
    let finish;
    renderPdf.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();
    expect(checkbox(el).disabled).toBe(true);
    finish({ bytes: new Uint8Array([37, 80, 68, 70]), pageCount: 1, ms: 5 });
    await settle();
    expect(checkbox(el)).toBeNull();
  });
});
