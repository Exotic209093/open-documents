import { api } from "lwc";
import LightningModal from "lightning/modal";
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
/**
 * Why a File can't be imported as a Word document (not .docx, or over MAX_DOCX_BYTES),
 * or "" when it can. The New template dialog shows the same messages.
 */
export function docxFileError(file) {
  if (!/\.docx$/i.test((file && file.name) || "")) {
    return "Choose a Word document (.docx). Older .doc files need to be saved as .docx first.";
  }
  if (file.size > MAX_DOCX_BYTES) {
    return `${file.name} is ${formatBytes(file.size)}. Word documents up to ${formatBytes(MAX_DOCX_BYTES)} can be imported.`;
  }
  return "";
}
/** Document_Template_Version__c.Body_Html__c length. */
export const MAX_TEMPLATE_HTML = 131072;
/** Picture types ODTemplateController.saveTemplateImage stores as Files. */
const STORABLE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/bmp",
  "image/webp"
]);
const FILE_URL_PREFIX = "/sfc/servlet.shepherd/version/download/";
/** Length of a stored picture's src: the prefix and an 18-character ContentVersion Id. */
const FILE_URL_LENGTH = FILE_URL_PREFIX.length + 18;
const KEEP = "__keep__";
/** Lookups a detected field may go through, as in the field picker (odStudioFields MAX_DEPTH). */
const MAX_LOOKUP_DEPTH = 4;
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

/** True when saveTemplateImage would take the picture: a supported type, up to 3 MB. */
export function canStoreImage(img) {
  return (
    !!img &&
    STORABLE_IMAGE_TYPES.has(String(img.mime || "").toLowerCase()) &&
    img.sizeBytes > 0 &&
    img.sizeBytes <= BASE64_LIMIT_BYTES
  );
}

const QUOTES = ['"', "'"];

/** Number of attribute values exactly equal to `src` (the value and its closing quote). */
function countSrc(text, src) {
  return src
    ? QUOTES.reduce((n, q) => n + text.split(src + q).length - 1, 0)
    : 0;
}

/** True when the HTML uses `src` as a whole attribute value. */
export function usesImage(html, img) {
  return !!(img && img.src) && countSrc(String(html || ""), img.src) > 0;
}

function replaceSrc(text, src, url) {
  return QUOTES.reduce((out, q) => out.split(src + q).join(url + q), text);
}

/**
 * Length of the template HTML once the pictures that can be stored as Files point at them.
 * @param {string} html
 * @param {{src: string, mime: string, sizeBytes: number}[]} images
 * @returns {number}
 */
export function projectedLength(html, images) {
  const text = String(html || "");
  let length = text.length;
  (images || []).filter(canStoreImage).forEach((img) => {
    length -= countSrc(text, img.src) * (img.src.length - FILE_URL_LENGTH);
  });
  return length;
}

/**
 * Stores each distinct imported picture once as a File and points every use of it at the File.
 * A picture that can't be stored stays a data URI and is listed in `failed`.
 * @param {string} html template HTML with data URI pictures
 * @param {{sha8: string, mime: string, src: string, base64: string, sizeBytes: number}[]} images
 * @param {(img: object, index: number) => Promise<string>} upload resolves to a ContentVersion Id
 * @returns {Promise<{html: string, stored: number, failed: {sha8: string, reason: string}[]}>}
 */
export async function storeImages(html, images, upload) {
  let out = String(html || "");
  let stored = 0;
  const failed = [];
  const list = (images || []).filter((img) => img && img.src);
  for (let i = 0; i < list.length; i++) {
    const img = list[i];
    if (!usesImage(out, img)) {
      continue;
    }
    if (!canStoreImage(img)) {
      failed.push({
        sha8: img.sha8,
        reason:
          img.sizeBytes > BASE64_LIMIT_BYTES
            ? `it is ${formatBytes(img.sizeBytes)}, over 3 MB`
            : `${img.mime || "this type"} can't be stored as a File`
      });
      continue;
    }
    try {
      // One at a time: parallel calls could be sent as one oversized request.
      // eslint-disable-next-line no-await-in-loop
      const versionId = await upload(img, i);
      if (!versionId) {
        throw new Error("no File was returned");
      }
      out = replaceSrc(out, img.src, `${FILE_URL_PREFIX}${versionId}`);
      stored++;
    } catch (error) {
      failed.push({ sha8: img.sha8, reason: reduceError(error) });
    }
  }
  return { html: out, stored, failed };
}

/**
 * "a" or "an" for an English word: "an Opportunity", "an Order", "a Contact".
 * A "u" sounding like "you" ("User", "Unit") takes "a"; "Upsell" takes "an".
 * @param {string} word
 * @returns {string}
 */
export function indefiniteArticle(word) {
  return /^(?:[aeio]|u(?![a-z][aeiou]))/i.test(String(word || "")) ? "an" : "a";
}

/**
 * Best Salesforce field for a path the importer guessed, or null.
 * Matches the path, API name or label, ignoring case, spaces and underscores,
 * drops a leading root object name ("Contact.FirstName" on Contact), and maps
 * "Account_Name" to "Account.Name" through a lookup's relationship name, but only when
 * Name is a field of the lookup's object.
 * @param {string} guessed
 * @param {string} rootObject
 * @param {{ path: string, apiName: string, label: string, relationshipName?: string }[]} fields
 * @param {Object<string, object[]>} [related] fields of each lookup's object, keyed by
 *   relationship path ("Account", "Account.Owner"); field paths include that prefix
 * @param {Set<string>} [missing] collects the relationship paths that are not in `related`
 * @returns {string|null} null also when the lookup's fields are not in `related`
 */
export function matchField(
  guessed,
  rootObject,
  fields,
  related = {},
  missing = null
) {
  let path = String(guessed || "").trim();
  if (
    rootObject &&
    path.toLowerCase().startsWith(`${rootObject.toLowerCase()}.`)
  ) {
    path = path.slice(rootObject.length + 1);
  }
  return matchIn(path, fields || [], "", related || {}, missing);
}

function matchIn(path, fields, prefix, related, missing) {
  const key = squash(path);
  if (!key) {
    return null;
  }
  const exact = fields.find(
    (f) => f.path === prefix + path || (prefix && f.apiName === path)
  );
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
  const lookup =
    parts &&
    fields.find(
      (f) =>
        f.relationshipName && squash(f.relationshipName) === squash(parts[1])
    );
  if (!lookup) {
    return null;
  }
  const relPath = `${prefix}${lookup.relationshipName}`;
  const parent = related[relPath];
  if (!parent) {
    if (missing) {
      missing.add(relPath);
    }
    return null;
  }
  return matchIn(parts[2], parent, `${relPath}.`, related, missing);
}

/** describeFields nodes as matchField fields: lookups keep their relationship name. */
function toFields(nodes) {
  return nodes
    .filter((n) => !n.isChild && n.type !== "child")
    .map((n) => ({
      path: n.path || n.apiName,
      apiName: n.apiName,
      label: n.label,
      relationshipName:
        String(n.type).toLowerCase() === "reference" ? n.relationshipName : null
    }));
}

/**
 * Word import review dialog for Template Studio. Opened by odStudioWordImport with a File:
 * converts it with odDocify.importDocx, shows the warnings and the detected merge fields
 * mapped to Salesforce fields, and closes with the `import` event detail
 * { html, css, fileName, sizeBytes, base64Docx, pageSettings, importMs, images, tagCount },
 * or undefined when cancelled. base64Docx is null when the file is over the 3 MB Apex request
 * limit. `images` lists each distinct picture the HTML uses as a data URI.
 */
export default class OdStudioWordImportReview extends LightningModal {
  /** The Word document to import (a File, or anything with name, size and arrayBuffer()). */
  @api file;
  @api rootObject;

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

  connectedCallback() {
    if (this.file) {
      this.importFile(this.file);
    }
  }

  async importFile(file) {
    this.error = null;
    this.fileName = file.name;
    const problem = docxFileError(file);
    if (problem) {
      this.fail(problem);
      return;
    }
    this.busy = true;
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
      const related = await this.loadRelated(res.tags || [], fields);
      this.rows = (res.tags || []).map((tag, index) => {
        const match = matchField(tag.path, this.rootObject, fields, related);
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
      const fields = toFields(nodes);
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

  /**
   * Fields of the lookups the tags go through ("Account_Name" needs Account's fields),
   * keyed by relationship path, so matchField only matches fields that exist.
   * A lookup whose fields can't be listed stays unmatched.
   */
  async loadRelated(tags, fields) {
    const related = {};
    if (!this.rootObject) {
      return related;
    }
    for (let depth = 0; depth < MAX_LOOKUP_DEPTH; depth++) {
      const missing = new Set();
      tags.forEach((tag) =>
        matchField(tag.path, this.rootObject, fields, related, missing)
      );
      if (!missing.size) {
        break;
      }
      // Each round goes one lookup deeper; the lookups of one round load together.
      // eslint-disable-next-line no-await-in-loop
      await Promise.all(
        [...missing].map(async (relPath) => {
          try {
            related[relPath] = toFields(
              (await describeFields({
                objectApiName: `${this.rootObject}.${relPath}`
              })) || []
            );
          } catch {
            related[relPath] = [];
          }
        })
      );
    }
    return related;
  }

  fail(message) {
    this.error = message;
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
    this.close({
      html,
      css: this.result.css || "",
      images: (this.result.images || []).filter((img) => usesImage(html, img)),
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
    });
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
    const object = this.rootObject || "record";
    return n
      ? `${n} field${n === 1 ? " doesn't" : "s don't"} match ${indefiniteArticle(object)} ${object} field. They are kept as typed and render blank, with a warning, until you map them.`
      : "";
  }

  get sourceNote() {
    return this.sizeBytes > BASE64_LIMIT_BYTES
      ? "The original Word file is over 3 MB, so it is not stored with the draft. The imported template is."
      : "The original Word file is stored with the draft version.";
  }

  get imageCount() {
    return ((this.result && this.result.images) || []).length;
  }

  /** Template HTML length after the import, with pictures stored as Files. */
  get projectedHtmlLength() {
    if (!this.result) {
      return 0;
    }
    return projectedLength(bodyOf(this.result.html), this.result.images);
  }

  get imagesNote() {
    const n = this.imageCount;
    if (!n) {
      return "";
    }
    return `${n} picture${n === 1 ? " is" : "s are"} stored as ${n === 1 ? "a File" : "Files"} on the template, so the HTML stays small.`;
  }

  get tooLongNote() {
    const length = this.projectedHtmlLength;
    if (length <= MAX_TEMPLATE_HTML) {
      return "";
    }
    const fmt = (v) => v.toLocaleString("en-US");
    return `The template HTML would be ${fmt(length)} characters, over the ${fmt(MAX_TEMPLATE_HTML)}-character limit${this.imageCount ? " even with pictures stored as Files" : ""}, so it can't be saved. Shorten the Word document, or split it into several templates.`;
  }

  get confirmDisabled() {
    return this.busy || !this.result;
  }
}
