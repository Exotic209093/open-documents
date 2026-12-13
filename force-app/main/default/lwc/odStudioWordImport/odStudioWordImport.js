import { LightningElement, api } from "lwc";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import { importDocx, toBase64 } from "c/odDocify";
import {
  BASE64_LIMIT_BYTES,
  formatBytes,
  formatMs,
  now,
  reduceError
} from "c/odUtils";

export const MAX_DOCX_BYTES = 10 * 1024 * 1024;
const KEEP = "__keep__";
const PAGE_SIZES = new Set(["A4", "Letter", "Legal", "A3"]);
const ORIENTATIONS = new Set(["Portrait", "Landscape"]);

const SEVERITY_ICONS = {
  error: { icon: "utility:error", variant: "error" },
  warning: { icon: "utility:warning", variant: "warning" },
  info: { icon: "utility:info", variant: "" }
};

function squash(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Rewrites one merge tag in imported HTML: every {{from}} (with optional inner spaces)
 * becomes {{to}}. Triple-stash tags are left alone.
 * @param {string} html
 * @param {string} from
 * @param {string} to
 * @returns {string}
 */
export function renameTag(html, from, to) {
  if (!from || !to || from === to) {
    return html;
  }
  const re = new RegExp(
    `(?<!\\{)\\{\\{\\s*${escapeRegExp(from)}\\s*\\}\\}(?!\\})`,
    "g"
  );
  return String(html || "").replace(re, `{{${to}}}`);
}

/** Returns the inside of <body> when the importer returns a whole document. */
export function bodyOf(html) {
  const text = String(html || "");
  const match = /<body[^>]*>([\s\S]*)<\/body>/i.exec(text);
  return match ? match[1].trim() : text;
}

/**
 * Best Salesforce field for a path the importer guessed, or null.
 * Matches the path, API name or label, ignoring case, spaces and underscores,
 * drops a leading root object name ("Contact.FirstName" on Contact), and maps
 * "Account_Name" to "Account.Name" through a lookup's relationship name.
 * @param {string} guessed
 * @param {string} rootObject
 * @param {{ path: string, apiName: string, label: string }[]} fields
 * @returns {string|null}
 */
export function matchField(guessed, rootObject, fields) {
  let path = String(guessed || "").trim();
  if (
    rootObject &&
    path.toLowerCase().startsWith(`${rootObject.toLowerCase()}.`)
  ) {
    path = path.slice(rootObject.length + 1);
  }
  const key = squash(path);
  if (!key) {
    return null;
  }
  const exact = fields.find((f) => f.path === path);
  if (exact) {
    return exact.path;
  }
  const loose = fields.find(
    (f) =>
      squash(f.path) === key ||
      squash(f.apiName) === key ||
      squash(f.label) === key
  );
  if (loose) {
    return loose.path;
  }
  // "Account_Name" or "Account.Name": a lookup's relationship name, then a field on it.
  // Only the first separator splits, so "Account_Region__c" keeps its custom field name.
  const parts = /^([^._]+)[._](.+)$/.exec(path);
  if (parts) {
    const lookup = fields.find(
      (f) =>
        f.relationshipName && squash(f.relationshipName) === squash(parts[1])
    );
    if (lookup) {
      return `${lookup.relationshipName}.${parts[2]}`;
    }
  }
  return null;
}

/**
 * "Import Word" for Template Studio: picks a .docx, converts it with odDocify.importDocx,
 * shows a review dialog (warnings, detected merge fields mapped to Salesforce fields)
 * and fires `import` with { html, css, fileName, sizeBytes, base64Docx, pageSettings, importMs }.
 * base64Docx is null when the file is over the 3 MB Apex request limit.
 */
export default class OdStudioWordImport extends LightningElement {
  @api rootObject;
  @api disabled = false;

  open = false;
  busy = false;
  error;
  fileName;
  sizeBytes;
  importMs;
  result;
  rows = [];
  fieldOptions = [];
  fieldsError;
  applyPageSettings = true;

  _bytes;

  handleChoose() {
    this.error = null;
    const input = this.refs.file;
    if (input) {
      input.value = null;
      input.click();
    }
  }

  async handleFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) {
      return;
    }
    await this.importFile(file);
  }

  /** Imports one File. Exposed for tests and drag-and-drop callers. */
  @api
  async importFile(file) {
    this.error = null;
    if (!/\.docx$/i.test(file.name || "")) {
      this.fail(
        "Choose a Word document (.docx). Older .doc files need to be saved as .docx first."
      );
      return;
    }
    if (file.size > MAX_DOCX_BYTES) {
      this.fail(
        `${file.name} is ${formatBytes(file.size)}. Word documents up to ${formatBytes(MAX_DOCX_BYTES)} can be imported.`
      );
      return;
    }
    this.busy = true;
    this.open = true;
    this.fileName = file.name;
    this.sizeBytes = file.size;
    this.result = null;
    this.rows = [];
    try {
      const buffer = await file.arrayBuffer();
      this._bytes = new Uint8Array(buffer);
      const started = now();
      const [res, fields] = await Promise.all([
        importDocx(this._bytes.slice()),
        this.loadFields()
      ]);
      // The importer reports its own time; the wall time also covers the field list.
      this.importMs = Math.round(
        res && typeof res.ms === "number" ? res.ms : now() - started
      );
      if (!res || typeof res.html !== "string") {
        throw new Error("the importer returned no content");
      }
      this.result = res;
      this.rows = (res.tags || []).map((tag, index) => {
        const match = matchField(tag.path, this.rootObject, fields);
        return {
          key: `t${index}`,
          path: tag.path,
          original: tag.original || tag.path,
          syntax: tag.syntax,
          occurrences: tag.occurrences || 1,
          renamed: !!tag.renamed,
          matched: !!match,
          value: match || KEEP
        };
      });
    } catch (error) {
      this.result = null;
      this.error = `The Word document could not be imported: ${reduceError(error)}`;
    } finally {
      this.busy = false;
    }
  }

  async loadFields() {
    this.fieldsError = null;
    if (!this.rootObject) {
      this.fieldOptions = [];
      return [];
    }
    try {
      const nodes =
        (await describeFields({ objectApiName: this.rootObject })) || [];
      const fields = nodes
        .filter((n) => !n.isChild && n.type !== "child")
        .map((n) => ({
          path: n.path || n.apiName,
          apiName: n.apiName,
          label: n.label,
          relationshipName:
            String(n.type).toLowerCase() === "reference"
              ? n.relationshipName
              : null
        }));
      this.fieldOptions = fields
        .map((f) => ({ label: `${f.label} (${f.path})`, value: f.path }))
        .sort((a, b) => a.label.localeCompare(b.label));
      return fields;
    } catch (error) {
      this.fieldsError = reduceError(error);
      this.fieldOptions = [];
      return [];
    }
  }

  fail(message) {
    this.error = message;
    this.open = true;
    this.result = null;
    this.busy = false;
  }

  handleMap(event) {
    const key = event.target.dataset.key;
    const value = event.detail.value;
    this.rows = this.rows.map((r) => (r.key === key ? { ...r, value } : r));
  }

  handleApplyPage(event) {
    this.applyPageSettings = event.target.checked;
  }

  handleCancel() {
    this.close();
  }

  handleKeydown(event) {
    if (event.key === "Escape") {
      this.close();
    }
  }

  close() {
    this.open = false;
    this.result = null;
    this.rows = [];
    this.error = null;
    this._bytes = null;
  }

  handleConfirm() {
    if (!this.result) {
      return;
    }
    let html = bodyOf(this.result.html);
    this.rows.forEach((r) => {
      if (r.value !== KEEP) {
        html = renameTag(html, r.path, r.value);
      }
    });
    const detail = {
      html,
      css: this.result.css || "",
      fileName: this.fileName,
      sizeBytes: this.sizeBytes,
      importMs: this.importMs,
      base64Docx:
        this._bytes && this._bytes.length <= BASE64_LIMIT_BYTES
          ? toBase64(this._bytes)
          : null,
      pageSettings:
        this.applyPageSettings && this.hasPageSettings
          ? this.pageSettings
          : null,
      tagCount: this.rows.length
    };
    this.close();
    this.dispatchEvent(new CustomEvent("import", { detail }));
  }

  // ---------- view ----------

  get pageSettings() {
    const r = this.result || {};
    const margin = Number(r.marginMm);
    return {
      pageSize: PAGE_SIZES.has(r.pageSize) ? r.pageSize : null,
      orientation: ORIENTATIONS.has(r.orientation) ? r.orientation : null,
      marginMm:
        Number.isFinite(margin) && margin >= 0 && margin <= 100
          ? Math.round(margin)
          : null
    };
  }

  get hasPageSettings() {
    const p = this.pageSettings;
    return !!(p.pageSize || p.orientation || p.marginMm !== null);
  }

  get pageSettingsLabel() {
    const p = this.pageSettings;
    const parts = [
      p.pageSize,
      p.orientation,
      p.marginMm !== null ? `${p.marginMm} mm margins` : null
    ].filter((x) => x);
    return `Use the document's page settings (${parts.join(", ")})`;
  }

  get title() {
    return this.fileName ? `Import ${this.fileName}` : "Import a Word document";
  }

  get summary() {
    if (!this.result) {
      return "";
    }
    const n = this.rows.length;
    const fields = `${n} merge field${n === 1 ? "" : "s"} found`;
    return `${formatBytes(this.sizeBytes)} · converted in ${formatMs(this.importMs)} · ${fields}`;
  }

  get warningRows() {
    const list = (this.result && this.result.warnings) || [];
    return list.map((w, index) => {
      const item =
        typeof w === "string" ? { severity: "warning", message: w } : w || {};
      const meta = SEVERITY_ICONS[item.severity] || SEVERITY_ICONS.warning;
      const count = item.count > 1 ? ` (${item.count} times)` : "";
      return {
        key: `w${index}`,
        text: `${item.message || ""}${count}`,
        iconName: meta.icon,
        iconVariant: meta.variant
      };
    });
  }

  get hasWarnings() {
    return this.warningRows.length > 0;
  }

  get mappingRows() {
    const options = [
      { label: "Keep as typed", value: KEEP },
      ...this.fieldOptions
    ];
    const known = new Set(this.fieldOptions.map((o) => o.value));
    return this.rows.map((r) => ({
      ...r,
      // Lookup paths (Account.Name) are not in the root field list: offer them too.
      options:
        r.value === KEEP || known.has(r.value)
          ? options
          : [
              options[0],
              { label: `${r.value} (lookup)`, value: r.value },
              ...this.fieldOptions
            ],
      tag: `{{${r.path}}}`,
      needsReview: !r.matched,
      occurrencesLabel: r.occurrences > 1 ? `${r.occurrences}×` : ""
    }));
  }

  get hasRows() {
    return this.rows.length > 0;
  }

  get unmatchedCount() {
    return this.rows.filter((r) => r.value === KEEP).length;
  }

  get unmatchedNote() {
    const n = this.unmatchedCount;
    return n
      ? `${n} field${n === 1 ? " doesn't" : "s don't"} match a ${this.rootObject || "record"} field. They are kept as typed and render blank, with a warning, until you map them.`
      : "";
  }

  get sourceNote() {
    return this.sizeBytes > BASE64_LIMIT_BYTES
      ? "The original Word file is over 3 MB, so it is not stored with the draft. The imported template is."
      : "The original Word file is stored with the draft version.";
  }

  get confirmDisabled() {
    return this.busy || !this.result;
  }
}
