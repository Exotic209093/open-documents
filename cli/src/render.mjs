// Local PDF rendering for od preview --pdf. It reuses the hosted renderer's module
// (hosted/src/renderer.mjs) and the engine files hosted/scripts/copy-engine.mjs extracts from the
// committed static resources into hosted/engine/, so the CLI draws the same PDF as the hosted
// service without its own copy of the engine and without sending data anywhere new.
import { access } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { OdError } from "./auth.mjs";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

export const SETUP_HINT =
  "Local PDF rendering uses the hosted renderer's engine files. Build them once from the repository root: cd hosted && npm ci && npm run build";

// Page settings for the renderer from template.json or the template GET.
export function pageOptions(settings = {}) {
  return {
    pageSize: settings.pageSize || "A4",
    orientation: settings.orientation || "Portrait",
    marginMm: settings.marginMm ?? 20
  };
}

// Loads createRenderer from hosted/src/renderer.mjs once its engine files exist. Remote images
// are never fetched: a preview renders only what the merged HTML carries.
export async function loadRenderer({ root = REPO_ROOT } = {}) {
  const hosted = path.join(root, "hosted");
  try {
    await access(path.join(hosted, "engine", "docify_wasm_bg.wasm"));
  } catch {
    throw new OdError(SETUP_HINT);
  }
  let mod;
  try {
    mod = await import(
      pathToFileURL(path.join(hosted, "src", "renderer.mjs")).href
    );
  } catch (error) {
    // parse5, the hosted service's one dependency, is missing (npm ci not run in hosted/).
    if (error.code === "ERR_MODULE_NOT_FOUND") throw new OdError(SETUP_HINT);
    throw error;
  }
  return mod.createRenderer(false);
}

// Renders merged HTML to PDF bytes: { bytes, pageCount, ms, warnings }.
export async function renderPdf(html, settings, { render } = {}) {
  const draw = render || (await loadRenderer());
  const result = await draw({ html, format: "pdf", ...pageOptions(settings) });
  if (result.error)
    throw new OdError(`The PDF was not rendered: ${result.error}`);
  return result;
}
