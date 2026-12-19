/**
 * Plain text helpers for the Studio code editors. They know nothing of CodeMirror, so the
 * textarea fallback (odStudioCodeEditor) and the CodeMirror editor share them, and Jest
 * tests them directly.
 */

/**
 * The merge tag being typed at the caret: an opening `{{` (not `{{{`) followed
 * only by letters, digits, `_` and `.` up to the caret, or null.
 * @param {string} text
 * @param {number} caret
 * @returns {{ start: number, term: string } | null} start is the offset of `{{`
 */
export function tagQueryAt(text, caret) {
  const before = String(text || "").slice(0, caret);
  const match = /(^|[^{])\{\{([\w.]*)$/.exec(before);
  if (!match) {
    return null;
  }
  return { start: match.index + match[1].length, term: match[2] };
}

/**
 * Line and column (1-based) of a character offset.
 * @param {string} text
 * @param {number} offset
 */
export function lineColumnAt(text, offset) {
  const before = String(text || "").slice(0, offset);
  const lines = before.split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

/**
 * Character offset of a 1-based line and column, clamped to the text.
 * @param {string} text
 * @param {number} line
 * @param {number} column
 */
export function offsetOf(text, line, column) {
  const lines = String(text || "").split("\n");
  const l = Math.min(Math.max(1, line || 1), lines.length);
  let offset = 0;
  for (let i = 0; i < l - 1; i++) {
    offset += lines[i].length + 1;
  }
  const c = Math.min(Math.max(1, column || 1), lines[l - 1].length + 1);
  return offset + c - 1;
}

/**
 * Merge tags in text: `{{{…}}}` or `{{…}}` with no brace inside, so a half-typed
 * `{{` never runs on into the next tag.
 */
export const TAG_PATTERN = /\{\{\{[^{}]*\}\}\}|\{\{[^{}]*\}\}/g;

/**
 * CSS classes for a merge tag's mark: block tags (`#`, `/`, `^`, `else`) and
 * comments get their own look.
 * @param {string} tag the whole tag, braces included
 */
export function tagClass(tag) {
  const inner = String(tag || "")
    .replace(/^\{\{\{?~?\s*/, "")
    .trim();
  if (inner.startsWith("!")) {
    return "od-cm-tag od-cm-tag_comment";
  }
  if (/^([#/^]|else\b)/.test(inner)) {
    return "od-cm-tag od-cm-tag_block";
  }
  return "od-cm-tag";
}

/**
 * The smallest single replacement that turns one text into another, or null when
 * they are equal. Keeps the caret and scroll position when the Studio sets the text
 * (undo, a restored version or a Word import).
 * @returns {{ from: number, to: number, insert: string } | null}
 */
export function minimalChange(before, after) {
  const a = String(before || "");
  const b = String(after || "");
  if (a === b) {
    return null;
  }
  let start = 0;
  const shorter = Math.min(a.length, b.length);
  while (start < shorter && a.charCodeAt(start) === b.charCodeAt(start)) {
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  while (
    endA > start &&
    endB > start &&
    a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)
  ) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}

/** Most matches find and replace counts and marks; more show as "10,000+". */
export const MAX_MATCHES = 10000;

/**
 * Every place a plain-text query occurs, left to right and not overlapping (#91).
 * @param {string} text
 * @param {string} query
 * @param {boolean} [matchCase]
 * @returns {{ from: number, to: number }[]} at most MAX_MATCHES
 */
export function findMatches(text, query, matchCase = false) {
  const q = String(query || "");
  if (!q) {
    return [];
  }
  const haystack = matchCase
    ? String(text || "")
    : String(text || "").toLowerCase();
  const needle = matchCase ? q : q.toLowerCase();
  const matches = [];
  let at = haystack.indexOf(needle);
  while (at >= 0 && matches.length < MAX_MATCHES) {
    matches.push({ from: at, to: at + needle.length });
    at = haystack.indexOf(needle, at + needle.length);
  }
  return matches;
}

/**
 * The text with every match replaced (Replace all), as one string.
 * @param {string} text
 * @param {{ from: number, to: number }[]} matches in order, not overlapping
 * @param {string} replacement
 */
export function replaceMatches(text, matches, replacement) {
  const source = String(text || "");
  let out = "";
  let last = 0;
  (matches || []).forEach((m) => {
    out += source.slice(last, m.from) + replacement;
    last = m.to;
  });
  return out + source.slice(last);
}

/**
 * Index of the first match that starts at or after an offset, wrapping to the first
 * match; -1 when there are none.
 */
export function matchAtOrAfter(matches, offset) {
  if (!matches || !matches.length) {
    return -1;
  }
  const i = matches.findIndex((m) => m.from >= offset);
  return i < 0 ? 0 : i;
}

/**
 * Start of the merge tag around an offset (the validator points at the field inside it),
 * or the offset itself when it isn't inside a tag on that line.
 */
function tagStart(text, at) {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const open = text.lastIndexOf("{{", at + 1);
  if (open < lineStart || open > at) {
    return at;
  }
  const close = text.indexOf("}}", open + 2);
  if (close >= 0 && close + 2 <= at) {
    return at; // that tag closed before the offset
  }
  const triple = open > lineStart && text[open - 1] === "{";
  return triple ? open - 1 : open;
}

/** End of the token a problem points at: a whole `{{…}}` tag, else a run of non-space text. */
function tokenEnd(text, from) {
  if (text.startsWith("{{", from)) {
    const close = text.indexOf("}}", from + 2);
    const lineEnd = text.indexOf("\n", from);
    if (close >= 0 && (lineEnd < 0 || close < lineEnd)) {
      return close + (text.startsWith("}}}", close) ? 3 : 2);
    }
  }
  const match = /^[^\s<>"'=]+/.exec(text.slice(from, from + 200));
  return from + (match ? match[0].length : 0);
}

/**
 * Problems from the Studio's problems list (odStudioProblems problemList) as
 * editor diagnostics: each located problem underlines the tag or word at its
 * line and column. Problems without a place are left out; the status bar lists them.
 * @param {object[]} problems [{ severity, text, line, column, located }]
 * @param {string} text the editor's text
 * @returns {object[]} [{ from, to, severity, message }]
 */
export function diagnosticsFor(problems, text) {
  const doc = String(text || "");
  return (problems || [])
    .filter((p) => p && p.located && p.line)
    .map((p) => {
      const from = tagStart(doc, offsetOf(doc, p.line, p.column));
      let to = tokenEnd(doc, from);
      if (to <= from) {
        to = Math.min(doc.length, from + 1);
      }
      return {
        from,
        to,
        severity: ["error", "warning", "info"].includes(p.severity)
          ? p.severity
          : "warning",
        // The mark sits at the place, so the "Line 3, column 7: " prefix is left out.
        message: String(p.text || p.message || "").replace(
          /^Line \d+, column \d+( of the CSS)?: /,
          ""
        )
      };
    });
}
