import { LightningElement, api } from "lwc";
import { diffLines } from "c/odUtils";

/** Unchanged lines kept around each change in a comparison. */
export const DIFF_CONTEXT = 3;

/**
 * Display rows for a line diff: long unchanged runs collapse to one gap row, keeping
 * `context` lines next to each change.
 * @param {Array<{type: string, text: string, oldLine: number, newLine: number}>} rows from diffLines
 * @param {number} context
 */
export function diffDisplayRows(rows, context = DIFF_CONTEXT) {
  const out = [];
  const keep = rows.map(() => false);
  rows.forEach((r, i) => {
    if (r.type !== "same") {
      for (
        let k = Math.max(0, i - context);
        k <= Math.min(rows.length - 1, i + context);
        k++
      ) {
        keep[k] = true;
      }
    }
  });
  let i = 0;
  while (i < rows.length) {
    if (keep[i]) {
      const r = rows[i];
      out.push({
        key: `l${i}`,
        type: r.type,
        sign: r.type === "add" ? "+" : r.type === "del" ? "-" : " ",
        text: r.text,
        oldLine: r.oldLine,
        newLine: r.newLine,
        rowClass: `od-diff-line od-diff-${r.type}`,
        isGap: false
      });
      i++;
    } else {
      let j = i;
      while (j < rows.length && !keep[j]) {
        j++;
      }
      const n = j - i;
      out.push({
        key: `g${i}`,
        type: "gap",
        text: `${n} unchanged line${n === 1 ? "" : "s"}`,
        rowClass: "od-diff-line od-diff-gap",
        isGap: true
      });
      i = j;
    }
  }
  return out;
}

/** Added and removed line counts of diffLines rows. */
function countRows(rows) {
  return {
    added: rows.filter((r) => r.type === "add").length,
    removed: rows.filter((r) => r.type === "del").length
  };
}

/**
 * Lines added and removed from oldText to newText.
 * @param {string} oldText
 * @param {string} newText
 * @returns {{added: number, removed: number}}
 */
export function summarize(oldText, newText) {
  return countRows(diffLines(oldText, newText));
}

/**
 * Diff summary for one source (HTML or CSS): display rows and counts.
 * @param {string} label
 * @param {string} oldText
 * @param {string} newText
 */
export function compareSource(label, oldText, newText) {
  const rows = diffLines(oldText, newText);
  const { added, removed } = countRows(rows);
  const summary =
    added + removed
      ? `${added} line${added === 1 ? "" : "s"} added, ${removed} removed`
      : "No differences";
  return {
    label,
    heading: `${label}: ${summary}`,
    added,
    removed,
    changed: added + removed > 0,
    summary,
    rows: added + removed ? diffDisplayRows(rows) : []
  };
}

/**
 * Template Studio read-only version view or comparison. Takes `title`, `loading`, `error`,
 * and either `sources` ([{ label, oldText, newText }], shown as line diffs) or `view`
 * ({ bodyHtml, css }, shown read-only). Fires `close`.
 */
export default class OdStudioDiff extends LightningElement {
  @api title;
  @api loading = false;
  @api error;
  /** Version content shown read-only when there are no sources: { bodyHtml, css }. */
  @api view;

  _sources;
  _compared = [];

  /** Sources to compare: [{ label, oldText, newText }]; diffed once when set. */
  @api
  get sources() {
    return this._sources;
  }
  set sources(value) {
    this._sources = value;
    this._compared = (value || []).map((s) =>
      compareSource(s.label, s.oldText, s.newText)
    );
  }

  get ready() {
    return !this.loading && !this.error;
  }

  get isView() {
    return this.ready && !this._sources && !!this.view;
  }

  get viewHtml() {
    return (this.view && this.view.bodyHtml) || "";
  }

  get viewCss() {
    return (this.view && this.view.css) || "";
  }

  get compared() {
    return this.ready ? this._compared : [];
  }

  handleClose() {
    this.dispatchEvent(new CustomEvent("close"));
  }
}
