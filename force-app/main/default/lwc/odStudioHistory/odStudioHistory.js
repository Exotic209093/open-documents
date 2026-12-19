/**
 * Template Studio undo and redo (plan row A8): one history of `{ bodyHtml, css }` snapshots
 * for both editors, so undo works across Visual and Code and after programmatic changes
 * (inserts, restores, imports) that the browser's own undo cannot follow. Plain JS, no DOM.
 *
 * - Typing is coalesced: edits to the same field (HTML or CSS) less than `coalesceMs` (500 ms)
 *   apart are one step.
 * - Every other change (`record(snapshot, { step: true })`) is its own step.
 * - Memory is capped by total characters, not steps (`maxChars`, about 8 MB): a version holds up
 *   to 131,072 characters of HTML and as many of CSS, so a step count would not bound it. The
 *   oldest steps go first; the current snapshot always stays.
 */

/** Typing pauses shorter than this join one undo step. */
export const COALESCE_MS = 500;
/** Total characters kept across all snapshots. */
export const MAX_HISTORY_CHARS = 8 * 1024 * 1024;

const size = (s) => s.bodyHtml.length + s.css.length;
const snap = (s) => ({
  bodyHtml: (s && s.bodyHtml) || "",
  css: (s && s.css) || ""
});
const same = (a, b) => a.bodyHtml === b.bodyHtml && a.css === b.css;

/**
 * Where two texts first differ, as a character offset (for placing the caret after an undo),
 * or -1 when they are equal.
 */
export function firstDifference(a, b) {
  const x = a || "";
  const y = b || "";
  if (x === y) {
    return -1;
  }
  const n = Math.min(x.length, y.length);
  let i = 0;
  while (i < n && x.charCodeAt(i) === y.charCodeAt(i)) {
    i++;
  }
  return i;
}

/** `{ line, column }` (1-based) of a character offset in a text. */
export function lineColumnAt(text, offset) {
  const before = (text || "").slice(0, Math.max(0, offset));
  const lines = before.split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

export class StudioHistory {
  constructor({
    coalesceMs = COALESCE_MS,
    maxChars = MAX_HISTORY_CHARS,
    now = () => Date.now()
  } = {}) {
    this.coalesceMs = coalesceMs;
    this.maxChars = maxChars;
    this.now = now;
    this.reset();
  }

  /** Starts over from one snapshot (a template opened or reloaded). */
  reset(snapshot) {
    this.past = [];
    this.future = [];
    this.present = snap(snapshot);
    this._typedAt = null;
    this._typedField = null;
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  /** Characters held across every snapshot. */
  get chars() {
    let total = size(this.present);
    for (const s of this.past) {
      total += size(s);
    }
    for (const s of this.future) {
      total += size(s);
    }
    return total;
  }

  /**
   * Records the editors' content after a change.
   * @param {{bodyHtml: string, css: string}} snapshot
   * @param {{step?: boolean}} [options] step: an insert, restore or import (never coalesced)
   * @returns {boolean} false when nothing changed
   */
  record(snapshot, { step = false } = {}) {
    const next = snap(snapshot);
    if (same(next, this.present)) {
      return false;
    }
    const at = this.now();
    const field = next.css === this.present.css ? "bodyHtml" : "css";
    const coalesce =
      !step &&
      this._typedAt !== null &&
      field === this._typedField &&
      at - this._typedAt < this.coalesceMs;
    if (!coalesce) {
      this.past.push(this.present);
    }
    this.present = next;
    this.future = [];
    this._typedAt = step ? null : at;
    this._typedField = step ? null : field;
    this.trim();
    return true;
  }

  /** The snapshot before the current one, which becomes current; null when there is none. */
  undo() {
    if (!this.past.length) {
      return null;
    }
    this.future.push(this.present);
    this.present = this.past.pop();
    this._typedAt = null;
    return { ...this.present };
  }

  /** The snapshot an undo left, which becomes current again; null when there is none. */
  redo() {
    if (!this.future.length) {
      return null;
    }
    this.past.push(this.present);
    this.present = this.future.pop();
    this._typedAt = null;
    return { ...this.present };
  }

  /** Drops the oldest undo steps, then the furthest redo steps, until under the cap. */
  trim() {
    let total = this.chars;
    while (total > this.maxChars && this.past.length) {
      total -= size(this.past.shift());
    }
    while (total > this.maxChars && this.future.length) {
      total -= size(this.future.shift());
    }
  }
}
