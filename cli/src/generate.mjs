// od generate: POST /opendocs/v1/generate, wait for a Queued generation, download the file.
import { writeFile } from "node:fs/promises";
import { OdError, download, getSession, request } from "./auth.mjs";

const APEX_REST = "/services/apexrest/opendocs/v1";
const SF_ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
const API_VERSION = /^\d{2,3}\.\d$/;
const DEFAULT_API_VERSION = "62.0";
const DONE = new Set(["Succeeded", "Failed", "Cancelled"]);
export const DEFAULT_TIMEOUT_SECONDS = 120;
export const POLL_MS = 2000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function usage(message) {
  return new OdError(`${message}\nRun od --help for usage.`, 2);
}

function checkId(value, what) {
  if (typeof value !== "string" || !SF_ID.test(value)) {
    throw new OdError(`Salesforce returned no valid ${what}.`);
  }
  return value;
}

function timeoutSeconds(value) {
  if (value === undefined) return DEFAULT_TIMEOUT_SECONDS;
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < 0) {
    throw usage("--timeout must be a whole number of seconds.");
  }
  return seconds;
}

// The POST body: a 15- or 18-character Id is a templateId, anything else a templateName.
export function generateBody(template, values) {
  const body = SF_ID.test(template)
    ? { templateId: template }
    : { templateName: template };
  body.recordId = values.record;
  if (values.locale) body.locale = values.locale;
  if (values.language) body.language = values.language;
  return body;
}

// The generate endpoint answers 400, 404 and 422 with a Result that carries an errorCode.
const isResult = (status, body) =>
  [400, 404, 422].includes(status) &&
  body !== null &&
  typeof body === "object" &&
  !Array.isArray(body) &&
  typeof body.status === "string";

async function waitForGeneration(session, generationId, timeoutMs, deps, ctx) {
  const now = deps.now || Date.now;
  const pause = deps.sleep || sleep;
  const pollMs = deps.pollMs ?? POLL_MS;
  const deadline = now() + timeoutMs;
  ctx.progress(`Queued: waiting for generation ${generationId}...\n`);
  for (;;) {
    const generation = await request(
      session,
      `${APEX_REST}/generations/${generationId}`,
      { fetchFn: deps.fetch }
    );
    if (DONE.has(generation.status)) return generation;
    if (now() + pollMs > deadline) {
      throw new OdError(
        `Generation ${generationId} is still ${generation.status || "Queued"} after ${Math.round(timeoutMs / 1000)} s. Read it later with GET ${APEX_REST}/generations/${generationId}.`
      );
    }
    await pause(pollMs);
  }
}

export async function generate(values, deps, secrets, ctx) {
  const [template] = ctx.args;
  if (!template) throw usage("Missing <template>: a template name or Id.");
  if (!values.record) throw usage("Missing --record <recordId>.");
  if (!SF_ID.test(values.record)) {
    throw usage("--record must be a 15- or 18-character Salesforce Id.");
  }
  const timeoutMs = timeoutSeconds(values.timeout) * 1000;

  const session = await getSession(values["target-org"], {
    run: deps.runSf,
    secrets
  });
  const result = await request(session, `${APEX_REST}/generate`, {
    fetchFn: deps.fetch,
    body: generateBody(template, values),
    acceptError: isResult
  });

  const out = {
    status: result.status,
    errorCode: result.errorCode ?? null,
    message: result.message ?? null,
    warnings: Array.isArray(result.warnings) ? result.warnings : [],
    generationId: result.generationId ?? null,
    contentVersionId: result.contentVersionId ?? null,
    contentDocumentId: result.contentDocumentId ?? null,
    file: null,
    bytes: null
  };

  if (out.status === "Queued") {
    const generation = await waitForGeneration(
      session,
      checkId(out.generationId, "generationId"),
      timeoutMs,
      deps,
      ctx
    );
    out.status = generation.status;
    out.contentVersionId = generation.contentVersionId ?? null;
    out.contentDocumentId = generation.contentDocumentId ?? null;
    if (generation.status !== "Succeeded") {
      out.message = generation.error || `Generation ${generation.status}.`;
    }
  }

  if (out.status === "Succeeded" && values.out) {
    const versionId = checkId(out.contentVersionId, "contentVersionId");
    const apiVersion = API_VERSION.test(session.apiVersion || "")
      ? session.apiVersion
      : DEFAULT_API_VERSION;
    const bytes = await download(
      session,
      `/services/data/v${apiVersion}/sobjects/ContentVersion/${versionId}/VersionData`,
      { fetchFn: deps.fetch }
    );
    try {
      await (deps.writeFile || writeFile)(values.out, bytes);
    } catch (error) {
      throw new OdError(
        `Could not write ${values.out}: ${error?.message || error}`
      );
    }
    out.file = values.out;
    out.bytes = bytes.length;
  }

  const code = out.status === "Succeeded" ? 0 : 1;
  if (values.json) return { stdout: JSON.stringify(out) + "\n", code };

  const lines = [`Status: ${out.status}`];
  if (out.errorCode) lines.push(`Error code: ${out.errorCode}`);
  if (out.generationId) lines.push(`Generation: ${out.generationId}`);
  if (out.contentVersionId) lines.push(`File version: ${out.contentVersionId}`);
  if (out.file) lines.push(`Saved: ${out.file} (${out.bytes} bytes)`);
  for (const warning of out.warnings) lines.push(`Warning: ${warning}`);
  return {
    stdout: lines.join("\n") + "\n",
    stderr: code ? `Error: ${out.message || out.status}\n` : "",
    code
  };
}
