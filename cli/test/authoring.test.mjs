// od describe, od lint and od grammar against stubbed sf and fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main, API } from "../src/cli.mjs";
import { starterTemplate, writeTemplateFolder } from "../src/format.mjs";

const TOKEN = "00DTOKEN000000!AQ.secret-token-value_456";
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

// sf 2.x: org display hides the token, show-access-token returns it.
async function stubSf(args) {
  const result =
    args[1] === "display"
      ? { id: "00DTEST", username: "a@example.com", instanceUrl: INSTANCE }
      : { accessToken: TOKEN };
  return JSON.stringify({ status: 0, result });
}

function stubFetch(body, status = 200) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  fn.calls = calls;
  return fn;
}

async function od(argv, deps = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, runSf: stubSf, ...deps });
  assert.ok(!stdout.text.includes(TOKEN) && !stderr.text.includes(TOKEN));
  return { code, stdout: stdout.text, stderr: stderr.text };
}

async function withFolder(fn, html, css = "") {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-lint-"));
  try {
    const tpl = starterTemplate("Opportunity");
    await writeTemplateFolder(path.join(cwd, "quote"), {
      settings: tpl.settings,
      html,
      css
    });
    await fn(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

const stamp = "2026-01-01T00:00:00.000Z";
const saved = "2026-01-02T00:00:00.000Z";
const remote = {
  name: "My Quote",
  object: "Opportunity",
  stamp,
  html: "{{Name}}",
  css: "p {}",
  marginMm: 15,
  locked: false
};

function sequence(...responses) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([
      url.slice((INSTANCE + API).length),
      init.method,
      init.body && JSON.parse(init.body)
    ]);
    const result = responses.shift();
    return Response.json(result, { status: result.errorCode ? 409 : 200 });
  };
  fetch.calls = calls;
  return fetch;
}

test("pull, edit, push and publish carry forward stamps and display field warnings", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-sync-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const fetch = sequence(
    remote,
    { valid: true },
    { versionId: "draft", stamp: saved },
    { version: 2, versionId: "draft", w: [[3, 1, "field", "Check Nmae"]] },
    { status: "Published", versionId: "draft", stamp: "published" }
  );
  const run = (...args) => od([...args, "-o", "test"], { cwd, fetch });
  const file = (name) => path.join(cwd, "local", name);
  assert.equal((await run("pull", "My Quote", "--dir", "local")).code, 0);
  assert.equal((await run("pull", "My Quote", "--dir", "local")).code, 1);
  assert.equal(await readFile(file("template.html"), "utf8"), remote.html);
  await writeFile(file("template.html"), "edited");
  assert.equal((await run("push", "local")).code, 0);
  const result = await run("publish", "local");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Warning: 3:1: Check Nmae/);
  const source = { rootObject: remote.object, html: "edited", css: remote.css };
  const url = "/templates/My%20Quote";
  assert.deepEqual(fetch.calls, [
    [url, "GET", undefined],
    ["/lint?verbose=1", "POST", source],
    [
      url,
      "PUT",
      { ...source, settings: { marginMm: 15 }, expectedStamp: stamp }
    ],
    [url + "/publish", "POST", { expectedStamp: saved }],
    [url, "GET", undefined]
  ]);
  assert.equal((await readFile(file(".od-stamp"), "utf8")).trim(), "published");
});

test("lint errors and conflicts stop push, only --force skips the stamp", async () => {
  await withFolder(async (cwd) => {
    const fetch = sequence(
      { valid: false, errors: [{ message: "Unclosed" }] },
      { valid: true },
      {
        errorCode: "DRAFT_CONFLICT",
        message: "Alex changed this draft at noon."
      },
      { valid: true },
      { stamp: saved }
    );
    const push = (...args) =>
      od(["push", "quote", "-o", "test", ...args], { cwd, fetch });
    assert.equal((await push()).code, 1);
    assert.equal(fetch.calls.length, 1);
    const conflict = await push();
    assert.equal(conflict.code, 1);
    assert.match(conflict.stderr, /DRAFT_CONFLICT.*Alex changed/);
    assert.ok(fetch.calls[2][2].expectedStamp);
    assert.equal(
      (await od(["publish", "quote", "-o", "test"], { cwd, fetch })).code,
      1
    );
    assert.equal((await push("--force")).code, 0);
    assert.ok(!("expectedStamp" in fetch.calls[4][2]));
  }, "{{Name}}");
});

test("push and publish show the conflict message once and change no stamp", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-conflict-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  // The message as the org writes it: it starts with the error code.
  const conflict = {
    errorCode: "DRAFT_CONFLICT",
    message: "DRAFT_CONFLICT: Ada changed this draft at 10:00."
  };
  const fetch = sequence(remote, { valid: true }, conflict, conflict);
  const run = (...args) => od([...args, "-o", "test"], { cwd, fetch });
  assert.equal((await run("pull", "My Quote", "--dir", "local")).code, 0);
  for (const command of ["push", "publish"]) {
    const result = await run(command, "local");
    assert.equal(result.code, 1, command);
    assert.match(
      result.stderr,
      /409 .*\(DRAFT_CONFLICT: Ada changed this draft at 10:00\.\)/,
      command
    );
  }
  assert.equal(
    (await readFile(path.join(cwd, "local", ".od-stamp"), "utf8")).trim(),
    stamp
  );
});

test("preview uses local source, prints warnings separately and rejects a bad record", async () => {
  await withFolder(
    async (cwd) => {
      const fetch = sequence({ out: "Example", w: ["Blank field"] });
      const preview = (record) =>
        od(["preview", "quote", "--record", record, "-o", "test"], {
          cwd,
          fetch
        });
      assert.equal((await preview("invalid")).code, 2);
      const recordId = "006000000000001";
      assert.deepEqual(await preview(recordId), {
        code: 0,
        stdout: "Example\n",
        stderr: "Warning: Blank field\n"
      });
      assert.deepEqual(fetch.calls, [
        [
          "/preview",
          "POST",
          {
            html: "{{Name}}",
            css: "p {}",
            rootObject: "Opportunity",
            recordId,
            as: "text"
          }
        ]
      ]);
    },
    "{{Name}}",
    "p {}"
  );
});

test("preview by name uses the published template and saves HTML without clobbering files", async () => {
  await withFolder(async (cwd) => {
    const html = { out: "<p>Example</p>", w: ["one"] };
    const fetch = sequence({ id: "template" }, html, { id: "template" }, html);
    const recordId = "006000000000001";
    const preview = () =>
      od(
        [
          "preview",
          "My Quote",
          "-r",
          recordId,
          "-o",
          "test",
          "--html",
          "--out",
          "result.html",
          "--json"
        ],
        { cwd, fetch }
      );
    const result = await preview();
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      file: "result.html",
      w: ["one"]
    });
    assert.equal(fetch.calls[0][0], "/templates/My%20Quote");
    assert.deepEqual(fetch.calls[1], [
      "/preview",
      "POST",
      { templateId: "template", recordId, as: "html" }
    ]);
    const again = await preview();
    assert.equal(again.code, 1);
    assert.equal(
      again.stderr,
      "Error: result.html already exists. Choose another file with --out.\n"
    );
    assert.equal(
      await readFile(path.join(cwd, "result.html"), "utf8"),
      html.out
    );
  }, "{{Name}}");
});

const DESCRIBE = {
  o: "Account",
  p: "Account.",
  f: ["Industry:picklist", "Name:string"],
  r: { Owner: "User" },
  c: { Contacts: "Contact" }
};

test("describe prints the compact list and calls the describe endpoint", async () => {
  const fetch = stubFetch(DESCRIBE);
  const r = await od(
    ["describe", "Opportunity.Account", "-o", "my-org", "--q", "a b"],
    { fetch }
  );
  assert.equal(r.code, 0, r.stderr);
  assert.equal(
    r.stdout,
    [
      "Account (merge fields start with Account.)",
      "Fields:",
      "  Industry  picklist",
      "  Name      string",
      "Lookups:",
      "  Owner  -> User",
      "Children:",
      "  Contacts  -> Contact",
      ""
    ].join("\n")
  );
  assert.equal(fetch.calls.length, 1);
  assert.equal(
    fetch.calls[0].url,
    `${INSTANCE}${API}/describe/Opportunity.Account?q=a%20b`
  );
  assert.equal(fetch.calls[0].init.method, "GET");
  assert.equal(fetch.calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
});

test("describe --json prints the endpoint's JSON; labels and empty lists", async () => {
  const json = await od(["describe", "Account", "-o", "my-org", "--json"], {
    fetch: stubFetch(DESCRIBE)
  });
  assert.equal(json.code, 0);
  assert.deepEqual(JSON.parse(json.stdout), DESCRIBE);

  const labelled = await od(["describe", "Account", "-o", "my-org"], {
    fetch: stubFetch({ o: "Account", f: ["Name:string:Account Name"], r: {} })
  });
  assert.equal(
    labelled.stdout,
    "Account\nFields:\n  Name  string  Account Name\n"
  );

  const empty = await od(["describe", "Account", "-o", "my-org", "--q", "zz"], {
    fetch: stubFetch({ o: "Account", f: [], r: {}, c: {} })
  });
  assert.equal(empty.stdout, "Account\nNo matching fields or relationships.\n");
});

test("describe usage errors exit 2 without calling the org", async () => {
  const fetch = stubFetch(DESCRIBE);
  for (const argv of [
    ["describe", "-o", "my-org"],
    ["describe", "Account", "Contact", "-o", "my-org"],
    ["describe", "../sobjects", "-o", "my-org"],
    ["describe", "Account?x=1", "-o", "my-org"],
    ["describe", "Account"],
    ["describe", "Account", "-o", "my-org", "--record", "001"],
    ["grammar", "-o", "my-org", "--q", "x"]
  ]) {
    const r = await od(argv, { fetch });
    assert.equal(r.code, 2, argv.join(" "));
  }
  assert.equal(fetch.calls.length, 0);
});

test("describe reports endpoint errors with exit code 1", async () => {
  const r = await od(["describe", "Nope", "-o", "my-org"], {
    fetch: stubFetch(
      { errorCode: "OBJECT_NOT_FOUND", message: "Object Nope was not found." },
      404
    )
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^Error: Salesforce returned 404/);
  assert.match(r.stderr, /OBJECT_NOT_FOUND: Object Nope was not found\./);
});

test("lint posts the folder and prints compiler-style lines; errors exit 1", async () => {
  const html = "<p>{{#if Amount}}</p>\n";
  const css = ".a { display: flex; }\n";
  await withFolder(
    async (cwd) => {
      const fetch = stubFetch({
        valid: false,
        errors: [{ message: "Unclosed {{#if}}.", line: 1, column: 4 }],
        warnings: [
          {
            message: "Field Amout does not exist.",
            line: 2,
            column: 3,
            source: "html",
            feature: "field",
            severity: "warning"
          },
          {
            message: "Flexbox is ignored by the native renderer.",
            line: 1,
            column: 6,
            source: "css",
            feature: "flexbox",
            severity: "info"
          },
          {
            message: "The template HTML is too long.",
            line: null,
            column: null,
            source: "html",
            feature: "size",
            severity: "warning"
          }
        ]
      });
      const r = await od(["lint", "quote", "-o", "my-org"], { fetch, cwd });
      assert.equal(r.code, 1, r.stderr);
      const htmlFile = path.join("quote", "template.html");
      const cssFile = path.join("quote", "template.css");
      assert.equal(
        r.stdout,
        [
          `${htmlFile}:1:4: error: Unclosed {{#if}}.`,
          `${htmlFile}:2:3: warning: Field Amout does not exist. [field]`,
          `${cssFile}:1:6: info: Flexbox is ignored by the native renderer. [flexbox]`,
          `${htmlFile}: warning: The template HTML is too long. [size]`,
          "quote: 1 error, 3 warnings (not valid)",
          ""
        ].join("\n")
      );
      assert.equal(fetch.calls.length, 1);
      const call = fetch.calls[0];
      assert.equal(call.url, `${INSTANCE}${API}/lint?verbose=1`);
      assert.equal(call.init.method, "POST");
      assert.equal(call.init.headers["Content-Type"], "application/json");
      assert.deepEqual(JSON.parse(call.init.body), {
        html,
        css,
        rootObject: "Opportunity"
      });
    },
    html,
    css
  );
});

test("lint exits 0 for warnings only and for a clean template", async () => {
  await withFolder(async (cwd) => {
    const warned = await od(["lint", "quote", "-o", "my-org"], {
      cwd,
      fetch: stubFetch({
        valid: true,
        errors: [],
        warnings: [
          {
            message: "Field X does not exist.",
            line: 3,
            column: 7,
            source: "html",
            feature: "field",
            severity: "warning"
          }
        ]
      })
    });
    assert.equal(warned.code, 0);
    assert.match(warned.stdout, /quote: 0 errors, 1 warning\n$/);

    const clean = await od(["lint", "quote", "-o", "my-org"], {
      cwd,
      fetch: stubFetch({ valid: true, errors: [], warnings: [] })
    });
    assert.equal(clean.code, 0);
    assert.equal(clean.stdout, "quote: no problems\n");

    const json = await od(["lint", "quote", "-o", "my-org", "--json"], {
      cwd,
      fetch: stubFetch({
        valid: false,
        errors: [{ message: "Bad tag.", line: 1, column: 1 }],
        warnings: []
      })
    });
    assert.equal(json.code, 1);
    assert.deepEqual(JSON.parse(json.stdout), {
      ok: false,
      problems: [
        {
          file: path.join("quote", "template.html"),
          line: 1,
          col: 1,
          severity: "error",
          message: "Bad tag."
        }
      ]
    });
  }, "<p>{{Name}}</p>\n");
});

test("lint needs --target-org and a valid folder", async () => {
  const fetch = stubFetch({ valid: true, errors: [], warnings: [] });
  await withFolder(async (cwd) => {
    const noOrg = await od(["lint", "quote"], { cwd, fetch });
    assert.equal(noOrg.code, 2);
    assert.match(noOrg.stderr, /Missing --target-org/);

    const missing = await od(["lint", "nope", "-o", "my-org"], { cwd, fetch });
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /template\.json not found/);

    assert.equal((await od(["lint", "-o", "my-org"], { cwd, fetch })).code, 2);
  }, "<p></p>\n");
  assert.equal(fetch.calls.length, 0);
});

test("grammar prints the grammar endpoint's data", async () => {
  const grammar = {
    helpers: {
      where: [3, 5, '(where Items "Qty" "gt" 0)'],
      date: [1, 2],
      concat: [1, -1],
      upper: [1, 1]
    },
    blocks: ["#each", "#if", "#unless"],
    loopVars: ["@index", "@first"],
    globals: ["$Org", "$Today"],
    whereOps: ["eq", "gt"],
    limits: { maxParentHops: 50, maxLoopDepth: 10, maxModelNodes: 100 }
  };
  const fetch = stubFetch(grammar);
  const r = await od(["grammar", "-o", "my-org"], { fetch });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fetch.calls[0].url, `${INSTANCE}${API}/grammar`);
  assert.equal(
    r.stdout,
    [
      "Blocks:          #each #if #unless",
      "Loop variables:  @index @first",
      "Globals:         $Org $Today",
      "where operators: eq gt",
      "Limits:          50 lookups in a path, 10 levels of loops",
      "Helpers (arguments):",
      "  concat  1+",
      "  date    1-2",
      "  upper   1",
      '  where   3-5  e.g. (where Items "Qty" "gt" 0)',
      ""
    ].join("\n")
  );

  const json = await od(["grammar", "-o", "my-org", "--json"], {
    fetch: stubFetch(grammar)
  });
  assert.deepEqual(JSON.parse(json.stdout), grammar);
  assert.equal((await od(["grammar"], { fetch })).code, 2);
});
