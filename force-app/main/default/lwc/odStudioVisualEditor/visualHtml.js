/*
 * Converts template HTML to and from the visual editor's DOM.
 *
 * - Merge tags in text become non-editable chips: <span class="od-tag" data-od-tag="{{Name}}">.
 *   A chip shows the field's label where it can (decorateChips); data-od-tag keeps the tag.
 * - Merge tags that sit directly inside table structure (for example {{#each}} between <tbody>
 *   and <tr>) would be moved out of the table by the HTML parser. They are kept as comments
 *   (<!--od:{{#each Lines}}-->) while in the visual editor and restored on the way out.
 * - Tags inside attributes (src="{{Logo}}") are left as they are.
 */

const TAG_RE = /\{\{\{?[\s\S]*?\}?\}\}/g;
const TOKEN_RE =
  /<!--[\s\S]*?-->|<\/?(table|thead|tbody|tfoot|tr|td|th|caption)\b[^>]*>|\{\{\{?[\s\S]*?\}?\}\}/gi;
const TABLE_STRUCTURE = new Set(["table", "thead", "tbody", "tfoot", "tr"]);
const COMMENT_PREFIX = "od:";

/**
 * Wraps merge tags that sit in table structure (not inside a cell) in comments.
 * @param {string} html
 * @returns {string}
 */
export function protectTableTags(html) {
  const stack = [];
  return String(html || "").replace(TOKEN_RE, (token, tableTag) => {
    if (token.startsWith("<!--")) {
      return token;
    }
    if (tableTag) {
      const name = tableTag.toLowerCase();
      if (token.startsWith("</")) {
        const at = stack.lastIndexOf(name);
        if (at >= 0) {
          stack.length = at;
        }
      } else {
        stack.push(name);
      }
      return token;
    }
    const inner = stack.length ? stack[stack.length - 1] : null;
    if (inner && TABLE_STRUCTURE.has(inner)) {
      return `<!--${COMMENT_PREFIX}${token.replace(/--/g, "\\-\\-")}-->`;
    }
    return token;
  });
}

/**
 * Restores merge tags protected by protectTableTags.
 * @param {string} html
 * @returns {string}
 */
export function restoreTableTags(html) {
  return String(html || "").replace(/<!--od:([\s\S]*?)-->/g, (match, tag) =>
    tag.replace(/\\-\\-/g, "--")
  );
}

// A merge path: Name, Account.Name, $Org.Name, @index, ../Name.
const PATH_SRC = "(?:\\.\\.\\/)*[A-Za-z_$@][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)*";
const LITERAL_SRC = "\"[^\"{}]*\"|'[^'{}]*'|-?\\d+(?:\\.\\d+)?";
// {{Path}}, and {{helper Path literal…}} for the formatting helpers that take one field.
const VALUE_TAG_RE = new RegExp(
  `^\\{\\{\\s*(?:(currency|date|percent|number)\\s+)?(${PATH_SRC})((?:\\s+(?:${LITERAL_SRC}))*)\\s*\\}\\}$`
);
const RAW_VALUE_TAG_RE = new RegExp(
  `^\\{\\{\\{\\s*(${PATH_SRC})\\s*\\}\\}\\}$`
);
const BLOCK_RE = /^\{\{\s*([#/])\s*([\w-]+)\s*([\s\S]*?)\s*\}\}$/;
const LOOP_LIST_RE = /^[A-Za-z_][\w]*$/;
const KEYWORDS = new Set(["else", "this"]);

/**
 * What a chip shows for a merge tag. A simple value tag ({{Path}}, {{{Path}}}, or currency,
 * date, percent or number of one path) shows the field's label, or its path when the label
 * is not known, with the helper in words: "Close Date (date)". A comment tag shows a note
 * marker. Any other tag shows its text.
 * @param {string} tag the raw tag, e.g. {{date CloseDate "d MMMM yyyy"}}
 * @param {function(string): (string|null|undefined)} [labelFor] field label by merge path
 * @returns {{kind: "field"|"note"|"tag", text: string, path?: string}}
 */
export function describeTag(tag, labelFor) {
  const raw = String(tag || "");
  if (/^\{\{!/.test(raw)) {
    return { kind: "note", text: "Note" };
  }
  const value = VALUE_TAG_RE.exec(raw);
  const rawValue = value ? null : RAW_VALUE_TAG_RE.exec(raw);
  const helper = value ? value[1] : null;
  const path = value ? value[2] : rawValue && rawValue[1];
  const hasArgs = !!(value && value[3]);
  if (!path || KEYWORDS.has(path) || (hasArgs && !helper)) {
    return { kind: "tag", text: raw };
  }
  const label = (labelFor && labelFor(path)) || path;
  return {
    kind: "field",
    text: helper ? `${label} (${helper})` : label,
    path
  };
}

/**
 * The loop context a block tag opens: the child relationship path of {{#each Rel}} inside
 * the current context, the same context for other blocks ({{#if}}, {{#unless}}), or null
 * (unknown) for a loop over anything but a relationship name.
 * @param {string|null} context "" at the root, "Rel" or "Rel.Child" in loops, null unknown
 * @param {string} name block helper name
 * @param {string} args the rest of the tag
 */
function innerContext(context, name, args) {
  if (name !== "each") {
    return context;
  }
  if (context === null || !LOOP_LIST_RE.test(args)) {
    return null;
  }
  return context ? `${context}.${args}` : args;
}

function setIfChanged(el, name, value) {
  if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

/**
 * Sets a chip's text, tooltip and classes from its tag. The stored tag (data-od-tag) is
 * what fromVisual writes back, so the shown text never reaches the template HTML.
 * @param {HTMLElement} chip
 * @param {function(string): (string|null|undefined)} [labelFor] field label by merge path
 * @param {string} [warning] field warning text for this tag
 */
export function decorateChip(chip, labelFor, warning) {
  const tag = chip.getAttribute("data-od-tag") || "";
  const shown = describeTag(tag, labelFor);
  if (chip.textContent !== shown.text) {
    chip.textContent = shown.text;
  }
  setIfChanged(chip, "title", warning ? `${warning}\n${tag}` : tag);
  setIfChanged(
    chip,
    "class",
    `od-tag od-tag_${shown.kind}${warning ? " od-tag_warning" : ""}`
  );
}

/**
 * Decorates every chip under root in document order, following the {{#each}} blocks (chips
 * and the comments protectTableTags leaves) so a path inside a loop is read on the child
 * relationship. Run it after the chips change place and when labels or warnings change.
 * @param {Element} root the visual editor surface
 * @param {{labelFor?: function(string, string): (string|null|undefined),
 *   warnings?: Map<string, string>}} [options] labelFor(path, context) gives a field label
 *   (context "" at the root, "OpportunityLineItems" in that loop); warnings by raw tag
 */
export function decorateChips(root, options) {
  if (!root) {
    return;
  }
  const opts = options || {};
  const doc = root.ownerDocument || root;
  const walker = doc.createTreeWalker(
    root,
    1 | 128 /* NodeFilter.SHOW_ELEMENT | SHOW_COMMENT */
  );
  const stack = [];
  let context = "";
  const labelFor = (path) => {
    return opts.labelFor && context !== null
      ? opts.labelFor(path, context)
      : null;
  };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let tag = null;
    if (node.nodeType === 8) {
      const m = /^od:([\s\S]*)$/.exec(node.nodeValue);
      tag = m ? m[1].replace(/\\-\\-/g, "--") : null;
    } else if (node.hasAttribute("data-od-tag")) {
      tag = node.getAttribute("data-od-tag");
      decorateChip(node, labelFor, opts.warnings && opts.warnings.get(tag));
    }
    const block = tag && BLOCK_RE.exec(tag);
    if (block && block[1] === "#") {
      stack.push(context);
      context = innerContext(context, block[2], block[3]);
    } else if (block && stack.length) {
      context = stack.pop();
    }
  }
}

/**
 * Maps located field warnings to the raw text of the merge tag each one points into.
 * @param {string} html the template HTML the warnings were found in
 * @param {{message: string, line?: number, column?: number}[]} warnings
 * @returns {Map<string, string>} warning text by raw tag (several joined by new lines)
 */
export function tagWarnings(html, warnings) {
  const result = new Map();
  const source = String(html || "");
  const located = (warnings || []).filter((w) => w && w.line > 0);
  if (!located.length) {
    return result;
  }
  const lineStarts = [0];
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) {
    lineStarts.push(i + 1);
  }
  const spans = [];
  source.replace(TAG_RE, (tag, offset) => {
    spans.push({ tag, start: offset, end: offset + tag.length });
    return tag;
  });
  located.forEach((w) => {
    if (w.line > lineStarts.length) {
      return;
    }
    const offset = lineStarts[w.line - 1] + Math.max(1, w.column || 1) - 1;
    const span = spans.find((s) => offset >= s.start && offset < s.end);
    if (span && w.message) {
      const before = result.get(span.tag);
      if (!before || !before.split("\n").includes(w.message)) {
        result.set(span.tag, before ? `${before}\n${w.message}` : w.message);
      }
    }
  });
  return result;
}

/**
 * Builds a chip element for one merge tag. It shows the field path until decorateChips
 * gives it a label.
 * @param {Document} doc
 * @param {string} tag
 * @returns {HTMLElement}
 */
export function createChip(doc, tag) {
  const chip = doc.createElement("span");
  chip.setAttribute("contenteditable", "false");
  chip.setAttribute("data-od-tag", tag);
  decorateChip(chip);
  return chip;
}

function hasTag(text) {
  TAG_RE.lastIndex = 0;
  const found = TAG_RE.test(text);
  TAG_RE.lastIndex = 0;
  return found;
}

function chipifyTextNodes(doc, root) {
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const targets = [];
  let node = walker.nextNode();
  while (node) {
    const parent = node.parentNode;
    const parentName = parent && parent.nodeName.toLowerCase();
    if (
      parentName !== "style" &&
      parentName !== "script" &&
      !(parent.getAttribute && parent.getAttribute("data-od-tag")) &&
      hasTag(node.nodeValue)
    ) {
      targets.push(node);
    }
    node = walker.nextNode();
  }
  targets.forEach((textNode) => {
    const text = textNode.nodeValue;
    const frag = doc.createDocumentFragment();
    let last = 0;
    text.replace(TAG_RE, (tag, offset) => {
      if (offset > last) {
        frag.appendChild(doc.createTextNode(text.slice(last, offset)));
      }
      frag.appendChild(createChip(doc, tag));
      last = offset + tag.length;
      return tag;
    });
    if (last < text.length) {
      frag.appendChild(doc.createTextNode(text.slice(last)));
    }
    textNode.parentNode.replaceChild(frag, textNode);
  });
}

// Elements that can run script, load other documents or change how the page resolves URLs.
const UNSAFE_ELEMENTS = new Set([
  "applet",
  "base",
  "embed",
  "form",
  "frame",
  "frameset",
  "iframe",
  "link",
  "meta",
  "noscript",
  "object",
  "script"
]);
// SVG animation elements can set an href or handler attribute after the sanitiser has run.
const SVG_ANIMATION = new Set([
  "animate",
  "animatemotion",
  "animatetransform",
  "set"
]);

// Attributes whose value is a URL the browser may load or navigate to.
const URL_ATTRIBUTES = new Set([
  "action",
  "background",
  "cite",
  "codebase",
  "data",
  "dynsrc",
  "formaction",
  "href",
  "longdesc",
  "lowsrc",
  "manifest",
  "ping",
  "poster",
  "src",
  "usemap",
  "xlink:href"
]);

/**
 * True when a URL can run script or load a document: javascript:, vbscript: and data: URLs.
 * data:image URLs are allowed (on any element when not SVG, on img for any image type).
 * Browsers ignore ASCII whitespace and control characters inside a URL scheme, so they are
 * removed before the scheme is checked. Character references were already decoded by the parser.
 * @param {string} value
 * @param {boolean} [isImg] the URL is an img src, which never runs script
 * @returns {boolean}
 */
export function isUnsafeUrl(value, isImg) {
  const url = String(value || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x20\x7f-\x9f]/g, "")
    .toLowerCase();
  if (/^(?:java|vb)script:/.test(url)) {
    return true;
  }
  if (!url.startsWith("data:")) {
    return false;
  }
  if (!url.startsWith("data:image/")) {
    return true;
  }
  return !isImg && url.startsWith("data:image/svg");
}

function isUnsafeAttribute(el, attr) {
  const name = attr.name.toLowerCase();
  if (name.startsWith("on") || name === "srcdoc") {
    return true;
  }
  if (!URL_ATTRIBUTES.has(name)) {
    return false;
  }
  const isImg = el.localName.toLowerCase() === "img" && name === "src";
  return isUnsafeUrl(attr.value, isImg);
}

/**
 * Removes markup that could run script when the nodes are added to the page.
 * Works on an inert document (from DOMParser), before any node reaches the page.
 * @param {ParentNode} root
 * @returns {number} elements and attributes removed
 */
export function sanitizeVisualMarkup(root) {
  let removed = 0;
  Array.from(root.querySelectorAll("*")).forEach((el) => {
    if (!root.contains(el)) {
      return; // inside an element already removed
    }
    const name = el.localName.toLowerCase();
    const animated = (el.getAttribute("attributeName") || "").toLowerCase();
    const animatesUnsafe =
      SVG_ANIMATION.has(name) &&
      (animated.endsWith("href") || animated.startsWith("on"));
    if (UNSAFE_ELEMENTS.has(name) || animatesUnsafe) {
      el.parentNode.removeChild(el);
      removed++;
      return;
    }
    Array.from(el.attributes).forEach((attr) => {
      if (isUnsafeAttribute(el, attr)) {
        el.removeAttributeNode(attr);
        removed++;
      }
    });
    if (name === "template" && el.content) {
      removed += sanitizeVisualMarkup(el.content);
    }
  });
  return removed;
}

const REFERENCE_RE = /&(?:#x([0-9a-f]+)|#(\d+)|(colon|tab|newline));?/gi;
const NAMED_REFERENCES = { colon: ":", tab: "\t", newline: "\n" };

/** Decodes the character references that can hide a URL scheme (numeric, &colon;, &Tab;, &NewLine;). */
function decodeReferences(value) {
  return value.replace(REFERENCE_RE, (match, hex, dec, named) => {
    if (named) {
      return NAMED_REFERENCES[named.toLowerCase()];
    }
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  });
}

function isUnsafeSourceAttribute(tag, name, value) {
  if (name.startsWith("on") || name === "srcdoc") {
    return true;
  }
  return (
    URL_ATTRIBUTES.has(name) &&
    isUnsafeUrl(decodeReferences(value), tag === "img" && name === "src")
  );
}

// The HTML tokenizer's whitespace inside a tag (carriage returns are newlines by then).
const TAG_SPACE = /[\t\n\f\r ]/;
const TAG_NAME_END = /[\t\n\f\r />]/;
const NAME_END = /[\t\n\f\r />=]/;
const UNQUOTED_END = /[\t\n\f\r >]/;

/**
 * Reads the start tag that would begin at src[i] ("<" followed by a letter) the way the HTML
 * tokenizer reads one, and records the [start, end) span of every unsafe attribute in it.
 * `seen` holds attribute start positions already read in the same kind of tag (img or not):
 * from there on the tokenizer reads the same attributes, so the rest is already recorded.
 * @returns {string} the tag name, lower case
 */
function scanStartTag(src, i, seen, spans) {
  const n = src.length;
  let j = i + 1;
  while (j < n && !TAG_NAME_END.test(src[j])) {
    j++;
  }
  const tag = src.slice(i + 1, j).toLowerCase();
  const kind = tag === "img" ? "i" : "t";
  for (;;) {
    // Before attribute name: whitespace and "/" (self-closing) are skipped.
    while (j < n && (TAG_SPACE.test(src[j]) || src[j] === "/")) {
      j++;
    }
    if (j >= n || src[j] === ">") {
      return tag;
    }
    const start = j;
    if (seen.has(kind + start)) {
      return tag;
    }
    seen.add(kind + start);
    j++; // an attribute name may start with "="
    while (j < n && !NAME_END.test(src[j])) {
      j++;
    }
    const name = src.slice(start, j).toLowerCase();
    let k = j;
    while (k < n && TAG_SPACE.test(src[k])) {
      k++;
    }
    let value = "";
    if (src[k] === "=") {
      k++;
      while (k < n && TAG_SPACE.test(src[k])) {
        k++;
      }
      const quote = src[k];
      if (quote === '"' || quote === "'") {
        const close = src.indexOf(quote, k + 1);
        value = src.slice(k + 1, close < 0 ? n : close);
        k = close < 0 ? n : close + 1;
      } else {
        const valueStart = k;
        while (k < n && !UNQUOTED_END.test(src[k])) {
          k++;
        }
        value = src.slice(valueStart, k);
      }
      j = k;
    }
    if (isUnsafeSourceAttribute(tag, name, value)) {
      spans.push([start, j]);
    }
  }
}

/** One pass of stripUnsafeSource. */
function stripPass(src, countElements) {
  const spans = [];
  const seen = new Set();
  let elements = 0;
  for (let i = src.indexOf("<"); i >= 0; i = src.indexOf("<", i + 1)) {
    if (/[a-z]/i.test(src.charAt(i + 1))) {
      const tag = scanStartTag(src, i, seen, spans);
      if (countElements && UNSAFE_ELEMENTS.has(tag)) {
        elements++;
      }
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  let out = "";
  let copied = 0;
  let removed = 0;
  spans.forEach(([start, end]) => {
    if (end <= copied) {
      return; // inside a span already removed
    }
    if (start >= copied) {
      out += src.slice(copied, start);
      removed++;
    }
    copied = end; // a span overlapping the last one extends it
  });
  return { html: out + src.slice(copied), removed, elements };
}

/**
 * Removes event handler, srcdoc and script URL attributes from the HTML source, and counts
 * unsafe elements, before any parser sees it. This is defence in depth: sanitizeVisualMarkup,
 * on the inert tree DOMParser builds, is what keeps script out of the page. The source pass
 * covers platforms that clean or rebuild DOMParser input themselves (Lightning Web Security)
 * and reports elements such a platform may drop before the tree pass sees them.
 *
 * Which text is markup depends on context (comments, <style>, <textarea>, CDATA, SVG and
 * MathML), which the parser decides with tree-building rules. This pass does not try to
 * follow it. It reads a start tag from every "<" followed by a letter, including those inside
 * comments, raw text and attribute values, the way the HTML tokenizer reads a tag from that
 * point. Every element the parser can build starts at one of those points, so none keeps an
 * unsafe attribute, whatever its context. Removing an attribute can change how the text around
 * it reads, so the pass repeats until it finds nothing more.
 * @param {string} html
 * @returns {{html: string, removed: number}} removed counts attributes removed and unsafe
 *   elements found
 */
export function stripUnsafeSource(html) {
  let pass = stripPass(String(html || ""), true);
  let removed = pass.removed + pass.elements;
  while (pass.removed > 0) {
    pass = stripPass(pass.html, false);
    removed += pass.removed;
  }
  return { html: pass.html, removed };
}

/**
 * Parses template HTML into nodes for the visual editor. Unsafe markup is removed first, from
 * the source text (stripUnsafeSource) and then from the parsed tree (sanitizeVisualMarkup).
 * @param {string} html
 * @param {Document} [targetDoc] document the nodes will be inserted into
 * @param {{removed: number}} [report] receives a count of unsafe markup found (above 0 when
 *   anything was dropped; an element may be counted by both passes)
 * @returns {DocumentFragment}
 */
export function toVisualFragment(html, targetDoc, report) {
  const target = targetDoc || document;
  const source = stripUnsafeSource(html);
  const parsed = new DOMParser().parseFromString(
    `<!doctype html><html><body>${protectTableTags(source.html)}</body></html>`,
    "text/html"
  );
  const removed = source.removed + sanitizeVisualMarkup(parsed.body);
  if (report) {
    report.removed = (report.removed || 0) + removed;
  }
  chipifyTextNodes(parsed, parsed.body);
  const frag = target.createDocumentFragment();
  Array.from(parsed.body.childNodes).forEach((child) =>
    frag.appendChild(target.importNode(child, true))
  );
  return frag;
}

/**
 * Serialises the visual editor's content back to template HTML.
 * @param {Element} surface the contenteditable element
 * @returns {string}
 */
export function fromVisual(surface) {
  if (!surface) {
    return "";
  }
  const clone = surface.cloneNode(true);
  // Synthetic shadow DOM stamps style-scoping attributes (lwc-xxxx) on manual DOM.
  clone.querySelectorAll("*").forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      if (attr.name.startsWith("lwc-")) {
        el.removeAttribute(attr.name);
      }
    });
  });
  const tags = [];
  clone.querySelectorAll("[data-od-tag]").forEach((chip) => {
    const marker = `\u0000OD${tags.length}\u0000`;
    tags.push(chip.getAttribute("data-od-tag"));
    chip.parentNode.replaceChild(
      chip.ownerDocument.createTextNode(marker),
      chip
    );
  });
  // Reading innerHTML is safe; the rule targets writes.
  // eslint-disable-next-line @lwc/lwc/no-inner-html
  let html = clone.innerHTML;
  // eslint-disable-next-line no-control-regex
  html = html.replace(/\u0000OD(\d+)\u0000/g, (m, i) => tags[Number(i)]);
  return restoreTableTags(html);
}

/** Escapes text for use inside an HTML attribute or text node. */
export function escapeHtml(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Accepts http(s), root-relative, data:image URLs and a single merge tag. */
export function isSafeImageUrl(url) {
  const value = String(url || "").trim();
  return (
    /^https?:\/\//i.test(value) ||
    /^\/(?!\/)/.test(value) ||
    /^data:image\/(png|jpe?g|gif|webp);/i.test(value) ||
    /^\{\{[^{}]+\}\}$/.test(value)
  );
}

/**
 * HTML for an empty table.
 * @param {number} rows body rows
 * @param {number} cols columns
 */
export function tableHtml(rows, cols) {
  const head = Array.from(
    { length: cols },
    (v, i) => `<th>Column ${i + 1}</th>`
  ).join("");
  const cells = Array.from({ length: cols }, () => "<td>&nbsp;</td>").join("");
  const body = Array.from({ length: rows }, () => `<tr>${cells}</tr>`).join("");
  return `<table class="od-table" style="width: 100%; border-collapse: collapse"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><p><br></p>`;
}

export const PAGE_BREAK_HTML =
  '<div style="page-break-after: always"></div><p><br></p>';

// Elements that start their own line: the visual editor puts the ones it adds on a new line.
const BLOCK_ELEMENTS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "caption",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul"
]);
const SPACE_ONLY = /^[ \t\n\r\f]*$/;

/** True for an element that starts its own line (p, div, table, li...). */
export function isBlockElement(node) {
  return (
    !!node &&
    node.nodeType === 1 &&
    BLOCK_ELEMENTS.has(node.localName.toLowerCase())
  );
}

/** A block element, or a merge tag kept as a comment in table structure ({{#each}} rows). */
function isLineNode(node) {
  return (
    isBlockElement(node) ||
    (!!node && node.nodeType === 8 && node.nodeValue.startsWith(COMMENT_PREFIX))
  );
}

function keepsWhitespace(el) {
  const name = el.localName ? el.localName.toLowerCase() : "";
  return (
    name === "pre" ||
    name === "textarea" ||
    (!!el.style && /^pre/.test(el.style.whiteSpace || ""))
  );
}

function lineBreak(doc, depth) {
  return doc.createTextNode(`\n${"  ".repeat(Math.max(depth, 0))}`);
}

/** Whitespace between nodes that already holds a line break, such as the template's own indent. */
function isLineSpace(node) {
  return (
    !!node &&
    node.nodeType === 3 &&
    SPACE_ONLY.test(node.nodeValue) &&
    node.nodeValue.includes("\n")
  );
}

/** Starts a new line before `el` unless one already does; existing line breaks are kept as they are. */
function breakBefore(root, el, depth) {
  const prev = el.previousSibling;
  if (!prev && el.parentNode === root) {
    return; // the start of the document
  }
  if (
    isLineSpace(prev) ||
    (prev && prev.nodeType === 3 && /\n[ \t]*$/.test(prev.nodeValue))
  ) {
    return;
  }
  const text = lineBreak(el.ownerDocument, depth);
  if (prev && prev.nodeType === 3 && SPACE_ONLY.test(prev.nodeValue)) {
    prev.nodeValue = text.nodeValue;
  } else {
    el.parentNode.insertBefore(text, el);
  }
}

/**
 * Puts a block element the visual editor added, and the blocks and table loop tags inside it,
 * on their own lines, indented two spaces per level below `root`, so the Code tab stays readable after a Visual
 * edit. Only line breaks that are missing are added; whitespace between blocks does not change
 * how the document looks. Content of pre and white-space: pre elements is left as it is.
 * @param {Element} root the editor surface
 * @param {Node} node a node inside root
 */
export function breakBlockLines(root, node) {
  if (!isLineNode(node)) {
    return;
  }
  for (let n = node.parentNode; n && n !== root; n = n.parentNode) {
    if (keepsWhitespace(n)) {
      return;
    }
  }
  let depth = 0;
  for (let n = node.parentNode; n && n !== root; n = n.parentNode) {
    depth++;
  }
  breakBefore(root, node, depth);
  if (node.nodeType === 1 && !keepsWhitespace(node)) {
    Array.from(node.childNodes).forEach((child) =>
      breakBlockLines(root, child)
    );
  }
  const parent = node.parentNode;
  if (isLineNode(node.nextSibling)) {
    breakBefore(root, node.nextSibling, depth);
  } else if (!node.nextSibling && parent !== root && isBlockElement(parent)) {
    parent.appendChild(lineBreak(node.ownerDocument, depth - 1));
  }
}

function hasVisibleContent(frag) {
  return (
    !SPACE_ONLY.test(frag.textContent || "") ||
    !!frag.querySelector("img, hr, table, [data-od-tag], .od-page, .od-pages")
  );
}

function isStyledDiv(el) {
  return (
    el.localName.toLowerCase() === "div" &&
    Array.from(el.attributes).some((attr) => !attr.name.startsWith("lwc-"))
  );
}

/** A div with a class or style that wraps other blocks or sits at the top of the document. */
function isStyledWrapper(root, el) {
  return (
    isStyledDiv(el) &&
    (el.parentNode === root ||
      Array.from(el.childNodes).some((child) => isBlockElement(child)))
  );
}

/** Removes the whitespace at the end of a run of moved content and returns it. */
function takeTrailingSpace(frag) {
  let space = "";
  let last = frag.lastChild;
  while (last && last.nodeType === 3) {
    const value = last.nodeValue;
    const trimmed = value.replace(/[ \t\n\r\f]+$/, "");
    space = value.slice(trimmed.length) + space;
    if (trimmed) {
      last.nodeValue = trimmed;
      break;
    }
    const prev = last.previousSibling;
    last.remove();
    last = prev;
  }
  return space;
}

function isLineBreakOrSpace(node) {
  return (
    (node.nodeType === 3 && SPACE_ONLY.test(node.nodeValue)) ||
    (node.nodeType === 1 && node.localName.toLowerCase() === "br")
  );
}

function caretAt(doc, node) {
  const caret = doc.createRange();
  caret.setStart(node, 0);
  caret.collapse(true);
  return caret;
}

/**
 * Enter at the end of a single-line styled div inside a wrapper (such as
 * <div class="note muted">) adds a paragraph after it rather than a copy of the div.
 */
function paragraphAfterLine(root, block, range) {
  const parent = block.parentNode;
  if (
    !isStyledDiv(block) ||
    !parent ||
    parent === root ||
    !isStyledWrapper(root, parent) ||
    Array.from(block.childNodes).some((child) => isBlockElement(child))
  ) {
    return null;
  }
  const doc = block.ownerDocument;
  const rest = doc.createRange();
  rest.setStart(range.startContainer, range.startOffset);
  rest.setEnd(block, block.childNodes.length);
  if (hasVisibleContent(rest.cloneContents())) {
    return null;
  }
  const para = doc.createElement("p");
  para.appendChild(doc.createElement("br"));
  parent.insertBefore(para, block.nextSibling);
  breakBlockLines(root, para);
  return caretAt(doc, para);
}

/**
 * Handles Enter when the caret is in text directly inside a styled wrapper div (such as
 * <div class="doc" style="...">). Browsers split the div there, which copies the wrapper and its
 * styles; instead, the text after the caret moves into a new paragraph inside the same div.
 * Enter at the end of a single-line styled div inside a wrapper adds a paragraph after that div.
 * @param {Element} root the editor surface
 * @param {Range} range the caret
 * @returns {Range|null} the new caret, or null to let the browser handle Enter
 */
export function paragraphInWrapper(root, range) {
  if (!root || !range || !range.collapsed) {
    return null;
  }
  // Walk up by parentNode: synthetic shadow's contains() misses nodes the browser made.
  let block = null;
  let n = range.startContainer;
  while (n && n !== root) {
    if (!block && isBlockElement(n)) {
      block = n;
    }
    n = n.parentNode;
  }
  if (!n || !block) {
    return null;
  }
  if (!isStyledWrapper(root, block)) {
    return paragraphAfterLine(root, block, range);
  }
  // The run of inline content around the caret, between the block children of the div.
  let before;
  let after;
  if (range.startContainer === block) {
    before = block.childNodes[range.startOffset - 1] || null;
    after = block.childNodes[range.startOffset] || null;
  } else {
    let child = range.startContainer;
    while (child.parentNode !== block) {
      child = child.parentNode;
    }
    before = child.previousSibling;
    after = child.nextSibling;
  }
  while (before && !isBlockElement(before)) {
    before = before.previousSibling;
  }
  while (after && !isBlockElement(after)) {
    after = after.nextSibling;
  }
  const doc = block.ownerDocument;
  const lead = doc.createRange();
  if (before) {
    lead.setStartAfter(before);
  } else {
    lead.setStart(block, 0);
  }
  lead.setEnd(range.startContainer, range.startOffset);
  const leadHasContent = hasVisibleContent(lead.cloneContents());

  const tail = doc.createRange();
  tail.setStart(range.startContainer, range.startOffset);
  if (after) {
    tail.setEndBefore(after);
  } else {
    tail.setEnd(block, block.childNodes.length);
  }
  const moved = tail.extractContents();
  const tailHasContent = hasVisibleContent(moved);
  // The template's line break after the run stays where it is, after the new paragraph.
  const trailing = takeTrailingSpace(moved);
  if (!tailHasContent) {
    // Nothing visible moves: drop spaces and line breaks, keep comments and empty placeholders.
    Array.from(moved.childNodes)
      .filter(isLineBreakOrSpace)
      .forEach((child) => child.remove());
  }

  const para = doc.createElement("p");
  para.appendChild(moved);
  if (!tailHasContent) {
    para.appendChild(doc.createElement("br"));
  }
  let ref = after;
  if (trailing.includes("\n")) {
    ref = block.insertBefore(doc.createTextNode(trailing), after);
  } else {
    const prev = after ? after.previousSibling : block.lastChild;
    if (isLineSpace(prev)) {
      ref = prev; // the closing tag's indent stays after the new paragraph
    }
  }
  block.insertBefore(para, ref);
  if (!leadHasContent && tailHasContent) {
    // Enter at the start of the line leaves an empty paragraph above it.
    const empty = doc.createElement("p");
    empty.appendChild(doc.createElement("br"));
    block.insertBefore(empty, para);
    breakBlockLines(root, empty);
  }
  breakBlockLines(root, para);
  return caretAt(doc, para);
}
