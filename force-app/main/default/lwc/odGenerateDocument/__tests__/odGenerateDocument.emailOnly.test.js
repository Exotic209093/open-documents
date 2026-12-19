import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import start from "@salesforce/apex/ODGenerateController.start";
import fail from "@salesforce/apex/ODGenerateController.fail";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import getEmailDefaults from "@salesforce/apex/ODGenerateController.getEmailDefaults";
import sendEmailOnly from "@salesforce/apex/ODGenerateController.sendEmailOnly";
import { loadEngine, renderPdf, renderPngPages } from "c/odDocify";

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
jest.mock(
  "@salesforce/apex/ODGenerateController.sendEmailOnly",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const RECORD_ID = "001000000000001AAA";
const REMINDER = {
  id: "a00000000000007AAA",
  name: "Payment reminder",
  pageSize: "A4",
  orientation: "Portrait",
  outputFormat: "EMAIL",
  templateType: "HTML"
};
const PREPARED = {
  generationId: "a02000000000007AAA",
  merge: {
    html: "<!doctype html><html><body><p>Your invoice is due.</p></body></html>",
    fileName: "Payment reminder.pdf",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 15,
    warnings: [],
    queryMs: 10,
    mergeMs: 5
  }
};
const PNG = "data:image/png;base64,iVBORw0KGgo=";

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
const root = (el) => $(el, "[data-od-state]");
const generateButton = (el) => $(el, "lightning-button.od-generate");
const composer = (el) => $(el, "c-od-email-composer.od-email-only");

async function openComposer(el) {
  await settle();
  generateButton(el).dispatchEvent(new CustomEvent("click"));
  await settle();
}

describe("c-od-generate-document with an email-only template", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    renderPngPages.mockResolvedValue({
      pages: [PNG],
      pageCount: 1,
      ms: 20,
      diagnostics: [],
      warnings: []
    });
    getTemplates.mockResolvedValue([REMINDER]);
    getPacks.mockResolvedValue([]);
    prepare.mockResolvedValue(PREPARED);
    fail.mockResolvedValue(undefined);
    start.mockResolvedValue(undefined);
    getEmailDefaults.mockResolvedValue({
      to: [{ label: "Ada Lovelace", address: "ada@example.com" }],
      subject: "Your invoice is due",
      body: ""
    });
    sendEmailOnly.mockResolvedValue("Generated the email Payment reminder.");
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("offers Write email instead of a format choice, and keeps the preview", async () => {
    const el = mount();
    await settle();
    generateButton(el).dispatchEvent(new CustomEvent("pointerenter"));
    await settle();

    expect($(el, "lightning-radio-group.od-format")).toBeNull();
    expect($(el, "lightning-input.od-watermark")).toBeNull();
    expect(root(el).dataset.format).toBe("EMAIL");
    expect(generateButton(el).label).toBe("Write email");
    expect(generateButton(el).iconName).toBe("utility:email");
    expect($(el, ".od-timeline")).toBeNull();
    expect(el.shadowRoot.querySelectorAll("img.od-page")).toHaveLength(1);
  });

  it("opens the email-only composer on the prepared generation without rendering a file", async () => {
    const el = mount();
    await openComposer(el);

    const c = composer(el);
    expect(c).not.toBeNull();
    expect(c.emailOnly).toBe(true);
    expect(c.generationId).toBe(PREPARED.generationId);
    expect(generateButton(el)).toBeNull();
    expect(root(el).dataset.email).toBe("open");
    expect(renderPdf).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    // The preview stays next to the composer.
    expect(el.shadowRoot.querySelectorAll("img.od-page")).toHaveLength(1);
  });

  it("shows the sent email as the result and tells the page", async () => {
    const el = mount();
    const generated = jest.fn();
    const refresh = jest.fn();
    el.addEventListener("generated", generated);
    el.addEventListener("lightning__refresh", refresh);
    await openComposer(el);

    composer(el).dispatchEvent(
      new CustomEvent("sent", {
        detail: {
          to: ["ada@example.com"],
          cc: [],
          subject: "Your invoice is due",
          message: "Generated the email Payment reminder."
        }
      })
    );
    await settle();

    expect(composer(el)).toBeNull();
    expect(root(el).dataset.odState).toBe("done");
    expect(root(el).dataset.email).toBe("sent");
    expect($(el, ".od-status-text").textContent).toBe("Email sent");
    expect($(el, ".od-file-name").textContent).toContain("Your invoice is due");
    expect($(el, ".od-file-meta").textContent).toBe(
      "Email only · no file saved"
    );
    expect($(el, ".od-email-sent").textContent).toContain(
      "Emailed to ada@example.com"
    );
    // No file actions: there is no file.
    expect($(el, "lightning-button.od-preview-file")).toBeNull();
    expect($(el, "lightning-button.od-again").label).toBe(
      "Write another email"
    );
    expect(generated).toHaveBeenCalledTimes(1);
    expect(generated.mock.calls[0][0].detail).toEqual({
      generationId: PREPARED.generationId,
      contentDocumentId: null,
      contentVersionId: null,
      renderer: null,
      format: "EMAIL"
    });
    expect(refresh).toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  it("returns to Write email on Cancel and keeps the generation", async () => {
    const el = mount();
    await openComposer(el);

    composer(el).dispatchEvent(new CustomEvent("cancel"));
    await settle();

    expect(composer(el)).toBeNull();
    expect(generateButton(el).label).toBe("Write email");
    expect(fail).not.toHaveBeenCalled();

    generateButton(el).dispatchEvent(new CustomEvent("click"));
    await settle();
    expect(composer(el).generationId).toBe(PREPARED.generationId);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("makes a file instead when the flow presets a format", async () => {
    const el = mount({ defaultFormat: "PDF" });
    await settle();
    expect(generateButton(el).label).toBe("Generate PDF");
    expect(root(el).dataset.format).toBe("PDF");
  });
});
