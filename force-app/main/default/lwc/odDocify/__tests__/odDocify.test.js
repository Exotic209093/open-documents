jest.mock(
  "@salesforce/apex/ODFileImageController.getImage",
  () => ({
    default: jest.fn(() =>
      Promise.resolve({ mimeType: "image/png", base64: "iVBORw==" })
    )
  }),
  { virtual: true }
);
jest.mock(
  "../docifyGlue",
  () => {
    const laid = {
      pageCount: jest.fn(() => 3),
      toPdf: jest.fn(() => new Uint8Array([37, 80, 68, 70])),
      toPdfWithOptions: jest.fn(() => new Uint8Array([37, 80, 68, 70, 45])),
      toSvgPage: jest.fn((i) => `<svg data-page="${i}"></svg>`),
      toPngPage: jest.fn(() => new Uint8Array([137, 80, 78, 71])),
      toDocx: jest.fn(() => new Uint8Array([80, 75, 3, 4])),
      diagnostics: jest.fn(() => []),
      free: jest.fn()
    };
    const doc = {
      withCss: jest.fn(function () {
        return this;
      }),
      withFont: jest.fn(function () {
        return this;
      }),
      withFallbackFont: jest.fn(function () {
        return this;
      }),
      withAsset: jest.fn(function () {
        return this;
      }),
      withQrAsset: jest.fn(function () {
        return this;
      }),
      withCode128Asset: jest.fn(function () {
        return this;
      }),
      layout: jest.fn(() => laid),
      free: jest.fn()
    };
    const options = {
      setPage: jest.fn(),
      setHeader: jest.fn(),
      setFooter: jest.fn(),
      setDpi: jest.fn(),
      setWatermark: jest.fn(),
      free: jest.fn()
    };
    const mark = {
      setFontFamily: jest.fn(),
      free: jest.fn()
    };
    const pdfOptions = {
      setTitle: jest.fn(),
      addAuthor: jest.fn(),
      setSubject: jest.fn(),
      setLang: jest.fn(),
      free: jest.fn()
    };
    const page = {
      setSize: jest.fn(),
      setLandscape: jest.fn(),
      setMargins: jest.fn()
    };
    return {
      __esModule: true,
      default: jest.fn(() => Promise.resolve()),
      importDocx: jest.fn(() =>
        JSON.stringify({
          body: '{{#section name="header"}}<p>Acme</p>{{/section}}<p>Dear {{Contact.FirstName}}</p><img src="{{idoc_image \'img-0123abcd\'}}"><p>{{pageNumber}} / {{pageCount}}</p>',
          pageSetup: {
            pageSize: "Letter",
            orientation: "Portrait",
            marginTopCm: 2.54,
            marginRightCm: 1.9,
            marginBottomCm: 2.54,
            marginLeftCm: 1.9
          },
          images: [{ sha8: "0123abcd", mime: "image/png", base64: "AAAA" }],
          warnings: [
            { code: "x", message: "info thing", severity: "info" },
            { code: "y", message: "lost a shape", severity: "loss", count: 2 }
          ],
          tags: [
            {
              path: "Contact.FirstName",
              syntax: "smartcomms",
              original: "[[!Contact.FirstName!]]",
              occurrences: 1,
              renamed: false
            },
            {
              path: "pageNumber",
              syntax: "idoc",
              original: "{{pageNumber}}",
              occurrences: 1,
              renamed: false
            }
          ]
        })
      ),
      WasmDocument: jest.fn(() => doc),
      WasmFont: jest.fn(() => ({})),
      WasmPageOptions: jest.fn(() => page),
      WasmRenderOptions: jest.fn(() => options),
      WasmPdfOptions: jest.fn(() => pdfOptions),
      WasmWatermarkOptions: jest.fn(() => mark),
      __mocks: { laid, doc, options, page, mark, pdfOptions }
    };
  },
  { virtual: true }
);

import {
  chromeBox,
  drawCharts,
  extractChrome,
  loadEngine,
  engineInfo,
  engineStarted,
  renderPdf,
  renderPngPages,
  renderSvgPages,
  renderDocx,
  importDocx,
  importedImages,
  docxBodyToTemplate,
  joinSplitTags,
  mergePdfs,
  needsCjkFonts,
  isOwnVisualforceOrigin,
  namespacePrefix,
  toBase64,
  clearFileCache
} from "c/odDocify";
import init, {
  WasmDocument,
  WasmWatermarkOptions,
  importDocx as importDocxJson
} from "../docifyGlue";
import getFileImage from "@salesforce/apex/ODFileImageController.getImage";

const { __mocks } = jest.requireMock("../docifyGlue");

const bridgeFrameEl = () =>
  Array.from(document.body.children).find((el) => el.tagName === "IFRAME") ||
  null;

const MERGED = `<!DOCTYPE html><html><head><style data-od-native="true">@page { size: A4; } .od-header { position: running(odHeader); }</style><style>h1 { color: red; }</style></head><body>
<div class="od-header">Quote</div>
<h1>Hello</h1>
<img src="/sfc/servlet.shepherd/version/download/068000000000001">
<img class="od-qr" src="od-qr:1" data-od-qr="https://example.com/r/1" alt="QR code">
<div class="od-footer">Page <span class="od-page"></span> of <span class="od-pages"></span></div>
</body></html>`;

describe("c-od-docify", () => {
  beforeEach(() => {
    clearFileCache();
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(4))
      })
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it("splits CSS, running chrome, images and QR codes out of the merged document", () => {
    const parts = extractChrome(MERGED);
    expect(parts.css).toContain("h1 { color: red; }");
    expect(parts.css).not.toContain("running(");
    expect(parts.html).not.toContain("<style>");
    expect(parts.html).not.toContain("od-header");
    expect(parts.html).not.toContain("od-footer");
    expect(parts.header).toContain("Quote");
    expect(parts.footer).toContain("Page {{page}} of {{pages}}");
    expect(parts.images).toEqual([
      "/sfc/servlet.shepherd/version/download/068000000000001"
    ]);
    expect(parts.qrs).toEqual([
      { name: "od-qr:1", value: "https://example.com/r/1" }
    ]);
  });

  it("returns null chrome when the template has none", () => {
    const parts = extractChrome("<html><body><p>x</p></body></html>");
    expect(parts.header).toBeNull();
    expect(parts.footer).toBeNull();
    expect(parts.css).toBe("");
  });

  it("loads the engine once, fetching fonts alongside it, and reports load time", async () => {
    expect(engineStarted()).toBe(false);
    let finishCompile;
    init.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCompile = resolve;
        })
    );
    const loading = Promise.all([loadEngine(), loadEngine()]);
    expect(engineStarted()).toBe(true);
    // Let the engine download finish; compiling is still running.
    for (let i = 0; i < 5; i++) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.resolve();
    }
    const urls = global.fetch.mock.calls.map(([url]) => String(url));
    expect(urls.some((u) => u.endsWith("/docify_wasm_bg.wasm"))).toBe(true);
    // The fonts are already downloading while the engine compiles.
    expect(urls.filter((u) => u.endsWith(".ttf"))).toHaveLength(3);
    expect(engineInfo().loaded).toBe(false);
    finishCompile();
    await loading;
    expect(init).toHaveBeenCalledTimes(1);
    const info = engineInfo();
    expect(info.loaded).toBe(true);
    expect(typeof info.loadMs).toBe("number");
    expect(typeof info.fetchMs).toBe("number");
    expect(typeof info.compileMs).toBe("number");
    expect(info.error).toBeNull();
    // Later callers share the loaded engine.
    await loadEngine();
    expect(init).toHaveBeenCalledTimes(1);
  });

  it("renders a PDF with page options, CSS, chrome, images and QR assets", async () => {
    const result = await renderPdf(MERGED, {
      pageSize: "Letter",
      orientation: "Landscape",
      marginMm: 10
    });
    expect(result.bytes).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(result.pageCount).toBe(3);
    expect(result.warnings).toEqual([]);
    expect(WasmDocument).toHaveBeenCalled();
    expect(__mocks.doc.withCss).toHaveBeenCalledWith(
      expect.stringContaining("color: red")
    );
    expect(__mocks.doc.withAsset).toHaveBeenCalledWith(
      "/sfc/servlet.shepherd/version/download/068000000000001",
      expect.any(Uint8Array)
    );
    expect(__mocks.doc.withQrAsset).toHaveBeenCalledWith(
      "od-qr:1",
      "https://example.com/r/1",
      4
    );
    expect(__mocks.page.setSize).toHaveBeenCalledWith("letter");
    expect(__mocks.page.setLandscape).toHaveBeenCalledWith(true);
    const tenMm = (10 * 96) / 25.4;
    expect(__mocks.page.setMargins).toHaveBeenCalledWith(
      tenMm,
      tenMm,
      tenMm,
      tenMm
    );
    expect(__mocks.options.setHeader).toHaveBeenCalledWith(
      expect.stringContaining("Quote"),
      true
    );
    expect(__mocks.options.setFooter).toHaveBeenCalledWith(
      expect.stringContaining("{{pages}}"),
      true
    );
    expect(__mocks.laid.free).toHaveBeenCalled();
  });

  it("uses PDF metadata when a title is given", async () => {
    const result = await renderPdf(MERGED, { title: "Quote Q-1" });
    expect(__mocks.laid.toPdfWithOptions).toHaveBeenCalled();
    expect(result.bytes.length).toBe(5);
  });

  it("writes the document properties into the PDF and frees the options", async () => {
    const { pdfOptions, laid } = __mocks;
    [pdfOptions.setTitle, pdfOptions.addAuthor, pdfOptions.setSubject]
      .concat([pdfOptions.setLang, pdfOptions.free, laid.toPdf])
      .forEach((fn) => fn.mockClear());
    await renderPdf(MERGED, {
      title: "  Quote Q-1 ",
      author: "Zoë Example",
      subject: "Quote",
      lang: "en_GB"
    });
    expect(pdfOptions.setTitle).toHaveBeenCalledWith("Quote Q-1");
    expect(pdfOptions.addAuthor).toHaveBeenCalledWith("Zoë Example");
    expect(pdfOptions.setSubject).toHaveBeenCalledWith("Quote");
    expect(pdfOptions.setLang).toHaveBeenCalledWith("en-GB");
    expect(pdfOptions.free).toHaveBeenCalled();
    expect(laid.toPdf).not.toHaveBeenCalled();

    // Blank values and a malformed language are left out; nothing left: a plain PDF.
    pdfOptions.setLang.mockClear();
    await renderPdf(MERGED, { title: " ", author: null, lang: "not a tag" });
    expect(pdfOptions.setLang).not.toHaveBeenCalled();
    expect(laid.toPdf).toHaveBeenCalledTimes(1);
  });

  describe("watermark", () => {
    it("draws the trimmed text on every page in the document font, then frees the options", async () => {
      await renderPdf(MERGED, { watermark: "  DRAFT  " });
      expect(WasmWatermarkOptions).toHaveBeenCalledWith("DRAFT");
      expect(__mocks.mark.setFontFamily).toHaveBeenCalledWith(["Outfit"]);
      expect(__mocks.options.setWatermark).toHaveBeenCalledWith(__mocks.mark);
      expect(__mocks.mark.free).toHaveBeenCalled();
    });

    it("applies to Word output and PNG previews too", async () => {
      await renderDocx(MERGED, { watermark: "DRAFT" });
      await renderPngPages(MERGED, { watermark: "DRAFT" }, { maxPages: 1 });
      expect(__mocks.options.setWatermark).toHaveBeenCalledTimes(2);
    });

    it("draws none for a blank or missing watermark", async () => {
      await renderPdf(MERGED, { watermark: "   " });
      await renderPdf(MERGED, {});
      expect(WasmWatermarkOptions).not.toHaveBeenCalled();
      expect(__mocks.options.setWatermark).not.toHaveBeenCalled();
    });
  });

  it("falls back to A4 for unknown page sizes", async () => {
    await renderPdf(MERGED, { pageSize: "A3" });
    expect(__mocks.page.setSize).toHaveBeenCalledWith("a4");
  });

  it("reports images it could not load as warnings and still renders", async () => {
    global.fetch = jest.fn((url) => {
      if (String(url).includes("missing")) {
        return Promise.resolve({ ok: false, status: 404 });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(4))
      });
    });
    const result = await renderPdf(
      MERGED.replace("<h1>", '<img src="/resource/missing"><h1>'),
      {}
    );
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("HTTP 404");
  });

  it("reads each Salesforce File once per page", async () => {
    getFileImage.mockClear();
    await renderPdf(MERGED, {});
    await renderPngPages(MERGED, {}, { maxPages: 1 });
    expect(getFileImage).toHaveBeenCalledTimes(1);
    const fileCalls = global.fetch.mock.calls.filter(([url]) =>
      String(url).includes("shepherd")
    );
    expect(fileCalls).toHaveLength(0);
  });

  it("asks the upload bridge for a File over the Apex size limit", async () => {
    jest.useFakeTimers();
    try {
      getFileImage.mockRejectedValueOnce({
        body: { message: "The image is larger than 3 MB." }
      });
      const pending = renderPdf(MERGED, {});
      let frame = null;
      for (let i = 0; i < 50 && !frame; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
        frame = bridgeFrameEl();
      }
      expect(frame.getAttribute("src")).toBe("/apex/ODUploadBridge");
      // The bridge never answers here, so the picture is reported and the PDF still renders.
      jest.advanceTimersByTime(120000);
      const result = await pending;
      expect(result.warnings).toEqual([
        "Image not loaded (/sfc/servlet.shepherd/version/download/068000000000001): Reading the files timed out"
      ]);
      expect(bridgeFrameEl()).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it("renders PNG preview pages as data URLs, limited by maxPages", async () => {
    const result = await renderPngPages(MERGED, {}, { maxPages: 2, scale: 2 });
    expect(result.pageCount).toBe(3);
    expect(result.pages).toHaveLength(2);
    expect(result.pages[0]).toMatch(/^data:image\/png;base64,/);
    expect(__mocks.options.setDpi).toHaveBeenCalledWith(192);
  });

  it("draws PNG pages from startPage, still counting maxPages from the first page", async () => {
    __mocks.laid.toPngPage.mockClear();
    const result = await renderPngPages(
      MERGED,
      {},
      { maxPages: 30, startPage: 1 }
    );
    expect(result.pageCount).toBe(3);
    expect(result.pages).toHaveLength(2);
    expect(__mocks.laid.toPngPage.mock.calls).toEqual([[1], [2]]);
  });

  it("renders SVG pages", async () => {
    const result = await renderSvgPages(MERGED, {}, {});
    expect(result.pages).toHaveLength(3);
    expect(result.pages[1]).toBe('<svg data-page="1"></svg>');
  });

  it("base64-encodes large byte arrays", () => {
    const bytes = new Uint8Array(70000).map((_, i) => i % 256);
    const encoded = toBase64(bytes);
    expect(Buffer.from(encoded, "base64").equals(Buffer.from(bytes))).toBe(
      true
    );
  });

  it("wraps running chrome in a page-wide box padded by the margins", () => {
    const a4 = chromeBox("<div>x</div>", { pageSize: "A4", marginMm: 20 });
    expect(a4).toContain("width:794px");
    expect(a4).toContain(`padding:0 ${(20 * 96) / 25.4}px`);
    const legalLandscape = chromeBox("<div>x</div>", {
      pageSize: "Legal",
      orientation: "Landscape",
      marginMm: 0
    });
    expect(legalLandscape).toContain("width:1344px");
    expect(legalLandscape).toContain("padding:0 0px");
  });

  it("draws barcodes from the merge markup", async () => {
    const html = MERGED.replace(
      "<h1>Hello</h1>",
      '<h1>Hello</h1><img class="od-barcode" src="od-bc:1" data-od-barcode="INV-0042" alt="Barcode">'
    );
    const parts = extractChrome(html);
    expect(parts.barcodes).toEqual([{ name: "od-bc:1", value: "INV-0042" }]);
    expect(parts.images).not.toContain("od-bc:1");
    await renderPdf(html, {});
    expect(__mocks.doc.withCode128Asset).toHaveBeenCalledWith(
      "od-bc:1",
      "INV-0042",
      2,
      60
    );
  });

  describe("charts", () => {
    const chart = (mark = "") =>
      `<div class="od-chart od-chart-bar"><svg class="od-chart-svg" xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240"><rect x="1" y="1" width="10" height="10" fill="#0176d3"/>${mark}</svg><table class="od-chart-table" style="display:none"><tr><td>A</td><td>1</td></tr></table></div>`;
    const page = (body) =>
      `<!DOCTYPE html><html><head></head><body>${body}</body></html>`;
    let RealImage;
    let canvasSizes;

    beforeEach(() => {
      RealImage = global.Image;
      // An image that loads unless its SVG holds "broken".
      global.Image = class {
        set src(value) {
          this.value = value;
          Promise.resolve().then(() => {
            if (value.includes("broken")) {
              this.onerror();
            } else {
              this.onload();
            }
          });
        }
        get src() {
          return this.value;
        }
      };
      canvasSizes = [];
      jest
        .spyOn(HTMLCanvasElement.prototype, "getContext")
        .mockImplementation(function () {
          canvasSizes.push([this.width, this.height]);
          return { drawImage: jest.fn() };
        });
      jest
        .spyOn(HTMLCanvasElement.prototype, "toDataURL")
        .mockImplementation(() => "data:image/png;base64,AAAA");
    });

    afterEach(() => {
      global.Image = RealImage;
      jest.restoreAllMocks();
    });

    it("draws each chart's SVG to a PNG image at twice its size", async () => {
      const warnings = [];
      const html = await drawCharts(page(chart() + chart()), warnings);
      expect(html).not.toContain("<svg");
      expect(
        html.match(
          /<img class="od-chart-img" src="data:image\/png;base64,AAAA" alt="Chart" style="width:480px;height:240px">/g
        )
      ).toHaveLength(2);
      expect(canvasSizes).toEqual([
        [960, 480],
        [960, 480]
      ]);
      // The fallback table stays hidden.
      expect(html).toContain(
        '<table class="od-chart-table" style="display:none">'
      );
      expect(warnings).toEqual([]);
    });

    it("uses the chart's aria-label as the image's alt text", async () => {
      const html = await drawCharts(
        page(
          chart().replace(
            'viewBox="0 0 480 240"',
            'viewBox="0 0 480 240" role="img" aria-label="Bar chart: A &amp; B 1; C 2"'
          )
        ),
        []
      );
      expect(html).toContain('alt="Bar chart: A &amp; B 1; C 2"');
    });

    it("shows the table when a chart can't be drawn", async () => {
      const warnings = [];
      const html = await drawCharts(
        page(chart("<desc>broken</desc>")),
        warnings
      );
      expect(html).not.toContain("<svg");
      expect(html).not.toContain("od-chart-img");
      expect(html).toContain('<table class="od-chart-table"><tbody>');
      expect(warnings).toEqual([
        "A chart could not be drawn, so it is shown as a table."
      ]);
    });

    it("leaves documents without charts as they are", async () => {
      const html = page("<p>No charts</p>");
      expect(await drawCharts(html, [])).toBe(html);
    });

    it("lays out the drawn image, not the SVG", async () => {
      await renderPdf(page(chart()), {});
      const laidOut = WasmDocument.mock.calls[0][0];
      expect(laidOut).toContain("od-chart-img");
      expect(laidOut).not.toContain("<svg");
    });
  });

  it("renders Word output with the same layout", async () => {
    const result = await renderDocx(MERGED, { pageSize: "A4" });
    // No properties: the engine's file as it is. (With them, docxProperties rewrites
    // docProps/core.xml; a file it can't read, like this stub, is also returned as it is.)
    expect(result.bytes).toEqual(new Uint8Array([80, 75, 3, 4]));
    const titled = await renderDocx(MERGED, { title: "Quote" });
    expect(titled.bytes).toEqual(new Uint8Array([80, 75, 3, 4]));
    expect(result.pageCount).toBe(3);
    expect(__mocks.laid.toDocx).toHaveBeenCalled();
  });

  it("imports a Word file as an Open Documents template", async () => {
    const result = await importDocx(new Uint8Array([80, 75, 3, 4]));
    expect(result.html).toContain('<div class="od-header"><p>Acme</p></div>');
    expect(result.html).toContain("Dear {{Contact.FirstName}}");
    expect(result.html).toContain('src="data:image/png;base64,AAAA"');
    expect(result.html).toContain(
      '<span class="od-page"></span> / <span class="od-pages"></span>'
    );
    expect(result.pageSize).toBe("Letter");
    expect(result.marginMm).toBe(19);
    expect(result.warnings[0].severity).toBe("loss");
    expect(result.warnings[0].count).toBe(2);
    expect(result.tags).toHaveLength(1);
    expect(result.tags[0].original).toBe("[[!Contact.FirstName!]]");
    expect(result.images).toEqual([
      {
        sha8: "0123abcd",
        mime: "image/png",
        base64: "AAAA",
        src: "data:image/png;base64,AAAA",
        sizeBytes: 3
      }
    ]);
  });

  it("lists each imported picture once, with its decoded size", () => {
    const images = importedImages({
      images: [
        { sha8: "aaaaaaaa", mime: "image/png", base64: "AAA=" },
        { sha8: "aaaaaaaa", mime: "image/png", base64: "AAA=" },
        { sha8: "bbbbbbbb", mime: "image/jpeg", base64: "AA==" },
        null
      ]
    });
    expect(images.map((i) => [i.sha8, i.sizeBytes])).toEqual([
      ["aaaaaaaa", 2],
      ["bbbbbbbb", 1]
    ]);
    expect(importedImages({})).toEqual([]);
  });

  it("loads Salesforce Files images through Apex, not fetch", async () => {
    global.fetch.mockClear();
    getFileImage.mockClear();
    const html =
      '<html><body><img src="/sfc/servlet.shepherd/version/download/068000000000077AAA">' +
      '<img src="/sfc/servlet.shepherd/version/download/068000000000077AAA" width="20">' +
      '<img src="/sfc/servlet.shepherd/document/download/069000000000077AAA">' +
      '<img src="/resource/logo"></body></html>';
    const result = await renderPdf(html, {});
    expect(result.warnings).toEqual([]);
    expect(getFileImage.mock.calls.map((c) => c[0])).toEqual([
      { fileId: "068000000000077AAA" },
      { fileId: "069000000000077AAA" }
    ]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][0]).toBe("/resource/logo");
    expect(__mocks.doc.withAsset).toHaveBeenCalledWith(
      "/sfc/servlet.shepherd/version/download/068000000000077AAA",
      new Uint8Array([137, 80, 78, 71])
    );
    // A version never changes, so it is loaded once per page; the latest document is not cached.
    getFileImage.mockClear();
    await renderPdf(html, {});
    expect(getFileImage.mock.calls.map((c) => c[0])).toEqual([
      { fileId: "069000000000077AAA" }
    ]);
  });

  it("reports a Files image Apex could not load", async () => {
    getFileImage.mockRejectedValueOnce({
      body: { message: "File not found, or you don't have access to it." }
    });
    const result = await renderPdf(
      '<html><body><img src="/sfc/servlet.shepherd/version/download/068000000000078AAA"></body></html>',
      {}
    );
    expect(result.warnings).toEqual([
      "Image not loaded (/sfc/servlet.shepherd/version/download/068000000000078AAA): File not found, or you don't have access to it."
    ]);
    // The failure is not cached.
    getFileImage.mockClear();
    const again = await renderPdf(
      '<html><body><img src="/sfc/servlet.shepherd/version/download/068000000000078AAA"></body></html>',
      {}
    );
    expect(getFileImage).toHaveBeenCalledTimes(1);
    expect(again.warnings).toEqual([]);
  });

  it("leaves unknown image tokens empty when converting the Word body", () => {
    expect(
      docxBodyToTemplate({
        body: "<img src=\"{{idoc_image 'img-ffffffff'}}\">",
        images: []
      })
    ).toBe('<img src="">');
  });

  describe("tags split by Word formatting", () => {
    it("moves a half-bold tag into its first run", () => {
      expect(joinSplitTags("<p>{{Quan<strong>tity}}</strong></p>")).toEqual({
        html: "<p>{{Quantity}}</p>",
        joined: ["Quantity"]
      });
    });

    it("joins a helper tag across two coloured runs and keeps the first run's style", () => {
      const { html, joined } = joinSplitTags(
        '<p>worth <span style="color:#1F4E79">{{currency </span><strong><span style="color:#1F4E79">Amount}}</span></strong>.</p>'
      );
      expect(html).toBe(
        '<p>worth <span style="color:#1F4E79">{{currency Amount}}</span>.</p>'
      );
      expect(joined).toEqual(["currency Amount"]);
    });

    it("joins a tag split across three runs and keeps the text around it", () => {
      expect(
        joinSplitTags(
          "<p>To {{Acc<strong>ount.Na</strong><em>me}} Ltd</em>, and {{Name}}</p>"
        ).html
      ).toBe("<p>To {{Account.Name}}<em> Ltd</em>, and {{Name}}</p>");
      expect(
        joinSplitTags(
          "<p>Dear <strong>{{Account.Owner.</strong><strong><em>FirstName}}</em></strong>, hi</p>"
        ).html
      ).toBe("<p>Dear <strong>{{Account.Owner.FirstName}}</strong>, hi</p>");
    });

    it("joins every split tag, in document order", () => {
      expect(
        joinSplitTags(
          "<p>{{A<b>a}}</b> and <i>{{B</i>b}}</p><p>{{C<b>c}}</b></p>"
        )
      ).toEqual({
        html: "<p>{{Aa}} and <i>{{Bb}}</i></p><p>{{Cc}}</p>",
        joined: ["Aa", "Bb", "Cc"]
      });
    });

    it("keeps inline elements that were empty before the join", () => {
      expect(
        joinSplitTags('<p>{{Na<a id="_Ref1"></a><b>me}}</b></p>').html
      ).toBe('<p>{{Name}}<a id="_Ref1"></a></p>');
    });

    it("leaves whole tags, block markup and triple-stash tags alone", () => {
      const cases = [
        "<p>{{Name}} and <strong>{{Amount}}</strong></p>",
        "<p>{{Na</p><p>me}}</p>",
        "<td>{{Na</td><td>me}}</td>",
        "<p>{{{Ri<strong>ch}}}</strong></p>",
        "<p>{{Na<br>me}}</p>",
        "<p>{{ unclosed <b>bold</b></p>"
      ];
      cases.forEach((html) => {
        expect(joinSplitTags(html)).toEqual({ html, joined: [] });
      });
    });

    it("joins tags in the Word body and lists the plain field tags the importer missed", async () => {
      importDocxJson.mockImplementationOnce(() =>
        JSON.stringify({
          body:
            "<p>{{Quan<strong>tity}}</strong> x {{Quan<em>tity}}</em></p>" +
            '<p><span style="color:red">{{currency </span><strong>Amount}}</strong></p>' +
            "<p>{{Na<b>me}}</b> {{#e<b>ach Items}}</b>{{/each}}</p>",
          tags: [
            {
              path: "Name",
              syntax: "idoc",
              original: "{{Name}}",
              occurrences: 1,
              renamed: false
            }
          ]
        })
      );
      const result = await importDocx(new Uint8Array([80, 75, 3, 4]));
      expect(result.html).toBe(
        "<p>{{Quantity}} x {{Quantity}}</p>" +
          '<p><span style="color:red">{{currency Amount}}</span></p>' +
          "<p>{{Name}} {{#each Items}}{{/each}}</p>"
      );
      expect(result.tags).toEqual([
        {
          path: "Name",
          syntax: "idoc",
          original: "{{Name}}",
          occurrences: 1,
          renamed: false
        },
        {
          path: "Quantity",
          syntax: "idoc",
          original: "{{Quantity}}",
          occurrences: 2,
          renamed: false
        }
      ]);
    });
  });

  describe("pack bookmarks", () => {
    /** The vendored pdf-lib, read from the odPdfLib static resource (a zip). */
    function vendoredPdfLib() {
      const fs = require("fs");
      const path = require("path");
      const zlib = require("zlib");
      const zip = fs.readFileSync(
        path.join(__dirname, "../../../staticresources/odPdfLib.resource")
      );
      // Central directory entries: find pdf-lib.min.js, then inflate its data.
      for (let i = 0; i < zip.length - 46; i++) {
        if (zip.readUInt32LE(i) !== 0x02014b50) {
          continue;
        }
        const method = zip.readUInt16LE(i + 10);
        const size = zip.readUInt32LE(i + 20);
        const nameLength = zip.readUInt16LE(i + 28);
        const local = zip.readUInt32LE(i + 42);
        const name = zip.toString("utf8", i + 46, i + 46 + nameLength);
        if (name !== "pdf-lib.min.js") {
          continue;
        }
        const start =
          local +
          30 +
          zip.readUInt16LE(local + 26) +
          zip.readUInt16LE(local + 28);
        const data = zip.subarray(start, start + size);
        const code = (method === 8 ? zlib.inflateRawSync(data) : data).toString(
          "utf8"
        );
        const module = { exports: {} };
        // eslint-disable-next-line no-new-func
        new Function("module", "exports", code)(module, module.exports);
        return module.exports;
      }
      throw new Error("pdf-lib.min.js not found in odPdfLib.resource");
    }

    let PDFLib;
    beforeAll(() => {
      PDFLib = vendoredPdfLib();
      window.PDFLib = PDFLib;
    });
    afterAll(() => {
      delete window.PDFLib;
    });

    async function pdfWithPages(count) {
      const doc = await PDFLib.PDFDocument.create();
      for (let i = 0; i < count; i++) {
        doc.addPage();
      }
      return doc.save();
    }

    function outline(doc) {
      const { PDFName, PDFDict, PDFArray } = PDFLib;
      if (!doc.catalog.get(PDFName.of("Outlines"))) {
        return null;
      }
      const root = doc.catalog.lookup(PDFName.of("Outlines"), PDFDict);
      const pageRefs = doc.getPages().map((p) => p.ref.toString());
      const items = [];
      let item = root.lookup(PDFName.of("First"), PDFDict);
      while (item) {
        const dest = item.lookup(PDFName.of("Dest"), PDFArray);
        items.push({
          title: item.lookup(PDFName.of("Title")).decodeText(),
          page: pageRefs.indexOf(dest.get(0).toString()),
          fit: dest.get(1).toString()
        });
        item = item.lookup(PDFName.of("Next"));
      }
      return {
        items,
        count: root.get(PDFName.of("Count")).asNumber(),
        pageMode: String(doc.catalog.get(PDFName.of("PageMode")))
      };
    }

    it("adds one bookmark per part at its first page", async () => {
      const bytes = await mergePdfs(
        [await pdfWithPages(2), await pdfWithPages(3)],
        {},
        { titles: ["Cover letter", "Terms – Übersicht"] }
      );
      const doc = await PDFLib.PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(5);
      expect(outline(doc)).toEqual({
        items: [
          { title: "Cover letter", page: 0, fit: "/Fit" },
          { title: "Terms – Übersicht", page: 2, fit: "/Fit" }
        ],
        count: 2,
        pageMode: "/UseOutlines"
      });
    });

    it("sets the joined PDF's document properties", async () => {
      const doc = await PDFLib.PDFDocument.load(
        await mergePdfs(
          [await pdfWithPages(1), await pdfWithPages(1)],
          {},
          {
            properties: {
              title: "Pack - Acme",
              author: "Zoë Example",
              subject: "Onboarding pack",
              lang: "de_CH"
            }
          }
        ),
        { updateMetadata: false }
      );
      expect(doc.getTitle()).toBe("Pack - Acme");
      expect(doc.getAuthor()).toBe("Zoë Example");
      expect(doc.getSubject()).toBe("Onboarding pack");
      expect(String(doc.catalog.get(PDFLib.PDFName.of("Lang")))).toContain(
        "de-CH"
      );
    });

    it("names untitled parts and adds no outline without titles", async () => {
      const titled = await PDFLib.PDFDocument.load(
        await mergePdfs(
          [await pdfWithPages(1), await pdfWithPages(1)],
          {},
          { titles: ["  ", "Terms"] }
        )
      );
      expect(outline(titled).items.map((i) => i.title)).toEqual([
        "Part 1",
        "Terms"
      ]);
      const plain = await PDFLib.PDFDocument.load(
        await mergePdfs([await pdfWithPages(1), await pdfWithPages(1)], {})
      );
      expect(plain.getPageCount()).toBe(2);
      expect(outline(plain)).toBeNull();
    });
  });

  it("returns a single PDF unchanged and rejects an empty pack", async () => {
    const one = new Uint8Array([1, 2, 3]);
    await expect(mergePdfs([one], {})).resolves.toBe(one);
    await expect(mergePdfs([], {})).rejects.toThrow("Nothing to merge");
  });

  it("detects Chinese, Japanese and Korean text", () => {
    expect(needsCjkFonts("<p>东京有限公司</p>")).toBe(true);
    expect(needsCjkFonts("<p>トウキョウ</p>")).toBe(true);
    expect(needsCjkFonts("<p>서울 주식회사</p>")).toBe(true);
    expect(needsCjkFonts("<p>Zoë Ærøskøbing مرحبا</p>")).toBe(false);
  });

  it("adds the CJK fallback fonts only for documents that need them", async () => {
    __mocks.doc.withFallbackFont.mockClear();
    await renderPdf(MERGED, {});
    const latinCalls = __mocks.doc.withFallbackFont.mock.calls.length;
    __mocks.doc.withFallbackFont.mockClear();
    await renderPdf(MERGED.replace("Hello", "见积书 견적서"), {});
    expect(__mocks.doc.withFallbackFont.mock.calls.length).toBe(latinCalls + 2);
  });

  it("registers images and codes used only in the header or footer", () => {
    const html =
      '<html><body><div class="od-header"><img src="/resource/logo"><img class="od-qr" src="od-qr:9" data-od-qr="x"></div><p>Body</p><div class="od-footer"><img class="od-barcode" src="od-bc:2" data-od-barcode="B-1"></div></body></html>';
    const parts = extractChrome(html);
    expect(parts.images).toEqual(["/resource/logo"]);
    expect(parts.qrs).toEqual([{ name: "od-qr:9", value: "x" }]);
    expect(parts.barcodes).toEqual([{ name: "od-bc:2", value: "B-1" }]);
    expect(parts.header).toContain("/resource/logo");
  });

  it("accepts only the org's own Visualforce origin for the upload bridge", () => {
    expect(
      isOwnVisualforceOrigin(
        "https://acme--c.vf.force.com",
        "acme.lightning.force.com"
      )
    ).toBe(true);
    expect(
      isOwnVisualforceOrigin(
        "https://acme--opendocs.vf.force.com",
        "acme.lightning.force.com"
      )
    ).toBe(true);
    expect(
      isOwnVisualforceOrigin(
        "https://acme--uat--c.sandbox.vf.force.com",
        "acme--uat.sandbox.lightning.force.com"
      )
    ).toBe(true);
    expect(
      isOwnVisualforceOrigin(
        "https://acme-dev-ed--c.scratch.vf.force.com",
        "acme-dev-ed.scratch.lightning.force.com"
      )
    ).toBe(true);
    expect(
      isOwnVisualforceOrigin(
        "https://evil--c.vf.force.com",
        "acme.lightning.force.com"
      )
    ).toBe(false);
    expect(
      isOwnVisualforceOrigin(
        "https://acme--c.vf.force.com.evil.com",
        "acme.lightning.force.com"
      )
    ).toBe(false);
    expect(
      isOwnVisualforceOrigin(
        "http://acme--c.vf.force.com",
        "acme.lightning.force.com"
      )
    ).toBe(false);
    expect(
      isOwnVisualforceOrigin(
        "https://acme--uat--c.sandbox.vf.force.com",
        "acme.lightning.force.com"
      )
    ).toBe(false);
    expect(
      isOwnVisualforceOrigin("not a url", "acme.lightning.force.com")
    ).toBe(false);
  });

  it("has no namespace prefix when unpackaged", () => {
    expect(namespacePrefix()).toBe("");
  });
});
