import { defaultTreeAdapter as tree, parse, serializeOuter } from "parse5";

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
