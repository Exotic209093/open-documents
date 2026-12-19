// The file rendered ahead of the click (renderAhead): reuse on the click, discard when the
// template, format or record changes, and no render without a signal of intent.
import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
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
  renderPngPages,
  engineInfo,
  toBase64
} from "c/odDocify";

jest.mock("lightning/navigation", () => {
  const Navigate = Symbol("Navigate");
  const GenerateUrl = Symbol("GenerateUrl");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate]() {}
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
const RECORD_2 = "001000000000002AAA";
const TEMPLATE = {
  id: "a00000000000001AAA",
  name: "Quote",
  preferredRenderer: "Auto",
  pageSize: "A4",
  orientation: "Portrait"
};
const TEMPLATE_2 = { ...TEMPLATE, id: "a00000000000002AAA", name: "Invoice" };
const OPTIONS = {
  pageSize: "A4",
  orientation: "Portrait",
  marginMm: 15,
  watermark: ""
};
const COMPLETE = {
  generationId: "a02000000000001AAA",
  contentVersionId: "068000000000001AAA",
  contentDocumentId: "069000000000001AAA"
};

/** A prepared merge whose HTML and generation Id name the template and record it is for. */
function preparedFor({ templateId, recordId }) {
  const invoice = templateId === TEMPLATE_2.id;
  const second = recordId === RECORD_2;
  return {
    generationId: `a0200000000000${invoice ? 2 : 1}${second ? "B" : "A"}AA`,
    merge: {
      html: `<html><body>${invoice ? "Invoice" : "Quote"} ${recordId}</body></html>`,
      fileName: `${invoice ? "Invoice" : "Quote"}.pdf`,
      pageSize: "A4",
      orientation: "Portrait",
      marginMm: 15,
      warnings: [],
      queryMs: 12,
      mergeMs: 8
    }
  };
}
const QUOTE = preparedFor({ templateId: TEMPLATE.id, recordId: RECORD_ID });
const INVOICE = preparedFor({ templateId: TEMPLATE_2.id, recordId: RECORD_ID });
const QUOTE_2 = preparedFor({ templateId: TEMPLATE.id, recordId: RECORD_2 });

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(times = 5) {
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
const root = (el) => $(el, ".od-root");
const step = (el, key) => $(el, `[data-step="${key}"]`);
const clickGenerate = (el) =>
  $(el, "lightning-button.od-generate").dispatchEvent(new CustomEvent("click"));
const choose = (el, templateId) =>
  $(el, "lightning-combobox.od-template-picker").dispatchEvent(
    new CustomEvent("change", { detail: { value: templateId } })
  );

describe("c-od-generate-document: file rendered ahead of the click", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, version: "1.2.0", loadMs: 42 });
    engineStarted.mockReturnValue(false);
    renderPngPages.mockResolvedValue({
      pages: ["data:image/png;base64,iVBORw0KGgo="],
      pageCount: 1,
      ms: 31,
      diagnostics: [],
      warnings: []
    });
    renderPdf.mockResolvedValue({
      bytes: new Uint8Array([37, 80, 68, 70]),
      pageCount: 2,
      ms: 55,
      diagnostics: [],
      warnings: ["Image /logo.png could not be loaded"]
    });
    renderDocx.mockResolvedValue({ bytes: new Uint8Array([80, 75]), ms: 40 });
    toBase64.mockImplementation((bytes) => `b64:${bytes.length}`);
    getTemplates.mockResolvedValue([TEMPLATE]);
    getPacks.mockResolvedValue([]);
    prepare.mockImplementation((args) => Promise.resolve(preparedFor(args)));
    complete.mockResolvedValue(COMPLETE);
    fail.mockResolvedValue(undefined);
    start.mockResolvedValue(undefined);
    URL.createObjectURL = jest.fn(() => "blob:local-file");
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.resetAllMocks();
  });

  it("renders the file once the preview is drawn and uses it on the click", async () => {
    const el = mount();
    await settle();

    // Opening the quick action is intent: the preview is drawn, then the PDF is rendered.
    expect(renderPngPages).toHaveBeenCalledTimes(1);
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(renderPdf).toHaveBeenCalledWith(
      QUOTE.merge.html,
      expect.objectContaining(OPTIONS)
    );
    expect(renderPngPages.mock.invocationCallOrder[0]).toBeLessThan(
      renderPdf.mock.invocationCallOrder[0]
    );
    // Nothing is started, saved or offered before the click.
    expect(start).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(root(el).dataset.odState).toBe("idle");
    expect(root(el).hasAttribute("data-rendered-ahead")).toBe(false);

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith({ generationId: QUOTE.generationId });
    expect(complete).toHaveBeenCalledWith({
      generationId: QUOTE.generationId,
      fileName: "Quote.pdf",
      base64Pdf: "b64:4",
      renderMs: 55,
      pageCount: 2
    });
    expect(root(el).dataset.odState).toBe("done");
    expect(root(el).dataset.renderer).toBe("In_Browser");
    expect(root(el).dataset.renderedAhead).toBe("true");
    expect(step(el, "render").dataset.ms).toBe("55");
    expect(step(el, "render").textContent).toContain("ready before the click");
    // The kept render's warning is still reported.
    expect(el.shadowRoot.textContent).toContain("1 warning");
  });

  it("renders nothing on a record page until the user shows intent", async () => {
    const el = mount({ variant: "card" });
    await settle();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(loadEngine).not.toHaveBeenCalled();
    expect(renderPngPages).not.toHaveBeenCalled();
    expect(renderPdf).not.toHaveBeenCalled();

    $(el, "lightning-button.od-generate").dispatchEvent(
      new CustomEvent("pointerenter")
    );
    await settle();
    expect(renderPngPages).toHaveBeenCalledTimes(1);
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(root(el).dataset.renderedAhead).toBe("true");
  });

  it("does not render ahead when no preview could be drawn", async () => {
    renderPngPages.mockRejectedValue(new Error("no canvas"));
    const el = mount();
    await settle();
    expect(renderPdf).not.toHaveBeenCalled();

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(root(el).dataset.odState).toBe("done");
    expect(root(el).hasAttribute("data-rendered-ahead")).toBe(false);
    expect(step(el, "render").textContent).not.toContain("before the click");
  });

  it("discards the kept file when another template is chosen", async () => {
    getTemplates.mockResolvedValue([TEMPLATE, TEMPLATE_2]);
    renderPdf.mockImplementation((html) =>
      Promise.resolve({
        bytes: new Uint8Array(html.includes("Invoice") ? 7 : 4),
        pageCount: 1,
        ms: 20
      })
    );
    const el = mount();
    await settle();
    choose(el, TEMPLATE.id);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(renderPdf).toHaveBeenLastCalledWith(
      QUOTE.merge.html,
      expect.objectContaining(OPTIONS)
    );

    choose(el, TEMPLATE_2.id);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(renderPdf).toHaveBeenLastCalledWith(
      INVOICE.merge.html,
      expect.objectContaining(OPTIONS)
    );

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({
        generationId: INVOICE.generationId,
        fileName: "Invoice.pdf",
        base64Pdf: "b64:7"
      })
    );
  });

  it("discards the kept file when the format changes", async () => {
    const el = mount();
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(renderDocx).not.toHaveBeenCalled();

    $(el, "lightning-radio-group.od-format").dispatchEvent(
      new CustomEvent("change", { detail: { value: "DOCX" } })
    );
    await settle();
    expect(renderDocx).toHaveBeenCalledTimes(1);
    expect(renderDocx).toHaveBeenCalledWith(
      QUOTE.merge.html,
      expect.objectContaining(OPTIONS)
    );

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(renderDocx).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith({
      generationId: QUOTE.generationId,
      fileName: "Quote.docx",
      base64Pdf: "b64:2",
      renderMs: 40,
      pageCount: null
    });
    expect(root(el).dataset.format).toBe("DOCX");
    expect(root(el).dataset.renderedAhead).toBe("true");
  });

  it("discards the kept file when the Draft watermark is ticked", async () => {
    const el = mount();
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);

    const box = $(el, "lightning-input.od-watermark");
    box.checked = true;
    box.dispatchEvent(new CustomEvent("change"));
    await settle();
    // The preview is redrawn with the mark, then the file is rendered again with it.
    expect(renderPngPages).toHaveBeenCalledTimes(2);
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(renderPdf).toHaveBeenLastCalledWith(
      QUOTE.merge.html,
      expect.objectContaining({ ...OPTIONS, watermark: "DRAFT" })
    );

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(root(el).dataset.renderedAhead).toBe("true");
  });

  it("discards the merge and the kept file when the record changes", async () => {
    const el = mount();
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);

    el.recordId = RECORD_2;
    await settle();
    expect(fail).toHaveBeenCalledWith({
      generationId: QUOTE.generationId,
      error: "Cancelled: The record changed."
    });
    expect(prepare).toHaveBeenLastCalledWith({
      templateId: TEMPLATE.id,
      recordId: RECORD_2
    });
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(renderPdf).toHaveBeenLastCalledWith(
      QUOTE_2.merge.html,
      expect.objectContaining(OPTIONS)
    );

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ generationId: QUOTE_2.generationId })
    );
  });

  it("waits for a render that is still running instead of rendering twice", async () => {
    let finishRender;
    renderPdf.mockReturnValue(
      new Promise((resolve) => {
        finishRender = resolve;
      })
    );
    const el = mount();
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(root(el).dataset.odState).toBe("running");
    expect(complete).not.toHaveBeenCalled();

    finishRender({ bytes: new Uint8Array([37, 80]), pageCount: 1, ms: 300 });
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ base64Pdf: "b64:2", renderMs: 300 })
    );
    expect(root(el).dataset.odState).toBe("done");
  });

  it("renders again on the click when the render ahead failed", async () => {
    renderPdf.mockRejectedValueOnce(new Error("out of memory"));
    const el = mount();
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    // A failed render ahead is silent: nothing was asked for yet.
    expect(root(el).dataset.odState).toBe("idle");
    expect(fail).not.toHaveBeenCalled();

    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(generateNative).not.toHaveBeenCalled();
    expect(root(el).dataset.odState).toBe("done");
    expect(root(el).hasAttribute("data-rendered-ahead")).toBe(false);
  });

  it("keeps nothing after a generation: Generate again renders for the new merge", async () => {
    const el = mount();
    await settle();
    clickGenerate(el);
    await settle();
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);

    $(el, "lightning-button.od-again").dispatchEvent(new CustomEvent("click"));
    await settle();
    // A fresh merge, rendered ahead again; still nothing saved until the next click.
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(renderPdf).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(root(el).hasAttribute("data-rendered-ahead")).toBe(false);
  });

  it("leaves a pack to render on the click", async () => {
    const PACK = { id: "a05000000000001AAA", name: "Onboarding pack" };
    getTemplates.mockResolvedValue([]);
    getPacks.mockResolvedValue([PACK]);
    preparePack.mockResolvedValue({
      generationId: "a02000000000005AAA",
      fileName: "Onboarding.pdf",
      parts: [QUOTE.merge, INVOICE.merge]
    });
    mount({ templateId: PACK.id });
    await settle();
    expect(preparePack).toHaveBeenCalledTimes(1);
    expect(renderPngPages).toHaveBeenCalledTimes(1);
    expect(renderPdf).not.toHaveBeenCalled();
  });
});
