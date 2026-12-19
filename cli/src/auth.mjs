// Salesforce session from the sf CLI. The access token stays in memory: it is never printed,
// logged or written, and every message the CLI shows goes through redact().
import { exec, execFile } from "node:child_process";

export class OdError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = "OdError";
    this.exitCode = exitCode;
  }
}

// Aliases and usernames only. On Windows sf is a .cmd file, which Node runs through the shell,
// so anything else is refused before it reaches a command line.
const TARGET_ORG = /^[A-Za-z0-9][\w.@+-]{0,254}$/;
const SAFE_ARG = /^-{0,2}[\w.@+-]+$/;

export function checkTargetOrg(targetOrg) {
  if (!targetOrg) {
    throw new OdError(
      "Missing --target-org. Pass an sf CLI alias or username, for example: od whoami --target-org my-org",
      2
    );
  }
  if (!TARGET_ORG.test(targetOrg)) {
    throw new OdError(
      "--target-org must start with a letter or digit and can only contain letters, digits and . _ @ + -",
      2
    );
  }
  return targetOrg;
}

// Runs sf with the given arguments and resolves to its stdout. sf --json writes JSON to stdout
// even when it fails, so the exit code is not used.
export function runSf(args) {
  if (!args.every((arg) => SAFE_ARG.test(arg))) {
    return Promise.reject(
      new OdError("Refusing to run sf with unexpected arguments.")
    );
  }
  const options = {
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  };
  const done = (resolve) => (error, stdout) => resolve(stdout || "");
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      // sf is sf.cmd on Windows, which only runs through the shell.
      exec(["sf", ...args].join(" "), options, done(resolve));
    } else {
      execFile("sf", args, options, done(resolve));
    }
  });
}

async function sfJson(args, run) {
  const stdout = await run(args);
  // The subcommand is every argument before the first flag, e.g. "org auth show-access-token".
  const flag = args.findIndex((arg) => arg.startsWith("-"));
  const command = `sf ${args.slice(0, flag === -1 ? args.length : flag).join(" ")}`;
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    // Never echo stdout here: it can hold the token.
    throw new OdError(
      `"${command}" did not return JSON. Check that the Salesforce CLI (sf) is installed and on PATH.`
    );
  }
  if (parsed?.status !== 0 || !parsed.result) {
    const reason = parsed?.message || parsed?.name || "unknown error";
    throw new OdError(`${command} failed: ${reason}`);
  }
  return parsed.result;
}

function usableToken(value) {
  return (
    typeof value === "string" && value.length > 0 && !/[\s[\]]/.test(value)
  );
}

// Returns { instanceUrl, accessToken, username, orgId, apiVersion } for the alias. Each new
// token is added to `secrets` so output can be redacted.
export async function getSession(
  targetOrg,
  { run = runSf, secrets = [] } = {}
) {
  checkTargetOrg(targetOrg);
  const display = await sfJson(
    ["org", "display", "--target-org", targetOrg, "--json"],
    run
  );
  let accessToken = display.accessToken;
  if (!usableToken(accessToken)) {
    // sf 2.x hides secrets in org display; this command returns the token for scripts.
    const shown = await sfJson(
      [
        "org",
        "auth",
        "show-access-token",
        "--target-org",
        targetOrg,
        "--json",
        "--no-prompt"
      ],
      run
    );
    accessToken = shown.accessToken;
  }
  if (!usableToken(accessToken)) {
    throw new OdError(
      `sf did not return an access token for ${targetOrg}. Log in again with: sf org login web --alias ${targetOrg}`
    );
  }
  secrets.push(accessToken);

  let instanceUrl;
  try {
    instanceUrl = new URL(display.instanceUrl);
  } catch {
    instanceUrl = null;
  }
  if (!instanceUrl || instanceUrl.protocol !== "https:") {
    throw new OdError(`sf returned no https instance URL for ${targetOrg}.`);
  }
  return {
    instanceUrl: instanceUrl.origin,
    accessToken,
    username: display.username,
    orgId: display.id,
    apiVersion: display.apiVersion
  };
}

export function redact(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}

// Sends one request to the org and returns { response, url }. Only the org's own host gets the
// token, and network errors are redacted.
async function send(session, path, { fetchFn, method, body, accept }) {
  const url = new URL(path, session.instanceUrl);
  if (url.origin !== session.instanceUrl) {
    throw new OdError("Refusing to send the session to another host.");
  }
  const headers = {
    Authorization: `Bearer ${session.accessToken}`,
    Accept: accept
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  try {
    const response = await fetchFn(url.href, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { response, url };
  } catch (error) {
    throw new OdError(
      redact(
        `Could not reach ${session.instanceUrl}: ${error?.message || error}`,
        [session.accessToken]
      )
    );
  }
}

function httpError(session, response, url, text) {
  let detail = text;
  try {
    const body = JSON.parse(text);
    const first = Array.isArray(body) ? body[0] : body;
    const code = first?.errorCode || first?.error;
    const message = first?.message || first?.error_description;
    // Some messages already start with their code ("DRAFT_CONFLICT: Ada changed this draft").
    detail =
      code && message?.startsWith(`${code}: `)
        ? message
        : [code, message].filter(Boolean).join(": ");
  } catch {
    // Plain-text error body.
  }
  const hint =
    response.status === 401 || response.status === 403
      ? " The session may have expired: run sf org login web for this org."
      : "";
  const error = new OdError(
    redact(
      `Salesforce returned ${response.status} for ${url.pathname}${detail ? ` (${redact(detail, [session.accessToken]).slice(0, 200)})` : ""}.${hint}`,
      [session.accessToken]
    )
  );
  // Lets a caller tell one failure from another, such as a 409 conflict.
  error.status = response.status;
  return error;
}

// Calls a path on the org (defaults to GET, or POST when `body` is given) and returns the parsed JSON body.
// `acceptError(status, body)` may return true to hand back the JSON body of an error status,
// for endpoints that answer failures with a result (POST /opendocs/v1/generate).
export async function request(
  session,
  path,
  { fetchFn = fetch, body, method, acceptError } = {}
) {
  const { response, url } = await send(session, path, {
    fetchFn,
    method: method ?? (body === undefined ? "GET" : "POST"),
    body,
    accept: "application/json"
  });
  const text = await response.text();
  let parsed;
  let isJson = true;
  try {
    parsed = JSON.parse(text);
  } catch {
    isJson = false;
  }
  if (!response.ok) {
    if (isJson && acceptError?.(response.status, parsed)) return parsed;
    throw httpError(session, response, url, text);
  }
  if (!isJson) {
    throw new OdError(
      `Salesforce returned a response that is not JSON for ${url.pathname}.`
    );
  }
  return parsed;
}

// GETs a path on the org and returns the body as bytes (a Uint8Array).
export async function download(session, path, { fetchFn = fetch } = {}) {
  const { response, url } = await send(session, path, {
    fetchFn,
    method: "GET",
    accept: "*/*"
  });
  if (!response.ok) {
    throw httpError(session, response, url, await response.text());
  }
  return new Uint8Array(await response.arrayBuffer());
}
