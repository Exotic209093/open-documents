// od import <file> --from <product>: converts another product's template on this machine.
// The file is read and written locally. With --target-org, field names are checked against
// the org's describe; nothing is saved in Salesforce.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { OdError } from "../auth.mjs";
import {
  isEmptyDir,
  starterTemplate,
  writeTemplateFolder
} from "../format.mjs";
import { authoring } from "../authoring.mjs";
import {
  APPROXIMATE,
  CONVERTED,
  UNRESOLVED,
  UNSUPPORTED,
  convertCongaDocx
} from "./conga.mjs";
import { mapped, nameKey } from "./schema.mjs";
import { convertSdocsHtml } from "./sdocs.mjs";

export const SOURCES = ["conga", "sdocs"];

const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

async function readMap(cwd, file) {
  if (file === undefined) return {};
  let map;
  try {
    map = JSON.parse(await readFile(path.resolve(cwd, file), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new OdError(`${file} was not found.`);
    throw new OdError(`${file} is not valid JSON.`);
  }
  const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (
    !isObject(map) ||
    (map.fields !== undefined && !isObject(map.fields)) ||
    (map.datasets !== undefined && !isObject(map.datasets))
  ) {
    throw new OdError(
      `${file} must be a JSON object with "fields" and "datasets" objects, such as { "fields": { "OPPORTUNITY_PO": "PO_Number__c" }, "datasets": { "OPPLINEITEMS": "OpportunityLineItems" } }.`
    );
  }
  return map;
}

/** Report lines with the same source and result, counted once. */
function grouped(report, status) {
  const lines = new Map();
  for (const item of report.filter((r) => r.status === status)) {
    const key = `${item.source}\n${item.result}`;
    const line = lines.get(key) || { ...item, count: 0 };
    line.count += 1;
    lines.set(key, line);
  }
  return [...lines.values()];
}

function section(title, lines) {
  if (!lines.length) return [];
  const out = ["", title];
  for (const line of lines) {
    const times = line.count > 1 ? ` (${line.count} times)` : "";
    const arrow =
      line.result && line.result !== line.source ? ` -> ${line.result}` : "";
    out.push(`  ${line.source}${arrow}${times}`);
    if (line.message) out.push(`    ${line.message}`);
  }
  return out;
}

const NEXT_WORD =
  "Next: in Template Studio, create a Word template and upload the file, then validate it.";

/** The text report of a conversion. */
export function formatReport(file, out, result, next = NEXT_WORD) {
  const s = result.summary;
  const lines = [
    `Converted ${file} to ${out}`,
    `  ${s[CONVERTED]} converted, ${s[APPROXIMATE]} to check, ${s[UNRESOLVED]} need a mapping, ${s[UNSUPPORTED]} not converted`,
    ...section(
      "To check (converted, but not exactly the same):",
      grouped(result.report, APPROXIMATE)
    ),
    ...section(
      "Need a mapping (left as they were):",
      grouped(result.report, UNRESOLVED)
    ),
    ...section("Not converted:", grouped(result.report, UNSUPPORTED)),
    "",
    next
  ];
  return lines.join("\n") + "\n";
}

// Describes the root object, the child relationships the file's datasets map to, and any
// lookup an unresolved field name starts with. Each is one GET; nothing is written.
async function withOrg(convert, input, values, deps, secrets, map) {
  const call = await authoring(values, deps, secrets);
  const object = values.object;
  const root = await call(`/describe/${object}?labels=true`);
  const describes = { root, children: {}, lookups: {} };
  const options = { describes, map, object };

  const first = convert(input, options);
  for (const alias of first.datasets) {
    const relationship =
      mapped(map.datasets, alias) ||
      Object.keys(root.c || {}).find((name) => {
        const [child, ...label] = String(root.c[name]).split(":");
        return [name, name.replace(/__r$/i, ""), child, label.join(":")].some(
          (candidate) => nameKey(candidate) === nameKey(alias)
        );
      });
    if (
      relationship &&
      API_NAME.test(relationship) &&
      !describes.children[relationship]
    ) {
      describes.children[relationship] = await call(
        `/describe/${object}.${relationship}?labels=true&children=false`
      );
    }
  }
  let result = convert(input, options);
  if (result.lookupsWanted.length) {
    for (const relationship of result.lookupsWanted) {
      describes.lookups[relationship] = await call(
        `/describe/${object}.${relationship}?labels=true&children=false`
      );
    }
    result = convert(input, options);
  }
  return result;
}

export async function importFrom(values, deps, secrets, { args: [file] }) {
  const from = String(values.from).toLowerCase();
  if (!SOURCES.includes(from)) {
    throw new OdError(
      `--from must be one of: ${SOURCES.join(", ")}. Without --from, import reads a template file.`,
      2
    );
  }
  if (values.object !== undefined && !API_NAME.test(values.object)) {
    throw new OdError(
      "--object must be an object API name such as Opportunity or Invoice__c.",
      2
    );
  }
  if (values["target-org"] && !values.object) {
    throw new OdError(
      "Missing --object: checking field names in the org needs the root object.",
      2
    );
  }
  const cwd = deps.cwd || process.cwd();
  if (from === "sdocs") return importSdocs(values, deps, secrets, file, cwd);
  const docx = await readFile(path.resolve(cwd, file)).catch((error) => {
    if (error.code === "ENOENT") throw new OdError(`${file} was not found.`);
    throw error;
  });
  const map = await readMap(cwd, values.map);

  let result;
  try {
    result = values["target-org"]
      ? await withOrg(convertCongaDocx, docx, values, deps, secrets, map)
      : convertCongaDocx(docx, { map, object: values.object });
  } catch (error) {
    if (error instanceof OdError) throw error;
    throw new OdError(`${file} could not be converted: ${error.message}`);
  }

  const out =
    values.out ??
    `${path.basename(file, path.extname(file))}.open-documents.docx`;
  await writeFile(path.resolve(cwd, out), result.docx, { flag: "wx" }).catch(
    (error) => {
      if (error.code !== "EEXIST") throw error;
      throw new OdError(
        `${out} already exists. Choose another file with --out.`
      );
    }
  );
  return values.json
    ? JSON.stringify({
        file: out,
        summary: result.summary,
        report: result.report
      }) + "\n"
    : formatReport(file, out, result);
}

// S-Docs: the template's HTML source becomes a template folder (template.html, .css, .json).
async function importSdocs(values, deps, secrets, file, cwd) {
  if (!values.object) {
    throw new OdError(
      "Missing --object: an S-Docs template needs its object, such as --object Opportunity.",
      2
    );
  }
  const source = await readFile(path.resolve(cwd, file), "utf8").catch(
    (error) => {
      if (error.code === "ENOENT") throw new OdError(`${file} was not found.`);
      throw error;
    }
  );
  const map = await readMap(cwd, values.map);
  const base = path.basename(file, path.extname(file));
  const out = values.out ?? `${base}.open-documents`;
  const target = path.resolve(cwd, out);
  if (!(await isEmptyDir(target))) {
    throw new OdError(
      `${out} is not empty. Choose a new or empty folder with --out.`
    );
  }
  const result = values["target-org"]
    ? await withOrg(convertSdocsHtml, source, values, deps, secrets, map)
    : convertSdocsHtml(source, { map, object: values.object });
  const starter = starterTemplate(values.object, base.slice(0, 80));
  await writeTemplateFolder(target, {
    settings: {
      ...starter.settings,
      description: "Converted from an S-Docs template."
    },
    html: result.html,
    css: result.css
  });
  if (values.json) {
    return (
      JSON.stringify({
        file: out,
        summary: result.summary,
        report: result.report
      }) + "\n"
    );
  }
  const checked = values["target-org"]
    ? ""
    : "\nField names were not checked against an org. Run with --target-org to check them.";
  return (
    formatReport(
      file,
      out,
      result,
      `Next: od lint ${out} -o <alias>, fix what it lists, then od push ${out} -o <alias>.`
    ) + (checked ? checked.slice(1) + "\n" : "")
  );
}
