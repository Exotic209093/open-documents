/**
 * Rebuilds a merged document with different template CSS, exactly as ODMergeService builds it:
 * html = pageHead + template CSS ("</style" written "<\/style", blank CSS left out)
 *        + "</style></head><body>" + merged body + "</body></html>".
 * See MergeResult.pageHead in docs/contracts.md.
 */

const HEAD_END = "</style></head><body>";
const DOC_END = "</body></html>";
// Apex String.isBlank: empty or only Java whitespace (Character.isWhitespace).
const JAVA_SPACE = new Set([
  9, 10, 11, 12, 13, 28, 29, 30, 31, 32, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003,
  0x2004, 0x2005, 0x2006, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x205f, 0x3000
]);

function isBlank(text) {
  for (let i = 0; i < text.length; i++) {
    if (!JAVA_SPACE.has(text.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

/** Template CSS as Apex writes it inside its <style> element. */
export function templateCss(css) {
  if (css === null || css === undefined || isBlank(String(css))) {
    return "";
  }
  return String(css).replace(/<\/style/gi, "<\\/style");
}

/**
 * The merged body of `merge` (a MergeResult built from `css`), or null when the result does not
 * have that layout (no pageHead, or a different CSS), so the caller merges in Apex instead.
 */
export function mergedBody(merge, css) {
  const html = merge && merge.html;
  const head = merge && merge.pageHead;
  if (typeof html !== "string" || typeof head !== "string") {
    return null;
  }
  const start = head + templateCss(css) + HEAD_END;
  if (
    html.length < start.length + DOC_END.length ||
    !html.startsWith(start) ||
    !html.endsWith(DOC_END)
  ) {
    return null;
  }
  return html.slice(start.length, html.length - DOC_END.length);
}

/**
 * The document Apex would return for the same body and record with `newCss`, built from `merge`
 * (merged with `oldCss`); null when `merge` can't be reused.
 */
export function documentWithCss(merge, oldCss, newCss) {
  const body = mergedBody(merge, oldCss);
  if (body === null) {
    return null;
  }
  return merge.pageHead + templateCss(newCss) + HEAD_END + body + DOC_END;
}
