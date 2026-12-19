import { createElement } from "lwc";
import OdGenerationHistory from "c/odGenerationHistory";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";
import { registerRefreshHandler } from "lightning/refresh";
import { refreshApex } from "@salesforce/apex";
import { CurrentPageReference } from "lightning/navigation";

jest.mock(
  "@salesforce/apex/ODGenerateController.getHistory",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);
jest.mock(
  "@salesforce/apex",
  () => ({ refreshApex: jest.fn(() => Promise.resolve()) }),
  { virtual: true }
);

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
    templateName: "Quote",
    renderer: "Native",
    status: "Failed",
    durationMs: 1900,
    createdDate: "2026-12-12T11:00:00.000Z",
    createdByName: "Ada Admin",
    contentDocumentId: null,
    error: "Too big"
  }
];

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount() {
  const el = createElement("c-od-generation-history", {
    is: OdGenerationHistory
  });
  el.recordId = "001000000000001AAA";
  document.body.appendChild(el);
  return el;
}

describe("c-od-generation-history", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("asks for the record's history and shows a spinner until it arrives", async () => {
    const el = mount();
    await flush();
    expect(getHistory.getLastConfig()).toEqual({
      recordId: "001000000000001AAA",
      limitSize: 50
    });
    expect(el.shadowRoot.querySelector("lightning-spinner")).not.toBeNull();
    await expect(el).toBeAccessible();
  });

  it("lists the record named in the URL when opened as a page (View all)", async () => {
    const el = createElement("c-od-generation-history", {
      is: OdGenerationHistory
    });
    document.body.appendChild(el);
    CurrentPageReference.emit({
      type: "standard__component",
      attributes: { componentName: "c__odGenerationHistory" },
      state: { c__recordId: "006000000000002AAA" }
    });
    await flush();
    expect(getHistory.getLastConfig()).toEqual({
      recordId: "006000000000002AAA",
      limitSize: 50
    });
  });

  it("shows the rows with renderer labels, durations and file links", async () => {
    const el = mount();
    getHistory.emit(ROWS);
    await flush();

    const table = el.shadowRoot.querySelector("lightning-datatable");
    expect(table.data).toHaveLength(2);
    const [first, second] = table.data;
    expect(first.rendererLabel).toBe("In-browser");
    expect(first.durationLabel).toBe("412 ms");
    expect(first.fileUrl).toBe(
      "/lightning/r/ContentDocument/069000000000001AAA/view"
    );
    expect(first.fileLabel).toBe("Quote - Acme.pdf");
    expect(first.emailedDate).toBe("2026-12-12T10:05:00.000Z");
    expect(first.emailedIcon).toBe("utility:email");
    expect(first.statusIcon).toBe("utility:success");
    expect(second.rendererLabel).toBe("Basic (server)");
    expect(second.durationLabel).toBe("1.9 s");
    expect(second.fileUrl).toBeNull();
    expect(second.emailedDate).toBeNull();
    expect(second.emailedIcon).toBeNull();
    const fields = table.columns.map((c) => c.fieldName);
    expect(fields).toEqual(
      expect.arrayContaining([
        "templateName",
        "fileUrl",
        "rendererLabel",
        "status",
        "emailedDate",
        "durationLabel",
        "createdByName",
        "createdDate"
      ])
    );
    expect(el.shadowRoot.querySelector("lightning-card").title).toBe(
      "Generated documents (2)"
    );
    await expect(el).toBeAccessible();
  });

  it("labels a file link 'Open file' when its title is unavailable", async () => {
    const el = mount();
    getHistory.emit([{ ...ROWS[0], fileTitle: null }]);
    await flush();
    const [row] = el.shadowRoot.querySelector("lightning-datatable").data;
    expect(row.fileLabel).toBe("Open file");
  });

  it("shows an empty state", async () => {
    const el = mount();
    getHistory.emit([]);
    await flush();
    expect(el.shadowRoot.querySelector(".od-empty")).not.toBeNull();
    expect(el.shadowRoot.querySelector("lightning-datatable")).toBeNull();
    await expect(el).toBeAccessible();
  });

  it("shows a readable error", async () => {
    const el = mount();
    getHistory.error({ message: "Insufficient access" });
    await flush();
    expect(el.shadowRoot.querySelector(".od-error").textContent).toContain(
      "Insufficient access"
    );
    await expect(el).toBeAccessible();
  });

  it("refreshes from the button and from page refresh events", async () => {
    const el = mount();
    getHistory.emit(ROWS);
    await flush();
    el.shadowRoot
      .querySelector("lightning-button-icon.od-refresh")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(refreshApex).toHaveBeenCalledTimes(1);

    const handler = registerRefreshHandler.mock.calls[0][1];
    await expect(handler()).resolves.toBe(true);
    expect(refreshApex).toHaveBeenCalledTimes(2);
  });

  describe("small screens", () => {
    afterEach(() => {
      delete global.ResizeObserver;
    });

    it("stacks in a narrow column on desktop", async () => {
      let callback;
      global.ResizeObserver = class {
        constructor(cb) {
          callback = cb;
        }
        observe() {}
        disconnect() {}
      };
      const el = createElement("c-od-generation-history", {
        is: OdGenerationHistory
      });
      el.recordId = "001000000000001AAA";
      document.body.appendChild(el);
      getHistory.emit(ROWS);
      await Promise.resolve();
      expect(el.shadowRoot.querySelector("lightning-datatable")).not.toBeNull();
      callback([{ contentRect: { width: 320 } }]);
      await Promise.resolve();
      expect(el.shadowRoot.querySelector("lightning-datatable")).toBeNull();
      expect(el.shadowRoot.querySelector(".od-stacked")).not.toBeNull();
      callback([{ contentRect: { width: 900 } }]);
      await Promise.resolve();
      expect(el.shadowRoot.querySelector("lightning-datatable")).not.toBeNull();
    });
  });
});
