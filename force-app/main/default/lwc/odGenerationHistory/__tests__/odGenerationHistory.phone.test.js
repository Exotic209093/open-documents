import { createElement } from "lwc";
import OdGenerationHistory from "c/odGenerationHistory";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";

jest.mock(
  "@salesforce/apex/ODGenerateController.getHistory",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);
jest.mock("@salesforce/client/formFactor", () => ({ default: "Small" }), {
  virtual: true
});

const ROWS = [
  {
    id: "a02000000000001AAA",
    name: "GEN-0001",
    templateName: "Quote",
    renderer: "In_Browser",
    status: "Succeeded",
    durationMs: 412,
    createdDate: "2026-12-12T10:00:00.000Z",
    createdByName: "Ada Admin",
    contentDocumentId: "069000000000001AAA",
    fileTitle: "Quote - Acme.pdf",
    emailedTo: "pat@example.com",
    emailedAt: "2026-12-12T10:05:00.000Z",
    error: null
  },
  {
    id: "a02000000000002AAA",
    name: "GEN-0002",
    templateName: "Invoice",
    renderer: "Native",
    status: "Failed",
    durationMs: null,
    createdDate: "2026-12-12T11:00:00.000Z",
    createdByName: "Ada Admin",
    contentDocumentId: null,
    error: "Field X is not accessible"
  }
];

describe("c-od-generation-history on phones", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("shows a stacked list instead of the table", async () => {
    const el = createElement("c-od-generation-history", {
      is: OdGenerationHistory
    });
    el.recordId = "001000000000001AAA";
    document.body.appendChild(el);
    getHistory.emit(ROWS);
    await Promise.resolve();

    expect(el.shadowRoot.querySelector("lightning-datatable")).toBeNull();
    const items = el.shadowRoot.querySelectorAll(".od-stacked li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("Quote");
    expect(items[0].textContent).toContain("In-browser · 412 ms · Ada Admin");
    expect(items[0].querySelector("a.od-file-link").getAttribute("href")).toBe(
      "/lightning/r/ContentDocument/069000000000001AAA/view"
    );
    expect(items[0].querySelector("a.od-file-link").textContent).toBe(
      "Quote - Acme.pdf"
    );
    const emailed = items[0].querySelector(".od-emailed");
    expect(emailed.textContent).toContain("Emailed");
    expect(emailed.textContent).not.toContain("pat@example.com");
    expect(emailed.querySelector("lightning-formatted-date-time").value).toBe(
      "2026-12-12T10:05:00.000Z"
    );
    expect(items[1].querySelector("a.od-file-link")).toBeNull();
    expect(items[1].querySelector(".od-emailed")).toBeNull();
    expect(items[1].querySelector("lightning-icon").variant).toBe("error");
    expect(items[1].textContent).toContain("Field X is not accessible");
    await expect(el).toBeAccessible();
  });
});
