/**
 * Template Studio problems: the warnings that `validate` (ODTemplateController) returns, their
 * text, grouping by source and severity, and the debounced validation call. Plain JS, no DOM.
 */

export const VALIDATE_MS = 500;
/** ValidationResult warning features about fields and relationships (ODTemplateLint). */
export const FIELD_FEATURES = new Set(["field", "relationship"]);
const CONFIRM_LIST_MAX = 5;

/**
 * ValidationResult.warnings as objects ({ message, line, column, source, feature, severity,
 * count }); plain strings are accepted too.
 * @param {Array<object|string>} list
 */
export function normalizeWarnings(list) {
  return (Array.isArray(list) ? list : [])
    .filter((w) => w)
    .map((w) => {
      if (typeof w === "string") {
        return { message: w, severity: "warning", source: "html" };
      }
      return {
        ...w,
        source: w.source === "css" ? "css" : "html",
        severity: w.severity === "info" ? "info" : "warning"
      };
    });
}

/**
 * Text for one warning: its place, message and how many places it occurs in.
 * @param {object} w normalised warning
 */
export function warningText(w) {
  const where = w.line
    ? `Line ${w.line}, column ${w.column || 1}${w.source === "css" ? " of the CSS" : ""}: `
    : "";
  const more = w.count > 1 ? ` (${w.count} places)` : "";
  return `${where}${w.message}${more}`;
}

/**
 * Text of the confirm dialog shown before publishing a template with field warnings.
 * @param {object[]} list normalised field warnings
 */
export function fieldWarningPrompt(list) {
  const n = list.length;
  const lines = list
    .slice(0, CONFIRM_LIST_MAX)
    .map((w) => `• ${warningText(w)}`);
  if (n > CONFIRM_LIST_MAX) {
    lines.push(`…and ${n - CONFIRM_LIST_MAX} more.`);
  }
  return [
    `${n} field warning${n === 1 ? "" : "s"}: these tags will print blank.`,
    ...lines,
    "Publish anyway?"
  ].join("\n");
}

/** Field and relationship warnings: they print blank, so publishing asks first. */
export function fieldWarningsOf(list) {
  return list.filter((w) => FIELD_FEATURES.has(w.feature));
}

/** Field and relationship warnings with a line, shown on the visual editor's chips. */
export function locatedFieldWarnings(list) {
  return list.filter((w) => FIELD_FEATURES.has(w.feature) && w.line);
}

/**
 * The warnings about one editor.
 * @param {object[]} list normalised warnings
 * @param {"html"|"css"} source
 */
export function warningsFor(list, source) {
  return list.filter((w) => w.source === source);
}

/** True when some warnings were downgraded to notes (native renderer only). */
export function hasNativeInfo(list) {
  return list.some((w) => w.severity === "info");
}

/**
 * Display items for the warnings list: text, icon and, for a located warning, where to jump.
 * @param {object[]} list normalised warnings
 */
export function warningItems(list) {
  return list.map((w, index) => {
    const info = w.severity === "info";
    return {
      key: `v${index}`,
      text: warningText(w),
      located: !!w.line,
      source: w.source,
      line: w.line,
      column: w.column || 1,
      icon: info ? "utility:info" : "utility:warning",
      variant: info ? "" : "warning",
      alt: info ? "Note" : "Warning"
    };
  });
}

/**
 * Runs `validate` after typing pauses, and drops results that a newer call replaced.
 * Validation is advisory: publish validates again on the server.
 */
export class Validator {
  /**
   * @param {object} options
   * @param {Function} options.validate the Apex method: ({ bodyHtml, css, templateId }) => ValidationResult
   * @param {Function} options.getInput returns { bodyHtml, css, templateId } at call time
   * @param {Function} options.onResult receives { errors, warnings }; after a failed call
   *   `errors` is empty and `warnings` is undefined (keep the last ones)
   * @param {number} [options.delayMs]
   */
  constructor({ validate, getInput, onResult, delayMs = VALIDATE_MS }) {
    this._validate = validate;
    this._getInput = getInput;
    this._onResult = onResult;
    this._delayMs = delayMs;
    this._timer = null;
    this._seq = 0;
  }

  /** Validates once typing has paused for the delay. */
  schedule() {
    clearTimeout(this._timer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._timer = setTimeout(() => this.now(), this._delayMs);
  }

  async now() {
    clearTimeout(this._timer);
    const seq = ++this._seq;
    try {
      const res = await this._validate(this._getInput());
      if (seq !== this._seq) {
        return;
      }
      this._onResult({
        errors: (res && res.errors) || [],
        warnings: normalizeWarnings(res && res.warnings)
      });
    } catch {
      if (seq === this._seq) {
        this._onResult({ errors: [], warnings: undefined });
      }
    }
  }

  /** Cancels a scheduled call. */
  stop() {
    clearTimeout(this._timer);
  }

  /** Cancels a scheduled call and drops the result of one in flight. */
  cancel() {
    clearTimeout(this._timer);
    this._seq++;
  }
}
