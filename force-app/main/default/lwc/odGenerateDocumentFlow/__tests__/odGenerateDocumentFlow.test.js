import { createElement } from "lwc";
import OdGenerateDocumentFlow, {
  BUSY_MESSAGE,
  NO_RECORD_MESSAGE
} from "c/odGenerateDocumentFlow";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import fail from "@salesforce/apex/ODGenerateController.fail";
import generateNative from "@salesforce/apex/ODGenerateController.generateNative";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import {
  loadEngine,
  renderPdf,
  renderDocx,
  renderPngPages,
  engineInfo,
  toBase64
} from "c/odDocify";

jest.mock(
  "lightning/flowSupport",
  () => ({
    FlowAttributeChangeEvent: class extends CustomEvent {
      constructor(attributeName, attributeValue) {
        super("lightning__flowattributechange", {
          bubbles: true,
          composed: true,
          cancelable: true
        });
        this.attributeName = attributeName;
        this.attributeValue = attributeValue;
      }
    }
  }),
  { virtual: true }
);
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
  renderPdf: jest.fn(),
  renderDocx: jest.fn(),
  mergePdfs: jest.fn(),
  importDocx: jest.fn(),
  renderSvgPages: jest.fn(),
  renderPngPages: jest.fn(),
  engineInfo: jest.fn(),
  engineStarted: jest.fn(),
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

const RECORD_ID = "006000000000001AAA";
const QUOTE = {
  id: "a00000000000001AAA",
  name: "Opportunity Quote",
  description: "Sample quote",
  outputFormat: "PDF"
};
const PROPOSAL = {
  id: "a00000000000002AAA",
  name: "Opportunity Proposal",
  outputFormat: "PDF"
};
const PREPARED = {
  generationId: "a02000000000001AAA",
  merge: {
    html: "<!doctype html><html><body>Quote</body></html>",
    fileName: "Quote-Acme.pdf",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 15,
    warnings: [],
    queryMs: 10,
    mergeMs: 5
  }
};
const COMPLETE = {
  generationId: PREPARED.generationId,
  contentVersionId: "068000000000001AAA",
  contentDocumentId: "069000000000001AAA",
  durationMs: 90
};

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(times = 5) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await flush();
  }
}

/** Mounts the flow component and records every FlowAttributeChangeEvent. */
function mount(props = {}) {
  const el = createElement("c-od-generate-document-flow", {
    is: OdGenerateDocumentFlow
  });
  const changes = [];
  el.addEventListener("lightning__flowattributechange", (event) => {
    changes.push([event.attributeName, event.attributeValue]);
  });
  Object.assign(el, { recordId: RECORD_ID, ...props });
  document.body.appendChild(el);
  return { el, changes };
}

const inner = (el) => el.shadowRoot.querySelector("c-od-generate-document");
const $inner = (el, sel) => inner(el).shadowRoot.querySelector(sel);
const outputs = (changes) => Object.fromEntries(changes);

describe("c-od-generate-document-flow", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, version: "1.2.0", loadMs: 40 });
    renderPngPages.mockResolvedValue({ pages: [], pageCount: 1, ms: 20 });
    renderPdf.mockResolvedValue({
      bytes: new Uint8Array([37, 80, 68, 70]),
      pageCount: 1,
      ms: 12
    });
    renderDocx.mockResolvedValue({
      bytes: new Uint8Array([80, 75, 3, 4]),
      ms: 14
    });
    toBase64.mockReturnValue("JVBERg==");
    getTemplates.mockResolvedValue([QUOTE, PROPOSAL]);
    getPacks.mockResolvedValue([]);
    prepare.mockResolvedValue(PREPARED);
    complete.mockResolvedValue(COMPLETE);
    fail.mockResolvedValue(undefined);
    generateNative.mockResolvedValue(COMPLETE);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("renders the generator in the flow layout with the inputs passed through", async () => {
    const { el } = mount({
      templateName: "opportunity quote",
      format: "docx",
      autoGenerate: false
    });
    await settle();
    const generator = inner(el);
    expect(generator.variant).toBe("flow");
    expect(generator.recordId).toBe(RECORD_ID);
    expect(generator.templateName).toBe("opportunity quote");
    expect(generator.defaultFormat).toBe("docx");
    expect($inner(el, ".slds-card__header")).toBeNull();
    expect($inner(el, "lightning-button.od-close")).toBeNull();
    expect($inner(el, ".od-root").className).toContain("od-root_flow");
    await expect(el).toBeAccessible();
  });

  it("preselects the template by name, hides the picker and waits for Generate", async () => {
    const { el, changes } = mount({ templateName: "Opportunity Quote" });
    await settle();

    expect(prepare).toHaveBeenCalledWith({
      templateId: QUOTE.id,
      recordId: RECORD_ID
    });
    expect($inner(el, "lightning-combobox.od-template-picker")).toBeNull();
    expect($inner(el, ".od-preset-name").textContent).toBe("Opportunity Quote");
    expect(renderPdf).not.toHaveBeenCalled();
    expect(changes).toEqual([]);
  });

  it("auto-generates in the browser and sets every output through FlowAttributeChangeEvent", async () => {
    const { el, changes } = mount({
      templateId: QUOTE.id,
      autoGenerate: true
    });
    await settle();

    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ generationId: PREPARED.generationId })
    );
    expect(generateNative).not.toHaveBeenCalled();
    expect($inner(el, ".od-root").dataset.renderer).toBe("In_Browser");
    expect($inner(el, '[data-step="total"]').dataset.status).toBe("done");
    expect(changes.map(([name]) => name).sort()).toEqual([
      "contentDocumentId",
      "contentVersionId",
      "errorMessage",
      "generationId",
      "success"
    ]);
    expect(outputs(changes)).toEqual({
      contentDocumentId: COMPLETE.contentDocumentId,
      contentVersionId: COMPLETE.contentVersionId,
      generationId: COMPLETE.generationId,
      success: true,
      errorMessage: null
    });
    await expect(el).toBeAccessible();
  });

  it("generates a Word file when the format is preset", async () => {
    const { el, changes } = mount({
      templateId: QUOTE.id,
      format: "DOCX",
      autoGenerate: true
    });
    await settle();
    expect(renderDocx).toHaveBeenCalledTimes(1);
    expect(renderPdf).not.toHaveBeenCalled();
    expect(complete.mock.calls[0][0].fileName).toBe("Quote-Acme.docx");
    expect($inner(el, "lightning-radio-group.od-format")).toBeNull();
    expect(outputs(changes).success).toBe(true);
  });

  it("keeps the native fallback and reports its file", async () => {
    loadEngine.mockRejectedValue(new Error("wasm blocked"));
    const native = { ...COMPLETE, generationId: "a02000000000009AAA" };
    generateNative.mockResolvedValue(native);
    const { el, changes } = mount({
      templateName: "Opportunity Quote",
      autoGenerate: true
    });
    await settle();
    expect(generateNative).toHaveBeenCalledWith({
      templateId: QUOTE.id,
      recordId: RECORD_ID,
      watermark: null
    });
    expect($inner(el, ".od-root").dataset.renderer).toBe("Native");
    expect(outputs(changes)).toEqual(
      expect.objectContaining({
        success: true,
        generationId: native.generationId
      })
    );
  });

  it("reports a failure when the preset template is not available", async () => {
    const { el, changes } = mount({ templateName: "Missing Template" });
    await settle();
    expect(prepare).not.toHaveBeenCalled();
    expect($inner(el, ".od-preset-error").textContent).toContain(
      '"Missing Template" is not available'
    );
    const out = outputs(changes);
    expect(out.success).toBe(false);
    expect(out.errorMessage).toContain("Missing Template");
    expect(out.contentDocumentId).toBeNull();
    await expect(el).toBeAccessible();
  });

  it("reports a save failure with the failed generation", async () => {
    complete.mockRejectedValue({ body: { message: "Storage limit exceeded" } });
    const { changes } = mount({ templateId: QUOTE.id, autoGenerate: true });
    await settle();
    const out = outputs(changes);
    expect(out.success).toBe(false);
    expect(out.errorMessage).toContain("Storage limit exceeded");
    expect(out.generationId).toBe(PREPARED.generationId);
    expect(out.contentDocumentId).toBeNull();
  });

  it("asks for a record when the Record ID is blank", async () => {
    const { el, changes } = mount({ recordId: null });
    await settle();
    expect(inner(el)).toBeNull();
    expect(el.shadowRoot.querySelector(".od-no-record").textContent).toContain(
      "No record"
    );
    expect(outputs(changes)).toEqual(
      expect.objectContaining({
        success: false,
        errorMessage: NO_RECORD_MESSAGE
      })
    );
    expect(getTemplates).not.toHaveBeenCalled();
    await expect(el).toBeAccessible();
  });

  it("blocks Next while the document is being generated", async () => {
    let finishSave;
    complete.mockReturnValue(
      new Promise((resolve) => {
        finishSave = resolve;
      })
    );
    const { el } = mount({ templateId: QUOTE.id, autoGenerate: true });
    await settle();
    expect(el.validate()).toEqual({
      isValid: false,
      errorMessage: BUSY_MESSAGE
    });

    finishSave(COMPLETE);
    await settle();
    expect(el.validate()).toEqual({ isValid: true });
  });
});
