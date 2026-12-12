/*
 * Converts template HTML to and from the visual editor's DOM.
 *
 * - Merge tags in text become non-editable chips: <span class="od-tag" data-od-tag="{{Name}}">.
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

/**
 * Builds a chip element for one merge tag.
 * @param {Document} doc
 * @param {string} tag
 * @returns {HTMLElement}
 */
export function createChip(doc, tag) {
  const chip = doc.createElement("span");
  chip.className = "od-tag";
  chip.setAttribute("contenteditable", "false");
  chip.setAttribute("data-od-tag", tag);
  chip.textContent = tag;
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

/**
 * Parses template HTML into nodes for the visual editor.
 * @param {string} html
 * @param {Document} [targetDoc] document the nodes will be inserted into
 * @returns {DocumentFragment}
 */
export function toVisualFragment(html, targetDoc) {
  const target = targetDoc || document;
  const parsed = new DOMParser().parseFromString(
    `<!doctype html><html><body>${protectTableTags(html)}</body></html>`,
    "text/html"
  );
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
