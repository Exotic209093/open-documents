import { readFileSync } from "node:fs";
import * as glue from "../engine/docifyGlue.mjs";
import {
  docxTimestamp,
  documentProperties,
  hasDocumentProperties,
  withDocxProperties
} from "../engine/docxProperties.mjs";
import { chartDrawer } from "./charts.mjs";
import {
  chromeBox,
  docxToHtml,
  drawCharts,
  extractChrome,
  hasCharts,
  needsCjkFonts,
  pageSettings
} from "./html.mjs";
import { loadImages } from "./images.mjs";

const {
  initSync,
  WasmDocument,
  WasmFont,
  WasmLaidOut,
  WasmPageOptions,
  WasmPdfOptions,
  WasmRenderOptions,
  WasmWatermarkOptions
} = glue;
const engineFile = (name) =>
  readFileSync(new URL(`../engine/${name}`, import.meta.url));

export function createRenderer(allowRemoteImages) {
  initSync({ module: engineFile("docify_wasm_bg.wasm") });
  const regular = new WasmFont(engineFile("Outfit-Regular.ttf"));
  const bold = new WasmFont(engineFile("Outfit-Bold.ttf"));
  const fallback = new WasmFont(engineFile("DejaVuSans.ttf"));
  // Loaded once per worker (4.3 MiB of WASM memory) so the first CJK document is not slower.
  // Added only when the HTML needs them, like odDocify, so both renderers pick the same glyphs.
  const cjk = ["NotoSansCJK-OD.ttf", "NotoSansKR-OD.ttf"].map(
    (file) => new WasmFont(engineFile(file))
  );
  // Chart labels use the engine's fallback font, plus the CJK fonts when a label needs them.
  let draw;
  let chartFonts;
  async function chartsAsImages(html) {
    draw ??= await chartDrawer("DejaVu Sans");
    chartFonts ??= {
      base: [engineFile("DejaVuSans.ttf")],
      cjk: ["DejaVuSans.ttf", "NotoSansCJK-OD.ttf", "NotoSansKR-OD.ttf"].map(
        engineFile
      )
    };
    return drawCharts(html, (svg, width) =>
      draw(svg, width, needsCjkFonts(svg) ? chartFonts.cjk : chartFonts.base)
    );
  }

  return async function render({ docx, ...request }) {
    const started = performance.now();
    if (!docx) return layout(request, started, allowRemoteImages);
    if (typeof glue.importDocx !== "function") {
      return {
        status: 501,
        error: "This Docify build does not support Word import"
      };
    }
    let imported;
    try {
      imported = JSON.parse(glue.importDocx(docx, true));
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      // Importer messages can include document content.
      return { status: 400, error: "docxBase64 is not a readable Word file" };
    }
    // Pictures come from the file; a linked picture is never fetched.
    return layout({ ...docxToHtml(imported), format: "pdf" }, started, false);
  };

  async function layout(
    { html, format, watermark, properties, ...opts },
    started,
    allowRemote
  ) {
    if (
      format === "docx" &&
      typeof WasmLaidOut.prototype.toDocx !== "function"
    ) {
      return {
        status: 501,
        error: "This Docify build does not support DOCX output"
      };
    }

    const charts = hasCharts(html)
      ? await chartsAsImages(html)
      : { html, warnings: [] };
    const parts = extractChrome(charts.html);
    const loaded = await loadImages(parts.images, allowRemote);
    const { images } = loaded;
    const warnings = [...charts.warnings, ...loaded.warnings];
    const { size, landscape, margin } = pageSettings(opts);

    const props = documentProperties(properties);
    let doc = new WasmDocument(parts.html);
    let page;
    let options;
    let mark;
    let pdfOptions;
    let laid;
    try {
      if (parts.css) doc = doc.withCss(parts.css);
      doc = doc.withFont("Outfit", 400, false, regular);
      doc = doc.withFont("Outfit", 700, false, bold);
      doc = doc.withFallbackFont(fallback);
      if (needsCjkFonts(html)) {
        for (const font of cjk) doc = doc.withFallbackFont(font);
      }
      for (const [name, bytes] of images) doc = doc.withAsset(name, bytes);
      for (const [name, value] of parts.qrs)
        doc = doc.withQrAsset(name, value, 4);
      for (const [name, value] of parts.barcodes) {
        doc = doc.withCode128Asset(name, value, 2, 60);
      }

      page = new WasmPageOptions();
      page.setSize(size);
      page.setLandscape(landscape);
      page.setMargins(margin, margin, margin, margin);
      options = new WasmRenderOptions();
      options.setPage(page);
      if (parts.header) options.setHeader(chromeBox(parts.header, opts), true);
      if (parts.footer) options.setFooter(chromeBox(parts.footer, opts), true);
      if (watermark) {
        // Diagonal, light grey, on every page (the engine's defaults, in the document font).
        mark = new WasmWatermarkOptions(watermark);
        mark.setFontFamily(["Outfit"]);
        options.setWatermark(mark);
      }

      laid = doc.layout(options);
      let bytes;
      if (format === "docx") {
        // The engine writes only the dates in docProps/core.xml, so the properties are added after.
        bytes = withDocxProperties(laid.toDocx(), props, docxTimestamp());
      } else if (hasDocumentProperties(props)) {
        pdfOptions = new WasmPdfOptions();
        if (props.title) pdfOptions.setTitle(props.title);
        if (props.author) pdfOptions.addAuthor(props.author);
        if (props.subject) pdfOptions.setSubject(props.subject);
        if (props.lang) pdfOptions.setLang(props.lang);
        bytes = laid.toPdfWithOptions(pdfOptions);
      } else {
        bytes = laid.toPdf();
      }
      return {
        bytes,
        pageCount: laid.pageCount(),
        ms: Math.round(performance.now() - started),
        warnings,
        watermark: Boolean(watermark)
      };
    } finally {
      laid?.free();
      pdfOptions?.free();
      mark?.free();
      options?.free();
      page?.free();
      doc.free();
    }
  }
}
