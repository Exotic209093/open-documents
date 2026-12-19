import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";

// The server runs in a child process and talks over a real stdin/stdout pipe. Only the
// Salesforce boundary is stubbed: sf returns a new token per session, and fetch echoes the
// request so a test can read what the tool sent.
const program = `
import { main } from "./src/cli.mjs";
let sessions = 0;
process.exitCode = await main(["mcp", "--target-org", "example", ...process.argv.slice(1)], {
  runSf: async () =>
    JSON.stringify({
      status: 0,
      result: { accessToken: "stub-secret-" + ++sessions, instanceUrl: "https://example.com", id: "00D" }
    }),
  fetch: async (url, { method, body, headers }) => {
    const path = url.split("/opendocs/v1")[1];
    const token = headers.Authorization.slice(7);
    if (path === "/templates/missing")
      return Response.json({ errorCode: "TEMPLATE_NOT_FOUND", message: "No template for " + token }, { status: 404 });
    if (path === "/templates/expired" && token === "stub-secret-1")
      return Response.json([{ errorCode: "INVALID_SESSION_ID", message: "Session expired" }], { status: 401 });
    if (path === "/templates/locked-out")
      return Response.json([{ errorCode: "INVALID_SESSION_ID", message: "Session expired" }], { status: 401 });
    return Response.json({ path, method, body: body && JSON.parse(body), sessions, echo: token });
  }
});
`;

const init = {
  id: 0,
  method: "initialize",
  params: { protocolVersion: "2025-03-26" }
};
const list = { id: "list", method: "tools/list" };
const call = (id, name, args) => ({
  id,
  method: "tools/call",
  params: { name, arguments: args }
});
const data = (reply) => JSON.parse(reply.result.content[0].text);
const READ_TOOLS = [
  "od_grammar",
  "od_describe",
  "od_templates",
  "od_template_get",
  "od_lint",
  "od_preview"
];

function pipe(messages, flags = []) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", program, "--", ...flags],
    {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
      timeout: 20000,
      input:
        messages
          .map((message) =>
            typeof message === "string"
              ? message
              : JSON.stringify({ jsonrpc: "2.0", ...message })
          )
          .join("\n") + "\n"
    }
  );
  assert.equal(status, 0, stderr);
  assert.equal(stderr, "");
  assert.ok(!stdout.includes("stub-secret"), "the token reached stdout");
  return stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("the server negotiates, lists six read-only tools and serves each one over a pipe", () => {
  const calls = [
    ["od_grammar", {}, "/grammar"],
    [
      "od_describe",
      { path: "Opportunity.Account", q: "x y" },
      "/describe/Opportunity.Account?q=x%20y"
    ],
    ["od_templates", { object: "Account" }, "/templates?object=Account"],
    ["od_template_get", { template: "My Quote" }, "/templates/My%20Quote"],
    ["od_lint", { html: "{{Name}}", rootObject: "Account" }, "/lint"],
    ["od_preview", { templateId: "t", recordId: "r", as: "html" }, "/preview"]
  ];
  const [hello, catalog, ...results] = pipe([
    init,
    { method: "notifications/initialized" },
    list,
    ...calls.map(([name, args], i) => call(i + 1, name, args))
  ]);
  assert.equal(hello.id, 0);
  assert.equal(hello.result.protocolVersion, "2025-03-26");
  assert.deepEqual(hello.result.capabilities, { tools: {} });
  assert.equal(hello.result.serverInfo.name, "open-documents");
  assert.match(hello.result.instructions, /od_describe/);

  assert.equal(catalog.id, "list");
  assert.deepEqual(
    catalog.result.tools.map((t) => t.name),
    READ_TOOLS
  );
  for (const t of catalog.result.tools) {
    assert.deepEqual(Object.keys(t), [
      "name",
      "description",
      "inputSchema",
      "annotations"
    ]);
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.annotations.readOnlyHint, true);
  }

  assert.equal(results.length, calls.length);
  for (const [i, reply] of results.entries()) {
    const [, args, path] = calls[i];
    assert.equal(reply.id, i + 1);
    assert.equal(reply.result.isError, undefined);
    assert.deepEqual(data(reply), {
      path,
      sessions: 1,
      echo: "[redacted]",
      ...(i < 4 ? { method: "GET" } : { method: "POST", body: args })
    });
  }
});

test("tools/list stays under 6 KB", () => {
  const [, catalog] = pipe([init, list]);
  const bytes = Buffer.byteLength(JSON.stringify(catalog));
  assert.ok(bytes < 6000, `tools/list is ${bytes} bytes`);
});

test("an unknown protocol version gets the server's newest, and tools/call may omit arguments", () => {
  const [hello, grammar] = pipe([
    { ...init, params: { protocolVersion: "1999-01-01" } },
    "",
    call(1, "od_grammar")
  ]);
  assert.equal(hello.result.protocolVersion, "2025-11-25");
  assert.equal(data(grammar).path, "/grammar");
});

test("protocol errors are JSON-RPC errors and the server keeps going", () => {
  const replies = pipe([
    "{",
    "null",
    "[]",
    { id: null, method: "ping" },
    list,
    init,
    { id: 1, method: "resources/list" },
    call(2, "constructor"),
    { id: 3, method: "tools/call", params: [] },
    { id: 4, method: "ping" }
  ]);
  assert.deepEqual(
    replies.map((r) => r.error?.code),
    [
      -32700,
      -32600,
      -32600,
      -32600,
      -32002,
      undefined,
      -32601,
      -32602,
      -32602,
      undefined
    ]
  );
  assert.deepEqual(
    replies.slice(0, 4).map((r) => r.id),
    [null, null, null, null]
  );
  assert.deepEqual(replies[9], { jsonrpc: "2.0", id: 4, result: {} });
});

test("a bad argument or a failed call is a tool error the model can read", () => {
  const replies = pipe([
    init,
    call(1, "od_grammar", { path: "extra" }),
    call(2, "od_describe", {}),
    call(3, "od_describe", { path: 7 }),
    call(4, "od_describe", { path: "Opportunity; DROP" }),
    call(5, "od_preview", { recordId: "r", html: "x", as: "pdf" }),
    call(6, "od_preview", { recordId: "r", html: "x", maxChars: 0 }),
    call(7, "od_preview", { recordId: "r" }),
    call(8, "od_preview", { recordId: "r", html: "x", templateId: "t" }),
    call(9, "od_template_get", { template: "missing" }),
    call(10, "od_lint", [])
  ]).slice(1);
  for (const reply of replies) {
    assert.equal(reply.error, undefined);
    assert.equal(reply.result.isError, true);
  }
  const messages = replies.map((r) => r.result.content[0].text);
  assert.match(messages[0], /Unknown argument "path".*no arguments/);
  assert.equal(messages[1], 'Missing argument "path".');
  assert.equal(messages[2], '"path" must be a string.');
  assert.match(messages[3], /is not an object or path/);
  assert.equal(messages[4], '"as" must be one of text, html.');
  assert.equal(messages[5], '"maxChars" must be a whole number of at least 1.');
  assert.equal(messages[6], "Give exactly one of html and templateId.");
  assert.equal(messages[7], "Give exactly one of html and templateId.");
  assert.match(
    messages[8],
    /Salesforce returned 404 .*TEMPLATE_NOT_FOUND: No template for \[redacted\]/
  );
  assert.equal(messages[9], "arguments must be an object.");
});

test("an expired session is renewed once, then the failure is reported", () => {
  const [, renewed, after, stuck] = pipe([
    init,
    call(1, "od_template_get", { template: "expired" }),
    call(2, "od_grammar", {}),
    call(3, "od_template_get", { template: "locked-out" })
  ]);
  assert.equal(data(renewed).sessions, 2);
  assert.equal(data(after).sessions, 2);
  assert.equal(stuck.result.isError, true);
  assert.match(stuck.result.content[0].text, /Salesforce returned 401/);
});

test("od mcp needs --target-org and writes nothing to stdout without it", async () => {
  const sink = () => {
    const chunks = [];
    return { write: (chunk) => chunks.push(chunk), chunks };
  };
  const stdout = sink();
  const stderr = sink();
  const code = await main(["mcp"], {
    stdout,
    stderr,
    stdin: Readable.from([JSON.stringify({ jsonrpc: "2.0", ...init }) + "\n"]),
    runSf: async () => assert.fail("sf must not run")
  });
  assert.equal(code, 2);
  assert.deepEqual(stdout.chunks, []);
  assert.match(stderr.chunks.join(""), /Missing --target-org/);
});
