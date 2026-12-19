// od export and od import against stubbed sf and fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main, API } from "../src/cli.mjs";

const TOKEN = "00DTOKEN000000!AQ.secret-token-value_789";
const INSTANCE = "https://example.my.salesforce.com";

function sink() {
  let text = "";
  return {
    write(chunk) {
      text += chunk;
      return true;
    },
    get text() {
      return text;
    }
  };
}

async function stubSf(args) {
  const result =
    args[1] === "display"
      ? { id: "00DTEST", username: "a@example.com", instanceUrl: INSTANCE }
      : { accessToken: TOKEN };
  return JSON.stringify({ status: 0, result });
}

function sequence(...responses) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([
      url.slice((INSTANCE + API).length),
      init.method,
      init.body && JSON.parse(init.body)
    ]);
    const { status = 200, ...body } = responses.shift();
    return Response.json(body, { status });
  };
  fetch.calls = calls;
  return fetch;
}

async function od(argv, deps = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, runSf: stubSf, ...deps });
  assert.ok(!stdout.text.includes(TOKEN) && !stderr.text.includes(TOKEN));
  return { code, stdout: stdout.text, stderr: stderr.text };
}

const FILE = {
  format: "open-documents-templates",
  formatVersion: 1,
  exportedAt: "2026-12-19T10:00:00.000Z",
  templates: [
    { name: "Quote", rootObject: "Opportunity", bodyHtml: "{{Name}}" },
    { name: "Terms", templateType: "Block", bodyHtml: "<p>Terms</p>" }
  ]
};

test("export writes the file once and never overwrites it", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-export-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const fetch = sequence(FILE, FILE, FILE);
  const run = (...args) =>
    od(["export", "Quote", "Terms", "-o", "test", ...args], { cwd, fetch });

  const first = await run();
  assert.equal(first.code, 0, first.stderr);
  assert.equal(first.stdout, "Exported 2 templates to templates.json\n");
  assert.deepEqual(fetch.calls[0], [
    "/transfer/export",
    "POST",
    { templates: ["Quote", "Terms"] }
  ]);
  const written = await readFile(path.join(cwd, "templates.json"), "utf8");
  assert.deepEqual(JSON.parse(written), FILE);

  const again = await run();
  assert.equal(again.code, 1);
  assert.match(again.stderr, /templates\.json already exists/);

  const json = await run("--out", "moved.json", "--json");
  assert.equal(json.code, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    file: "moved.json",
    templates: 2
  });
});

test("export needs a name and reports the org's errors", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-export-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  assert.equal((await od(["export", "-o", "test"], { cwd })).code, 2);
  const fetch = sequence({
    status: 404,
    errorCode: "TEMPLATE_NOT_FOUND",
    message: 'Template "Nope" was not found.'
  });
  const missing = await od(["export", "Nope", "-o", "test"], { cwd, fetch });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /TEMPLATE_NOT_FOUND/);
});

test("import prints what was created, renamed and skipped", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-import-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, "in.json"), JSON.stringify(FILE));
  const result = {
    created: [
      {
        name: "Quote (2)",
        originalName: "Quote",
        templateId: "a00",
        versionId: "a01",
        warnings: ["References a File by Id (068…)."]
      }
    ],
    skipped: [
      {
        name: "Terms",
        reasons: ["A content block with this name already exists."]
      }
    ]
  };
  const fetch = sequence(result, result, { created: [], skipped: [] });
  const run = (...args) =>
    od(["import", "in.json", "-o", "test", ...args], { cwd, fetch });

  const text = await run();
  assert.equal(text.code, 0, text.stderr);
  assert.deepEqual(fetch.calls[0], ["/transfer/import", "POST", FILE]);
  assert.equal(
    text.stdout,
    [
      "Created: Quote (2) (renamed from Quote)",
      "  Warning: References a File by Id (068…).",
      "Skipped: Terms: A content block with this name already exists.",
      "1 created as drafts, 1 skipped. Publish each template in the org when it is ready.",
      ""
    ].join("\n")
  );
  const json = await run("--json");
  assert.deepEqual(JSON.parse(json.stdout), result);
  assert.equal((await run()).code, 1, "nothing created");
});

test("import checks the file before calling the org", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-import-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, "bad.json"), "{nope");
  const fetch = sequence();
  const bad = await od(["import", "bad.json", "-o", "test"], { cwd, fetch });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /bad\.json is not valid JSON/);
  const missing = await od(["import", "none.json", "-o", "test"], {
    cwd,
    fetch
  });
  assert.match(missing.stderr, /none\.json was not found/);
  assert.equal(fetch.calls.length, 0);
});
