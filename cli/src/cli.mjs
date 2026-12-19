// The od command. main() takes its dependencies so tests can stub sf and fetch.
import { readFile, stat, writeFile } from "node:fs/promises";
import { pull, push, publish } from "./sync.mjs";
import { exportTemplates, importTemplates } from "./transfer.mjs";
import { importFrom } from "./migrate/command.mjs";
import { authoring, templatePath, describePath } from "./authoring.mjs";
export { API } from "./authoring.mjs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  OdError,
  checkTargetOrg,
  getSession,
  redact,
  request,
  runSf
} from "./auth.mjs";
import {
  isEmptyDir,
  readTemplateFolder,
  starterTemplate,
  writeTemplateFolder
} from "./format.mjs";
import {
  formatDescribe,
  formatGrammar,
  formatLint,
  lintProblems
} from "./report.mjs";
import { DEFAULT_TIMEOUT_SECONDS, generate, SF_ID } from "./generate.mjs";
import { mcp } from "./mcp.mjs";
import {
  folderFromImport,
  formatImport,
  isWordFile,
  loadImporter,
  loadWordModule
} from "./word.mjs";
import { renderPdf } from "./render.mjs";

export const HELP = `od: the Open Documents command-line tool

Usage: od <command> [options]

Commands:
  whoami               Show the org ID and username of the target org
  init <dir>           Write a starter template folder (needs --object)
  pull <name>          Fetch a template into an empty folder (--dir <dir>)
  push <dir>           Lint and save the draft (--force ignores conflicts)
  publish <dir>        Publish the saved draft and show field warnings
  export <name>...     Write templates to a template file for another org
                       (--out <file>, default templates.json)
  import <file>        Create draft templates from a template file, or turn a
                       Word file (.docx) into a template folder, offline
                       (--object <name> --dir <dir>). With --from conga,
                       convert a Conga Composer Word template (.docx) to an
                       Open Documents Word template on this machine and
                       list what was not converted. With --from sdocs,
                       convert the HTML source of an S-Docs template to a
                       template folder (--out <dir>)
  preview <dir|name>   Merge for --record <id> without saving in Salesforce.
                       --html writes preview.html (or --out <file>);
                       --pdf <file> renders the PDF locally with the engine
  generate <template>  Generate a document from a template (by name) for a
                       record, wait for it if it is queued, and download it
  describe <path>      List the fields and relationships of an object or path,
                       such as Opportunity or Opportunity.OpportunityLineItems
  lint <dir>           Check a template folder; prints file:line:col: messages
                       and exits 1 when the template has errors
  grammar              Show the helpers, blocks and globals of the tag language
  mcp                  Serve tools to an MCP client over stdio: read-only,
                       unless --allow-write adds save, publish and generate
  help                 Show this help

Options:
  -o, --target-org <alias>  sf CLI alias or username (required for org commands)
      --object <name>       Root object API name for init, such as Opportunity
      --q <text>            describe: keep only names containing the text
      --out <file>          export: the file to write (never overwritten)
      --from <product>      import: convert another product's template: conga
                            or sdocs
      --map <file>          import --from: a JSON file of your own field and
                            dataset mappings
      --json                Print the result as JSON
      --allow-write         mcp: also serve the tools that change data
  -h, --help                Show this help

generate options:
  -r, --record <id>         Record to generate for (required)
      --template-id <id>    Use the template with this Id instead of <template>
      --out <file>          Save the generated file here
      --locale <locale>     Format dates and numbers for this locale, e.g. de_DE
      --language <code>     Language for {{$Language}}, e.g. de
      --timeout <seconds>   How long to wait for a queued generation (default ${DEFAULT_TIMEOUT_SECONDS})

generate exits 1 when the generation fails, with the errorCode on stdout and
the message on stderr.

Authentication comes from the Salesforce CLI (sf). Log in first with
sf org login web --alias <alias>. The access token stays in memory and is
never printed or saved.
`;

const OPTIONS = {
  "target-org": { type: "string", short: "o" },
  html: { type: "boolean" },
  pdf: { type: "string" },
  "allow-write": { type: "boolean" },
  dir: { type: "string" },
  from: { type: "string" },
  map: { type: "string" },
  force: { type: "boolean" },
  object: { type: "string" },
  q: { type: "string" },
  json: { type: "boolean", default: false },
  record: { type: "string", short: "r" },
  out: { type: "string" },
  locale: { type: "string" },
  language: { type: "string" },
  timeout: { type: "string" },
  "template-id": { type: "string" },
  help: { type: "boolean", short: "h", default: false }
};

async function whoami(values, deps, secrets) {
  const session = await getSession(values["target-org"], {
    run: deps.runSf,
    secrets
  });
  const info = await request(session, "/services/oauth2/userinfo", {
    fetchFn: deps.fetch
  });
  const result = {
    orgId: info.organization_id || session.orgId,
    username: info.preferred_username || session.username
  };
  return values.json
    ? JSON.stringify(result) + "\n"
    : `Org ID:   ${result.orgId}\nUsername: ${result.username}\n`;
}

// od import <file.docx> --object <name> --dir <dir>: a Word file becomes a template folder,
// offline. Any other file is a template file for the org (transfer.mjs). With --from, the file
// is another product's template.
async function importFile(values, deps, secrets, context) {
  // --from converts another product's template on this machine (migrate/command.mjs).
  if (values.from !== undefined) {
    if (values.dir !== undefined)
      throw new OdError("--dir is not used with --from; use --out.", 2);
    return importFrom(values, deps, secrets, context);
  }
  const [file] = context.args;
  if (!isWordFile(file)) {
    if (values.object !== undefined || values.dir !== undefined)
      throw new OdError(
        "--object and --dir are for Word files (.docx, .dotx, .docm, .dotm).",
        2
      );
    return importTemplates(values, deps, secrets, context);
  }
  if (!values.object)
    throw new OdError(
      "Missing --object: a Word import needs the root object.",
      2
    );
  if (!values.dir)
    throw new OdError("Missing --dir: the folder to write the template to.", 2);
  const cwd = deps.cwd || process.cwd();
  const target = path.resolve(cwd, values.dir);
  if (!(await isEmptyDir(target)))
    throw new OdError(
      `${values.dir} is not empty; choose a new or empty folder.`
    );
  let bytes;
  try {
    bytes = await readFile(path.resolve(cwd, file));
  } catch (error) {
    if (error.code === "ENOENT") throw new OdError(`${file} was not found.`);
    throw error;
  }
  const importDocx = await (deps.loadImporter || loadImporter)();
  const { templateFromImport } = await loadWordModule();
  const template = templateFromImport(importDocx(new Uint8Array(bytes)));
  const name =
    path.basename(file, path.extname(file)).trim().slice(0, 80) ||
    "Imported template";
  await writeTemplateFolder(
    target,
    folderFromImport(template, { name, rootObject: values.object })
  );
  if (values.json)
    return (
      JSON.stringify({
        dir: values.dir,
        tags: template.tags,
        warnings: template.warnings,
        images: template.images.length,
        pageSize: template.pageSize,
        orientation: template.orientation,
        marginMm: template.marginMm
      }) + "\n"
    );
  return formatImport(values.dir, template);
}

// Writes template.html, template.css and template.json; refuses a folder that has files.
async function init(values, deps, secrets, { args: [dir] }) {
  if (!values.object) {
    throw new OdError("Missing --object: init needs the root object.", 2);
  }
  const target = path.resolve(deps.cwd || process.cwd(), dir);
  if (!(await isEmptyDir(target))) {
    throw new OdError(`${dir} is not empty; choose a new or empty folder.`);
  }
  await writeTemplateFolder(target, starterTemplate(values.object));
  return `Wrote a starter ${values.object} template to ${dir} (template.html, template.css, template.json)\n`;
}

async function orgRequest(values, deps, secrets, apiPath, body) {
  const call = await authoring(values, deps, secrets);
  return call(apiPath, body);
}

async function describe(values, deps, secrets, { args: [objectPath] }) {
  const result = await orgRequest(
    values,
    deps,
    secrets,
    describePath(objectPath, values.q)
  );
  return values.json ? JSON.stringify(result) + "\n" : formatDescribe(result);
}

// Posts the folder's HTML, CSS and rootObject to the lint endpoint. Errors set exit code 1.
async function lint(values, deps, secrets, { args: [dir] }) {
  checkTargetOrg(values["target-org"]);
  const folder = await readTemplateFolder(
    path.resolve(deps.cwd || process.cwd(), dir)
  );
  const result = await orgRequest(values, deps, secrets, "/lint?verbose=1", {
    html: folder.html,
    css: folder.css,
    rootObject: folder.settings.rootObject
  });
  const report = lintProblems(dir, result);
  return {
    stdout: values.json
      ? JSON.stringify(report) + "\n"
      : formatLint(dir, report),
    code: report.ok ? 0 : 1
  };
}

async function preview(values, deps, secrets, { args: [source] }) {
  checkTargetOrg(values["target-org"]);
  if (!SF_ID.test(values.record ?? ""))
    throw new OdError(
      "--record must be a 15- or 18-character Salesforce Id.",
      2
    );
  if (values.out !== undefined && !values.html)
    throw new OdError("Use --html with --out.", 2);
  if (values.pdf !== undefined && values.html)
    throw new OdError("Use either --html or --pdf.", 2);
  if (values.pdf !== undefined && !values.pdf.trim())
    throw new OdError("--pdf needs a file name, such as --pdf quote.pdf.", 2);
  const cwd = deps.cwd || process.cwd();
  const target = path.resolve(cwd, source);
  const info = await stat(target).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  const folder = info?.isDirectory() ? await readTemplateFolder(target) : null;
  const call = await authoring(values, deps, secrets);
  // A folder's page settings come from template.json; a name's from the template in Salesforce.
  const published = folder ? null : await call(templatePath(source));
  const body = folder
    ? {
        html: folder.html,
        css: folder.css,
        rootObject: folder.settings.rootObject
      }
    : { templateId: published.id };
  const pdf = values.pdf !== undefined;
  const { out, ...result } = await call("/preview", {
    ...body,
    recordId: values.record,
    as: values.html || pdf ? "html" : "text"
  });
  let stdout = out + "\n";
  if (pdf) {
    const html = redact(out, secrets);
    const rendered = await renderPdf(html, folder?.settings ?? published, {
      render: deps.render
    });
    result.file = values.pdf;
    result.pages = rendered.pageCount;
    result.renderMs = rendered.ms;
    result.w = [...(result.w || []), ...(rendered.warnings || [])];
    await writeFile(path.resolve(cwd, result.file), rendered.bytes, {
      flag: "wx"
    }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
      throw new OdError(
        `${result.file} already exists. Choose another file with --pdf.`
      );
    });
    const pages = `${rendered.pageCount} page${rendered.pageCount === 1 ? "" : "s"}`;
    stdout = `Saved: ${result.file} (${pages}, rendered locally in ${rendered.ms} ms)\n`;
  } else if (values.html) {
    result.file = values.out ?? "preview.html";
    await writeFile(path.resolve(cwd, result.file), redact(out, secrets), {
      flag: "wx"
    }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
      throw new OdError(
        `${result.file} already exists. Choose another file with --out.`
      );
    });
    stdout = "Saved: " + result.file + "\n";
  } else result.out = out;
  return {
    code: 0,
    stdout: values.json ? JSON.stringify(result) + "\n" : stdout,
    stderr: values.json
      ? ""
      : (result.w || []).map((w) => "Warning: " + w + "\n").join("")
  };
}

async function grammar(values, deps, secrets) {
  const result = await orgRequest(values, deps, secrets, "/grammar");
  return values.json ? JSON.stringify(result) + "\n" : formatGrammar(result);
}

// args: how many positional arguments the command takes (variadic: at least that many); usage: printed when some are
// missing (a command without usage checks its own arguments); options: the OPTIONS it
// accepts besides target-org, json and help.
const COMMANDS = {
  whoami: { run: whoami, args: 0, options: [] },
  init: {
    run: init,
    args: 1,
    usage: "od init <dir> --object <name>",
    options: ["object"]
  },
  pull: {
    run: pull,
    args: 1,
    usage: "od pull <name> --target-org <alias> [--dir <dir>]",
    options: ["dir"]
  },
  push: {
    run: push,
    args: 1,
    usage: "od push <dir> --target-org <alias> [--force]",
    options: ["force"]
  },
  publish: {
    run: publish,
    args: 1,
    usage: "od publish <dir> --target-org <alias>",
    options: []
  },
  export: {
    run: exportTemplates,
    args: 1,
    variadic: true,
    usage: "od export <name>... --target-org <alias> [--out <file>]",
    options: ["out"]
  },
  import: {
    run: importFile,
    args: 1,
    usage:
      "od import <file> --target-org <alias>\n       od import <file.docx> --object <name> --dir <dir>\n       od import <file.docx> --from conga [--object <name>] [--map <file>] [--out <file>] [--target-org <alias>]\n       od import <file.html> --from sdocs --object <name> [--map <file>] [--out <dir>] [--target-org <alias>]",
    options: ["from", "object", "dir", "map", "out"]
  },
  preview: {
    run: preview,
    args: 1,
    usage:
      "od preview <dir or name> --record <id> --target-org <alias> [--html [--out <file>] | --pdf <file>]",
    options: ["record", "html", "out", "pdf"]
  },
  generate: {
    run: generate,
    args: 1,
    options: ["record", "out", "locale", "language", "timeout", "template-id"]
  },
  describe: {
    run: describe,
    args: 1,
    usage: "od describe <object or path> --target-org <alias> [--q <text>]",
    options: ["q"]
  },
  lint: {
    run: lint,
    args: 1,
    usage: "od lint <dir> --target-org <alias>",
    options: []
  },
  grammar: { run: grammar, args: 0, options: [] },
  mcp: { run: mcp, args: 0, options: ["allow-write"] }
};
const COMMON_OPTIONS = ["target-org", "json", "help"];

// Returns the exit code: 0 success, 1 error, 2 usage error.
export async function main(argv, deps = {}) {
  const io = {
    stdout: deps.stdout || process.stdout,
    stderr: deps.stderr || process.stderr
  };
  const fullDeps = { runSf, fetch: globalThis.fetch, ...deps };
  const secrets = [];
  const write = (stream, text) => stream.write(redact(text, secrets));

  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
      strict: true
    });
  } catch (error) {
    write(io.stderr, `${error.message}\nRun od --help for usage.\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...extra] = positionals;

  if (values.help || command === "help") {
    write(io.stdout, HELP);
    return 0;
  }
  if (!command) {
    write(io.stderr, HELP);
    return 2;
  }
  const spec = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!spec) {
    write(io.stderr, `Unknown command: ${command}\nRun od --help for usage.\n`);
    return 2;
  }
  if (spec.usage && extra.length < spec.args) {
    write(io.stderr, `Usage: ${spec.usage}\nRun od --help for usage.\n`);
    return 2;
  }
  if (!spec.variadic && extra.length > spec.args) {
    write(
      io.stderr,
      `Unexpected argument: ${extra[spec.args]}\nRun od --help for usage.\n`
    );
    return 2;
  }
  const allowed = new Set([...COMMON_OPTIONS, ...spec.options]);
  const stray = Object.keys(values).find(
    (name) => !allowed.has(name) && values[name] !== undefined
  );
  if (stray) {
    write(
      io.stderr,
      `Unknown option for ${command}: --${stray}\nRun od --help for usage.\n`
    );
    return 2;
  }

  try {
    // A command returns its stdout text, or { stdout, stderr, code }.
    const out = await spec.run(values, fullDeps, secrets, {
      args: extra,
      progress: (text) => write(io.stderr, text)
    });
    if (typeof out === "string") {
      write(io.stdout, out);
      return 0;
    }
    write(io.stdout, out.stdout || "");
    if (out.stderr) write(io.stderr, out.stderr);
    return out.code;
  } catch (error) {
    const message =
      error instanceof OdError
        ? error.message
        : `Unexpected error: ${error?.message || error}`;
    write(io.stderr, `Error: ${message}\n`);
    return error instanceof OdError ? error.exitCode : 1;
  }
}
