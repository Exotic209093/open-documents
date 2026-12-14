import { readFileSync } from "node:fs";
import {
  initSync,
  WasmDocument,
  WasmFont,
  WasmLaidOut,
  WasmPageOptions,
  WasmRenderOptions
} from "../engine/docifyGlue.mjs";
import {
  chromeBox,
  extractChrome,
  needsCjkFonts,
  pageSettings
} from "./html.mjs";
import { loadImages } from "./images.mjs";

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

  return async function render({ html, format, ...opts }) {
    const started = performance.now();
    if (
      format === "docx" &&
      typeof WasmLaidOut.prototype.toDocx !== "function"
    ) {
      return {
        status: 501,
        error: "This Docify build does not support DOCX output"
      };
    }

    const parts = extractChrome(html);
    const { images, warnings } = await loadImages(
      parts.images,
      allowRemoteImages
    );
    const { size, landscape, margin } = pageSettings(opts);

    let doc = new WasmDocument(parts.html);
    let page;
    let options;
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

      laid = doc.layout(options);
      return {
        bytes: format === "docx" ? laid.toDocx() : laid.toPdf(),
        pageCount: laid.pageCount(),
        ms: Math.round(performance.now() - started),
        warnings
      };
    } finally {
      laid?.free();
      options?.free();
      page?.free();
      doc.free();
    }
  };
}
