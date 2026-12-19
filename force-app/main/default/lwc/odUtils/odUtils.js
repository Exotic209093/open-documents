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

const RELATIVE_UNITS = [
  ["minute", 60, 3600],
  ["hour", 3600, 86400],
  ["day", 86400, 7 * 86400]
];

/**
 * When something happened, relative to `from`: "just now", "5 minutes ago",
 * "yesterday", then a short date for a week or more ("on Dec 3", with the
 * year when it differs). The relative text is English; the date follows the
 * locale. A time after `from` is "just now".
 * @param {string|number|Date} value
 * @param {Date} [from] defaults to the current time
 * @returns {string} "" for a missing or invalid value
 */
export function formatRelativeTime(value, from = new Date()) {
  const date = value === null || value === undefined ? null : new Date(value);
  if (!date || isNaN(date.getTime())) {
    return "";
  }
  // A time slightly ahead of `from` (client clock behind the server) is "just now".
  const seconds = Math.max(0, (from.getTime() - date.getTime()) / 1000);
  if (seconds < 60) {
    return "just now";
  }
  // Round first, then pick the unit, so 59.6 minutes is "1 hour ago", not "60 minutes ago".
  for (const [unit, size, below] of RELATIVE_UNITS) {
    const count = Math.round(seconds / size);
    if (count * size < below) {
      // English, like the rest of the caption ("Edited ... by ...").
      return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
        -count,
        unit
      );
    }
  }
  const options = { month: "short", day: "numeric" };
  if (date.getFullYear() !== from.getFullYear()) {
    options.year = "numeric";
  }
  return `on ${date.toLocaleDateString(undefined, options)}`;
}

/**
 * Full date and time for a tooltip, such as "Dec 15, 2026, 2:03 PM".
 * @param {string|number|Date} value
 * @returns {string} "" for a missing or invalid value
 */
export function formatDateTime(value) {
  const date = value === null || value === undefined ? null : new Date(value);
  if (!date || isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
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

/** Output formats (Output_Format__c picklist values) and their file extensions. */
export const OUTPUT_FORMATS = [
  { label: "PDF", value: "PDF", extension: ".pdf" },
  { label: "Word (DOCX)", value: "DOCX", extension: ".docx" }
];

/**
 * Normalises an Output_Format__c value; anything unknown is PDF.
 * @param {string} value
 * @returns {"PDF"|"DOCX"}
 */
export function normalizeFormat(value) {
  return String(value || "").toUpperCase() === "DOCX" ? "DOCX" : "PDF";
}

/**
 * Gives a file name the extension of an output format, replacing .pdf or .docx.
 * @param {string} fileName
 * @param {string} format PDF | DOCX
 * @returns {string}
 */
export function withExtension(fileName, format) {
  const ext = normalizeFormat(format) === "DOCX" ? ".docx" : ".pdf";
  const base = String(fileName || "Document").replace(/\.(pdf|docx)$/i, "");
  return `${base}${ext}`;
}

/**
 * A pragmatic e-mail address check: one @, no spaces, a dot in the domain.
 * The server validates again when it sends.
 * @param {string} value
 * @returns {boolean}
 */
export function isValidEmail(value) {
  return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(String(value || ""));
}

/**
 * Splits typed text into addresses on commas, semicolons and whitespace.
 * @param {string} text
 * @returns {string[]}
 */
export function splitAddresses(text) {
  return String(text || "")
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Setup URL for an object's page layouts in Object Manager. */
export function objectLayoutsUrl(objectApiName) {
  return `/lightning/setup/ObjectManager/${encodeURIComponent(objectApiName)}/PageLayouts/view`;
}

/**
 * Page reference for the Template Studio tab. With a template Id it opens that template.
 * Without one, `options.newTemplate` opens the New template dialog and `options.objectApiName`
 * preselects its object. Callers pass plain options; the c__ state keys are built only here.
 * @param {string} [templateId]
 * @param {{newTemplate?: boolean, objectApiName?: string}} [options]
 */
export function templateStudioPageRef(templateId, options = {}) {
  const ref = {
    type: "standard__navItemPage",
    attributes: { apiName: "OD_Template_Studio" }
  };
  if (templateId) {
    ref.state = { c__templateId: templateId };
  } else if (options && options.newTemplate) {
    ref.state = { c__new: "1" };
    if (options.objectApiName) {
      ref.state.c__object = options.objectApiName;
    }
  }
  return ref;
}

/**
 * Page reference for the Data Models tab. With a model Id it opens that model; without one the
 * gallery shows, and `options.newModel` opens the New model dialog, with `options.templateId`
 * (start from that template's fields) or `options.objectApiName` preselected.
 * @param {string} [modelId]
 * @param {{newModel?: boolean, templateId?: string, objectApiName?: string}} [options]
 */
export function dataModelsPageRef(modelId, options = {}) {
  const ref = {
    type: "standard__navItemPage",
    attributes: { apiName: "OD_Data_Models" }
  };
  if (modelId) {
    ref.state = { c__modelId: modelId };
  } else if (options && options.newModel) {
    ref.state = { c__new: "1" };
    if (options.templateId) {
      ref.state.c__template = options.templateId;
    }
    if (options.objectApiName) {
      ref.state.c__object = options.objectApiName;
    }
  }
  return ref;
}

/**
 * Success toast for `ODSampleInstaller.installSamples`, so Home and the Studio
 * say the same thing.
 * @param {{created?: number, createdBlocks?: number}} result
 * @returns {{title: string, message: string, variant: string}}
 */
export function samplesInstalledToast(result) {
  const n = Number(result && result.created) || 0;
  const blocks = Number(result?.createdBlocks) || 0;
  if (blocks) {
    const templates = n - blocks;
    const documents = templates
      ? `${templates} sample template${templates === 1 ? "" : "s"} and `
      : "";
    return {
      title: "Samples installed",
      message: `Installed ${documents}${blocks} content block${blocks === 1 ? "" : "s"}.`,
      variant: "success"
    };
  }
  return {
    title: n ? "Sample templates installed" : "Samples already installed",
    message: n
      ? `${n} sample template${n === 1 ? " is" : "s are"} ready in Template Studio.`
      : "Every sample template already exists.",
    variant: "success"
  };
}

/** Above this many line pairs in the changed middle, diffLines reports a plain replacement. */
export const MAX_DIFF_CELLS = 4000000;

/**
 * Splits text into lines; CRLF and CR count as line breaks. Empty or missing text has no lines.
 * @param {string} text
 * @returns {string[]}
 */
export function splitLines(text) {
  if (text === null || text === undefined || text === "") {
    return [];
  }
  return String(text).replace(/\r\n?/g, "\n").split("\n");
}

/**
 * Line diff from oldText to newText: the common start and end are trimmed, then the middle is
 * compared with a longest common subsequence table. Within a change, deletions come before
 * insertions. When the middle exceeds MAX_DIFF_CELLS line pairs it is reported as deleted then added.
 * @param {string} oldText
 * @param {string} newText
 * @returns {{type: "same"|"add"|"del", text: string, oldLine: number|null, newLine: number|null}[]}
 */
export function diffLines(oldText, newText) {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const out = [];
  let oldLine = 1;
  let newLine = 1;
  const same = (text) =>
    out.push({ type: "same", text, oldLine: oldLine++, newLine: newLine++ });
  const del = (text) =>
    out.push({ type: "del", text, oldLine: oldLine++, newLine: null });
  const add = (text) =>
    out.push({ type: "add", text, oldLine: null, newLine: newLine++ });

  for (let i = 0; i < start; i++) {
    same(a[i]);
  }
  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_DIFF_CELLS) {
    for (let i = start; i < endA; i++) {
      del(a[i]);
    }
    for (let j = start; j < endB; j++) {
      add(b[j]);
    }
  } else {
    // lcs[i * w + j]: length of the common subsequence of a[start + i..endA) and b[start + j..endB).
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] =
          a[start + i] === b[start + j]
            ? lcs[(i + 1) * w + j + 1] + 1
            : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        same(a[start + i]);
        i++;
        j++;
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
        del(a[start + i]);
        i++;
      } else {
        add(b[start + j]);
        j++;
      }
    }
    for (; i < n; i++) {
      del(a[start + i]);
    }
    for (; j < m; j++) {
      add(b[start + j]);
    }
  }
  for (let i = endA; i < a.length; i++) {
    same(a[i]);
  }
  return out;
}

/**
 * Fills a Custom Label's numbered placeholders: `formatLabel("Saved {0} of {1}", 2, 5)`.
 * A placeholder with no value is left as it is, so a missing argument shows in the text.
 * @param {string} label
 * @param {...*} values
 * @returns {string}
 */
export function formatLabel(label, ...values) {
  return String(label ?? "").replace(/\{(\d+)\}/g, (placeholder, index) => {
    const value = values[index];
    return value === undefined || value === null ? placeholder : String(value);
  });
}

/**
 * Which optional settings differ from their defaults, from `ODSetupController.getStatus().settings`:
 * `{ branding, rendering, email, log }`. The setup card and the Settings tab both show a section
 * as Customised or Default from this.
 * @param {object} settings
 * @returns {{branding: boolean, rendering: boolean, email: boolean, log: boolean}}
 */
export function customisedSettings(settings) {
  const s = settings || {};
  return {
    // Any saved override; ODBranding sets source to "settings" only for the colour.
    branding: !!(s.brandPrimaryColor || s.brandLogoUrl || s.brandCompanyName),
    rendering:
      !!s.hostedEnabled ||
      !!s.namedCredential ||
      s.warnOnNativeFallback === false ||
      s.publishEvents === false,
    email:
      !!s.emailFromAddress ||
      !!s.emailAllowedDomains ||
      s.emailFromAutomation === false ||
      !!s.emailLogActivity,
    // Keep everything and 60 minutes are the defaults.
    log:
      s.retentionDays != null ||
      (s.abandonedAfterMinutes != null &&
        Number(s.abandonedAfterMinutes) !== 60)
  };
}
