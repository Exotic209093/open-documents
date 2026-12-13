jest.mock(
  "../docifyGlue",
  () => {
    const laid = {
      pageCount: jest.fn(() => 3),
      toPdf: jest.fn(() => new Uint8Array([37, 80, 68, 70])),
      toPdfWithOptions: jest.fn(() => new Uint8Array([37, 80, 68, 70, 45])),
      toSvgPage: jest.fn((i) => `<svg data-page="${i}"></svg>`),
      toPngPage: jest.fn(() => new Uint8Array([137, 80, 78, 71])),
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
      layout: jest.fn(() => laid),
      free: jest.fn()
    };
    const options = {
      setPage: jest.fn(),
      setHeader: jest.fn(),
      setFooter: jest.fn(),
      setDpi: jest.fn(),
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
      WasmDocument: jest.fn(() => doc),
      WasmFont: jest.fn(() => ({})),
      WasmPageOptions: jest.fn(() => page),
      WasmRenderOptions: jest.fn(() => options),
      WasmPdfOptions: jest.fn(() => ({ setTitle: jest.fn(), free: jest.fn() })),
      __mocks: { laid, doc, options, page }
    };
  },
  { virtual: true }
);

import {
  chromeBox,
  extractChrome,
  loadEngine,
  engineInfo,
  renderPdf,
  renderPngPages,
  renderSvgPages,
  toBase64
} from "c/odDocify";
import init, { WasmDocument } from "../docifyGlue";

const { __mocks } = jest.requireMock("../docifyGlue");

const MERGED = `<!DOCTYPE html><html><head><style data-od-native="true">@page { size: A4; } .od-header { position: running(odHeader); }</style><style>h1 { color: red; }</style></head><body>
<div class="od-header">Quote</div>
<h1>Hello</h1>
<img src="/sfc/servlet.shepherd/version/download/068000000000001">
<img class="od-qr" src="od-qr:1" data-od-qr="https://example.com/r/1" alt="QR code">
<div class="od-footer">Page <span class="od-page"></span> of <span class="od-pages"></span></div>
</body></html>`;

describe("c-od-docify", () => {
  beforeEach(() => {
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

  it("loads the engine once and reports load time", async () => {
    await Promise.all([loadEngine(), loadEngine()]);
    expect(init).toHaveBeenCalledTimes(1);
    expect(engineInfo().loaded).toBe(true);
    expect(typeof engineInfo().loadMs).toBe("number");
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

  it("falls back to A4 for unknown page sizes", async () => {
    await renderPdf(MERGED, { pageSize: "A3" });
    expect(__mocks.page.setSize).toHaveBeenCalledWith("a4");
  });

  it("reports images it could not load as warnings and still renders", async () => {
    global.fetch = jest.fn((url) => {
      if (String(url).includes("shepherd")) {
        return Promise.resolve({ ok: false, status: 404 });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(4))
      });
    });
    const result = await renderPdf(MERGED, {});
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("HTTP 404");
  });

  it("renders PNG preview pages as data URLs, limited by maxPages", async () => {
    const result = await renderPngPages(MERGED, {}, { maxPages: 2, scale: 2 });
    expect(result.pageCount).toBe(3);
    expect(result.pages).toHaveLength(2);
    expect(result.pages[0]).toMatch(/^data:image\/png;base64,/);
    expect(__mocks.options.setDpi).toHaveBeenCalledWith(192);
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
});
