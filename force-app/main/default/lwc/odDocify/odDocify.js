/**
 * odDocify: the in-browser renderer.
 *
 * Loads the Docify WebAssembly engine from the odDocify static resource once per page, then turns
 * merged HTML (from ODMergeService) into PDF bytes or SVG pages without the data leaving the browser.
 * See docs/contracts.md ("odDocify interface").
 */
import ENGINE_URL from "@salesforce/resourceUrl/odDocify";
import FONTS_URL from "@salesforce/resourceUrl/odDocifyFonts";
import CJK_FONTS_URL from "@salesforce/resourceUrl/odDocifyFontsCjk";
import PDF_LIB_URL from "@salesforce/resourceUrl/odPdfLib";
import { loadScript } from "lightning/platformResourceLoader";
import TEMPLATE_OBJECT from "@salesforce/schema/Document_Template__c";
import getFileImage from "@salesforce/apex/ODFileImageController.getImage";
import init, {
  importDocx as importDocxJson,
  WasmDocument,
  WasmFont,
  WasmPageOptions,
  WasmRenderOptions,
  WasmPdfOptions,
  WasmWatermarkOptions
} from "./docifyGlue";

const PX_PER_MM = 96 / 25.4;
const PAGE_SIZES = { A4: "a4", LETTER: "letter", LEGAL: "legal" };
const IMAGE_FETCH_TIMEOUT_MS = 8000;

let enginePromise;
const state = {
  loaded: false,
  loadMs: null,
  fetchMs: null,
  compileMs: null,
  error: null,
  fonts: null,
  version: "docify"
};

function now() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

async function fetchBytes(url) {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Downloads the font files. Never rejects: fonts are optional, since the engine has built-in
 * Outfit, Liberation Serif and Liberation Mono. These add bold weights and a wide-coverage
 * fallback (accents, Greek, Cyrillic, Arabic, …).
 * @returns {Promise<Object<string, Uint8Array|null>>}
 */
async function fetchFontBytes() {
  const files = {
    // Registering any Outfit face replaces the built-in default family, so register both weights.
    outfitRegular: "Outfit-Regular.ttf",
    outfitBold: "Outfit-Bold.ttf",
    dejaVu: "DejaVuSans.ttf"
  };
  const bytes = {};
  await Promise.all(
    Object.entries(files).map(async ([key, file]) => {
      try {
        bytes[key] = await fetchBytes(`${FONTS_URL}/${file}`);
      } catch {
        // A missing font only lowers fidelity; the engine falls back to its built-in faces.
        bytes[key] = null;
      }
    })
  );
  return bytes;
}

/** Turns downloaded font bytes into engine fonts. Needs the engine to be initialised. */
function toFonts(bytes) {
  const fonts = {};
  Object.entries(bytes).forEach(([key, data]) => {
    try {
      fonts[key] = data ? new WasmFont(data) : null;
    } catch {
      fonts[key] = null;
    }
  });
  return fonts;
}

// Han, kana, hangul, CJK punctuation and full-width forms.
const CJK_TEXT =
  /[\u1100-\u11ff\u3000-\u30ff\u3130-\u318f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/;
let cjkFontsPromise;

/**
 * Chinese, Japanese and Korean fallback fonts (Noto Sans subsets, 2.6 MB zipped). Loaded only the
 * first time a document contains such text.
 */
function loadCjkFonts() {
  if (!cjkFontsPromise) {
    cjkFontsPromise = Promise.all(
      ["NotoSansCJK-OD.ttf", "NotoSansKR-OD.ttf"].map((file) =>
        fetchBytes(`${CJK_FONTS_URL}/${file}`).then(
          (bytes) => new WasmFont(bytes)
        )
      )
    ).catch((e) => {
      cjkFontsPromise = undefined;
      throw e;
    });
  }
  return cjkFontsPromise;
}

/** True when the HTML contains Chinese, Japanese or Korean characters. */
export function needsCjkFonts(html) {
  return CJK_TEXT.test(String(html || ""));
}

/**
 * Loads the engine. Idempotent: every caller shares one load per page, and the compiled module is
 * kept for the rest of the page session. Callers start it on a signal of intent (see
 * odGenerateDocument), never on page load, so pages that never generate download nothing.
 * @returns {Promise<{loaded: boolean, loadMs: number, fetchMs: number, compileMs: number, version: string}>}
 */
export function loadEngine() {
  if (!enginePromise) {
    const started = now();
    // The fonts download while the engine downloads and compiles; only turning them into engine
    // fonts has to wait for the engine.
    const fontBytes = fetchFontBytes();
    // Files inside a zip static resource are not served as application/wasm, so streaming
    // compilation is unavailable: fetch the bytes and compile them directly.
    const engine = fetchBytes(`${ENGINE_URL}/docify_wasm_bg.wasm`).then(
      (bytes) => {
        const fetched = now();
        state.fetchMs = Math.round(fetched - started);
        return init({ module_or_path: bytes }).then(() => {
          state.compileMs = Math.round(now() - fetched);
        });
      }
    );
    enginePromise = Promise.all([engine, fontBytes])
      .then(([, bytes]) => {
        state.fonts = toFonts(bytes);
        state.loaded = true;
        state.error = null;
        state.loadMs = Math.round(now() - started);
        return engineInfo();
      })
      .catch((error) => {
        state.error = error && error.message ? error.message : String(error);
        enginePromise = undefined;
        throw new Error(`The document engine could not load: ${state.error}`);
      });
  }
  return enginePromise;
}

/**
 * loadMs: start of loadEngine() to ready (engine and fonts). fetchMs: downloading the engine.
 * compileMs: compiling and instantiating it.
 * @returns {{loaded: boolean, loadMs: number|null, fetchMs: number|null, compileMs: number|null,
 *   version: string, error: string|null}}
 */
export function engineInfo() {
  return {
    loaded: state.loaded,
    loadMs: state.loadMs,
    fetchMs: state.fetchMs,
    compileMs: state.compileMs,
    version: state.version,
    error: state.error
  };
}

/** True once loadEngine() has been called on this page (whether or not it has finished). */
export function engineStarted() {
  return !!enginePromise || state.loaded;
}

function pageOptions(opts = {}) {
  const page = new WasmPageOptions();
  const size = PAGE_SIZES[String(opts.pageSize || "A4").toUpperCase()] || "a4";
  page.setSize(size);
  page.setLandscape(
    String(opts.orientation || "").toLowerCase() === "landscape"
  );
  const marginMm =
    opts.marginMm === undefined || opts.marginMm === null
      ? 20
      : Number(opts.marginMm);
  const m = Math.max(0, marginMm) * PX_PER_MM;
  page.setMargins(m, m, m, m);
  return page;
}

// Page widths in CSS pixels (96 per inch), portrait.
const PAGE_WIDTH_PX = { a4: 794, letter: 816, legal: 816 };
const PAGE_HEIGHT_PX = { a4: 1123, letter: 1056, legal: 1344 };

/**
 * Docify lays running chrome across the whole page from its left edge (like Chromium's header
 * templates), with no definite width. Wrap it in a box as wide as the page, padded by the page
 * margins, so it lines up with the body and percentage widths inside it resolve.
 */
export function chromeBox(html, opts = {}) {
  const size = PAGE_SIZES[String(opts.pageSize || "A4").toUpperCase()] || "a4";
  const landscape =
    String(opts.orientation || "").toLowerCase() === "landscape";
  const width = landscape ? PAGE_HEIGHT_PX[size] : PAGE_WIDTH_PX[size];
  const marginMm =
    opts.marginMm === undefined || opts.marginMm === null
      ? 20
      : Number(opts.marginMm);
  const m = Math.max(0, marginMm) * PX_PER_MM;
  return `<div style="box-sizing:border-box;width:${width}px;padding:0 ${m}px">${html}</div>`;
}

/**
 * Splits running chrome out of the merged document: .od-header and .od-footer become Docify page
 * chrome, with .od-page / .od-pages turned into the engine's {{page}} / {{pages}} counters.
 */
export function extractChrome(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  // Docify takes author CSS through withCss (a <style> element is treated as metadata and
  // ignored), and running header/footer chrome cascades with the same stylesheets as the body.
  // <style data-od-native> holds page setup and running-element CSS for the native renderer only;
  // this renderer sets page size, margins and chrome through its own options instead.
  const styleEls = Array.from(doc.querySelectorAll("style"));
  const css = styleEls
    .filter((s) => !s.hasAttribute("data-od-native"))
    .map((s) => s.textContent)
    .join("\n");
  styleEls.forEach((s) => s.remove());
  const take = (selector) => {
    const el = doc.querySelector(selector);
    if (!el) {
      return null;
    }
    el.querySelectorAll(".od-page").forEach((s) => s.replaceWith("{{page}}"));
    el.querySelectorAll(".od-pages").forEach((s) => s.replaceWith("{{pages}}"));
    el.remove();
    // Serialises a detached element of a DOMParser document, not component DOM.
    // eslint-disable-next-line @lwc/lwc/no-inner-html
    return el.outerHTML;
  };
  // Collect images, QR codes and barcodes before the header and footer are lifted out, so assets
  // used only in running chrome are registered too.
  const images = Array.from(doc.querySelectorAll("img[src]"))
    .map((img) => img.getAttribute("src"))
    .filter(
      (src) =>
        src &&
        !src.startsWith("data:") &&
        !src.startsWith("od-qr:") &&
        !src.startsWith("od-bc:")
    );
  const qrs = Array.from(doc.querySelectorAll("img[data-od-qr]")).map(
    (img) => ({
      name: img.getAttribute("src"),
      value: img.getAttribute("data-od-qr")
    })
  );
  const barcodes = Array.from(doc.querySelectorAll("img[data-od-barcode]")).map(
    (img) => ({
      name: img.getAttribute("src"),
      value: img.getAttribute("data-od-barcode")
    })
  );
  const header = take(".od-header");
  const footer = take(".od-footer");
  return {
    // Serialises the DOMParser document, not component DOM.
    // eslint-disable-next-line @lwc/lwc/no-inner-html
    html: "<!DOCTYPE html>" + doc.documentElement.outerHTML,
    css,
    header,
    footer,
    images: Array.from(new Set(images)),
    qrs,
    barcodes
  };
}

/** Pixels per CSS pixel of a chart drawn to an image, so it stays sharp when printed. */
const CHART_SCALE = 2;

function loadSvgImage(svg) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("the browser could not read it"));
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
}

async function svgToPng(svg, width, height) {
  const img = await loadSvgImage(svg);
  const canvas = document.createElement("canvas");
  canvas.width = width * CHART_SCALE;
  canvas.height = height * CHART_SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("no canvas");
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/**
 * Charts from {{chart}} (docs/contracts.md, Charts) are inline SVG, which Docify does not draw.
 * Each one is drawn onto a canvas and replaced by a PNG image of the same size. A chart that
 * can't be drawn shows its fallback table instead, with a warning.
 */
export async function drawCharts(html, warnings) {
  if (!html || !html.includes("od-chart-svg")) {
    return html;
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const svgs = Array.from(doc.querySelectorAll("svg.od-chart-svg"));
  if (!svgs.length) {
    return html;
  }
  const serializer = new XMLSerializer();
  let failed = 0;
  for (const svg of svgs) {
    const width = Number(svg.getAttribute("width")) || 480;
    const height = Number(svg.getAttribute("height")) || 240;
    try {
      // eslint-disable-next-line no-await-in-loop
      const src = await svgToPng(
        serializer.serializeToString(svg),
        width,
        height
      );
      const img = doc.createElement("img");
      img.setAttribute("class", "od-chart-img");
      img.setAttribute("src", src);
      // The chart's type and values, from the aria-label ODChart sets.
      img.setAttribute("alt", svg.getAttribute("aria-label") || "Chart");
      img.setAttribute("style", `width:${width}px;height:${height}px`);
      svg.replaceWith(img);
    } catch {
      failed++;
      const table = svg.parentNode?.querySelector("table.od-chart-table");
      if (table) {
        table.removeAttribute("style");
      }
      svg.remove();
    }
  }
  if (failed) {
    warnings.push(
      failed === 1
        ? "A chart could not be drawn, so it is shown as a table."
        : `${failed} charts could not be drawn, so they are shown as tables.`
    );
  }
  // Serialises the DOMParser document, not component DOM.
  // eslint-disable-next-line @lwc/lwc/no-inner-html
  return "<!DOCTYPE html>" + doc.documentElement.outerHTML;
}

/** A Salesforce Files download URL: version (068) or document (069) Id. */
const FILE_IMAGE_URL =
  /^(?:https:\/\/[^/]+)?\/sfc\/servlet\.shepherd\/(version|document)\/download\/((?:068|069)[A-Za-z0-9]{12,15})(?:[?#].*)?$/;
const fileImages = new Map();
let fileImageQueue = Promise.resolve();

function fromBase64(base64) {
  const binary = atob(base64 || "");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Loads a Salesforce Files image through Apex. On the Lightning domain the download URL redirects
 * to the org's file domain, which CORS blocks for fetch(). Calls run one at a time, so several
 * large images are not sent back in one response; versions (068) are cached for the page.
 */
function loadFileImage(fileId, cache) {
  if (cache && fileImages.has(fileId)) {
    return fileImages.get(fileId);
  }
  const result = fileImageQueue
    .catch(() => undefined)
    .then(() => getFileImage({ fileId }))
    .then((image) => {
      if (!image || !image.base64) {
        throw new Error("the File has no image data");
      }
      return fromBase64(image.base64);
    })
    .catch((e) => {
      fileImages.delete(fileId);
      const message =
        (e && e.body && e.body.message) || (e && e.message) || String(e);
      const error = new Error(message);
      // ODFileImageController returns images up to 3 MB; the upload bridge reads larger ones.
      error.tooLarge = /larger than 3 MB/i.test(message);
      throw error;
    });
  fileImageQueue = result;
  if (cache) {
    fileImages.set(fileId, result);
  }
  return result;
}

async function fetchImage(src) {
  const file = FILE_IMAGE_URL.exec(String(src || "").trim());
  if (file) {
    return loadFileImage(file[2], file[1] === "version");
  }
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = null;
  if (controller) {
    // A network timeout, not UI timing.
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
  }
  try {
    const response = await fetch(src, {
      credentials: "same-origin",
      signal: controller ? controller.signal : undefined
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

// {{image}} with a ContentVersion Id, as the merge engine writes it.
const FILE_SRC =
  /^\/sfc\/servlet\.shepherd\/version\/download\/(068[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?)$/;
// A ContentVersion's content never changes, so bytes read once serve every later render on the
// page (the preview, then the PDF). Capped so a page that renders many documents stays small.
const FILE_CACHE_LIMIT_BYTES = 64 * 1024 * 1024;
const fileCache = new Map();
let fileCacheBytes = 0;

function cacheFile(contentVersionId, bytes) {
  if (fileCacheBytes + bytes.length <= FILE_CACHE_LIMIT_BYTES) {
    fileCache.set(contentVersionId, bytes);
    fileCacheBytes += bytes.length;
  }
}

/** Empties the Salesforce Files cache. For tests. */
export function clearFileCache() {
  fileCache.clear();
  fileCacheBytes = 0;
  fileImages.clear();
}

/**
 * Fetches every image of a document. Salesforce Files are read through Apex (loadFileImage) and,
 * when they are over its 3 MB limit, through the upload bridge.
 * @returns {Promise<Map<string, Uint8Array>>} src to bytes; failures are added to warnings
 */
async function loadImages(srcs, warnings) {
  const loaded = new Map();
  const viaBridge = new Map();
  await Promise.all(
    srcs.map(async (src) => {
      const file = FILE_SRC.exec(src);
      if (file && fileCache.has(file[1])) {
        loaded.set(src, fileCache.get(file[1]));
        return;
      }
      try {
        const bytes = await fetchImage(src);
        loaded.set(src, bytes);
        if (file) {
          cacheFile(file[1], bytes);
        }
      } catch (e) {
        // A ContentVersion over the Apex limit, or a network or CORS failure (TypeError), is read
        // through the bridge; a File that is missing, not visible or not an image is not.
        if (file && (e.tooLarge || e instanceof TypeError)) {
          viaBridge.set(src, file[1]);
        } else {
          warnings.push(`Image not loaded (${src}): ${e.message}`);
        }
      }
    })
  );
  if (viaBridge.size) {
    let files;
    try {
      files = await fetchFiles(Array.from(viaBridge.values()));
    } catch (e) {
      files = new Map();
      viaBridge.forEach((cv) => files.set(cv, { error: e.message }));
    }
    viaBridge.forEach((cv, src) => {
      const result = files.get(cv) || { error: "not returned" };
      if (result.bytes) {
        loaded.set(src, result.bytes);
        cacheFile(cv, result.bytes);
      } else {
        warnings.push(`Image not loaded (${src}): ${result.error}`);
      }
    });
  }
  return loaded;
}

async function buildDocument(html, opts) {
  await loadEngine();
  const warnings = [];
  const parts = extractChrome(await drawCharts(html, warnings));
  let doc = new WasmDocument(parts.html);
  if (parts.css) {
    doc = doc.withCss(parts.css);
  }
  const fonts = state.fonts || {};
  if (fonts.outfitRegular && fonts.outfitBold) {
    doc = doc.withFont("Outfit", 400, false, fonts.outfitRegular);
    doc = doc.withFont("Outfit", 700, false, fonts.outfitBold);
  }
  if (fonts.dejaVu) {
    doc = doc.withFallbackFont(fonts.dejaVu);
  }
  if (needsCjkFonts(html)) {
    try {
      const cjk = await loadCjkFonts();
      cjk.forEach((font) => {
        doc = doc.withFallbackFont(font);
      });
    } catch (e) {
      warnings.push(
        `Chinese, Japanese or Korean fonts could not be loaded: ${e.message}`
      );
    }
  }
  const images = await loadImages(parts.images, warnings);
  images.forEach((bytes, src) => {
    doc = doc.withAsset(src, bytes);
  });
  parts.qrs.forEach(({ name, value }) => {
    if (name && value) {
      doc = doc.withQrAsset(name, value, 4);
    }
  });
  (parts.barcodes || []).forEach(({ name, value }) => {
    if (name && value) {
      // Code 128: 2 px narrowest bar, 60 px tall. Non-ASCII leaves the image empty and the
      // engine reports it as a diagnostic.
      doc = doc.withCode128Asset(name, value, 2, 60);
    }
  });
  const options = new WasmRenderOptions();
  options.setPage(pageOptions(opts));
  if (parts.header) {
    options.setHeader(chromeBox(parts.header, opts), true);
  }
  if (parts.footer) {
    options.setFooter(chromeBox(parts.footer, opts), true);
  }
  const watermark = String(opts.watermark || "").trim();
  if (watermark) {
    // Diagonal on every page with the engine's defaults (black at 15% opacity), in the document
    // font, as the hosted renderer draws it. setWatermark copies the options, so free them here.
    const mark = new WasmWatermarkOptions(watermark);
    try {
      if (fonts.outfitRegular && fonts.outfitBold) {
        mark.setFontFamily(["Outfit"]);
      }
      options.setWatermark(mark);
    } finally {
      mark.free();
    }
  }
  return { doc, options, warnings };
}

function layout(doc, options) {
  try {
    return doc.layout(options);
  } finally {
    doc.free();
    options.free();
  }
}

/**
 * Renders merged HTML to a PDF.
 * @param {string} html full HTML document from ODMergeService
 * @param {{pageSize?: string, orientation?: string, marginMm?: number, title?: string, watermark?: string}} opts
 *   watermark: text drawn diagonally on every page (blank: none); renderDocx and the previews take it too
 * @returns {Promise<{bytes: Uint8Array, pageCount: number, ms: number, diagnostics: string[], warnings: string[]}>}
 */
export async function renderPdf(html, opts = {}) {
  const started = now();
  const { doc, options, warnings } = await buildDocument(html, opts);
  const laid = layout(doc, options);
  try {
    let bytes;
    if (opts.title) {
      const pdfOptions = new WasmPdfOptions();
      pdfOptions.setTitle(opts.title);
      bytes = laid.toPdfWithOptions(pdfOptions);
      pdfOptions.free();
    } else {
      bytes = laid.toPdf();
    }
    return {
      bytes,
      pageCount: laid.pageCount(),
      ms: Math.round(now() - started),
      diagnostics: laid.diagnostics(),
      warnings
    };
  } finally {
    laid.free();
  }
}

/**
 * Renders merged HTML to a Word (.docx) file with the same layout engine.
 * @returns {Promise<{bytes: Uint8Array, ms: number, diagnostics: string[], warnings: string[]}>}
 */
export async function renderDocx(html, opts = {}) {
  const started = now();
  const { doc, options, warnings } = await buildDocument(html, opts);
  const laid = layout(doc, options);
  try {
    return {
      bytes: laid.toDocx(),
      pageCount: laid.pageCount(),
      ms: Math.round(now() - started),
      diagnostics: laid.diagnostics(),
      warnings
    };
  } finally {
    laid.free();
  }
}

const SEVERITY_ORDER = { loss: 0, changed: 1, info: 2 };

/**
 * The distinct pictures in an import result, once each (keyed by the importer's sha8), with the
 * data URI used for them in the template HTML and their decoded size.
 * @returns {{sha8: string, mime: string, base64: string, src: string, sizeBytes: number}[]}
 */
export function importedImages(result) {
  const seen = new Map();
  ((result && result.images) || []).forEach((img) => {
    if (!img || !img.sha8 || seen.has(img.sha8)) {
      return;
    }
    const base64 = String(img.base64 || "");
    const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
    seen.set(img.sha8, {
      sha8: img.sha8,
      mime: img.mime,
      base64,
      src: `data:${img.mime};base64,${base64}`,
      sizeBytes: Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
    });
  });
  return Array.from(seen.values());
}

const INLINE_TAG = /^<(\/?)(a|b|em|i|s|span|strong|sub|sup|u)(?:\s[^>]*)?>$/i;
const PLAIN_PATH = /^[A-Za-z_][\w.]*$/;
const NOT_FIELDS = new Set(["else", "this", "pageNumber", "pageCount"]);

/**
 * Joins merge tags that Word formatting split across runs, such as `{{Quan<strong>tity}}</strong>`.
 * The whole tag text moves into the element where the tag starts (the first character's formatting
 * wins) and inline elements the move leaves empty are dropped, so the markup stays balanced. Only
 * tags interrupted by inline elements are joined; whole tags, tags that cross block markup and
 * triple-stash tags are left as they are.
 * @param {string} html
 * @returns {{html: string, joined: string[]}} the HTML, and the inside of each tag it joined
 */
export function joinSplitTags(html) {
  const tokens = String(html || "").split(/(<[^>]*>)/);
  const joined = [];
  // Odd indexes are markup. A segment is a run of text tokens with only inline markup between them.
  let i = 0;
  while (i < tokens.length) {
    const texts = [];
    let j = i;
    for (; j < tokens.length; j++) {
      if (j % 2 === 0) {
        texts.push(j);
      } else if (!INLINE_TAG.test(tokens[j])) {
        break;
      }
    }
    joinInSegment(tokens, texts, joined);
    i = j + 1;
  }
  return { html: joined.length ? tokens.join("") : String(html || ""), joined };
}

function joinInSegment(tokens, texts, joined) {
  if (texts.length < 2) {
    return;
  }
  // Each character of the segment's text, as [token index, offset].
  const where = [];
  let text = "";
  texts.forEach((t) => {
    for (let k = 0; k < tokens[t].length; k++) {
      where.push([t, k]);
    }
    text += tokens[t];
  });
  const found = [];
  let pos = text.indexOf("{{");
  while (pos !== -1) {
    if (text[pos + 2] === "{") {
      const end = text.indexOf("}}}", pos + 3);
      pos = end === -1 ? -1 : text.indexOf("{{", end + 3);
    } else {
      const end = text.indexOf("}}", pos + 2);
      if (end === -1) {
        break;
      }
      const inner = text.slice(pos + 2, end);
      if (
        !/[{}]/.test(inner) &&
        text[end + 2] !== "}" &&
        where[pos][0] !== where[end + 1][0]
      ) {
        found.push({ start: pos, end: end + 2, inner });
      }
      pos = text.indexOf("{{", end + 2);
    }
  }
  found.forEach((f) => joined.push(f.inner));
  // Rewrite from the last tag back: a rewrite only changes text at or after its own start, so the
  // offsets of earlier tags stay valid.
  for (let f = found.length - 1; f >= 0; f--) {
    const { start, end, inner } = found[f];
    const [first] = where[start];
    const [last] = where[end - 1];
    const cut = new Map();
    for (let c = start; c < end; c++) {
      const [t, k] = where[c];
      if (!cut.has(t)) {
        cut.set(t, [k, k + 1]);
      } else {
        cut.get(t)[1] = k + 1;
      }
    }
    const emptied = new Set();
    cut.forEach(([from, to], t) => {
      tokens[t] =
        tokens[t].slice(0, from) +
        (t === first ? `{{${inner}}}` : "") +
        tokens[t].slice(to);
      if (!tokens[t]) {
        emptied.add(t);
      }
    });
    dropEmptied(tokens, first, last, emptied);
  }
}

/**
 * Drops inline elements that open after token `first`, up to `last`, and hold nothing now that the
 * join emptied them. Elements that were empty before (such as bookmark anchors) stay.
 */
function dropEmptied(tokens, first, last, emptied) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let t = first + 1; t <= last; t += 2) {
      const open = INLINE_TAG.exec(tokens[t]);
      if (!open || open[1]) {
        continue;
      }
      let n = t + 1;
      let joinedInside = false;
      while (n < tokens.length && tokens[n] === "") {
        joinedInside = joinedInside || emptied.has(n);
        n++;
      }
      const close = INLINE_TAG.exec(tokens[n] || "");
      if (
        joinedInside &&
        n % 2 === 1 &&
        close &&
        close[1] &&
        close[2].toLowerCase() === open[2].toLowerCase()
      ) {
        tokens[t] = "";
        tokens[n] = "";
        emptied.add(t).add(n);
        changed = true;
      }
    }
  }
}

/**
 * The importer's tags plus each joined plain field tag it did not list.
 * @param {object[]} tags the importer's tags
 * @param {string[]} joined the inside of each tag joinSplitTags joined
 */
function withJoinedTags(tags, joined) {
  const listed = new Set(tags.map((t) => t.path));
  const added = new Map();
  joined.forEach((inner) => {
    const path = inner.trim();
    if (!PLAIN_PATH.test(path) || NOT_FIELDS.has(path) || listed.has(path)) {
      return;
    }
    const tag = added.get(path);
    if (tag) {
      tag.occurrences++;
    } else {
      added.set(path, {
        path,
        syntax: "idoc",
        original: `{{${path}}}`,
        occurrences: 1,
        renamed: false
      });
    }
  });
  return [...tags, ...added.values()];
}

/**
 * Turns the importer's template-mode body into Open Documents template HTML: inline images,
 * Word headers and footers as .od-header / .od-footer, page number fields as .od-page / .od-pages.
 * Merge fields are already {{Path}} tokens; ones Word formatting split are joined (joinSplitTags).
 * @param {object} result the importer's JSON result
 * @param {string[]} [joined] receives the inside of each tag that was joined
 */
export function docxBodyToTemplate(result, joined = []) {
  const images = new Map(
    importedImages(result).map((img) => [img.sha8, img.src])
  );
  const whole = joinSplitTags(result.body);
  joined.push(...whole.joined);
  let html = whole.html;
  html = html.replace(
    /\{\{idoc_image 'img-([0-9a-f]{8})'\}\}/g,
    (m, sha) => images.get(sha) || ""
  );
  html = html.replace(
    /\{\{#section name="(header|footer)"(?: firstPage="skip")?\}\}([\s\S]*?)\{\{\/section\}\}/g,
    (m, kind, inner) => `<div class="od-${kind}">${inner}</div>`
  );
  html = html.replace(/\{\{pageNumber\}\}/g, '<span class="od-page"></span>');
  html = html.replace(/\{\{pageCount\}\}/g, '<span class="od-pages"></span>');
  return html;
}

/**
 * Imports a Word file as a template.
 * @param {File|Blob|ArrayBuffer|Uint8Array} file
 * @returns {Promise<{html: string, css: string, pageSize: string, orientation: string, marginMm: number,
 *   warnings: {severity: string, message: string, count: number}[],
 *   tags: {path: string, syntax: string, original: string, occurrences: number, renamed: boolean}[],
 *   images: {sha8: string, mime: string, base64: string, src: string, sizeBytes: number}[], ms: number}>}
 */
export async function importDocx(file) {
  const started = now();
  await loadEngine();
  let bytes;
  if (file instanceof Uint8Array) {
    bytes = file;
  } else if (file instanceof ArrayBuffer) {
    bytes = new Uint8Array(file);
  } else {
    bytes = new Uint8Array(await file.arrayBuffer());
  }
  const result = JSON.parse(importDocxJson(bytes, false));
  const setup = result.pageSetup || {};
  const marginsCm = [
    setup.marginTopCm,
    setup.marginRightCm,
    setup.marginBottomCm,
    setup.marginLeftCm
  ].filter((n) => typeof n === "number");
  const marginMm = marginsCm.length
    ? Math.round((Math.min(...marginsCm) * 10 + Number.EPSILON) * 10) / 10
    : 20;
  const joined = [];
  const html = docxBodyToTemplate(result, joined);
  return {
    html,
    css: "",
    // Only pictures the HTML uses; Template Studio stores each one as a File.
    images: importedImages(result).filter((img) => html.includes(img.src)),
    pageSize: setup.pageSize || "A4",
    orientation: setup.orientation || "Portrait",
    marginMm,
    warnings: (result.warnings || [])
      .map((w) => ({
        severity: w.severity,
        code: w.code,
        message: w.message,
        count: w.count || 1
      }))
      .sort(
        (a, b) =>
          (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3)
      ),
    // Page number fields become .od-page / .od-pages, not merge fields.
    tags: withJoinedTags(
      (result.tags || []).filter(
        (t) => t.path !== "pageNumber" && t.path !== "pageCount"
      ),
      joined
    ),
    ms: Math.round(now() - started)
  };
}

let pdfLibPromise;

/**
 * Joins several PDFs into one, in order. pdf-lib (MIT) is loaded from the odPdfLib static
 * resource the first time this runs, so pages that never build a pack don't pay for it.
 * With `titles`, the joined PDF gets one bookmark per part (a document outline pointing at
 * the part's first page) and opens with the bookmarks shown. One part is returned unchanged.
 * @param {Uint8Array[]} parts
 * @param {object} host the calling component (needed by loadScript)
 * @param {{titles?: string[]}} [options] one bookmark title per part; blank: "Part n"
 * @returns {Promise<Uint8Array>}
 */
export async function mergePdfs(parts, host, { titles } = {}) {
  if (!parts || parts.length === 0) {
    throw new Error("Nothing to merge.");
  }
  if (parts.length === 1) {
    return parts[0];
  }
  if (!pdfLibPromise) {
    pdfLibPromise = loadScript(host, `${PDF_LIB_URL}/pdf-lib.min.js`)
      .then(() => window.PDFLib)
      .catch((e) => {
        pdfLibPromise = undefined;
        throw e;
      });
  }
  const PDFLib = await pdfLibPromise;
  const merged = await PDFLib.PDFDocument.create();
  const starts = [];
  for (const bytes of parts) {
    starts.push(merged.getPageCount());
    // eslint-disable-next-line no-await-in-loop
    const src = await PDFLib.PDFDocument.load(bytes);
    // eslint-disable-next-line no-await-in-loop
    const pages = await merged.copyPages(src, src.getPageIndices());
    pages.forEach((p) => merged.addPage(p));
  }
  if (Array.isArray(titles) && titles.length) {
    addOutline(PDFLib, merged, starts, titles);
  }
  return merged.save();
}

/**
 * Writes a flat document outline: one bookmark per part, in order, each opening the part's first
 * page (/Fit), and sets /PageMode /UseOutlines so viewers show the bookmarks. Parts without pages
 * get none. pdf-lib has no outline API, so this uses its low-level objects.
 */
function addOutline(PDFLib, doc, starts, titles) {
  const { PDFName, PDFHexString } = PDFLib;
  const pageCount = doc.getPageCount();
  const entries = [];
  starts.forEach((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : pageCount;
    if (end > start) {
      const title = String(titles[i] || "").trim() || `Part ${i + 1}`;
      entries.push({ start, title });
    }
  });
  if (!entries.length) {
    return;
  }
  const context = doc.context;
  const outlines = context.nextRef();
  const refs = entries.map(() => context.nextRef());
  entries.forEach((entry, i) => {
    const item = context.obj({
      Title: PDFHexString.fromText(entry.title),
      Parent: outlines,
      Dest: [doc.getPage(entry.start).ref, "Fit"]
    });
    if (i > 0) {
      item.set(PDFName.of("Prev"), refs[i - 1]);
    }
    if (i < refs.length - 1) {
      item.set(PDFName.of("Next"), refs[i + 1]);
    }
    context.assign(refs[i], item);
  });
  context.assign(
    outlines,
    context.obj({
      Type: "Outlines",
      First: refs[0],
      Last: refs[refs.length - 1],
      Count: refs.length
    })
  );
  doc.catalog.set(PDFName.of("Outlines"), outlines);
  doc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
}

/**
 * Renders merged HTML to SVG pages for on-screen preview.
 * @returns {Promise<{pages: string[], pageCount: number, ms: number, diagnostics: string[], warnings: string[]}>}
 */
export async function renderSvgPages(html, opts = {}, { maxPages } = {}) {
  const started = now();
  const { doc, options, warnings } = await buildDocument(html, opts);
  const laid = layout(doc, options);
  try {
    const pageCount = laid.pageCount();
    const limit = maxPages ? Math.min(maxPages, pageCount) : pageCount;
    const pages = [];
    for (let i = 0; i < limit; i++) {
      pages.push(laid.toSvgPage(i));
    }
    return {
      pages,
      pageCount,
      ms: Math.round(now() - started),
      diagnostics: laid.diagnostics(),
      warnings
    };
  } finally {
    laid.free();
  }
}

/**
 * Renders merged HTML to PNG pages for on-screen preview. Unlike SVG, PNG uses the engine's own
 * fonts, so the preview matches the PDF exactly.
 * @param {{maxPages?: number, startPage?: number, scale?: number}} preview scale 1 = 96 dpi; defaults to
 *   the screen's pixel ratio. startPage (zero-based, default 0) skips drawing the pages before it, so a
 *   caller that already shows them can draw the rest; maxPages still counts from the first page.
 * @returns {Promise<{pages: string[], pageCount: number, ms: number, diagnostics: string[], warnings: string[]}>}
 *   pages are data:image/png URLs, from startPage on
 */
export async function renderPngPages(
  html,
  opts = {},
  { maxPages, startPage = 0, scale } = {}
) {
  const started = now();
  const { doc, options, warnings } = await buildDocument(html, opts);
  const ratio =
    scale || (typeof window !== "undefined" && window.devicePixelRatio) || 1;
  options.setDpi(96 * Math.min(Math.max(ratio, 1), 3));
  const laid = layout(doc, options);
  try {
    const pageCount = laid.pageCount();
    const limit = maxPages ? Math.min(maxPages, pageCount) : pageCount;
    const pages = [];
    for (let i = Math.max(0, startPage); i < limit; i++) {
      pages.push("data:image/png;base64," + toBase64(laid.toPngPage(i)));
    }
    return {
      pages,
      pageCount,
      ms: Math.round(now() - started),
      diagnostics: laid.diagnostics(),
      warnings
    };
  } finally {
    laid.free();
  }
}

/** Base64-encodes bytes without building one giant intermediate string per byte. */
export function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * "opendocs__" when installed from the managed package, "" otherwise. Read from a schema import,
 * which Salesforce rewrites with the package namespace.
 */
export function namespacePrefix() {
  const name = TEMPLATE_OBJECT && TEMPLATE_OBJECT.objectApiName;
  const at = name ? name.indexOf("__Document_Template__c") : -1;
  return at > 0 ? name.substring(0, at) + "__" : "";
}

/**
 * True when origin is this org's own Visualforce domain. A Lightning host
 * "mydomain[--sandbox].[sandbox.|scratch.]lightning.force.com" serves Visualforce from
 * "mydomain[--sandbox]--<namespace or c>.[sandbox.|scratch.]vf.force.com".
 */
export function isOwnVisualforceOrigin(origin, lightningHost) {
  let host;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:") {
      return false;
    }
    host = url.hostname;
  } catch {
    return false;
  }
  const lightning = String(lightningHost || "");
  const first = lightning.split(".")[0];
  const rest = lightning.substring(first.length + 1);
  if (!first || !/lightning\.force\.com$/.test(rest)) {
    return false;
  }
  const vfRest = rest.replace(/lightning\.force\.com$/, "vf.force.com");
  const label = host.split(".")[0];
  return (
    host.substring(label.length + 1) === vfRest &&
    label.startsWith(first + "--") &&
    /^[A-Za-z0-9_]+$/.test(label.substring(first.length + 2))
  );
}

/**
 * Uploads a large PDF (over 3 MB) as a Salesforce File linked to the record.
 * Implemented by the upload bridge; see docs/contracts.md.
 */
export function uploadPdf(
  bytes,
  fileName,
  recordId,
  { timeoutMs = 120000 } = {}
) {
  return callBridge(
    (id) => {
      const copy = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      );
      return {
        message: { type: "od-upload", id, fileName, recordId, bytes: copy },
        transfer: [copy]
      };
    },
    "od-upload-result",
    timeoutMs,
    "Upload timed out"
  ).then((data) => {
    if (data.contentVersionId) {
      return data.contentVersionId;
    }
    throw new Error(data.error || "Upload failed");
  });
}

/**
 * Reads Salesforce Files (ContentVersion Ids) through the upload bridge, which uses the REST API.
 * Lightning pages can't read /sfc/servlet.shepherd themselves: the servlet redirects to the org's
 * separate file domain, which a same-origin fetch may not follow. See docs/contracts.md.
 * @param {string[]} contentVersionIds
 * @returns {Promise<Map<string, {bytes?: Uint8Array, error?: string}>>}
 */
export function fetchFiles(contentVersionIds, { timeoutMs = 120000 } = {}) {
  const ids = Array.from(new Set(contentVersionIds || []));
  if (!ids.length) {
    return Promise.resolve(new Map());
  }
  return callBridge(
    (id) => ({
      message: { type: "od-fetch", id, contentVersionIds: ids },
      transfer: []
    }),
    "od-fetch-result",
    timeoutMs,
    "Reading the files timed out"
  ).then((data) => {
    if (data.error) {
      throw new Error(data.error);
    }
    const out = new Map();
    (data.files || []).forEach((f) => {
      out.set(
        f.contentVersionId,
        f.bytes instanceof ArrayBuffer
          ? { bytes: new Uint8Array(f.bytes) }
          : { error: f.error || "not returned" }
      );
    });
    return out;
  });
}

/**
 * Opens the ODUploadBridge Visualforce page in a hidden frame, sends it one message once it is
 * ready and resolves with its reply. Messages are exchanged only with the org's own Visualforce
 * origin.
 */
function callBridge(makeMessage, resultType, timeoutMs, timeoutMessage) {
  return new Promise((resolve, reject) => {
    const id = `od-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const frame = document.createElement("iframe");
    frame.setAttribute("title", "Open Documents upload");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText =
      "position:absolute;width:1px;height:1px;border:0;left:-9999px;top:-9999px;";
    let timer;
    let onMessage;
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      frame.remove();
    };
    onMessage = (event) => {
      if (
        event.source !== frame.contentWindow ||
        !isOwnVisualforceOrigin(event.origin, window.location.hostname)
      ) {
        return;
      }
      const data = event.data || {};
      if (data.type === "od-bridge-ready") {
        const { message, transfer } = makeMessage(id);
        frame.contentWindow.postMessage(message, event.origin, transfer);
      } else if (data.type === resultType && data.id === id) {
        cleanup();
        resolve(data);
      }
    };
    window.addEventListener("message", onMessage);
    // A network timeout, not UI timing.
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    timer = setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    frame.src = `/apex/${namespacePrefix()}ODUploadBridge`;
    document.body.appendChild(frame);
  });
}
