import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";

// The server runs in a child process and talks over a real stdin/stdout pipe. Only the
// Salesforce boundary is stubbed: sf returns a new token per session, and fetch echoes the
// request so a test can read what the tool sent.
const GENERATION = "a01000000000001AAA";
const STUCK = "a01000000000002AAA";
const program = `
import { main } from ${JSON.stringify(new URL("../src/cli.mjs", import.meta.url).href)};
let sessions = 0;
let posts = 0;
let polls = 0;
const json = (body, status = 200) => Response.json(body, { status });
const expired = () => json([{ errorCode: "INVALID_SESSION_ID", message: "Session expired" }], 401);
const file = { contentVersionId: "068000000000001AAA", contentDocumentId: "069000000000001AAA" };
process.exitCode = await main(["mcp", "--target-org", "example", ...process.argv.slice(1)], {
  pollMs: 1,
  runSf: async () =>
    JSON.stringify({
      status: 0,
      result: { accessToken: "stub-secret-" + ++sessions, instanceUrl: "https://example.com", id: "00D" }
    }),
  fetch: async (url, { method, body, headers }) => {
    const token = headers.Authorization.slice(7);
    if (url.includes("/sobjects/ContentVersion/")) return new Response("%PDF-stub");
    const path = url.split("/opendocs/v1")[1];
    const sent = body && JSON.parse(body);
    if (path === "/generate") {
      posts++;
      if (sent.templateName === "Broken")
        return json({ status: "Failed", success: false, errorCode: "MERGE_FAILED", message: "The template has errors." }, 422);
      if (sent.templateName === "Slow") return json({ status: "Queued", success: true, generationId: "${GENERATION}" }, 202);
      if (sent.templateName === "Stuck") return json({ status: "Queued", success: true, generationId: "${STUCK}" }, 202);
      return json({ status: "Succeeded", success: true, generationId: "${GENERATION}", ...file, warnings: ["post " + posts, JSON.stringify(sent)] });
    }
    if (path === "/generations/${STUCK}") return json({ status: "Running" });
    if (path === "/generations/${GENERATION}") {
      if (++polls === 1) return json({ status: "Running" });
      if (token === "stub-secret-1") return expired();
      return json({ status: "Succeeded", ...file, error: null });
    }
    if (path === "/templates/missing")
      return json({ errorCode: "TEMPLATE_NOT_FOUND", message: "No template for " + token }, 404);
    if (path === "/templates/expired" && token === "stub-secret-1") return expired();
    if (path === "/templates/locked-out") return expired();
    if (method === "PUT" && (path === "/templates/Stale" || (path === "/templates/Taken" && sent.expectedStamp === "1970-01-01T00:00:00.000Z")))
      return json({ errorCode: "DRAFT_CONFLICT", message: "DRAFT_CONFLICT: Ada changed this draft at 10:00." }, 409);
    return json({ path, method, body: sent, sessions, echo: token });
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
const message = (reply) => reply.result.content[0].text;
const READ_TOOLS = [
  "od_grammar",
  "od_describe",
  "od_templates",
  "od_template_get",
  "od_lint",
  "od_preview"
];
const WRITE_TOOLS = ["od_template_save", "od_publish", "od_generate"];
const RECORD = "006000000000001AAA";

function pipe(messages, flags = [], cwd = new URL("../", import.meta.url)) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", program, "--", ...flags],
    {
      cwd,
      encoding: "utf8",
      timeout: 20000,
      input:
        messages
          .map((line) =>
            typeof line === "string"
              ? line
              : JSON.stringify({ jsonrpc: "2.0", ...line })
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
  assert.doesNotMatch(hello.result.instructions, /od_publish/);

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
    assert.deepEqual(t.annotations, { readOnlyHint: true });
  }

  assert.equal(results.length, calls.length);
  for (const [i, reply] of results.entries()) {
    const [, args, apiPath] = calls[i];
    assert.equal(reply.id, i + 1);
    assert.equal(reply.result.isError, undefined);
    assert.deepEqual(data(reply), {
      path: apiPath,
      sessions: 1,
      echo: "[redacted]",
      ...(i < 4 ? { method: "GET" } : { method: "POST", body: args })
    });
  }
});

test("tools/list stays under 6 KB, with and without the write tools", () => {
  for (const flags of [[], ["--allow-write"]]) {
    const [, catalog] = pipe([init, list], flags);
    const bytes = Buffer.byteLength(JSON.stringify(catalog));
    assert.ok(bytes < 6000, `tools/list is ${bytes} bytes with ${flags}`);
  }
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
  assert.equal(replies[7].error.message, "Unknown tool: constructor");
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
  const messages = replies.map(message);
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
  assert.match(message(stuck), /Salesforce returned 401/);
});

test("od mcp needs --target-org and writes nothing to stdout without it", async () => {
  const sink = () => {
    const chunks = [];
    return { write: (chunk) => chunks.push(chunk), chunks };
  };
  const stdout = sink();
  const stderr = sink();
  const code = await main(["mcp", "--allow-write"], {
    stdout,
    stderr,
    stdin: Readable.from([JSON.stringify({ jsonrpc: "2.0", ...init }) + "\n"]),
    runSf: async () => assert.fail("sf must not run")
  });
  assert.equal(code, 2);
  assert.deepEqual(stdout.chunks, []);
  assert.match(stderr.chunks.join(""), /Missing --target-org/);
});

test("without --allow-write the write tools are neither listed nor run", () => {
  const [, catalog, save, publish, generate, grammar] = pipe([
    init,
    list,
    call(1, "od_template_save", { template: "Quote", html: "<p>x</p>" }),
    call(2, "od_publish", { template: "Quote", expectedStamp: "s" }),
    call(3, "od_generate", { template: "Quote", recordId: RECORD }),
    call(4, "od_grammar", {})
  ]);
  assert.deepEqual(
    catalog.result.tools.map((t) => t.name),
    READ_TOOLS
  );
  for (const [i, reply] of [save, publish, generate].entries()) {
    assert.equal(reply.result, undefined);
    assert.equal(reply.error.code, -32602);
    assert.equal(
      reply.error.message,
      `${WRITE_TOOLS[i]} changes data and this server is read-only. Start od mcp with --allow-write to use it.`
    );
  }
  // The refused calls never reached sf: the first session opens for od_grammar.
  assert.equal(data(grammar).sessions, 1);
});

test("--allow-write lists the three write tools after the read-only ones", () => {
  const [hello, catalog] = pipe([init, list], ["--allow-write"]);
  assert.match(hello.result.instructions, /od_template_save.*od_publish/);
  assert.deepEqual(
    catalog.result.tools.map((t) => t.name),
    [...READ_TOOLS, ...WRITE_TOOLS]
  );
  assert.deepEqual(
    catalog.result.tools.slice(6).map((t) => t.annotations),
    [
      { readOnlyHint: false, destructiveHint: true },
      { readOnlyHint: false, destructiveHint: false },
      { readOnlyHint: false, destructiveHint: false }
    ]
  );
});

test("od_template_save creates only without a stamp, and od_publish sends the stamp", () => {
  const html = "<p>{{Name}}</p>";
  const [, created, updated, taken, stale, published, ...bad] = pipe(
    [
      init,
      call(1, "od_template_save", {
        template: "New Quote",
        html,
        css: "p{}",
        rootObject: "Account",
        settings: { pageSize: "A4" }
      }),
      call(2, "od_template_save", {
        template: "New Quote",
        html,
        expectedStamp: "2026-12-19T10:00:00.000Z"
      }),
      call(3, "od_template_save", { template: "Taken", html }),
      call(4, "od_template_save", {
        template: "Stale",
        html,
        expectedStamp: "2026-12-19T10:00:00.000Z"
      }),
      call(5, "od_publish", {
        template: "New Quote",
        expectedStamp: "2026-12-19T10:00:01.000Z"
      }),
      call(6, "od_publish", { template: "New Quote" }),
      call(7, "od_template_save", { template: "Q", html, settings: [] }),
      call(8, "od_template_save", { template: "..", html })
    ],
    ["--allow-write"]
  );
  assert.deepEqual(data(created), {
    path: "/templates/New%20Quote",
    method: "PUT",
    body: {
      html,
      css: "p{}",
      rootObject: "Account",
      settings: { pageSize: "A4" },
      // No stamp: the save can create a template but never replace an existing draft.
      expectedStamp: "1970-01-01T00:00:00.000Z"
    },
    sessions: 1,
    echo: "[redacted]"
  });
  assert.deepEqual(data(updated).body, {
    html,
    expectedStamp: "2026-12-19T10:00:00.000Z"
  });
  assert.equal(taken.result.isError, true);
  assert.equal(
    message(taken),
    "Taken already exists and was not changed. Read it with od_template_get and send its stamp as expectedStamp."
  );
  assert.equal(stale.result.isError, true);
  assert.match(
    message(stale),
    /409 .*\(DRAFT_CONFLICT: Ada changed this draft at 10:00\.\)/
  );
  assert.deepEqual(data(published), {
    path: "/templates/New%20Quote/publish",
    method: "POST",
    body: { expectedStamp: "2026-12-19T10:00:01.000Z" },
    sessions: 1,
    echo: "[redacted]"
  });
  assert.deepEqual(bad.map(message), [
    'Missing argument "expectedStamp".',
    '"settings" must be an object.',
    "Invalid template name."
  ]);
});

test("od_generate returns the Ids and saves the file only to a new file in the server's folder", async (t) => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "od-mcp-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "taken.pdf"), "keep me");
  const [, saved, byId, ...refused] = pipe(
    [
      init,
      call(1, "od_generate", {
        template: "Opportunity Quote",
        recordId: RECORD,
        out: "quote.pdf",
        locale: "de_DE",
        language: "de"
      }),
      call(2, "od_generate", { templateId: RECORD, recordId: RECORD }),
      call(3, "od_generate", {
        template: "Quote",
        recordId: RECORD,
        out: "taken.pdf"
      }),
      call(4, "od_generate", {
        template: "Quote",
        recordId: RECORD,
        out: "../outside.pdf"
      }),
      call(5, "od_generate", {
        template: "Quote",
        recordId: RECORD,
        out: path.join(tmpdir(), "elsewhere.pdf")
      }),
      call(6, "od_generate", {
        template: "Quote",
        recordId: RECORD,
        out: "no-folder/quote.pdf"
      }),
      call(7, "od_generate", { recordId: RECORD }),
      call(8, "od_generate", {
        template: "Quote",
        templateId: RECORD,
        recordId: RECORD
      }),
      call(9, "od_generate", { template: "Quote", recordId: "nope" }),
      call(10, "od_generate", { template: "Quote", recordId: RECORD })
    ],
    ["--allow-write"],
    dir
  );
  const file = path.join(dir, "quote.pdf");
  assert.deepEqual(data(saved), {
    status: "Succeeded",
    errorCode: null,
    message: null,
    warnings: [
      "post 1",
      JSON.stringify({
        templateName: "Opportunity Quote",
        recordId: RECORD,
        locale: "de_DE",
        language: "de"
      })
    ],
    generationId: GENERATION,
    contentVersionId: "068000000000001AAA",
    contentDocumentId: "069000000000001AAA",
    file,
    bytes: 9
  });
  assert.equal(await readFile(file, "utf8"), "%PDF-stub");
  assert.deepEqual(data(byId).warnings, [
    "post 2",
    JSON.stringify({ templateId: RECORD, recordId: RECORD })
  ]);
  assert.equal(data(byId).file, null);

  const last = refused.pop();
  for (const reply of refused) assert.equal(reply.result.isError, true);
  const messages = refused.map(message);
  assert.equal(
    messages[0],
    'taken.pdf already exists. Choose another file for "out".'
  );
  assert.match(messages[1], /"out" must be a file inside the folder/);
  assert.match(messages[2], /"out" must be a file inside the folder/);
  assert.match(messages[3], /The folder for "out" .* does not exist/);
  assert.equal(messages[4], "Give exactly one of template and templateId.");
  assert.equal(messages[5], "Give exactly one of template and templateId.");
  assert.equal(
    messages[6],
    '"recordId" must be a 15- or 18-character Salesforce Id.'
  );
  // None of the refused calls generated a document, and the existing file is untouched.
  assert.equal(data(last).warnings[0], "post 3");
  assert.equal(await readFile(path.join(dir, "taken.pdf"), "utf8"), "keep me");
});

test("a failed or unfinished generation is an error result that keeps its Ids", () => {
  const [, broken, stuck] = pipe(
    [
      init,
      call(1, "od_generate", { template: "Broken", recordId: RECORD }),
      call(2, "od_generate", {
        template: "Stuck",
        recordId: RECORD,
        timeoutSeconds: 0
      })
    ],
    ["--allow-write"]
  );
  assert.equal(broken.result.isError, true);
  assert.equal(data(broken).status, "Failed");
  assert.equal(data(broken).errorCode, "MERGE_FAILED");
  assert.equal(data(broken).message, "The template has errors.");
  assert.equal(stuck.result.isError, true);
  assert.equal(data(stuck).status, "Running");
  assert.equal(data(stuck).generationId, STUCK);
  assert.match(data(stuck).message, /is still Running after 0 s/);
});

test("a session that expires while od_generate waits is renewed without generating again", () => {
  const [, slow, next] = pipe(
    [
      init,
      call(1, "od_generate", { template: "Slow", recordId: RECORD }),
      call(2, "od_generate", { template: "Quote", recordId: RECORD })
    ],
    ["--allow-write"]
  );
  assert.equal(slow.result.isError, undefined);
  assert.equal(data(slow).status, "Succeeded");
  assert.equal(data(slow).contentVersionId, "068000000000001AAA");
  // One POST for the slow generation, so the next one is the second.
  assert.equal(data(next).warnings[0], "post 2");
});

test("a blank expectedStamp is refused, because the org reads it as no stamp", () => {
  const html = "<p>x</p>";
  const replies = pipe(
    [
      init,
      call(1, "od_template_save", {
        template: "Quote",
        html,
        expectedStamp: ""
      }),
      call(2, "od_template_save", {
        template: "Quote",
        html,
        expectedStamp: " "
      }),
      call(3, "od_publish", { template: "Quote", expectedStamp: "" })
    ],
    ["--allow-write"]
  ).slice(1);
  // Sent to the org, each of these would skip the conflict check and replace or publish the draft.
  for (const reply of replies) {
    assert.equal(reply.result.isError, true);
    assert.equal(
      message(reply),
      '"expectedStamp" must not be blank. Send the stamp from od_template_get or od_template_save.'
    );
  }
});

test("a renewed session for another org is refused, so its token is never sent", async () => {
  const chunks = [];
  const sent = [];
  let sessions = 0;
  const code = await main(["mcp", "--target-org", "example"], {
    stdout: { write: (chunk) => chunks.push(chunk) },
    stderr: { write: () => assert.fail("nothing goes to stderr") },
    stdin: Readable.from(
      [init, call(1, "od_grammar", {})].map(
        (line) => JSON.stringify({ jsonrpc: "2.0", ...line }) + "\n"
      )
    ),
    runSf: async () =>
      JSON.stringify({
        status: 0,
        result: {
          accessToken: "stub-secret-" + ++sessions,
          instanceUrl: `https://org${sessions}.example.com`,
          id: "00D"
        }
      }),
    fetch: async (url, { headers }) => {
      sent.push([new URL(url).host, headers.Authorization.slice(7)]);
      return Response.json(
        [{ errorCode: "INVALID_SESSION_ID", message: "Session expired" }],
        { status: 401 }
      );
    }
  });
  assert.equal(code, 0);
  assert.deepEqual(sent, [["org1.example.com", "stub-secret-1"]]);
  const reply = JSON.parse(chunks[1]);
  assert.equal(reply.result.isError, true);
  assert.match(
    message(reply),
    /example now points at another org\. Start od mcp again\.$/
  );
  assert.ok(!chunks.join("").includes("stub-secret"));
});
