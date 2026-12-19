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

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const ICONS = {
  error: { icon: "utility:error", variant: "error", alt: "Error" },
  warning: { icon: "utility:warning", variant: "warning", alt: "Warning" },
  info: { icon: "utility:info", variant: "", alt: "Note" }
};

/**
 * The status bar's one problems list (#202): template errors from `validate`, its warnings and
 * the preview's merge error, each once (same source, line, column and message), errors first.
 * A preview error at the same place as a validate error is left out.
 * @param {object} input
 * @param {object[]} [input.errors] validate errors ({ message, line, column })
 * @param {object[]} [input.warnings] normalised warnings
 * @param {object} [input.previewError] the preview's failure ({ message, line, column }), or null
 * @returns {object[]} items: { key, severity, text, source, line, column, located, icon, variant,
 *   alt, origin, native }
 */
export function problemList({ errors, warnings, previewError } = {}) {
  const raw = [];
  for (const e of errors || []) {
    raw.push({ ...e, source: "html", severity: "error", origin: "template" });
  }
  for (const w of warnings || []) {
    raw.push({ ...w, origin: "template" });
  }
  // The preview's message already names its place ("The merge failed: Line 3, column 7: …").
  // When validate reported an error at the same place, that error stands for both.
  const sameAsError =
    previewError &&
    previewError.line &&
    (errors || []).some(
      (e) =>
        e.line === previewError.line &&
        (e.column || 1) === (previewError.column || 1)
    );
  if (previewError && previewError.message && !sameAsError) {
    raw.push({
      ...previewError,
      source: "html",
      severity: "error",
      origin: "preview"
    });
  }
  const seen = new Set();
  const items = [];
  raw.forEach((p) => {
    const id = [p.source, p.line || 0, p.column || 0, p.message].join("|");
    if (seen.has(id)) {
      return;
    }
    seen.add(id);
    items.push({
      ...ICONS[p.severity],
      key: `p${items.length}`,
      severity: p.severity,
      text: p.origin === "preview" ? p.message : warningText(p),
      source: p.source,
      line: p.line || null,
      column: p.column || 1,
      located: !!p.line,
      origin: p.origin,
      native: p.severity === "info"
    });
  });
  return items.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
  );
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "No problems", or counts such as "2 errors, 1 warning" (notes count separately). */
export function problemSummary(items) {
  const count = (severity) =>
    (items || []).filter((p) => p.severity === severity).length;
  const parts = [];
  const errors = count("error");
  const warnings = count("warning");
  const notes = count("info");
  if (errors) {
    parts.push(plural(errors, "error"));
  }
  if (warnings) {
    parts.push(plural(warnings, "warning"));
  }
  if (notes) {
    parts.push(plural(notes, "note"));
  }
  return parts.length ? parts.join(", ") : "No problems";
}
