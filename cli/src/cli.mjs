// The od command. main() takes its dependencies so tests can stub sf and fetch.
import path from "node:path";
import { parseArgs } from "node:util";
import { OdError, getSession, redact, request, runSf } from "./auth.mjs";
import { isEmptyDir, starterTemplate, writeTemplateFolder } from "./format.mjs";

export const HELP = `od: the Open Documents command-line tool

Usage: od <command> [options]

Commands:
  whoami        Show the org ID and username of the target org
  init <dir>    Write a starter template folder (needs --object)
  help          Show this help

Options:
  -o, --target-org <alias>  sf CLI alias or username (required for org commands)
      --object <name>       Root object API name for init, such as Opportunity
      --json                Print the result as JSON
  -h, --help                Show this help

Authentication comes from the Salesforce CLI (sf). Log in first with
sf org login web --alias <alias>. The access token stays in memory and is
never printed or saved.
`;

const OPTIONS = {
  "target-org": { type: "string", short: "o" },
  object: { type: "string" },
  json: { type: "boolean", default: false },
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

// Writes template.html, template.css and template.json; refuses a folder that has files.
async function init(values, deps, secrets, [dir]) {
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

// args: the number of positional arguments after the command.
const COMMANDS = {
  whoami: { run: whoami, args: 0 },
  init: { run: init, args: 1, usage: "od init <dir> --object <name>" }
};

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
  if (extra.length < spec.args) {
    write(io.stderr, `Usage: ${spec.usage}\nRun od --help for usage.\n`);
    return 2;
  }
  if (extra.length > spec.args) {
    write(
      io.stderr,
      `Unexpected argument: ${extra[spec.args]}\nRun od --help for usage.\n`
    );
    return 2;
  }

  try {
    write(io.stdout, await spec.run(values, fullDeps, secrets, extra));
    return 0;
  } catch (error) {
    const message =
      error instanceof OdError
        ? error.message
        : `Unexpected error: ${error?.message || error}`;
    write(io.stderr, `Error: ${message}\n`);
    return error instanceof OdError ? error.exitCode : 1;
  }
}
