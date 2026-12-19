import { writeFile } from "node:fs/promises";
import path from "node:path";
import { checkTargetOrg, OdError } from "./auth.mjs";
import { authoring, CREATE_ONLY, templatePath } from "./authoring.mjs";
import {
  isEmptyDir,
  readOptional,
  readTemplateFolder,
  SETTINGS,
  writeTemplateFolder
} from "./format.mjs";
import { formatLint, lintProblems } from "./report.mjs";

const stampFile = (dir) => path.join(dir, ".od-stamp");

async function storeStamp(dir, stamp) {
  if (!stamp)
    throw new OdError("No version stamp returned. Pull the template again.");
  await writeFile(stampFile(dir), stamp + "\n");
}

export async function pull(values, deps, secrets, { args: [name] }) {
  checkTargetOrg(values["target-org"]);
  const key = templatePath(name);
  const dir = values.dir ?? name;
  const target = path.resolve(deps.cwd || process.cwd(), dir);
  if (!(await isEmptyDir(target)))
    throw new OdError(dir + " is not empty. Choose a new folder with --dir.");
  const call = await authoring(values, deps, secrets);
  const t = await call(key);
  const settings = Object.fromEntries(
    Object.keys(SETTINGS).map((k) => [k, t[k]])
  );
  settings.rootObject = t.object;
  if (!t.stamp) throw new OdError("No template version to pull.");
  await writeTemplateFolder(target, {
    settings,
    html: t.html ?? "",
    css: t.css ?? ""
  });
  await storeStamp(target, t.stamp);
  return values.json
    ? JSON.stringify({ dir, stamp: t.stamp }) + "\n"
    : `Pulled ${t.name} to ${dir}\n`;
}

async function local(dir, values, deps) {
  checkTargetOrg(values["target-org"]);
  const target = path.resolve(deps.cwd || process.cwd(), dir);
  const folder = await readTemplateFolder(target);
  const stamp = values.force
    ? null
    : (await readOptional(stampFile(target)))?.trim();
  if (stamp === "")
    throw new OdError("Empty .od-stamp. Pull the template again.");
  return { target, folder, stamp, key: templatePath(folder.settings.name) };
}

export async function push(values, deps, secrets, { args: [dir] }) {
  const { target, folder, stamp, key } = await local(dir, values, deps);
  const { name, rootObject, ...settings } = folder.settings;
  const source = { html: folder.html, css: folder.css, rootObject };
  const call = await authoring(values, deps, secrets);
  const report = lintProblems(dir, await call("/lint?verbose=1", source));
  const lint = formatLint(dir, report);
  if (!report.ok)
    return {
      code: 1,
      stdout: values.json ? JSON.stringify(report) + "\n" : lint
    };
  const saved = await call(
    key,
    {
      ...source,
      settings,
      expectedStamp: values.force ? undefined : (stamp ?? CREATE_ONLY)
    },
    "PUT"
  );
  await storeStamp(target, saved.stamp);
  return values.json
    ? JSON.stringify(saved) + "\n"
    : lint + `Saved draft: ${name} (${saved.versionId})\n`;
}

export async function publish(
  values,
  deps,
  secrets,
  { args: [dir], progress }
) {
  const { target, stamp, key } = await local(dir, values, deps);
  if (!stamp) throw new OdError("No .od-stamp. Push or pull the draft first.");
  const call = await authoring(values, deps, secrets);
  const result = await call(key + "/publish", { expectedStamp: stamp });
  // Publishing changes SystemModstamp. Never accept the stamp of a concurrent edit.
  try {
    const latest = await call(key);
    if (latest.versionId !== result.versionId || latest.status !== "Published")
      throw new OdError("The version has changed.");
    await storeStamp(target, latest.stamp);
  } catch (error) {
    progress(
      `Warning: Published but could not refresh .od-stamp. Pull again. ${error.message}\n`
    );
  }
  if (values.json) return JSON.stringify(result) + "\n";
  const lines = [`Published version ${result.version} (${result.versionId})`];
  for (const [line, col, feature, message] of result.w || []) {
    lines.push(
      `Warning: ${line == null ? "" : line + ":" + col + ": "}${message} [${feature}]`
    );
  }
  return lines.join("\n") + "\n";
}
