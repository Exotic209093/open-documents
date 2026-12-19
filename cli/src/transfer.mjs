// od export and od import: template files (docs/contracts.md, "Export and import templates").
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkTargetOrg, OdError, redact } from "./auth.mjs";
import { authoring } from "./authoring.mjs";

export const DEFAULT_EXPORT_FILE = "templates.json";

// Writes the templates (names or Ids) to a new file; refuses to overwrite one.
export async function exportTemplates(values, deps, secrets, { args }) {
  checkTargetOrg(values["target-org"]);
  const templates = args.map((name) => name.trim());
  if (templates.some((name) => !name))
    throw new OdError("Template names must not be empty.", 2);
  const call = await authoring(values, deps, secrets);
  const file = await call("/transfer/export", { templates });
  const out = values.out ?? DEFAULT_EXPORT_FILE;
  const target = path.resolve(deps.cwd || process.cwd(), out);
  await writeFile(
    target,
    redact(JSON.stringify(file, null, 2), secrets) + "\n",
    { flag: "wx" }
  ).catch((error) => {
    if (error.code !== "EEXIST") throw error;
    throw new OdError(`${out} already exists. Choose another file with --out.`);
  });
  const count = file.templates?.length ?? 0;
  return values.json
    ? JSON.stringify({ file: out, templates: count }) + "\n"
    : `Exported ${count} template${count === 1 ? "" : "s"} to ${out}\n`;
}

// Sends a template file to the org. Exit 1 when no template was created.
export async function importTemplates(values, deps, secrets, { args: [file] }) {
  checkTargetOrg(values["target-org"]);
  const source = path.resolve(deps.cwd || process.cwd(), file);
  let body;
  try {
    body = JSON.parse(await readFile(source, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new OdError(`${file} was not found.`);
    throw new OdError(`${file} is not valid JSON.`);
  }
  const call = await authoring(values, deps, secrets);
  const result = await call("/transfer/import", body);
  const created = result.created ?? [];
  const skipped = result.skipped ?? [];
  const code = created.length ? 0 : 1;
  if (values.json) return { code, stdout: JSON.stringify(result) + "\n" };
  const lines = [];
  for (const t of created) {
    const renamed =
      t.originalName && t.originalName !== t.name
        ? ` (renamed from ${t.originalName})`
        : "";
    lines.push(`Created: ${t.name}${renamed}`);
    for (const w of t.warnings ?? []) lines.push(`  Warning: ${w}`);
  }
  for (const s of skipped)
    lines.push(`Skipped: ${s.name}: ${(s.reasons ?? []).join(" ")}`);
  lines.push(
    `${created.length} created as drafts, ${skipped.length} skipped. Publish each template in the org when it is ready.`
  );
  return { code, stdout: lines.join("\n") + "\n" };
}
