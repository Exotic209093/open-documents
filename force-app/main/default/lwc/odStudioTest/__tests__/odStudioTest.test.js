import { createElement } from "lwc";
import OdStudioTest from "c/odStudioTest";
import testDraft from "@salesforce/apex/ODTemplateController.testDraft";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import { loadEngine, renderPdf, renderPngPages, renderDocx } from "c/odDocify";

jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  renderPdf: jest.fn(),
  renderDocx: jest.fn(),
  renderPngPages: jest.fn()
}));
jest.mock(
  "@salesforce/apex/ODTemplateController.testDraft",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.searchRecords",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock("@salesforce/user/Id", () => ({ default: "005000000000001AAA" }), {
  virtual: true
});

const KEY = "od.studioTests.005000000000001AAA.a05000000000001AAA";
const BIG = { id: "006000000000001AAA", name: "Big deal" };
const SMALL = { id: "006000000000002AAA", name: "Small deal" };
const BRANCHES = [
  {
    id: 0,
    kind: "each",
    label: "#each OpportunityLineItems",
    line: 4,
    column: 3
  }
];

function result(rows, extra = {}) {
  return {
    output: {
      html: "<html><body>x</body></html>",
      fileName: "Quote.pdf",
      warnings: [],
      plan: "{plan}"
    },
    branches: BRANCHES,
    hits: [{ id: 0, shown: rows, other: rows ? 0 : 1 }],
    health: {
      queries: 3,
      queryLimit: 100,
      rows: 4,
      rowLimit: 50000,
      heapBytes: 30000,
      heapLimit: 6000000,
      cpuMs: 90,
      cpuLimit: 10000,
      queryMs: 12,
      mergeMs: 30,
      verdict: "SYNC",
      near: [],
      notes: []
    },
    ...extra
  };
}

async function drain(times = 20) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => [...el.shadowRoot.querySelectorAll(sel)];

function mount(props = {}) {
  const el = createElement("c-od-studio-test", { is: OdStudioTest });
  Object.assign(
    el,
    {
      templateId: "a05000000000001AAA",
      rootObject: "Opportunity",
      bodyHtml: "<p>{{#each OpportunityLineItems}}x{{/each}}</p>",
      css: "",
      pageSize: "A4",
      orientation: "Portrait",
      marginMm: 20
    },
    props
  );
  document.body.appendChild(el);
  return el;
}

function typeSearch(el, text) {
  const input = $(el, ".od-search-input");
  input.value = text;
  input.dispatchEvent(new CustomEvent("input"));
}

function press(el, key) {
  $(el, ".od-search-input").dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
  );
}

describe("c-od-studio-test", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    loadEngine.mockResolvedValue(undefined);
    renderPdf.mockResolvedValue({
      bytes: new Uint8Array(2048),
      pageCount: 2,
      ms: 9,
      warnings: [],
      diagnostics: []
    });
    renderPngPages.mockResolvedValue({ pages: ["data:image/png;base64,AA"] });
    renderDocx.mockResolvedValue({ bytes: new Uint8Array(10) });
    searchRecords.mockResolvedValue([BIG, SMALL]);
    testDraft.mockImplementation(({ recordId }) =>
      Promise.resolve(result(recordId === BIG.id ? 3 : 0))
    );
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("starts empty and asks for a record", async () => {
    const el = mount();
    await drain();
    expect($(el, ".od-empty-title").textContent).toBe("Test this draft");
    expect($(el, ".od-run-all").disabled).toBe(true);
    expect($(el, ".od-coverage-empty").textContent).toBe(
      "Add a test record to check coverage."
    );
    expect($(el, ".od-search-input").getAttribute("placeholder")).toBe(
      "Opportunity name, Id or URL"
    );
  });

  it("adds a searched record with the keyboard, runs it and shows the result", async () => {
    const el = mount();
    const runs = jest.fn();
    el.addEventListener("testrun", runs);
    typeSearch(el, "deal");
    jest.advanceTimersByTime(300);
    await drain();
    expect(searchRecords).toHaveBeenCalledWith({
      objectApiName: "Opportunity",
      term: "deal"
    });
    expect($$(el, ".od-option").map((o) => o.textContent.trim())).toEqual([
      "Big deal",
      "Small deal"
    ]);
    press(el, "ArrowDown");
    await drain();
    expect(
      $(el, ".od-search-input").getAttribute("aria-activedescendant")
    ).toBe($$(el, ".od-option")[0].id);
    press(el, "Enter");
    await drain(40);
    expect(testDraft).toHaveBeenCalledWith({
      bodyHtml: "<p>{{#each OpportunityLineItems}}x{{/each}}</p>",
      css: "",
      rootObject: "Opportunity",
      recordId: BIG.id,
      plan: null
    });
    expect(renderPdf).toHaveBeenCalledWith("<html><body>x</body></html>", {
      pageSize: "A4",
      orientation: "Portrait",
      marginMm: 20
    });
    expect($$(el, ".od-chip-name").map((c) => c.textContent)).toEqual([
      "Big deal"
    ]);
    expect($(el, ".od-summary strong").textContent).toBe(
      "1 OK · 0 with warnings · 0 failed"
    );
    expect($(el, ".od-result-detail").textContent).toBe("2 pages · 2 KB");
    expect($(el, ".od-result-title").textContent).toBe("Big deal");
    expect($$(el, ".od-sheet-image")).toHaveLength(1);
    expect($(el, ".od-paths").textContent).toBe("1 of 2 paths");
    expect($(el, ".od-gap").textContent).toContain(
      "The empty list hasn’t been tested."
    );
    expect($(el, ".od-health").textContent).toContain("4 / 50,000");
    expect(runs).toHaveBeenCalled();
    expect(runs.mock.calls.at(-1)[0].detail).toEqual(
      expect.objectContaining({
        total: 1,
        ok: 1,
        failed: 0,
        bodyHtml: "<p>{{#each OpportunityLineItems}}x{{/each}}</p>",
        css: ""
      })
    );
    expect(JSON.parse(window.sessionStorage.getItem(KEY))).toEqual({
      records: [{ id: BIG.id, name: "Big deal" }]
    });
  });

  it("adds several pasted Ids and URLs at once, reusing the plan", async () => {
    const el = mount();
    searchRecords.mockImplementation(({ term }) =>
      Promise.resolve([BIG, SMALL].filter((r) => r.id === term))
    );
    typeSearch(
      el,
      `${BIG.id} https://acme.lightning.force.com/lightning/r/Opportunity/${SMALL.id}/view`
    );
    press(el, "Enter");
    await drain(80);
    expect($$(el, ".od-chip-name").map((c) => c.textContent)).toEqual([
      "Big deal",
      "Small deal"
    ]);
    expect(testDraft).toHaveBeenCalledTimes(2);
    expect(testDraft.mock.calls[1][0].plan).toBe("{plan}");
    expect($(el, ".od-paths").textContent).toBe("2 of 2 paths");
    expect($(el, ".od-gap")).toBeNull();
  });

  it("restores the set from storage and runs it on Run tests", async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ records: [BIG, SMALL] }));
    const el = mount();
    await drain();
    expect($(el, ".od-remember input").checked).toBe(true);
    expect($(el, ".od-empty-title").textContent).toBe("Run the tests");
    el.runAll();
    await drain(80);
    expect(testDraft).toHaveBeenCalledTimes(2);
    expect($$(el, ".od-result")).toHaveLength(2);
  });

  it("marks a failed record and keeps going", async () => {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ records: [BIG, SMALL] })
    );
    testDraft.mockImplementation(({ recordId }) => {
      if (recordId === BIG.id) {
        return Promise.resolve({
          error: "Record not found",
          branches: BRANCHES,
          hits: null,
          coverageNote: "Branches were not measured, because the merge failed.",
          health: result(0).health
        });
      }
      return Promise.reject({
        body: { message: "Apex CPU time limit exceeded" }
      });
    });
    const el = mount();
    const runs = jest.fn();
    el.addEventListener("testrun", runs);
    $(el, ".od-run-all").click();
    await drain(80);
    expect($(el, ".od-summary strong").textContent).toBe(
      "0 OK · 0 with warnings · 2 failed"
    );
    expect($$(el, ".od-result-detail").map((d) => d.textContent)).toEqual([
      "Merge failed: Record not found",
      "Apex CPU time limit exceeded"
    ]);
    expect($(el, ".od-failure").textContent).toContain("Merge failed");
    expect(renderPdf).not.toHaveBeenCalled();
    expect(runs.mock.calls.at(-1)[0].detail.failed).toBe(2);
  });

  it("says when the draft changed since the run", async () => {
    window.sessionStorage.setItem(KEY, JSON.stringify({ records: [BIG] }));
    const el = mount();
    el.runAll();
    await drain(40);
    expect($(el, ".od-stale")).toBeNull();
    el.bodyHtml = "<p>changed</p>";
    await drain();
    expect($(el, ".od-stale").textContent).toContain(
      "The draft changed since this run."
    );
  });

  it("removes a record and jumps to a block", async () => {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ records: [BIG, SMALL] })
    );
    const el = mount();
    el.runAll();
    await drain(80);
    const jump = jest.fn();
    el.addEventListener("jump", jump);
    $(el, ".od-branch-title").click();
    expect(jump.mock.calls[0][0].detail).toEqual({ line: 4, column: 3 });
    $(el, ".od-chip-remove").click();
    await drain();
    expect($$(el, ".od-chip-name").map((c) => c.textContent)).toEqual([
      "Small deal"
    ]);
    expect(JSON.parse(window.sessionStorage.getItem(KEY)).records).toEqual([
      { id: SMALL.id, name: "Small deal" }
    ]);
  });

  it("says when no record matches, and closes the list on Escape", async () => {
    searchRecords.mockResolvedValue([]);
    const el = mount();
    typeSearch(el, "nothing");
    jest.advanceTimersByTime(300);
    await drain();
    expect($(el, ".od-choices-none")).not.toBeNull();
    press(el, "Enter");
    await drain();
    expect($(el, ".od-search-error").textContent).toBe(
      "No Opportunity record matches “nothing”."
    );
    press(el, "Escape");
    await drain();
    expect($(el, ".od-choices")).toBeNull();
  });

  it("downloads test files with a watermark", async () => {
    window.sessionStorage.setItem(KEY, JSON.stringify({ records: [BIG] }));
    const el = mount();
    el.runAll();
    await drain(40);
    URL.createObjectURL = jest.fn(() => "blob:x");
    URL.revokeObjectURL = jest.fn();
    $(el, ".od-download-pdf").click();
    await drain();
    expect(renderPdf).toHaveBeenLastCalledWith(
      "<html><body>x</body></html>",
      expect.objectContaining({ watermark: "DRAFT / TEST" })
    );
    $(el, ".od-download-word").click();
    await drain();
    expect(renderDocx).toHaveBeenCalledWith(
      "<html><body>x</body></html>",
      expect.objectContaining({ watermark: "DRAFT / TEST" })
    );
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    // Lightning Web Security refuses a Blob of the Word MIME type.
    const types = URL.createObjectURL.mock.calls.map(([blob]) => blob.type);
    expect(types).toEqual(["application/pdf", "application/octet-stream"]);
  });
});
