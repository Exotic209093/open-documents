import {
  defaultTreeAdapter as tree,
  parse,
  serialize,
  serializeOuter
} from "parse5";

export const PX_PER_MM = 96 / 25.4;
const PAGE_SIZES = {
  a4: [794, 1123],
  letter: [816, 1056],
  legal: [816, 1344]
};

export function pageSettings({ pageSize, orientation, marginMm } = {}) {
  const size = String(pageSize || "A4").toLowerCase();
  return {
    size: Object.hasOwn(PAGE_SIZES, size) ? size : "a4",
    landscape: String(orientation || "").toLowerCase() === "landscape",
    margin: Math.max(0, Number(marginMm ?? 20)) * PX_PER_MM
  };
}

// Match chromeBox in odDocify. Running content starts at the edge of the page.
export function chromeBox(html, opts) {
  const { size, landscape, margin } = pageSettings(opts);
  const width = PAGE_SIZES[size][Number(landscape)];
  return `<div style="box-sizing:border-box;width:${width}px;padding:0 ${margin}px">${html}</div>`;
}

// Match CJK_TEXT in odDocify: Han, kana, hangul, CJK punctuation and full-width forms.
export const CJK_TEXT =
  /[\u1100-\u11ff\u3000-\u30ff\u3130-\u318f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/;

export function needsCjkFonts(html) {
  return CJK_TEXT.test(String(html || ""));
}

// Document queries do not descend into <template>. parse5 keeps its content in a separate tree.
function* elements(root, includeRoot = false) {
  if (includeRoot && root.tagName) yield root;
  let node = root.childNodes?.[0];
  const positions = [];
  let index = 0;
  let siblings = root.childNodes;
  while (node) {
    if (node.tagName) yield node;
    if (node.childNodes?.length) {
      positions.push({ siblings, index });
      siblings = node.childNodes;
      index = 0;
    } else {
      index++;
      while (index === siblings.length && positions.length) {
        ({ siblings, index } = positions.pop());
        index++;
      }
    }
    node = siblings[index];
  }
}

function attribute(node, name) {
  return node.attrs.find((attr) => attr.name === name && !attr.namespace)
    ?.value;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const HTML_NS = "http://www.w3.org/1999/xhtml";

export function hasCharts(html) {
  return String(html || "").includes("od-chart-svg");
}

/**
 * Charts from {{chart}} (docs/contracts.md, Charts) are inline SVG, which Docify does not draw.
 * Like drawCharts in odDocify, each svg.od-chart-svg becomes an img.od-chart-img with a PNG
 * data URI from draw(svg, width), the same size, and its aria-label as alt text. A chart that
 * can't be drawn shows its fallback table instead, with a warning.
 */
export function drawCharts(html, draw) {
  const document = parse(html, { scriptingEnabled: false });
  const svgs = elements(document)
    .filter(
      (node) =>
        node.tagName === "svg" &&
        node.namespaceURI === SVG_NS &&
        (attribute(node, "class") ?? "").split(/\s+/).includes("od-chart-svg")
    )
    .toArray();
  const warnings = [];
  let drawn = 0;
  let failed = 0;
  for (const svg of svgs) {
    const width = Number(attribute(svg, "width")) || 480;
    const height = Number(attribute(svg, "height")) || 240;
    const parent = svg.parentNode;
    try {
      const png = draw(svgSource(svg), width);
      const img = tree.createElement("img", HTML_NS, [
        { name: "class", value: "od-chart-img" },
        {
          name: "src",
          value: "data:image/png;base64," + Buffer.from(png).toString("base64")
        },
        { name: "alt", value: attribute(svg, "aria-label") || "Chart" },
        { name: "style", value: `width:${width}px;height:${height}px` }
      ]);
      tree.insertBefore(parent, img, svg);
      drawn++;
    } catch {
      failed++;
      const table = elements(parent).find(
        (node) =>
          node.tagName === "table" &&
          (attribute(node, "class") ?? "")
            .split(/\s+/)
            .includes("od-chart-table")
      );
      if (table) table.attrs = table.attrs.filter((a) => a.name !== "style");
    }
    tree.detachNode(svg);
  }
  if (failed) {
    warnings.push(
      failed === 1
        ? "A chart could not be drawn, so it is shown as a table."
        : `${failed} charts could not be drawn, so they are shown as tables.`
    );
  }
  return {
    html: svgs.length ? serialize(document, { scriptingEnabled: false }) : html,
    drawn,
    warnings
  };
}

// Standalone SVG for the rasteriser: XML, so no HTML-only entities, and the SVG namespace.
function svgSource(svg) {
  let source = serializeOuter(svg, { scriptingEnabled: false }).replaceAll(
    "&nbsp;",
    "&#160;"
  );
  if (!svg.attrs.some((a) => a.name === "xmlns")) {
    source = source.replace(/^<svg/, `<svg xmlns="${SVG_NS}"`);
  }
  return source;
}

export function extractChrome(html) {
  const document = parse(html, { scriptingEnabled: false });
  const root = document.childNodes.find((node) => node.tagName === "html");
  const classes = (node) => {
    const value = attribute(node, "class") ?? "";
    return (
      document.mode === "quirks"
        ? value.replace(/[A-Z]/g, (ch) => ch.toLowerCase())
        : value
    ).split(/[\t\n\f\r ]+/);
  };
  const style = elements(document)
    .filter((node) => node.tagName === "style")
    .toArray();
  const css = style
    .filter((node) => attribute(node, "data-od-native") === undefined)
    .map((node) => node.childNodes.map((child) => child.value ?? "").join(""))
    .join("\n");
  style.forEach((node) => tree.detachNode(node));

  function takeChrome(className) {
    const node = elements(document).find((el) =>
      classes(el).includes(className)
    );
    if (!node) return null;
    for (const [counter, replacement] of [
      ["od-page", "{{page}}"],
      ["od-pages", "{{pages}}"]
    ]) {
      const matches = elements(node)
        .filter((el) => classes(el).includes(counter))
        .toArray();
      for (const el of matches) {
        tree.insertTextBefore(el.parentNode, replacement, el);
        tree.detachNode(el);
      }
    }
    tree.detachNode(node);
    return node;
  }

  const header = takeChrome("od-header");
  const footer = takeChrome("od-footer");
  const images = new Set();
  const qrs = new Map();
  const barcodes = new Map();
  for (const part of [header, footer, document].filter(Boolean)) {
    for (const node of elements(part, true)) {
      if (node.tagName !== "img") continue;
      const src = attribute(node, "src");
      if (!src) continue;
      const qr = attribute(node, "data-od-qr");
      const barcode = attribute(node, "data-od-barcode");
      if (qr) qrs.set(src, qr);
      else if (barcode) barcodes.set(src, barcode);
      else if (!src.startsWith("od-qr:") && !src.startsWith("od-bc:"))
        images.add(src);
    }
  }
  const serialization = { scriptingEnabled: false };
  return {
    html: "<!DOCTYPE html>" + serializeOuter(root, serialization),
    css,
    header: header && serializeOuter(header, serialization),
    footer: footer && serializeOuter(footer, serialization),
    images,
    qrs,
    barcodes
  };
}

// Match docxBodyToTemplate in odDocify, for a literal import: pictures become data URIs, Word
// headers and footers become .od-header / .od-footer, PAGE and NUMPAGES fields .od-page / .od-pages.
// Literal text braces arrive as character references, so only the importer's own tokens match.
export function docxToHtml({ body, pageSetup = {}, images = [] }) {
  const sources = new Map(
    images.map(({ sha8, mime, base64 }) => [
      sha8,
      `data:${mime};base64,${base64}`
    ])
  );
  const html = String(body ?? "")
    .replace(
      /\{\{idoc_image 'img-([0-9a-f]{8})'\}\}/g,
      (match, sha) => sources.get(sha) ?? ""
    )
    .replace(
      /\{\{#section name="(header|footer)"(?: firstPage="skip")?\}\}([\s\S]*?)\{\{\/section\}\}/g,
      (match, kind, inner) => `<div class="od-${kind}">${inner}</div>`
    )
    .replaceAll("{{pageNumber}}", '<span class="od-page"></span>')
    .replaceAll("{{pageCount}}", '<span class="od-pages"></span>');
  const marginsCm = [
    pageSetup.marginTopCm,
    pageSetup.marginRightCm,
    pageSetup.marginBottomCm,
    pageSetup.marginLeftCm
  ].filter((n) => typeof n === "number");
  return {
    html: `<!doctype html><html><body>${html}</body></html>`,
    pageSize: pageSetup.pageSize || "A4",
    orientation: pageSetup.orientation || "Portrait",
    marginMm: marginsCm.length
      ? Math.round((Math.min(...marginsCm) * 10 + Number.EPSILON) * 10) / 10
      : 20
  };
}
