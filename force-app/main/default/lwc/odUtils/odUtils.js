/*
 * Shared helpers for the Open Documents components. Service module: no template.
 */

/** PDFs up to this size go to Apex as base64; larger ones are uploaded by odDocify. */
export const BASE64_LIMIT_BYTES = 3 * 1024 * 1024;

/**
 * Turns an Apex, JavaScript or fetch error into one readable sentence.
 * @param {*} error
 * @returns {string}
 */
export function reduceError(error) {
  if (!error) {
    return "Unknown error.";
  }
  if (typeof error === "string") {
    return error;
  }
  if (Array.isArray(error)) {
    return error.map(reduceError).filter(Boolean).join(" ");
  }
  const body = error.body;
  if (body) {
    if (Array.isArray(body)) {
      return body
        .map((b) => b.message)
        .filter(Boolean)
        .join(" ");
    }
    const parts = [];
    if (body.message) {
      parts.push(body.message);
    }
    if (body.pageErrors) {
      body.pageErrors.forEach((e) => parts.push(e.message));
    }
    if (body.fieldErrors) {
      Object.values(body.fieldErrors).forEach((list) =>
        list.forEach((e) => parts.push(e.message))
      );
    }
    if (parts.length) {
      return parts.join(" ");
    }
  }
  if (error.message) {
    return error.message;
  }
  if (error.statusText) {
    return error.statusText;
  }
  return "Unknown error.";
}

/**
 * @param {number} bytes
 * @returns {string} "812 KB", "3.4 MB"
 */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || isNaN(bytes)) {
    return "";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * @param {number} ms
 * @returns {string} "240 ms", "1.8 s"
 */
export function formatMs(ms) {
  if (ms === null || ms === undefined || isNaN(ms)) {
    return "";
  }
  const rounded = Math.round(ms);
  if (rounded < 1000) {
    return `${rounded} ms`;
  }
  return `${(rounded / 1000).toFixed(1)} s`;
}

/** Wall-clock milliseconds with sub-ms precision where available. */
export function now() {
  return typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();
}

const RENDERER_LABELS = {
  In_Browser: "In-browser",
  Native: "Basic (server)",
  Hosted: "Hosted",
  Auto: "Automatic"
};

/**
 * @param {string} value picklist API value
 * @returns {string} label for the UI
 */
export function rendererLabel(value) {
  return RENDERER_LABELS[value] || value || "";
}

/**
 * Reads a value from an object by trying several keys (API name or camelCase).
 * @param {object} obj
 * @param {string[]} keys
 * @returns {*}
 */
export function pick(obj, keys) {
  if (!obj) {
    return undefined;
  }
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) {
      return obj[key];
    }
  }
  return undefined;
}

/** Download URL for a Salesforce File. */
export function downloadUrl(contentDocumentId) {
  return `/sfc/servlet.shepherd/document/download/${contentDocumentId}`;
}

/** Page reference that opens the standard file preview. */
export function filePreviewPageRef(contentDocumentId) {
  return {
    type: "standard__namedPage",
    attributes: { pageName: "filePreview" },
    state: { selectedRecordId: contentDocumentId }
  };
}

/** Page reference for the Template Studio tab, optionally opening one template. */
export function templateStudioPageRef(templateId) {
  const ref = {
    type: "standard__navItemPage",
    attributes: { apiName: "OD_Template_Studio" }
  };
  if (templateId) {
    ref.state = { c__templateId: templateId };
  }
  return ref;
}
