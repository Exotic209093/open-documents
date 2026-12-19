// od import <file.docx>: a Word file becomes a template folder, offline. The Docify importer runs
// from the engine files hosted/scripts/copy-engine.mjs extracts into hosted/engine/, and its JSON
// becomes a template through force-app/main/default/lwc/odDocify/wordImport.js, the same plain
// module Template Studio's Word import uses. No engine source is copied and nothing is sent.
import { access, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { OdError } from "./auth.mjs";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

export const WORD_EXTENSIONS = [".docx", ".dotx", ".docm", ".dotm"];

export const ENGINE_HINT =
  "Word import uses the hosted renderer's engine files. Build them once from the repository root: cd hosted && npm ci && npm run build";

/** True for a Word package name (.docx, .dotx, .docm, .dotm). */
export function isWordFile(file) {
  return WORD_EXTENSIONS.includes(path.extname(String(file)).toLowerCase());
}

/** Loads wordImport.js, which has no imports, as a module without a package.json type. */
export async function loadWordModule({ root = REPO_ROOT } = {}) {
  const file = path.join(
    root,
    "force-app",
    "main",
    "default",
    "lwc",
    "odDocify",
    "wordImport.js"
  );
  const source = await readFile(file, "utf8");
  return import(
    "data:text/javascript;charset=utf-8," + encodeURIComponent(source)
  );
}

/** Returns importDocx(bytes) → the importer's template-mode JSON, parsed. */
export async function loadImporter({ root = REPO_ROOT } = {}) {
  const engine = path.join(root, "hosted", "engine");
  let wasm;
  try {
    await access(path.join(engine, "docifyGlue.mjs"));
    wasm = await readFile(path.join(engine, "docify_wasm_bg.wasm"));
  } catch {
    throw new OdError(ENGINE_HINT);
  }
  const glue = await import(
    pathToFileURL(path.join(engine, "docifyGlue.mjs")).href
  );
  if (typeof glue.importDocx !== "function")
    throw new OdError("This Docify build does not support Word import.");
  glue.initSync({ module: wasm });
  return (bytes) => {
    try {
      return JSON.parse(glue.importDocx(bytes, false));
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      throw new OdError("The file is not a readable Word document.");
    }
  };
}

const PLAIN_PATH = /^[A-Za-z_][\w.]*$/;
const NOT_FIELDS = new Set(["else", "this"]);

/**
 * Tags to check by hand: ones the importer renamed (a Word field name that is not a valid path,
 * such as «Account Name» becoming Account_Name) and ones that are not plain field paths.
 */
export function tagsToCheck(tags) {
  return tags.filter((t) => t.renamed || !PLAIN_PATH.test(t.path));
}

/**
 * The template folder for an import: settings from the file (page size, orientation, smallest
 * margin) with the starter defaults, the HTML and the report lines.
 */
export function folderFromImport(template, { name, rootObject }) {
  const settings = {
    name,
    rootObject,
    description: "Imported from a Word file.",
    pageSize: ["A4", "Letter", "Legal", "A3"].includes(template.pageSize)
      ? template.pageSize
      : "A4",
    orientation:
      template.orientation === "Landscape" ? "Landscape" : "Portrait",
    marginMm: Math.min(999.9, Math.max(0, template.marginMm ?? 20)),
    fileNamePattern: `${name} - {{Id}}`,
    outputFormat: "PDF",
    preferredRenderer: "Auto"
  };
  return { settings, html: template.html, css: template.css || "" };
}

/** The text od import prints: fields found, tags to check, importer warnings and an image note. */
export function formatImport(dir, template) {
  const lines = [`Imported into ${dir}`];
  // Block keywords the importer reports as tags are not fields.
  const tags = (template.tags || []).filter((t) => !NOT_FIELDS.has(t.path));
  const fields = tags.map(
    (t) => `{{${t.path}}}${t.occurrences > 1 ? ` (${t.occurrences}x)` : ""}`
  );
  lines.push(
    fields.length
      ? `Merge fields: ${fields.join(", ")}`
      : "Merge fields: none found"
  );
  const check = tagsToCheck(tags);
  if (check.length) {
    lines.push("Check these tags, which could not be mapped as written:");
    for (const t of check)
      lines.push(`  ${t.original || t.path} -> {{${t.path}}}`);
  }
  for (const w of template.warnings || []) {
    const count = w.count > 1 ? ` (${w.count}x)` : "";
    lines.push(`Warning (${w.severity}): ${w.message}${count}`);
  }
  const images = template.images || [];
  if (images.length) {
    lines.push(
      `${images.length} picture(s) are inline data URIs in template.html. Upload them to Files and replace the data URIs before publishing large templates.`
    );
  }
  lines.push(`Check field names against the org: od lint ${dir} -o <alias>`);
  return lines.join("\n") + "\n";
}
