import { createElement } from "lwc";
import OdRecentDocuments from "c/odRecentDocuments";
import getHistory from "@salesforce/apex/ODGenerateController.getHistory";
import { registerRefreshHandler } from "lightning/refresh";
import { refreshApex } from "@salesforce/apex";

const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
  const Navigate = Symbol("Navigate");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate](pageReference) {
        mockNavigate(pageReference);
      }
    };
  NavigationMixin.Navigate = Navigate;
  return { NavigationMixin };
});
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

const RECORD_ID = "001000000000001AAA";
const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
const ROWS = [
  {
    id: "a02000000000001AAA",
    templateName: "Quote",
    status: "Succeeded",
    createdDate: minutesAgo(5),
    contentDocumentId: "069000000000001AAA",
    fileTitle: "Quote - Acme.pdf",
    outputFormat: "PDF",
    emailedTo: "pat@example.com",
    emailedAt: minutesAgo(4)
  },
  {
    id: "a02000000000002AAA",
    templateName: "Invoice",
    status: "Failed",
    createdDate: minutesAgo(120),
    contentDocumentId: null,
    error: "Field X is not accessible"
  },
  {
    id: "a02000000000003AAA",
    templateName: "Letter",
    status: "Succeeded",
    createdDate: minutesAgo(60 * 24 * 2),
    contentDocumentId: "069000000000003AAA",
    fileTitle: "Letter.docx",
    outputFormat: "DOCX"
  },
  {
    id: "a02000000000004AAA",
    templateName: "Extra",
    status: "Succeeded",
    createdDate: minutesAgo(60 * 24 * 3),
    contentDocumentId: "069000000000004AAA",
    fileTitle: "Extra.pdf"
  }
];

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(recordId = RECORD_ID) {
  const el = createElement("c-od-recent-documents", { is: OdRecentDocuments });
  el.recordId = recordId;
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => el.shadowRoot.querySelectorAll(sel);

describe("c-od-recent-documents", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("asks for the three latest generations of the record", async () => {
    mount();
    await flush();
    expect(getHistory.getLastConfig()).toEqual({
      recordId: RECORD_ID,
      limitSize: 3
    });
  });

  it("lists at most three rows with status, file link, time and Emailed marker", async () => {
    const el = mount();
    getHistory.emit(ROWS);
    await flush();

    const rows = $$(el, "li.od-recent-row");
    expect(rows).toHaveLength(3);

    const first = rows[0];
    expect(first.dataset.status).toBe("Succeeded");
    expect(first.querySelector(".od-recent-status").iconName).toBe(
      "utility:success"
    );
    const link = first.querySelector("a.od-recent-file");
    expect(link.textContent).toBe("Quote - Acme.pdf");
    expect(link.getAttribute("href")).toBe(
      "/lightning/r/ContentDocument/069000000000001AAA/view"
    );
    expect(first.querySelector(".od-recent-when").textContent).toBe(
      "5 minutes ago"
    );
    const emailed = first.querySelector(".od-recent-emailed");
    expect(emailed.alternativeText).toBe("Emailed");
    // Addresses stay out of the card.
    expect(first.textContent).not.toContain("pat@example.com");

    const failed = rows[1];
    expect(failed.querySelector("a.od-recent-file")).toBeNull();
    expect(failed.querySelector(".od-recent-status").iconName).toBe(
      "utility:error"
    );
    expect(failed.querySelector(".od-recent-label").textContent).toBe(
      "Invoice · Failed"
    );
    expect(failed.querySelector(".od-recent-label").title).toBe(
      "Field X is not accessible"
    );
    expect(failed.querySelector(".od-recent-emailed")).toBeNull();

    expect(rows[2].querySelector(".od-recent-when").textContent).toBe(
      "2 days ago"
    );
    await expect(el).toBeAccessible();
  });

  it("opens the file preview on a plain click and keeps the link for new tabs", async () => {
    const el = mount();
    getHistory.emit(ROWS);
    await flush();
    const link = $(el, "a.od-recent-file");

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(mockNavigate).toHaveBeenCalledWith({
      type: "standard__namedPage",
      attributes: { pageName: "filePreview" },
      state: { selectedRecordId: "069000000000001AAA" }
    });

    mockNavigate.mockClear();
    // Runs after the component's handler: record what it did, then stop jsdom navigating.
    let prevented;
    link.addEventListener("click", (event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    });
    const ctrlClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true
    });
    link.dispatchEvent(ctrlClick);
    expect(prevented).toBe(false);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("View all opens the full list for the record", async () => {
    const el = mount();
    getHistory.emit(ROWS);
    await flush();
    const viewAll = $(el, "a.od-view-all");
    expect(viewAll.getAttribute("href")).toBe(
      `/lightning/cmp/c__odGenerationHistory?c__recordId=${RECORD_ID}`
    );
    viewAll.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true })
    );
    expect(mockNavigate).toHaveBeenCalledWith({
      type: "standard__component",
      attributes: { componentName: "c__odGenerationHistory" },
      state: { c__recordId: RECORD_ID }
    });
  });

  it("says so when nothing was generated yet", async () => {
    const el = mount();
    getHistory.emit([]);
    await flush();
    expect($(el, ".od-recent-empty").textContent).toContain(
      "No documents generated yet."
    );
    expect($(el, "li")).toBeNull();
    await expect(el).toBeAccessible();
  });

  it("shows a load error", async () => {
    const el = mount();
    getHistory.error({ message: "Insufficient access" });
    await flush();
    expect($(el, ".od-recent-error").textContent).toContain(
      "Insufficient access"
    );
    await expect(el).toBeAccessible();
  });

  it("refreshes through refresh() and page refresh events, sharing a reload in flight", async () => {
    let release;
    refreshApex.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const el = mount();
    getHistory.emit(ROWS);
    await flush();

    const first = el.refresh();
    const handler = registerRefreshHandler.mock.calls[0][1];
    const second = handler();
    expect(refreshApex).toHaveBeenCalledTimes(1);
    release();
    await first;
    await expect(second).resolves.toBe(true);

    refreshApex.mockImplementation(() => Promise.resolve());
    await el.refresh();
    expect(refreshApex).toHaveBeenCalledTimes(2);
  });
});
