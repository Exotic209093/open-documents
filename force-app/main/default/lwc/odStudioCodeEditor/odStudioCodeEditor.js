import { LightningElement, api } from "lwc";

export const INDENT = "  ";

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
 * Monospace code editor for template HTML or CSS, with tab handling, a line and
 * column readout and clickable validation errors and warnings. Fires `edit` with { value }.
 */
export default class OdStudioCodeEditor extends LightningElement {
  @api label = "Code";
  @api language = "html";
  /** Shows the text without letting it be changed (a locked template). */
  @api readOnly = false;

  line = 1;
  column = 1;

  _value = "";
  _errors = [];
  _warnings = [];
  _escapeTab = false;
  _initialised = false;
  _lastSelection = { start: 0, end: 0 };

  @api
  get value() {
    return this._value;
  }
  set value(v) {
    this._value = v || "";
    const area = this.area;
    if (area && area.value !== this._value) {
      area.value = this._value;
    }
  }

  @api
  get errors() {
    return this._errors;
  }
  set errors(list) {
    this._errors = Array.isArray(list) ? list : [];
  }

  /** Located warnings ({ message, line, column, severity, count }), for example native renderer limits. */
  @api
  get warnings() {
    return this._warnings;
  }
  set warnings(list) {
    this._warnings = Array.isArray(list) ? list.filter((w) => w && w.line) : [];
  }

  /** Inserts text at the last caret position, replacing any selection. */
  @api
  insertText(text) {
    const area = this.area;
    if (!area || !text || this.readOnly) {
      return;
    }
    const { start, end } = this._lastSelection;
    this.replaceRange(start, end, text, start + text.length);
    area.focus();
  }

  /** Moves the caret to a 1-based line and column and scrolls it into view. */
  @api
  jumpTo(line, column) {
    const area = this.area;
    if (!area) {
      return;
    }
    const offset = offsetOf(area.value, line, column);
    area.focus();
    area.setSelectionRange(offset, offset);
    const lineHeight =
      parseFloat(window.getComputedStyle(area).lineHeight) || 18;
    area.scrollTop = Math.max(0, (Number(line) - 3) * lineHeight);
    this.updateCaret();
  }

  get area() {
    return this._initialised ? this.refs.area : null;
  }

  renderedCallback() {
    if (!this._initialised) {
      this._initialised = true;
      this.refs.area.value = this._value;
    }
  }

  replaceRange(start, end, text, caret) {
    const area = this.area;
    const current = area.value;
    area.value = current.slice(0, start) + text + current.slice(end);
    area.setSelectionRange(caret, caret);
    this.emit();
  }

  emit() {
    this._value = this.area.value;
    this.updateCaret();
    this.dispatchEvent(
      new CustomEvent("edit", { detail: { value: this._value } })
    );
  }

  updateCaret() {
    const area = this.area;
    if (!area) {
      return;
    }
    this._lastSelection = {
      start: area.selectionStart,
      end: area.selectionEnd
    };
    const pos = lineColumnAt(area.value, area.selectionStart);
    this.line = pos.line;
    this.column = pos.column;
  }

  handleInput() {
    this.emit();
  }

  handleCaret() {
    this.updateCaret();
  }

  handleKeydown(event) {
    if (event.key === "Escape") {
      // Next Tab leaves the editor (keyboard users must not be trapped).
      this._escapeTab = true;
      return;
    }
    if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey) {
      this._escapeTab = false;
      return;
    }
    if (this._escapeTab) {
      this._escapeTab = false;
      return;
    }
    event.preventDefault();
    const area = this.area;
    const value = area.value;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    if (!event.shiftKey && start === end) {
      this.replaceRange(start, end, INDENT, start + INDENT.length);
      return;
    }
    // Indent or outdent every line touched by the selection.
    const blockEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
    const block = value.slice(lineStart, blockEnd);
    const lines = block.split("\n");
    let firstDelta = 0;
    const changed = lines.map((l, i) => {
      if (event.shiftKey) {
        const remove = l.startsWith(INDENT)
          ? INDENT.length
          : l.startsWith(" ")
            ? 1
            : 0;
        if (i === 0) {
          firstDelta = -remove;
        }
        return l.slice(remove);
      }
      if (i === 0) {
        firstDelta = INDENT.length;
      }
      return INDENT + l;
    });
    const replaced = changed.join("\n");
    area.value = value.slice(0, lineStart) + replaced + value.slice(blockEnd);
    const newStart = Math.max(lineStart, start + firstDelta);
    const newEnd = start === end ? newStart : lineStart + replaced.length;
    area.setSelectionRange(newStart, newEnd);
    this.emit();
  }

  handleWarningClick(event) {
    this.handleErrorClick(event);
  }

  handleErrorClick(event) {
    const { line, column } = event.currentTarget.dataset;
    this.jumpTo(Number(line), Number(column));
  }

  get positionLabel() {
    return `Ln ${this.line}, Col ${this.column}`;
  }

  get errorItems() {
    return this._errors.map((e, index) => ({
      key: `e${index}`,
      line: e.line || 1,
      column: e.column || 1,
      text: `Line ${e.line || 1}, column ${e.column || 1}: ${e.message}`
    }));
  }

  get hasErrors() {
    return this._errors.length > 0;
  }

  get warningItems() {
    return this._warnings.map((w, index) => {
      const info = w.severity === "info";
      const more = w.count > 1 ? ` (${w.count} places)` : "";
      return {
        key: `w${index}`,
        line: w.line,
        column: w.column || 1,
        text: `Line ${w.line}, column ${w.column || 1}: ${w.message}${more}`,
        icon: info ? "utility:info" : "utility:warning",
        variant: info ? "" : "warning",
        alt: info ? "Note" : "Warning"
      };
    });
  }

  get hasWarnings() {
    return this._warnings.length > 0;
  }

  get warningSummary() {
    const n = this._warnings.length;
    // Field warnings (ODTemplateLint) are not about the native renderer.
    const native = this._warnings.every(
      (w) => w.feature !== "field" && w.feature !== "relationship"
    );
    return `${n} ${native ? "native renderer " : ""}warning${n === 1 ? "" : "s"}`;
  }

  get errorSummary() {
    const n = this._errors.length;
    return `${n} error${n === 1 ? "" : "s"}`;
  }
}
