import { LightningElement, api } from "lwc";
import checkWord from "@salesforce/apex/ODTemplateController.checkWord";
import tagSheet from "@salesforce/apex/ODTemplateController.tagSheet";
import {
  BASE64_LIMIT_BYTES,
  downloadUrl,
  formatBytes,
  reduceError
} from "c/odUtils";

/** BASE64_LIMIT_BYTES in words. */
export const WORD_TEMPLATE_LIMIT = "3 MB";
/**
 * Why `file` can't be a Word template, or "" when it can: a .docx of at most 3 MB, the size
 * ODTemplateController.saveSourceDocx accepts.
 */
export function wordTemplateFileError(file) {
  if (!/\.docx$/i.test((file && file.name) || "")) {
    return "Choose a Word document (.docx). Older .doc files need to be saved as .docx first.";
  }
  if (file.size > BASE64_LIMIT_BYTES) {
    return `${file.name} is ${formatBytes(file.size)}. A Word template can be up to ${WORD_TEMPLATE_LIMIT}.`;
  }
  return "";
}

/**
 * Lightning Web Security refuses a Blob of the Word MIME type ("Unsupported MIME type"), so the
 * tag sheet is saved as plain bytes; its .docx name tells the browser and Word what it is.
 */
const DOWNLOAD_TYPE = "application/octet-stream";

/** The tag sheet's file name for an object (#222). */
export function tagSheetFileName(rootObject) {
  return `${rootObject || "Object"} tags.docx`;
}

/** Base64 (as Apex returns it) as bytes. */
export function base64ToBytes(base64) {
  const binary = atob(base64 || "");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Saves bytes as a Word file through a temporary link. */
function saveDocx(bytes, fileName) {
  if (typeof URL === "undefined" || !URL.createObjectURL) {
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: DOWNLOAD_TYPE }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  link.click();
  // eslint-disable-next-line @lwc/lwc/no-async-operation
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** The file's contents as base64, without the data: URL prefix. */
export function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () =>
      reject(reader.error || new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(file);
  });
}

const STATES = {
  error: { icon: "utility:error", label: "Error", order: 0 },
  warning: { icon: "utility:warning", label: "Warning", order: 1 },
  info: { icon: "utility:info", label: "Note", order: 2 },
  ok: { icon: "utility:success", label: "OK", order: 3 }
};

/** Counts of findings by severity. */
export function countFindings(findings) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings || []) {
    if (counts[f.severity] !== undefined) {
      counts[f.severity]++;
    }
  }
  return counts;
}

/** "2 errors and 1 warning" style summary of a check, or the all-clear line. */
export function checkSummary(check) {
  if (!check || !check.hasFile) {
    return "";
  }
  const c = countFindings(check.findings);
  const parts = [];
  if (c.error) {
    parts.push(`${c.error} error${c.error === 1 ? "" : "s"}`);
  }
  if (c.warning) {
    parts.push(`${c.warning} warning${c.warning === 1 ? "" : "s"}`);
  }
  if (!parts.length) {
    const n = (check.fields || []).length;
    return n
      ? `No problems found. The tags read ${n} field${n === 1 ? "" : "s"} and lists.`
      : "No problems found.";
  }
  const text = parts.join(" and ");
  return c.error
    ? `${text}. Fix the errors in Word, then replace the file to publish.`
    : `${text}. You can publish; check the warnings first.`;
}

/**
 * The checklist rows: each finding (errors, then warnings, then notes, each in document order)
 * and then each field or list the tags read, marked OK.
 */
export function checklist(check) {
  if (!check || !check.hasFile) {
    return [];
  }
  const findings = (check.findings || []).map((f, i) => ({ f, i }));
  findings.sort(
    (a, b) =>
      (STATES[a.f.severity] || STATES.info).order -
        (STATES[b.f.severity] || STATES.info).order || a.i - b.i
  );
  const rows = findings.map(({ f, i }) => {
    const state = STATES[f.severity] ? f.severity : "info";
    return {
      key: `finding-${i}`,
      state,
      icon: STATES[state].icon,
      stateLabel: STATES[state].label,
      className: `od-word-row od-word-row_${state}`,
      tag: f.tag || "",
      message: f.message || "",
      near: f.near ? `…${f.near}` : "",
      part: f.part || ""
    };
  });
  (check.fields || []).forEach((field, i) => {
    rows.push({
      key: `field-${i}`,
      state: "ok",
      icon: STATES.ok.icon,
      stateLabel: STATES.ok.label,
      className: "od-word-row od-word-row_ok",
      tag: field.tag,
      message: "",
      near: "",
      part: field.context ? `In ${field.context}` : ""
    });
  });
  return rows;
}

/**
 * Template Studio's view of a Word template (#163), shown instead of the editors: the version's
 * Word file with Replace file, Download file and Publish, and "Tags in this document", the
 * checkWord findings and the fields the tags read, each with a state icon.
 *
 * Loads checkWord for `versionId` when it changes and on `refresh()`. Fires `checked`
 * ({ errors, warnings, hasFile }) after each load, `replace` ({ fileName, base64Docx }) for a
 * chosen file that passes the .docx and 3 MB checks (the Studio stores it on the draft, then calls
 * refresh), and `publish`. Publish is disabled while a finding is an error, without a file or a
 * draft (`hasDraft`), when `readOnly`, and while `publishing` or `replacing`.
 *
 * Beside them, "Copy tags": the field picker in copy mode, and Download tag sheet (#222), a Word
 * file with every tag for `rootObject` (ODTemplateController.tagSheet).
 */
export default class OdStudioWordTemplate extends LightningElement {
  @api rootObject;
  @api readOnly = false;
  @api publishing = false;
  @api replacing = false;
  /** False when the version shown is the live one: Replace file starts a draft. */
  @api hasDraft = false;

  check;
  loading = false;
  error;
  fileError = "";
  sheetLoading = false;
  sheetError = "";
  _versionId;
  _seq = 0;

  @api
  get versionId() {
    return this._versionId;
  }
  set versionId(value) {
    if (value === this._versionId) {
      return;
    }
    this._versionId = value;
    this.load();
  }

  /** Checks the file again (after it was replaced or the draft changed). */
  @api
  refresh() {
    return this.load();
  }

  async load() {
    const versionId = this._versionId;
    const seq = ++this._seq;
    if (!versionId) {
      this.check = { hasFile: false, findings: [], fields: [] };
      this.error = undefined;
      this.loading = false;
      this.fireChecked();
      return;
    }
    this.loading = true;
    this.error = undefined;
    try {
      const result = await checkWord({ versionId });
      if (seq !== this._seq) {
        return;
      }
      this.check = {
        hasFile: !!(result && result.hasFile),
        contentDocumentId: result && result.contentDocumentId,
        fileName: (result && result.fileName) || "",
        fileSize: result && result.fileSize,
        findings: (result && result.findings) || [],
        fields: (result && result.fields) || []
      };
    } catch (e) {
      if (seq !== this._seq) {
        return;
      }
      this.check = undefined;
      this.error = reduceError(e);
    } finally {
      if (seq === this._seq) {
        this.loading = false;
      }
    }
    if (seq === this._seq) {
      this.fireChecked();
    }
  }

  fireChecked() {
    const counts = countFindings(this.check && this.check.findings);
    this.dispatchEvent(
      new CustomEvent("checked", {
        detail: {
          hasFile: !!(this.check && this.check.hasFile),
          errors: counts.error,
          warnings: counts.warning,
          findings: (this.check && this.check.findings) || []
        }
      })
    );
  }

  get hasFile() {
    return !!(this.check && this.check.hasFile);
  }

  get noFile() {
    return !this.loading && !this.error && this.check && !this.check.hasFile;
  }

  get fileName() {
    return (this.check && this.check.fileName) || "Word file";
  }

  get fileSize() {
    const size = this.check && this.check.fileSize;
    return size ? formatBytes(size) : "";
  }

  get downloadHref() {
    return this.hasFile && this.check.contentDocumentId
      ? downloadUrl(this.check.contentDocumentId)
      : undefined;
  }

  get downloadDisabled() {
    return !this.downloadHref;
  }

  get rows() {
    return checklist(this.check);
  }

  get hasRows() {
    return this.rows.length > 0;
  }

  get summary() {
    return checkSummary(this.check);
  }

  get errorCount() {
    return countFindings(this.check && this.check.findings).error;
  }

  get replaceDisabled() {
    return this.readOnly || this.replacing || this.loading;
  }

  get replaceLabel() {
    return this.replacing ? "Replacing…" : "Replace file";
  }

  get publishReason() {
    if (this.readOnly) {
      return "This template is locked.";
    }
    if (this.loading || this.replacing) {
      return "Checking the Word file…";
    }
    if (this.error) {
      return "The Word file could not be checked.";
    }
    if (!this.hasFile) {
      return "Upload the Word file first.";
    }
    if (this.errorCount) {
      return "Fix the errors in the Word file first.";
    }
    if (!this.hasDraft) {
      return "There are no changes to publish.";
    }
    if (this.publishing) {
      return "Publishing…";
    }
    return null;
  }

  get publishDisabled() {
    return this.publishReason !== null;
  }

  get publishTitle() {
    return this.publishReason || "Publish this draft so users generate with it";
  }

  get publishLabel() {
    return this.publishing ? "Publishing…" : "Publish";
  }

  get tagSheetLabel() {
    return this.sheetLoading ? "Making the tag sheet…" : "Download tag sheet";
  }

  get tagSheetDisabled() {
    return this.sheetLoading || !this.rootObject;
  }

  /** Makes the tag sheet for the template's object and saves it. */
  async handleTagSheet() {
    if (this.tagSheetDisabled) {
      return;
    }
    const rootObject = this.rootObject;
    this.sheetLoading = true;
    this.sheetError = "";
    try {
      const base64 = await tagSheet({ rootObject });
      saveDocx(base64ToBytes(base64), tagSheetFileName(rootObject));
    } catch (e) {
      this.sheetError = `The tag sheet could not be made: ${reduceError(e)}`;
    } finally {
      this.sheetLoading = false;
    }
  }

  handleReplaceClick() {
    const input = this.refs.fileInput;
    if (input) {
      input.value = "";
      input.click();
    }
  }

  async handleFileChange(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) {
      return;
    }
    const problem = wordTemplateFileError(file);
    this.fileError = problem;
    if (problem) {
      return;
    }
    try {
      const base64Docx = await readBase64(file);
      this.dispatchEvent(
        new CustomEvent("replace", {
          detail: { fileName: file.name, base64Docx }
        })
      );
    } catch (e) {
      this.fileError = reduceError(e);
    }
  }

  handlePublish() {
    if (!this.publishDisabled) {
      this.dispatchEvent(new CustomEvent("publish"));
    }
  }

  handleRetry() {
    this.load();
  }
}
