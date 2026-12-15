// The od command. main() takes its dependencies so tests can stub sf and fetch.
import { parseArgs } from "node:util";
import { OdError, getSession, redact, request, runSf } from "./auth.mjs";

export const HELP = `od: the Open Documents command-line tool

Usage: od <command> [options]

Commands:
  whoami    Show the org ID and username of the target org
  help      Show this help

Options:
  -o, --target-org <alias>  sf CLI alias or username (required for org commands)
      --json                Print the result as JSON
  -h, --help                Show this help

Authentication comes from the Salesforce CLI (sf). Log in first with
sf org login web --alias <alias>. The access token stays in memory and is
never printed or saved.
`;

const OPTIONS = {
  "target-org": { type: "string", short: "o" },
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

const COMMANDS = { whoami };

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
  const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!run) {
    write(io.stderr, `Unknown command: ${command}\nRun od --help for usage.\n`);
    return 2;
  }
  if (extra.length) {
    write(
      io.stderr,
      `Unexpected argument: ${extra[0]}\nRun od --help for usage.\n`
    );
    return 2;
  }

  try {
    write(io.stdout, await run(values, fullDeps, secrets));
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
