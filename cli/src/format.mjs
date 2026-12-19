// Template folder format (docs/contracts.md, "Template folder format"):
//   <dir>/template.html  body (tag language)
//   <dir>/template.css   styles
//   <dir>/template.json  settings
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { OdError } from "./auth.mjs";

export const HTML_FILE = "template.html";
export const CSS_FILE = "template.css";
export const SETTINGS_FILE = "template.json";

const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

function text(max, required = false) {
  return { kind: "text", max, required };
}
function choice(values) {
  return { kind: "choice", values };
}

// Key order is the order template.json is written in. Limits and values match the
// Document_Template__c fields.
export const SETTINGS = {
  name: text(80, true),
  rootObject: { kind: "apiName", max: 80, required: true },
  description: text(32768),
  pageSize: choice(["A4", "Letter", "Legal", "A3"]),
  orientation: choice(["Portrait", "Landscape"]),
  marginMm: { kind: "margin" },
  fileNamePattern: text(255),
  outputFormat: choice(["PDF", "DOCX", "EMAIL"]),
  preferredRenderer: choice(["Auto", "In_Browser", "Hosted", "Native"]),
  emailSubject: text(255)
};

function checkValue(spec, value) {
  switch (spec.kind) {
    case "text":
    case "apiName":
      if (typeof value !== "string") return "must be a string";
      if (spec.required && !value.trim()) return "must not be empty";
      if (value.length > spec.max)
        return `must be at most ${spec.max} characters`;
      if (spec.kind === "apiName" && !API_NAME.test(value))
        return "must be an object API name such as Opportunity or Invoice__c";
      return null;
    case "choice":
      return spec.values.includes(value)
        ? null
        : `must be one of ${spec.values.join(", ")}`;
    case "margin":
      if (typeof value !== "number" || !Number.isFinite(value))
        return "must be a number";
      if (value < 0 || value > 999.9) return "must be between 0 and 999.9";
      if (Math.round(value * 10) !== value * 10)
        return "must have at most one decimal place";
      return null;
    default:
      return null;
  }
}

// Returns one { field, message } per field that is wrong, missing or unknown.
export function validateSettings(settings) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    return [{ field: "(root)", message: "must be a JSON object" }];
  }
  const errors = [];
  for (const [field, spec] of Object.entries(SETTINGS)) {
    const value = settings[field];
    if (value === undefined || value === null) {
      if (spec.required) errors.push({ field, message: "is required" });
      continue;
    }
    const message = checkValue(spec, value);
    if (message) errors.push({ field, message });
  }
  for (const field of Object.keys(settings)) {
    if (!Object.hasOwn(SETTINGS, field)) {
      errors.push({ field, message: "is not a template setting" });
    }
  }
  return errors;
}

function invalid(file, errors) {
  const lines = errors.map((e) => `  ${e.field}: ${e.message}`);
  const error = new OdError(`${file} is not valid:\n${lines.join("\n")}`);
  error.errors = errors;
  return error;
}

// template.json text: known keys in SETTINGS order, unset keys left out.
export function formatSettings(settings) {
  const ordered = {};
  for (const field of Object.keys(SETTINGS)) {
    const value = settings[field];
    if (value !== undefined && value !== null) ordered[field] = value;
  }
  return JSON.stringify(ordered, null, 2) + "\n";
}

export async function readOptional(file) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Reads <dir> into { settings, html, css }. A missing template.css reads as "".
export async function readTemplateFolder(dir) {
  const settingsText = await readOptional(path.join(dir, SETTINGS_FILE));
  if (settingsText === null) {
    throw new OdError(`${SETTINGS_FILE} not found in ${dir}`);
  }
  let settings;
  try {
    settings = JSON.parse(settingsText);
  } catch (error) {
    throw invalid(SETTINGS_FILE, [
      { field: "(root)", message: `is not valid JSON (${error.message})` }
    ]);
  }
  const errors = validateSettings(settings);
  if (errors.length) throw invalid(SETTINGS_FILE, errors);

  const html = await readOptional(path.join(dir, HTML_FILE));
  if (html === null) throw new OdError(`${HTML_FILE} not found in ${dir}`);
  const css = (await readOptional(path.join(dir, CSS_FILE))) ?? "";
  return { settings, html, css };
}

// Writes { settings, html, css } to <dir>, creating it. Validates before writing anything.
export async function writeTemplateFolder(dir, { settings, html, css = "" }) {
  const errors = validateSettings(settings);
  if (errors.length) throw invalid(SETTINGS_FILE, errors);
  if (typeof html !== "string") throw new OdError(`${HTML_FILE}: no body`);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, HTML_FILE), html, "utf8");
  await writeFile(path.join(dir, CSS_FILE), css, "utf8");
  await writeFile(
    path.join(dir, SETTINGS_FILE),
    formatSettings(settings),
    "utf8"
  );
}

// True when <dir> is missing or empty.
export async function isEmptyDir(dir) {
  try {
    return (await readdir(dir)).length === 0;
  } catch (error) {
    if (error.code === "ENOENT") return true;
    if (error.code === "ENOTDIR") return false;
    throw error;
  }
}

// The folder `od init` writes for a root object.
export function starterTemplate(rootObject, name) {
  return {
    settings: {
      name: name || `${rootObject} Document`,
      rootObject,
      description: `Starter template for ${rootObject}.`,
      pageSize: "A4",
      orientation: "Portrait",
      marginMm: 20,
      fileNamePattern: `${rootObject} - {{Id}}`,
      outputFormat: "PDF",
      preferredRenderer: "Auto"
    },
    html: `{{!-- Starter template. Add merge fields of the root object; docs/contracts.md lists the tag language. --}}
<div class="od-footer">
  <span>{{$Org.Name}}</span>
  <span class="page">Page <span class="od-page"></span> of <span class="od-pages"></span></span>
</div>

<h1>${rootObject}</h1>
<p class="meta">Record {{Id}}, generated {{date $Today "d MMMM yyyy"}}</p>
`,
    css: `body {
  font-family: "Helvetica", "Arial", sans-serif;
  font-size: 10pt;
  color: #1f2933;
}

h1 {
  font-size: 18pt;
  margin: 0 0 4mm;
}

.meta {
  color: #616e7c;
}

.od-footer {
  font-size: 8pt;
  color: #616e7c;
}

.od-footer .page {
  float: right;
}
`
  };
}
