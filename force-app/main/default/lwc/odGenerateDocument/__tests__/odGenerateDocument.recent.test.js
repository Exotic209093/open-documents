import { createElement } from "lwc";
import OdGenerateDocument from "c/odGenerateDocument";
import getTemplates from "@salesforce/apex/ODGenerateController.getTemplates";
import prepare from "@salesforce/apex/ODGenerateController.prepare";
import complete from "@salesforce/apex/ODGenerateController.complete";
import start from "@salesforce/apex/ODGenerateController.start";
import fail from "@salesforce/apex/ODGenerateController.fail";
import getPacks from "@salesforce/apex/ODGenerateController.getPacks";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";
import { refreshApex } from "@salesforce/apex";
import {
  loadEngine,
  engineInfo,
  renderPdf,
  renderPngPages,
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
  "@salesforce/apex",
  () => ({ refreshApex: jest.fn(() => Promise.resolve()) }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.getHistory",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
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
const NEW_ROW = {
  id: PREPARED.generationId,
  templateName: "Quote",
  status: "Succeeded",
  createdDate: new Date().toISOString(),
  contentDocumentId: "069000000000001AAA",
  fileTitle: "Quote-Acme.pdf",
  outputFormat: "PDF"
};
const OLD_ROW = {
  ...NEW_ROW,
  id: "a02000000000000AAA",
  createdDate: "2026-12-01T10:00:00.000Z",
  contentDocumentId: "069000000000000AAA",
  fileTitle: "Older quote.pdf"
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
const recent = (el) => $(el, "c-od-recent-documents");
const recentFiles = (el) =>
  Array.from(recent(el).shadowRoot.querySelectorAll("a.od-recent-file")).map(
    (a) => a.textContent
  );

describe("c-od-generate-document recent documents", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, version: "1", loadMs: 1 });
    renderPngPages.mockResolvedValue({ pages: [], pageCount: 1, ms: 1 });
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
    complete.mockResolvedValue({
      generationId: PREPARED.generationId,
      contentVersionId: "068000000000001AAA",
      contentDocumentId: "069000000000001AAA"
    });
    URL.createObjectURL = jest.fn(() => "blob:local-file");
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("lists the record's latest documents under Generate on the record page card", async () => {
    const el = mount({ variant: "card" });
    await settle();
    expect(recent(el)).not.toBeNull();
    expect(recent(el).recordId).toBe(RECORD_ID);
    // Below the footer that holds Generate.
    const footer = $(el, ".od-footer");
    expect(
      footer.compareDocumentPosition(recent(el)) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("is hidden in the quick action and in screen flows", async () => {
    const action = mount();
    const flow = mount({ variant: "flow" });
    await settle();
    expect(recent(action)).toBeNull();
    expect(recent(flow)).toBeNull();
  });

  it("puts the new file at the top of the list after a run, without a page reload", async () => {
    const el = mount({ variant: "card" });
    await settle();
    getHistory.emit([OLD_ROW]);
    await settle(1);
    expect(recentFiles(el)).toEqual(["Older quote.pdf"]);

    $(el, "lightning-button.od-generate").dispatchEvent(
      new CustomEvent("click")
    );
    await settle();
    expect(complete).toHaveBeenCalled();
    expect(refreshApex).toHaveBeenCalledTimes(1);

    // The refreshed wire delivers the new row first.
    getHistory.emit([NEW_ROW, OLD_ROW]);
    await settle(1);
    expect(recentFiles(el)).toEqual(["Quote-Acme.pdf", "Older quote.pdf"]);
  });

  it("hides the list while the email composer is open and refreshes after sending", async () => {
    const el = mount({ variant: "card" });
    await settle();
    getHistory.emit([OLD_ROW]);
    $(el, "lightning-button.od-generate").dispatchEvent(
      new CustomEvent("click")
    );
    await settle();
    refreshApex.mockClear();

    $(el, "lightning-button.od-email").dispatchEvent(new CustomEvent("click"));
    await settle(1);
    expect($(el, ".od-recent-wrap").classList).toContain("slds-hide");

    $(el, "c-od-email-composer").dispatchEvent(
      new CustomEvent("sent", { detail: { to: ["a@b.co"] } })
    );
    await settle(1);
    expect($(el, ".od-recent-wrap").classList).not.toContain("slds-hide");
    expect(refreshApex).toHaveBeenCalledTimes(1);
  });
});
