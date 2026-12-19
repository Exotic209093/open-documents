import { createElement } from "lwc";
import OdStudioPreview, { rememberedRecordKey } from "c/odStudioPreview";
import previewDraft from "@salesforce/apex/ODTemplateController.previewDraft";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import { loadEngine, renderPngPages, renderPdf, engineInfo } from "c/odDocify";

jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  renderPdf: jest.fn(),
  renderSvgPages: jest.fn(),
  renderPngPages: jest.fn(),
  engineInfo: jest.fn(),
  uploadPdf: jest.fn(),
  toBase64: jest.fn()
}));
jest.mock(
  "@salesforce/apex/ODTemplateController.previewDraft",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.searchRecords",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const MERGE = {
  html: "<html><body>Hi</body></html>",
  fileName: "Quote.pdf",
  pageSize: "A4",
  orientation: "Portrait",
  marginMm: 20,
  warnings: ["Field Secret__c is not accessible"],
  queryMs: 14,
  mergeMs: 6
};
const RECORDS = [
  { id: "006000000000001AAA", name: "Big deal" },
  { id: "006000000000002AAA", name: "Small deal" }
];

/** A previewDraft that takes `ms` of (fake) time before it returns. */
function previewTaking(ms) {
  return async () => {
    jest.advanceTimersByTime(ms);
    return MERGE;
  };
}

/** A promise with its resolve function, for an Apex call that is still in flight. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function drain(times = 10) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

function picker(el) {
  return el.shadowRoot.querySelector('[role="combobox"]');
}

function press(el, key) {
  picker(el).dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
  );
}

function type(el, text) {
  const input = picker(el);
  input.value = text;
  input.dispatchEvent(new CustomEvent("input"));
}

function options(el) {
  return [...el.shadowRoot.querySelectorAll('[role="option"]')];
}

function mount(props = {}) {
  const el = createElement("c-od-studio-preview", { is: OdStudioPreview });
  Object.assign(
    el,
    {
      rootObject: "Opportunity",
      bodyHtml: "<p>{{Name}}</p>",
      css: "",
      pageSize: "Letter",
      orientation: "Landscape",
      marginMm: 12
    },
    props
  );
  document.body.appendChild(el);
  return el;
}

describe("c-od-studio-preview", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    window.localStorage.clear();
    searchRecords.mockResolvedValue(RECORDS);
    previewDraft.mockResolvedValue(MERGE);
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, loadMs: 380 });
    renderPngPages.mockResolvedValue({
      pages: ["data:image/png;base64,AAA", "data:image/png;base64,BBB"],
      pageCount: 2,
      ms: 61,
      diagnostics: ["unsupported: float"],
      warnings: ["Image /x.png could not be loaded"]
    });
    renderPdf.mockResolvedValue({
      bytes: new Uint8Array(2048),
      pageCount: 2,
      ms: 9
    });
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("picks the first record and renders every page with timings", async () => {
    const el = mount();
    await drain();

    expect(searchRecords).toHaveBeenCalledWith({
      objectApiName: "Opportunity",
      term: ""
    });
    expect(previewDraft).toHaveBeenCalledWith({
      bodyHtml: "<p>{{Name}}</p>",
      css: "",
      rootObject: "Opportunity",
      recordId: RECORDS[0].id,
      plan: null
    });
    expect(renderPngPages).toHaveBeenCalledWith(
      MERGE.html,
      { pageSize: "Letter", orientation: "Landscape", marginMm: 12 },
      { maxPages: 2 }
    );
    await drain();
    const imgs = el.shadowRoot.querySelectorAll("img.od-page");
    expect(imgs).toHaveLength(2);
    expect(el.shadowRoot.querySelector(".od-page-summary").textContent).toBe(
      "2 pages"
    );
    const timing = (key) =>
      el.shadowRoot.querySelector(`[data-timing="${key}"]`).textContent;
    expect(timing("query")).toContain("14 ms");
    expect(timing("merge")).toContain("6 ms");
    expect(timing("render")).toContain("61 ms");
    const warnings = el.shadowRoot.querySelector(".od-preview-warnings");
    expect(warnings.textContent).toContain("3 warnings");
    expect(warnings.textContent).toContain("Secret__c");
    expect(warnings.textContent).toContain("CSS: unsupported: float");
  });

  describe("draws the first two pages, then the rest", () => {
    const png = (n) => `data:image/png;base64,P${n}`;
    const first = {
      pages: [png(1), png(2)],
      pageCount: 5,
      ms: 40,
      diagnostics: [],
      warnings: []
    };
    const rest = { ...first, pages: [png(3), png(4), png(5)], ms: 90 };
    const panel = (el) => el.shadowRoot.querySelector(".od-preview-panel");
    const labels = (el) =>
      Array.from(el.shadowRoot.querySelectorAll("img.od-page")).map(
        (img) => img.alt
      );

    afterEach(() => {
      delete window.requestIdleCallback;
      delete window.cancelIdleCallback;
    });

    it("shows two pages as ready, then draws the rest when idle", async () => {
      renderPngPages.mockResolvedValueOnce(first).mockResolvedValueOnce(rest);
      const el = mount();
      await drain(20);

      expect(renderPngPages).toHaveBeenCalledTimes(1);
      expect(panel(el).dataset.status).toBe("ready");
      expect(panel(el).dataset.pagesDrawn).toBe("2");
      expect(el.shadowRoot.querySelector(".od-page-summary").textContent).toBe(
        "5 pages (first 2 shown)"
      );

      jest.runOnlyPendingTimers();
      await drain(20);
      expect(renderPngPages).toHaveBeenCalledTimes(2);
      expect(renderPngPages.mock.calls[1]).toEqual([
        MERGE.html,
        { pageSize: "Letter", orientation: "Landscape", marginMm: 12 },
        { maxPages: 30, startPage: 2 }
      ]);
      expect(panel(el).dataset.status).toBe("ready");
      expect(panel(el).dataset.pagesDrawn).toBe("5");
      expect(labels(el)).toEqual([
        "Page 1",
        "Page 2",
        "Page 3",
        "Page 4",
        "Page 5"
      ]);
      expect(el.shadowRoot.querySelector(".od-page-summary").textContent).toBe(
        "5 pages"
      );
      // The shown draw time is the first step's.
      expect(
        el.shadowRoot.querySelector('[data-timing="render"]').textContent
      ).toContain("40 ms");
    });

    it("waits for an idle moment, or draws at once when the author scrolls", async () => {
      window.requestIdleCallback = jest.fn(() => 7);
      window.cancelIdleCallback = jest.fn();
      renderPngPages.mockResolvedValueOnce(first).mockResolvedValueOnce(rest);
      const el = mount();
      await drain(20);
      expect(window.requestIdleCallback).toHaveBeenCalledWith(
        expect.any(Function),
        { timeout: 1000 }
      );
      jest.runOnlyPendingTimers();
      await drain();
      expect(renderPngPages).toHaveBeenCalledTimes(1);

      el.shadowRoot
        .querySelector(".od-pages")
        .dispatchEvent(new CustomEvent("scroll"));
      await drain(20);
      expect(window.cancelIdleCallback).toHaveBeenCalledWith(7);
      expect(renderPngPages).toHaveBeenCalledTimes(2);
      expect(panel(el).dataset.pagesDrawn).toBe("5");

      // The idle callback firing late does not draw them again.
      window.requestIdleCallback.mock.calls[0][0]();
      await drain();
      expect(renderPngPages).toHaveBeenCalledTimes(2);
    });

    it("drops the second step when a newer edit starts before it", async () => {
      renderPngPages.mockResolvedValue(first);
      const el = mount();
      await drain(20);
      expect(renderPngPages).toHaveBeenCalledTimes(1);

      // The first preview was fast (call plus first pages), so the edit waits 150 ms; the
      // remaining pages, due at the next idle moment, must not be drawn in that wait.
      el.bodyHtml = "<p>edited</p>";
      jest.advanceTimersByTime(149);
      await drain();
      expect(renderPngPages).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(1);
      await drain(20);
      // The new preview's first step, never the old one's second.
      expect(renderPngPages).toHaveBeenCalledTimes(2);
      expect(renderPngPages.mock.calls[1][2]).toEqual({ maxPages: 2 });
    });

    it("drops second-step pages that finish after a newer preview started", async () => {
      let finishRest;
      renderPngPages
        .mockResolvedValueOnce(first)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishRest = resolve;
            })
        )
        .mockResolvedValue(first);
      const el = mount();
      await drain(20);
      jest.runOnlyPendingTimers();
      await drain();
      expect(renderPngPages).toHaveBeenCalledTimes(2);

      el.refresh();
      await drain(20);
      expect(renderPngPages).toHaveBeenCalledTimes(3);
      finishRest(rest);
      await drain(20);
      expect(panel(el).dataset.pagesDrawn).toBe("2");
      expect(labels(el)).toEqual(["Page 1", "Page 2"]);
    });

    it("does not draw again when every page fits in the first step", async () => {
      const el = mount();
      await drain(20);
      jest.runOnlyPendingTimers();
      await drain();
      expect(renderPngPages).toHaveBeenCalledTimes(1);
      expect(panel(el).dataset.pagesDrawn).toBe("2");
    });
  });

  it("debounces edits by 600 ms after a preview that took 400 ms or more", async () => {
    previewDraft.mockImplementation(previewTaking(400));
    const el = mount();
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);
    previewDraft.mockClear();

    el.bodyHtml = "<p>1</p>";
    jest.advanceTimersByTime(300);
    el.bodyHtml = "<p>12</p>";
    jest.advanceTimersByTime(300);
    el.css = "p { color: red }";
    jest.advanceTimersByTime(599);
    expect(previewDraft).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);
    expect(previewDraft.mock.calls[0][0].bodyHtml).toBe("<p>12</p>");
    expect(previewDraft.mock.calls[0][0].css).toBe("p { color: red }");
  });

  it("sends back the query plan of the last merge until the object changes", async () => {
    previewDraft.mockResolvedValue({
      ...MERGE,
      plan: '{"objectName":"Opportunity"}'
    });
    const el = mount();
    await drain();
    expect(previewDraft.mock.calls[0][0].plan).toBeNull();

    el.bodyHtml = "<p>{{Name}}!</p>";
    el.refresh();
    await drain();
    expect(previewDraft.mock.calls[1][0].plan).toBe(
      '{"objectName":"Opportunity"}'
    );

    el.rootObject = "Account";
    await drain();
    const first = previewDraft.mock.calls
      .map(([args]) => args)
      .find((args) => args.rootObject === "Account");
    expect(first.plan).toBeNull();
  });

  it("debounces edits by 150 ms after a preview that took under 400 ms", async () => {
    previewDraft.mockImplementation(previewTaking(250));
    const el = mount();
    await drain(20);
    expect(
      el.shadowRoot.querySelector(".od-preview-panel").dataset.status
    ).toBe("ready");
    previewDraft.mockClear();

    el.bodyHtml = "<p>1</p>";
    jest.advanceTimersByTime(100);
    el.bodyHtml = "<p>12</p>";
    jest.advanceTimersByTime(149);
    expect(previewDraft).not.toHaveBeenCalled();
    previewDraft.mockImplementation(previewTaking(700));
    jest.advanceTimersByTime(1);
    await drain(20);
    expect(previewDraft).toHaveBeenCalledTimes(1);
    expect(previewDraft.mock.calls[0][0].bodyHtml).toBe("<p>12</p>");

    // That preview took 700 ms, so the next edit waits 600 ms again.
    previewDraft.mockClear();
    el.bodyHtml = "<p>123</p>";
    jest.advanceTimersByTime(150);
    await drain();
    expect(previewDraft).not.toHaveBeenCalled();
    jest.advanceTimersByTime(450);
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);
  });

  it("waits 600 ms for edits made before the first preview finishes", async () => {
    const first = deferred();
    previewDraft.mockReturnValueOnce(first.promise);
    const el = mount();
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);

    el.bodyHtml = "<p>1</p>";
    jest.advanceTimersByTime(150);
    first.resolve(MERGE);
    await drain(20);
    expect(previewDraft).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(450);
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(2);
    expect(previewDraft.mock.calls[1][0].bodyHtml).toBe("<p>1</p>");
  });

  it("keeps one previewDraft call in flight and then runs the latest edit", async () => {
    const el = mount();
    await drain(20);
    previewDraft.mockClear();
    renderPngPages.mockClear();

    const second = deferred();
    const third = deferred();
    previewDraft
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    el.bodyHtml = "<p>a</p>";
    jest.advanceTimersByTime(150);
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);

    el.bodyHtml = "<p>ab</p>";
    jest.advanceTimersByTime(150);
    el.css = "p { color: red }";
    jest.advanceTimersByTime(150);
    el.refresh();
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);

    // The stale response is dropped and the latest edit goes out once.
    second.resolve({ ...MERGE, html: "<p>stale</p>" });
    await drain(20);
    expect(previewDraft).toHaveBeenCalledTimes(2);
    expect(previewDraft.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        bodyHtml: "<p>ab</p>",
        css: "p { color: red }"
      })
    );
    expect(renderPngPages).not.toHaveBeenCalled();
    expect(
      el.shadowRoot.querySelector(".od-preview-panel").dataset.status
    ).toBe("merging");

    third.resolve(MERGE);
    await drain(20);
    expect(previewDraft).toHaveBeenCalledTimes(2);
    expect(renderPngPages).toHaveBeenCalledTimes(1);
    expect(renderPngPages.mock.calls[0][0]).toBe(MERGE.html);
    expect(
      el.shadowRoot.querySelector(".od-preview-panel").dataset.status
    ).toBe("ready");
  });

  it("exposes the first page of a current preview and says when it is shown", async () => {
    const rendered = jest.fn();
    const el = mount();
    el.addEventListener("rendered", rendered);
    expect(el.firstPage()).toBeNull();
    await drain(20);
    expect(rendered).toHaveBeenCalledTimes(1);
    expect(el.firstPage()).toBe("data:image/png;base64,AAA");

    // An edit makes the shown page out of date until its preview has run.
    el.bodyHtml = "<p>changed</p>";
    expect(el.firstPage()).toBeNull();
    jest.advanceTimersByTime(600);
    await drain(20);
    expect(rendered).toHaveBeenCalledTimes(2);
    expect(el.firstPage()).toBe("data:image/png;base64,AAA");
  });

  it("says which preview follows the author picking a record", async () => {
    const rendered = jest.fn();
    const el = mount();
    el.addEventListener("rendered", rendered);
    await drain(20);
    // The record picked automatically is not the author's pick.
    expect(rendered.mock.calls[0][0].detail).toEqual({
      picked: false,
      pageCount: 2
    });

    press(el, "ArrowDown");
    await drain();
    options(el)[1].dispatchEvent(new CustomEvent("click"));
    await drain(20);
    expect(rendered).toHaveBeenCalledTimes(2);
    expect(rendered.mock.calls[1][0].detail).toMatchObject({ picked: true });

    // Later previews of the same record are not.
    el.bodyHtml = "<p>changed</p>";
    jest.advanceTimersByTime(600);
    await drain(20);
    expect(rendered).toHaveBeenCalledTimes(3);
    expect(rendered.mock.calls[2][0].detail).toMatchObject({ picked: false });
  });

  it("has no first page after a failed render", async () => {
    const rendered = jest.fn();
    renderPngPages.mockRejectedValue(new Error("boom"));
    const el = mount();
    el.addEventListener("rendered", rendered);
    await drain(20);
    expect(el.firstPage()).toBeNull();
    expect(rendered).not.toHaveBeenCalled();
  });

  it("refreshes immediately on request", async () => {
    const el = mount();
    await drain();
    previewDraft.mockClear();
    el.bodyHtml = "<p>now</p>";
    el.refresh();
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(600);
    await drain();
    expect(previewDraft).toHaveBeenCalledTimes(1);
  });

  it("zooms pages between 50 and 150 percent", async () => {
    const el = mount();
    await drain(20);
    el.shadowRoot
      .querySelector("lightning-slider")
      .dispatchEvent(new CustomEvent("change", { detail: { value: 150 } }));
    await drain();
    expect(el.shadowRoot.querySelector("img.od-page").style.width).toBe("150%");
    const slider = el.shadowRoot.querySelector("lightning-slider");
    expect(slider.min).toBe("50");
    expect(slider.max).toBe("150");
  });

  it("chooses the record with one searchable picker, by keyboard alone", async () => {
    const el = mount();
    await drain();
    expect(el.shadowRoot.querySelectorAll('[role="combobox"]')).toHaveLength(1);
    expect(el.shadowRoot.querySelector("lightning-combobox")).toBeNull();
    const label = el.shadowRoot.querySelector("label");
    expect(label.textContent).toBe("Preview record");
    expect(picker(el).value).toBe("Big deal");
    expect(picker(el).getAttribute("aria-expanded")).toBe("false");

    searchRecords.mockClear();
    searchRecords.mockResolvedValue([RECORDS[1]]);
    type(el, "Small");
    jest.advanceTimersByTime(299);
    expect(searchRecords).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await drain();
    expect(searchRecords).toHaveBeenCalledWith({
      objectApiName: "Opportunity",
      term: "Small"
    });
    expect(picker(el).getAttribute("aria-expanded")).toBe("true");
    expect(options(el).map((o) => o.textContent.trim())).toEqual([
      "Small deal"
    ]);

    press(el, "ArrowDown");
    await drain();
    expect(picker(el).getAttribute("aria-activedescendant")).toBe(
      options(el)[0].getAttribute("id")
    );
    expect(options(el)[0].classList).toContain("slds-has-focus");

    previewDraft.mockClear();
    press(el, "Enter");
    await drain();
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[1].id);
    expect(picker(el).value).toBe("Small deal");
    expect(picker(el).getAttribute("aria-expanded")).toBe("false");
    expect(
      window.localStorage.getItem(rememberedRecordKey("Opportunity"))
    ).toBe(RECORDS[1].id);
  });

  it("lists the empty search when opened and selects an option by click", async () => {
    const el = mount();
    await drain();
    press(el, "ArrowDown");
    await drain();
    const opts = options(el);
    expect(opts).toHaveLength(2);
    expect(opts[0].getAttribute("aria-selected")).toBe("true");
    expect(
      el.shadowRoot.querySelector('[aria-live="polite"]').textContent
    ).toBe("2 records found");
    press(el, "ArrowDown");
    await drain();
    expect(options(el)[1].classList).toContain("slds-has-focus");

    previewDraft.mockClear();
    opts[1].dispatchEvent(new CustomEvent("click"));
    await drain();
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[1].id);
    expect(picker(el).value).toBe("Small deal");
  });

  it("ignores Enter until the results for the typed text arrive", async () => {
    const el = mount();
    await drain();
    press(el, "ArrowDown");
    await drain();
    previewDraft.mockClear();
    searchRecords.mockResolvedValue([RECORDS[1]]);

    type(el, "Small");
    await drain();
    press(el, "Enter");
    await drain();
    expect(previewDraft).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(rememberedRecordKey("Opportunity"))
    ).toBeNull();
    expect(picker(el).value).toBe("Small");

    jest.advanceTimersByTime(300);
    await drain();
    press(el, "Enter");
    await drain();
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[1].id);
  });

  it("hides the no-records message once a search with no matches is closed", async () => {
    const el = mount();
    await drain();
    searchRecords.mockResolvedValue([]);
    type(el, "Nothing");
    jest.advanceTimersByTime(300);
    await drain();
    expect(el.shadowRoot.querySelector(".od-no-records")).not.toBeNull();
    press(el, "Escape");
    await drain();
    expect(picker(el).value).toBe("Big deal");
    expect(el.shadowRoot.querySelector(".od-no-records")).toBeNull();
  });

  it("keeps a record found by search ticked in the full list", async () => {
    const found = { id: "006000000000007AAA", name: "Found deal" };
    const el = mount();
    await drain();
    searchRecords.mockResolvedValue([found]);
    type(el, "Found");
    jest.advanceTimersByTime(300);
    await drain();
    press(el, "Enter");
    await drain();
    expect(picker(el).value).toBe("Found deal");

    searchRecords.mockResolvedValue(RECORDS);
    press(el, "ArrowDown");
    await drain();
    const opts = options(el);
    expect(opts.map((o) => o.textContent.trim())).toEqual([
      "Found deal",
      "Big deal",
      "Small deal"
    ]);
    expect(opts[0].getAttribute("aria-selected")).toBe("true");
  });

  it("restores the chosen name when the search is cancelled", async () => {
    const el = mount();
    await drain();
    type(el, "Sm");
    await drain();
    expect(picker(el).value).toBe("Sm");
    previewDraft.mockClear();
    press(el, "Escape");
    await drain();
    expect(picker(el).value).toBe("Big deal");
    jest.advanceTimersByTime(300);
    await drain();
    expect(previewDraft).not.toHaveBeenCalled();
  });

  it("selects the remembered record for the object", async () => {
    window.localStorage.setItem(
      rememberedRecordKey("Opportunity"),
      RECORDS[1].id
    );
    const el = mount();
    await drain();
    expect(searchRecords).toHaveBeenCalledTimes(1);
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[1].id);
    expect(picker(el).value).toBe("Small deal");
  });

  it("finds the remembered record by Id when the list lacks it", async () => {
    const old = { id: "006000000000009AAA", name: "Old deal" };
    window.localStorage.setItem(rememberedRecordKey("Opportunity"), old.id);
    searchRecords.mockImplementation(({ term }) =>
      Promise.resolve(term === old.id ? [old] : RECORDS)
    );
    const el = mount();
    await drain();
    expect(searchRecords).toHaveBeenCalledWith({
      objectApiName: "Opportunity",
      term: old.id
    });
    expect(previewDraft.mock.calls[0][0].recordId).toBe(old.id);
    expect(picker(el).value).toBe("Old deal");
  });

  it("falls back to the first result when the remembered record is gone", async () => {
    const gone = "006000000000008AAA";
    window.localStorage.setItem(rememberedRecordKey("Opportunity"), gone);
    searchRecords.mockImplementation(({ term }) =>
      Promise.resolve(term === gone ? [] : RECORDS)
    );
    mount();
    await drain();
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[0].id);
  });

  it("falls back to the first result when storage is unavailable", async () => {
    const getItem = jest
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const setItem = jest
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const el = mount();
    await drain();
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[0].id);
    press(el, "ArrowDown");
    await drain();
    options(el)[1].dispatchEvent(new CustomEvent("click"));
    await drain();
    expect(picker(el).value).toBe("Small deal");
    getItem.mockRestore();
    setItem.mockRestore();
  });

  it("keeps the preview record when another template of the object opens", async () => {
    const first = mount();
    await drain();
    press(first, "ArrowDown");
    await drain();
    options(first)[1].dispatchEvent(new CustomEvent("click"));
    await drain();
    document.body.removeChild(first);

    previewDraft.mockClear();
    const second = mount({ bodyHtml: "<p>Other template</p>" });
    await drain();
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[1].id);
    expect(picker(second).value).toBe("Small deal");
  });

  it("downloads a test PDF", async () => {
    global.URL.createObjectURL = jest.fn(() => "blob:test");
    global.URL.revokeObjectURL = jest.fn();
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const el = mount();
    await drain(20);
    el.shadowRoot
      .querySelector(".od-download-test")
      .dispatchEvent(new CustomEvent("click"));
    await drain();
    expect(renderPdf).toHaveBeenCalledWith(MERGE.html, {
      pageSize: "Letter",
      orientation: "Landscape",
      marginMm: 12
    });
    expect(clickSpy).toHaveBeenCalled();
    expect(el.shadowRoot.querySelector(".od-test-pdf").textContent).toContain(
      "Quote.pdf: 2 pages, 2 KB, rendered in 9 ms"
    );
    clickSpy.mockRestore();
  });

  describe("redraws without Apex", () => {
    const HEAD =
      '<!doctype html><html><head><meta charset="utf-8"><style data-od-native="true">@page { size: A4 portrait; margin: 20mm; }</style><style>';
    const doc = (css, body) =>
      `${HEAD}${css}</style></head><body>${body}</body></html>`;

    beforeEach(() => {
      previewDraft.mockImplementation(async ({ css }) => ({
        ...MERGE,
        pageHead: HEAD,
        html: doc(css, "<p>Big deal</p>")
      }));
    });

    async function ready() {
      const el = mount({ css: "p { color: red }" });
      await drain(20);
      expect(previewDraft).toHaveBeenCalledTimes(1);
      previewDraft.mockClear();
      renderPngPages.mockClear();
      return el;
    }

    it("rebuilds the document from the last merge after a CSS edit", async () => {
      const el = await ready();
      el.css = "p { color: </style> blue }";
      let release;
      loadEngine.mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        })
      );
      jest.advanceTimersByTime(600);
      await drain();
      expect(
        el.shadowRoot.querySelector(".od-preview-panel").dataset.status
      ).toBe("rendering");
      release();
      await drain(20);
      expect(previewDraft).not.toHaveBeenCalled();
      expect(renderPngPages).toHaveBeenCalledWith(
        doc("p { color: <\\/style> blue }", "<p>Big deal</p>"),
        { pageSize: "Letter", orientation: "Landscape", marginMm: 12 },
        { maxPages: 2 }
      );
      expect(
        el.shadowRoot.querySelector(".od-preview-panel").dataset.status
      ).toBe("ready");
      expect(el.shadowRoot.querySelector('[data-timing="render"]')).not.toBe(
        null
      );
      expect(el.shadowRoot.querySelector('[data-timing="roundtrip"]')).toBe(
        null
      );
      expect(
        el.shadowRoot.querySelector(".od-preview-warnings").textContent
      ).toContain("Secret__c");

      // A second edit builds on the rebuilt document.
      el.css = "";
      jest.advanceTimersByTime(600);
      await drain(20);
      expect(previewDraft).not.toHaveBeenCalled();
      expect(renderPngPages).toHaveBeenLastCalledWith(
        doc("", "<p>Big deal</p>"),
        expect.anything(),
        expect.anything()
      );
    });

    it("redraws page setting edits without Apex", async () => {
      const el = await ready();
      el.pageSize = "A4";
      el.marginMm = 25;
      jest.advanceTimersByTime(600);
      await drain(20);
      expect(previewDraft).not.toHaveBeenCalled();
      expect(renderPngPages).toHaveBeenCalledWith(
        doc("p { color: red }", "<p>Big deal</p>"),
        { pageSize: "A4", orientation: "Landscape", marginMm: 25 },
        { maxPages: 2 }
      );
    });

    it("merges in Apex again after a body or record change or a refresh", async () => {
      const el = await ready();
      el.bodyHtml = "<p>{{Name}}!</p>";
      jest.advanceTimersByTime(600);
      await drain(20);
      expect(previewDraft).toHaveBeenCalledTimes(1);

      press(el, "ArrowDown");
      await drain();
      options(el)[1].dispatchEvent(new CustomEvent("click"));
      await drain(20);
      expect(previewDraft).toHaveBeenCalledTimes(2);
      expect(previewDraft.mock.calls[1][0].recordId).toBe(RECORDS[1].id);

      el.refresh();
      await drain(20);
      expect(previewDraft).toHaveBeenCalledTimes(3);
    });

    it("keeps a refresh made while a call is in flight as an Apex merge", async () => {
      const el = await ready();
      const pending = deferred();
      previewDraft.mockReturnValueOnce(pending.promise);
      el.bodyHtml = "<p>{{Name}}!</p>";
      jest.advanceTimersByTime(600);
      await drain();
      expect(previewDraft).toHaveBeenCalledTimes(1);

      // Back to the merged body: only a refresh should call Apex again.
      el.bodyHtml = "<p>{{Name}}</p>";
      el.refresh();
      await drain();
      expect(previewDraft).toHaveBeenCalledTimes(1);

      pending.resolve({ ...MERGE, pageHead: HEAD, html: doc("", "stale") });
      await drain(20);
      expect(previewDraft).toHaveBeenCalledTimes(2);
      expect(previewDraft.mock.calls[1][0].bodyHtml).toBe("<p>{{Name}}</p>");
    });

    it("merges in Apex when the last merge has no pageHead", async () => {
      const el = await ready();
      previewDraft.mockResolvedValue(MERGE);
      el.refresh();
      await drain(20);
      previewDraft.mockClear();
      el.css = "h1 {}";
      jest.advanceTimersByTime(600);
      await drain(20);
      expect(previewDraft).toHaveBeenCalledTimes(1);
    });
  });

  it("shows a readable merge error", async () => {
    previewDraft.mockRejectedValue({ body: { message: "Bad field Foo" } });
    const el = mount();
    await drain(20);
    expect(
      el.shadowRoot.querySelector(".od-preview-error").textContent
    ).toContain("The merge failed: Bad field Foo");
    // Nothing was drawn yet, so there is no last good preview to point at.
    expect(
      el.shadowRoot.querySelector(".od-preview-stale-title").textContent
    ).toContain("The preview could not be drawn");
    expect(el.shadowRoot.querySelector(".od-preview-jump")).toBeNull();
  });

  it("shows a page-shaped stencil on first load, not a spinner", async () => {
    let resolveMerge;
    previewDraft.mockReturnValue(
      new Promise((resolve) => {
        resolveMerge = resolve;
      })
    );
    const el = mount();
    await drain();
    const panel = el.shadowRoot.querySelector(".od-preview-panel");
    expect(panel.dataset.status).toBe("merging");
    const stencil = el.shadowRoot.querySelector(".od-preview-stencil");
    expect(stencil).not.toBeNull();
    // Letter, landscape: wider than tall.
    expect(stencil.getAttribute("style")).toContain("aspect-ratio: 279 / 216");
    expect(el.shadowRoot.querySelector("lightning-spinner")).toBeNull();
    expect(el.shadowRoot.querySelector(".od-preview-progress")).toBeNull();
    expect(
      el.shadowRoot.querySelector(".od-preview-status").textContent
    ).toContain("Loading the preview");

    resolveMerge(MERGE);
    await drain(20);
    expect(el.shadowRoot.querySelector(".od-preview-stencil")).toBeNull();
    expect(el.shadowRoot.querySelectorAll("img.od-page")).toHaveLength(2);
  });

  it("keeps the pages during a refresh with a progress bar", async () => {
    const el = mount();
    await drain(20);
    const before = el.shadowRoot.querySelector("img.od-page");
    expect(before).not.toBeNull();

    let resolveMerge;
    previewDraft.mockReturnValue(
      new Promise((resolve) => {
        resolveMerge = resolve;
      })
    );
    el.bodyHtml = "<p>{{Name}}!</p>";
    jest.advanceTimersByTime(600);
    await drain();
    const panel = el.shadowRoot.querySelector(".od-preview-panel");
    expect(panel.dataset.status).toBe("merging");
    expect(el.shadowRoot.querySelectorAll("img.od-page")).toHaveLength(2);
    expect(el.shadowRoot.querySelector(".od-preview-progress")).not.toBeNull();
    expect(el.shadowRoot.querySelector(".od-preview-stencil")).toBeNull();
    expect(el.shadowRoot.querySelector("lightning-spinner")).toBeNull();
    expect(
      el.shadowRoot.querySelector(".od-pages").getAttribute("aria-busy")
    ).toBe("true");
    expect(
      el.shadowRoot.querySelector(".od-preview-status").textContent
    ).toContain("Updating the preview");

    renderPngPages.mockResolvedValue({
      pages: ["data:image/png;base64,CCC", "data:image/png;base64,DDD"],
      pageCount: 2,
      ms: 40
    });
    resolveMerge(MERGE);
    await drain(20);
    expect(panel.dataset.status).toBe("ready");
    expect(el.shadowRoot.querySelector(".od-preview-progress")).toBeNull();
    // The same <img> is updated in place, so the page does not flash.
    const after = el.shadowRoot.querySelector("img.od-page");
    expect(after).toBe(before);
    expect(after.getAttribute("src")).toBe("data:image/png;base64,CCC");
    expect(
      el.shadowRoot.querySelector(".od-preview-status").textContent
    ).toContain("Preview updated. 2 pages");
  });

  it("labels the last good preview after an error and jumps to the line", async () => {
    const el = mount();
    await drain(20);
    previewDraft.mockRejectedValue({
      body: {
        message:
          "The template has errors. Line 3, column 7: {{#each}} is not closed."
      }
    });
    el.bodyHtml = "<p>{{#each Lines}}</p>";
    jest.advanceTimersByTime(600);
    await drain(20);

    const panel = el.shadowRoot.querySelector(".od-preview-panel");
    expect(panel.dataset.status).toBe("error");
    expect(el.shadowRoot.querySelectorAll("img.od-page")).toHaveLength(2);
    const stale = el.shadowRoot.querySelector(".od-preview-stale");
    expect(stale.textContent).toContain("Showing the last good preview");
    expect(stale.textContent).toContain("Line 3, column 7");
    expect(
      el.shadowRoot.querySelector(".od-preview-status").textContent
    ).toContain("Showing the last good preview. The merge failed:");

    const jump = el.shadowRoot.querySelector(".od-preview-jump");
    expect(jump.label).toBe("Go to line 3");
    const onJump = jest.fn();
    el.addEventListener("jump", onJump);
    jump.dispatchEvent(new CustomEvent("click"));
    expect(onJump).toHaveBeenCalledTimes(1);
    expect(onJump.mock.calls[0][0].detail).toEqual({ line: 3, column: 7 });

    // The notice stays while the next refresh runs, then recovery clears it.
    let resolveMerge;
    previewDraft.mockReturnValue(
      new Promise((resolve) => {
        resolveMerge = resolve;
      })
    );
    el.bodyHtml = "<p>{{#each Lines}}{{/each}}</p>";
    jest.advanceTimersByTime(600);
    await drain();
    expect(panel.dataset.status).toBe("merging");
    expect(el.shadowRoot.querySelector(".od-preview-stale")).not.toBeNull();
    resolveMerge(MERGE);
    await drain(20);
    expect(panel.dataset.status).toBe("ready");
    expect(el.shadowRoot.querySelector(".od-preview-stale")).toBeNull();
  });

  it("labels a render error over the last good preview without a jump", async () => {
    const el = mount();
    await drain(20);
    renderPngPages.mockRejectedValue(new Error("out of memory"));
    el.css = "p { color: red }";
    jest.advanceTimersByTime(600);
    await drain(20);
    expect(el.shadowRoot.querySelectorAll("img.od-page")).toHaveLength(2);
    const stale = el.shadowRoot.querySelector(".od-preview-stale");
    expect(stale.textContent).toContain("Showing the last good preview");
    expect(stale.textContent).toContain(
      "The page could not be rendered: out of memory"
    );
    expect(el.shadowRoot.querySelector(".od-preview-jump")).toBeNull();
  });

  it("explains when there are no records", async () => {
    searchRecords.mockResolvedValue([]);
    const el = mount();
    await drain();
    expect(el.shadowRoot.querySelector(".od-no-records")).not.toBeNull();
    expect(previewDraft).not.toHaveBeenCalled();
  });
});
