import { createElement } from "lwc";
import OdStudioPreview from "c/odStudioPreview";
import previewDraft from "@salesforce/apex/ODTemplateController.previewDraft";
import searchRecords from "@salesforce/apex/ODTemplateController.searchRecords";
import { loadEngine, renderPngPages, renderPdf, engineInfo } from "c/odDocify";

jest.mock(
  "c/odDocify",
  () => ({
    loadEngine: jest.fn(),
    renderPdf: jest.fn(),
    renderSvgPages: jest.fn(),
    renderPngPages: jest.fn(),
    engineInfo: jest.fn(),
    uploadPdf: jest.fn(),
    toBase64: jest.fn()
  }),
  { virtual: true }
);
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

async function drain(times = 10) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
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
      recordId: RECORDS[0].id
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

      el.bodyHtml = "<p>edited</p>";
      jest.advanceTimersByTime(599);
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

  it("debounces edits by 600 ms", async () => {
    const el = mount();
    await drain();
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

  it("searches records with a debounce and previews the chosen one", async () => {
    const el = mount();
    await drain();
    searchRecords.mockClear();
    const search = el.shadowRoot.querySelector(".od-record-search");
    search.value = "Small";
    search.dispatchEvent(new CustomEvent("change"));
    jest.advanceTimersByTime(300);
    await drain();
    expect(searchRecords).toHaveBeenCalledWith({
      objectApiName: "Opportunity",
      term: "Small"
    });
    previewDraft.mockClear();
    el.shadowRoot
      .querySelector(".od-record-picker")
      .dispatchEvent(
        new CustomEvent("change", { detail: { value: RECORDS[1].id } })
      );
    await drain();
    expect(previewDraft.mock.calls[0][0].recordId).toBe(RECORDS[1].id);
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

  it("shows a readable merge error", async () => {
    previewDraft.mockRejectedValue({ body: { message: "Bad field Foo" } });
    const el = mount();
    await drain(20);
    expect(
      el.shadowRoot.querySelector(".od-preview-error").textContent
    ).toContain("The merge failed: Bad field Foo");
  });

  it("explains when there are no records", async () => {
    searchRecords.mockResolvedValue([]);
    const el = mount();
    await drain();
    expect(el.shadowRoot.querySelector(".od-no-records")).not.toBeNull();
    expect(previewDraft).not.toHaveBeenCalled();
  });
});
