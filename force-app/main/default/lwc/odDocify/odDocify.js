/**
 * odDocify: the in-browser renderer.
 *
 * Loads the Docify WebAssembly engine from the odDocify static resource once per page, then turns
 * merged HTML (from ODMergeService) into PDF bytes or SVG pages without the data leaving the browser.
 * See docs/contracts.md ("odDocify interface").
 */
import ENGINE_URL from "@salesforce/resourceUrl/odDocify";
import FONTS_URL from "@salesforce/resourceUrl/odDocifyFonts";
import init, {
  WasmDocument,
  WasmFont,
  WasmPageOptions,
  WasmRenderOptions,
  WasmPdfOptions
} from "./docifyGlue";

const PX_PER_MM = 96 / 25.4;
const PAGE_SIZES = { A4: "a4", LETTER: "letter", LEGAL: "legal" };
const IMAGE_FETCH_TIMEOUT_MS = 8000;

let enginePromise;
const state = {
  loaded: false,
  loadMs: null,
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

async function loadFonts() {
  // Fonts are optional: the engine has built-in Outfit, Liberation Serif and Liberation Mono.
  // These add bold weights and a wide-coverage fallback (accents, Greek, Cyrillic, Arabic, …).
  const files = {
    // Registering any Outfit face replaces the built-in default family, so register both weights.
    outfitRegular: "Outfit-Regular.ttf",
    outfitBold: "Outfit-Bold.ttf",
    dejaVu: "DejaVuSans.ttf"
  };
  const fonts = {};
  await Promise.all(
    Object.entries(files).map(async ([key, file]) => {
      try {
        fonts[key] = new WasmFont(await fetchBytes(`${FONTS_URL}/${file}`));
      } catch {
        // A missing font only lowers fidelity; the engine falls back to its built-in faces.
        fonts[key] = null;
      }
    })
  );
  return fonts;
}

/**
 * Loads the engine. Idempotent: every caller shares one load per page.
 * @returns {Promise<{loaded: boolean, loadMs: number, version: string}>}
 */
export function loadEngine() {
  if (!enginePromise) {
    const started = now();
    // Files inside a zip static resource are not served as application/wasm, so streaming
    // compilation is unavailable: fetch the bytes and compile them directly.
    enginePromise = fetchBytes(`${ENGINE_URL}/docify_wasm_bg.wasm`)
      .then((bytes) => init({ module_or_path: bytes }))
      .then(() => loadFonts())
      .then((fonts) => {
        state.fonts = fonts;
        state.loaded = true;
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

/** @returns {{loaded: boolean, loadMs: number|null, version: string, error: string|null}} */
export function engineInfo() {
  return {
    loaded: state.loaded,
    loadMs: state.loadMs,
    version: state.version,
    error: state.error
  };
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
  const header = take(".od-header");
  const footer = take(".od-footer");
  const images = Array.from(doc.querySelectorAll("img[src]"))
    .map((img) => img.getAttribute("src"))
    .filter(
      (src) => src && !src.startsWith("data:") && !src.startsWith("od-qr:")
    );
  const qrs = Array.from(doc.querySelectorAll("img[data-od-qr]")).map(
    (img) => ({
      name: img.getAttribute("src"),
      value: img.getAttribute("data-od-qr")
    })
  );
  return {
    // Serialises the DOMParser document, not component DOM.
    // eslint-disable-next-line @lwc/lwc/no-inner-html
    html: "<!DOCTYPE html>" + doc.documentElement.outerHTML,
    css,
    header,
    footer,
    images: Array.from(new Set(images)),
    qrs
  };
}

async function fetchImage(src) {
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

async function buildDocument(html, opts) {
  await loadEngine();
  const parts = extractChrome(html);
  const warnings = [];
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
  const images = await Promise.all(
    parts.images.map(async (src) => {
      try {
        return { src, bytes: await fetchImage(src) };
      } catch (e) {
        warnings.push(`Image not loaded (${src}): ${e.message}`);
        return null;
      }
    })
  );
  images.filter(Boolean).forEach(({ src, bytes }) => {
    doc = doc.withAsset(src, bytes);
  });
  parts.qrs.forEach(({ name, value }) => {
    if (name && value) {
      doc = doc.withQrAsset(name, value, 4);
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
 * @param {{pageSize?: string, orientation?: string, marginMm?: number, title?: string}} opts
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
 * @param {{maxPages?: number, scale?: number}} preview scale 1 = 96 dpi; defaults to the screen's pixel ratio
 * @returns {Promise<{pages: string[], pageCount: number, ms: number, diagnostics: string[], warnings: string[]}>}
 *   pages are data:image/png URLs
 */
export async function renderPngPages(
  html,
  opts = {},
  { maxPages, scale } = {}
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
    for (let i = 0; i < limit; i++) {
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
 * Uploads a large PDF (over 3 MB) as a Salesforce File linked to the record.
 * Implemented by the upload bridge; see docs/contracts.md.
 */
export function uploadPdf(
  bytes,
  fileName,
  recordId,
  { timeoutMs = 120000 } = {}
) {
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
        !/\.force\.com$/.test(new URL(event.origin).hostname)
      ) {
        return;
      }
      const data = event.data || {};
      if (data.type === "od-bridge-ready") {
        const copy = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        );
        frame.contentWindow.postMessage(
          { type: "od-upload", id, fileName, recordId, bytes: copy },
          event.origin,
          [copy]
        );
      } else if (data.type === "od-upload-result" && data.id === id) {
        cleanup();
        if (data.contentVersionId) {
          resolve(data.contentVersionId);
        } else {
          reject(new Error(data.error || "Upload failed"));
        }
      }
    };
    window.addEventListener("message", onMessage);
    // An upload timeout, not UI timing.
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    timer = setTimeout(() => {
      cleanup();
      reject(new Error("Upload timed out"));
    }, timeoutMs);
    frame.src = "/apex/ODUploadBridge";
    document.body.appendChild(frame);
  });
}
