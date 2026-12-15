import { test } from "node:test";
import assert from "node:assert/strict";
import { main } from "../src/cli.mjs";
import { generateBody } from "../src/generate.mjs";

const TOKEN = "00DTOKEN000000!AQ.secret-token-value_123";
const INSTANCE = "https://example.my.salesforce.com";
const RECORD = "006000000000001AAA";
const GEN = "a03000000000001AAA";
const CV = "068000000000001AAA";
const CD = "069000000000001AAA";
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
const GENERATE = `${INSTANCE}/services/apexrest/opendocs/v1/generate`;
const STATUS = `${INSTANCE}/services/apexrest/opendocs/v1/generations/${GEN}`;
const VERSION_DATA = `${INSTANCE}/services/data/v68.0/sobjects/ContentVersion/${CV}/VersionData`;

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

// org display returns the token, as older sf versions do, so sf is called once.
const runSf = async () =>
  JSON.stringify({
    status: 0,
    result: {
      id: "00DTEST000000000AAA",
      username: "agent@example.com",
      instanceUrl: INSTANCE,
      apiVersion: "68.0",
      accessToken: TOKEN
    }
  });

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });

// routes: { "METHOD url": response or [responses in order] }.
function stubFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const key = `${init.method} ${url}`;
    const route = routes[key];
    if (!route) throw new Error(`unexpected request: ${key}`);
    const next = Array.isArray(route) ? route.shift() : route;
    return typeof next === "function" ? next() : next.clone();
  };
  fn.calls = calls;
  return fn;
}

async function od(argv, deps = {}) {
  const stdout = sink();
  const stderr = sink();
  const files = {};
  const code = await main(argv, {
    stdout,
    stderr,
    runSf,
    sleep: async () => {},
    writeFile: async (path, bytes) => {
      files[path] = bytes;
    },
    ...deps
  });
  assert.ok(!stdout.text.includes(TOKEN) && !stderr.text.includes(TOKEN));
  return { code, stdout: stdout.text, stderr: stderr.text, files };
}

const succeeded = {
  success: true,
  status: "Succeeded",
  warnings: ["Image logo.png was not found."],
  generationId: GEN,
  contentVersionId: CV,
  contentDocumentId: CD,
  downloadUrl: `/sfc/servlet.shepherd/version/download/${CV}`,
  message: "Generated Quote.pdf"
};

test("Succeeded: posts the request, downloads VersionData to --out and prints the result", async () => {
  const fetch = stubFetch({
    [`POST ${GENERATE}`]: jsonResponse(succeeded),
    [`GET ${VERSION_DATA}`]: new Response(PDF, { status: 200 })
  });
  const r = await od(
    [
      "generate",
      "Quote",
      "-o",
      "my-org",
      "--record",
      RECORD,
      "--out",
      "quote.pdf",
      "--locale",
      "de_DE"
    ],
    { fetch }
  );
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.files["quote.pdf"], PDF);
  assert.equal(
    r.stdout,
    [
      "Status: Succeeded",
      `Generation: ${GEN}`,
      `File version: ${CV}`,
      "Saved: quote.pdf (6 bytes)",
      "Warning: Image logo.png was not found.",
      ""
    ].join("\n")
  );
  assert.equal(r.stderr, "");
  assert.equal(fetch.calls.length, 2);
  const post = fetch.calls[0].init;
  assert.deepEqual(JSON.parse(post.body), {
    templateName: "Quote",
    recordId: RECORD,
    locale: "de_DE"
  });
  assert.equal(post.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(post.headers["Content-Type"], "application/json");
});

test("Succeeded without --out prints the result and downloads nothing", async () => {
  const fetch = stubFetch({ [`POST ${GENERATE}`]: jsonResponse(succeeded) });
  const r = await od(
    ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--json"],
    { fetch }
  );
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fetch.calls.length, 1);
  assert.deepEqual(JSON.parse(r.stdout), {
    status: "Succeeded",
    errorCode: null,
    message: "Generated Quote.pdf",
    warnings: ["Image logo.png was not found."],
    generationId: GEN,
    contentVersionId: CV,
    contentDocumentId: CD,
    file: null,
    bytes: null
  });
});

test("Queued then Succeeded: polls the generation until it finishes, then downloads", async () => {
  const generation = (status, extra = {}) =>
    jsonResponse({
      generationId: GEN,
      status,
      renderer: "Hosted",
      durationMs: null,
      contentDocumentId: null,
      contentVersionId: null,
      downloadUrl: null,
      error: null,
      emailedTo: null,
      emailedAt: null,
      ...extra
    });
  const fetch = stubFetch({
    [`POST ${GENERATE}`]: jsonResponse(
      {
        success: true,
        status: "Queued",
        warnings: [],
        generationId: GEN,
        message: "Queued: the hosted renderer is busy (429)."
      },
      202
    ),
    [`GET ${STATUS}`]: [
      generation("Queued"),
      generation("Running"),
      generation("Succeeded", { contentVersionId: CV, contentDocumentId: CD })
    ],
    [`GET ${VERSION_DATA}`]: new Response(PDF, { status: 200 })
  });
  const sleeps = [];
  const r = await od(
    [
      "generate",
      "Quote",
      "-o",
      "my-org",
      "-r",
      RECORD,
      "--out",
      "out/quote.pdf"
    ],
    { fetch, sleep: async (ms) => sleeps.push(ms) }
  );
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(
    fetch.calls.map((c) => `${c.init.method} ${c.url}`),
    [
      `POST ${GENERATE}`,
      `GET ${STATUS}`,
      `GET ${STATUS}`,
      `GET ${STATUS}`,
      `GET ${VERSION_DATA}`
    ]
  );
  assert.deepEqual(sleeps, [2000, 2000]);
  assert.match(r.stderr, new RegExp(`Queued: waiting for generation ${GEN}`));
  assert.match(r.stdout, /^Status: Succeeded$/m);
  assert.match(r.stdout, /^Saved: out\/quote\.pdf \(6 bytes\)$/m);
  assert.deepEqual(r.files["out/quote.pdf"], PDF);
});

test("Queued past --timeout exits 1 and says how to read it later", async () => {
  let clock = 0;
  const fetch = stubFetch({
    [`POST ${GENERATE}`]: jsonResponse(
      { success: true, status: "Queued", warnings: [], generationId: GEN },
      202
    ),
    [`GET ${STATUS}`]: () =>
      jsonResponse({ generationId: GEN, status: "Queued" })
  });
  const r = await od(
    ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--timeout", "5"],
    {
      fetch,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      }
    }
  );
  assert.equal(r.code, 1);
  assert.match(r.stderr, /is still Queued after 5 s/);
  assert.match(r.stderr, /opendocs\/v1\/generations\//);
  // Polls at 0, 2 and 4 seconds; a fourth poll would be past the deadline.
  assert.equal(fetch.calls.length, 4);
});

test("Queued then Failed: exits 1 with the generation's error", async () => {
  const fetch = stubFetch({
    [`POST ${GENERATE}`]: jsonResponse(
      { success: true, status: "Queued", warnings: [], generationId: GEN },
      202
    ),
    [`GET ${STATUS}`]: jsonResponse({
      generationId: GEN,
      status: "Failed",
      error: "The hosted renderer was busy (429) on 5 attempts."
    })
  });
  const r = await od(
    ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--out", "q.pdf"],
    { fetch }
  );
  assert.equal(r.code, 1);
  assert.match(r.stdout, /^Status: Failed$/m);
  assert.equal(
    r.stderr.split("\n").at(-2),
    "Error: The hosted renderer was busy (429) on 5 attempts."
  );
  assert.deepEqual(r.files, {});
});

test("Failed with errorCode: prints status, errorCode and warnings and exits 1", async () => {
  for (const [status, errorCode] of [
    [404, "RECORD_NOT_FOUND"],
    [422, "MERGE_FAILED"],
    [400, "INVALID_LOCALE"]
  ]) {
    const fetch = stubFetch({
      [`POST ${GENERATE}`]: jsonResponse(
        {
          success: false,
          status: "Failed",
          errorCode,
          warnings: ["Unknown field Foo__c."],
          generationId: errorCode === "MERGE_FAILED" ? GEN : undefined,
          message: `It failed: ${errorCode}.`
        },
        status
      )
    });
    const r = await od(
      ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--out", "q.pdf"],
      { fetch }
    );
    assert.equal(r.code, 1, errorCode);
    assert.match(r.stdout, /^Status: Failed$/m);
    assert.match(r.stdout, new RegExp(`^Error code: ${errorCode}$`, "m"));
    assert.match(r.stdout, /^Warning: Unknown field Foo__c\.$/m);
    assert.equal(r.stderr, `Error: It failed: ${errorCode}.\n`);
    assert.equal(fetch.calls.length, 1, "no download after a failure");
    assert.deepEqual(r.files, {});
  }

  const json = await od(
    ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--json"],
    {
      fetch: stubFetch({
        [`POST ${GENERATE}`]: jsonResponse(
          {
            success: false,
            status: "Failed",
            errorCode: "TEMPLATE_NOT_FOUND",
            warnings: [],
            message: "No template Quote."
          },
          404
        )
      })
    }
  );
  assert.equal(json.code, 1);
  assert.equal(JSON.parse(json.stdout).errorCode, "TEMPLATE_NOT_FOUND");
});

test("an error that is not a generation result is reported as an HTTP error", async () => {
  const r = await od(["generate", "Quote", "-o", "my-org", "-r", RECORD], {
    fetch: stubFetch({
      [`POST ${GENERATE}`]: jsonResponse(
        [{ errorCode: "NOT_FOUND", message: "Could not find a match for URL" }],
        404
      )
    })
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Salesforce returned 404 .*NOT_FOUND/);
});

test("usage errors: template, --record and --timeout are checked before sf runs", async () => {
  let sfCalls = 0;
  const deps = {
    runSf: async () => {
      sfCalls++;
      return "{}";
    }
  };
  for (const [argv, pattern] of [
    [["generate", "-o", "my-org", "-r", RECORD], /Missing <template>/],
    [["generate", "Quote", "-o", "my-org"], /Missing --record/],
    [["generate", "Quote", "-o", "my-org", "-r", "nope"], /--record must be/],
    [
      ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--timeout", "x"],
      /--timeout must be/
    ],
    [
      ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--timeout", ""],
      /--timeout must be/
    ],
    [
      ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--timeout", " 5"],
      /--timeout must be/
    ],
    [
      ["generate", "-o", "my-org", "-r", RECORD, "--template-id", "Quote"],
      /--template-id must be/
    ],
    [
      [
        "generate",
        "Quote",
        "-o",
        "my-org",
        "-r",
        RECORD,
        "--template-id",
        "a01000000000001AAA"
      ],
      /either <template> or --template-id/
    ],
    [
      ["whoami", "-o", "my-org", "--record", RECORD],
      /Unknown option for whoami: --record/
    ],
    [["whoami", "-o", "my-org", "--timeout", "5"], /--timeout/],
    [
      ["generate", "Quote", "extra", "-o", "my-org"],
      /Unexpected argument: extra/
    ]
  ]) {
    const r = await od(argv, deps);
    assert.equal(r.code, 2, argv.join(" "));
    assert.match(r.stderr, pattern);
  }
  assert.equal(sfCalls, 0);
});

test("<template> is always a templateName, even when it looks like an Id", () => {
  for (const name of [
    "InvoiceTemplate",
    "QuoteTemplateV2xyz",
    "Opportunity Quote"
  ]) {
    assert.deepEqual(generateBody(name, { record: RECORD, language: "de" }), {
      templateName: name,
      recordId: RECORD,
      language: "de"
    });
  }
  assert.deepEqual(
    generateBody(undefined, {
      record: RECORD,
      "template-id": "a01000000000001AAA"
    }),
    { templateId: "a01000000000001AAA", recordId: RECORD }
  );
});

test("--template-id sends templateId", async () => {
  const fetch = stubFetch({ [`POST ${GENERATE}`]: jsonResponse(succeeded) });
  const r = await od(
    [
      "generate",
      "-o",
      "my-org",
      "-r",
      RECORD,
      "--template-id",
      "a01000000000001"
    ],
    { fetch }
  );
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(fetch.calls[0].init.body), {
    templateId: "a01000000000001",
    recordId: RECORD
  });
});

test("--json keeps the Ids when polling times out or the file cannot be written", async () => {
  let clock = 0;
  const timedOut = await od(
    [
      "generate",
      "Quote",
      "-o",
      "my-org",
      "-r",
      RECORD,
      "--timeout",
      "0",
      "--json"
    ],
    {
      fetch: stubFetch({
        [`POST ${GENERATE}`]: jsonResponse(
          { success: true, status: "Queued", warnings: [], generationId: GEN },
          202
        ),
        [`GET ${STATUS}`]: jsonResponse({
          generationId: GEN,
          status: "Running"
        })
      }),
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      }
    }
  );
  assert.equal(timedOut.code, 1);
  const queued = JSON.parse(timedOut.stdout);
  assert.equal(queued.status, "Running");
  assert.equal(queued.generationId, GEN);
  assert.match(queued.message, /is still Running after 0 s/);

  const unwritable = await od(
    [
      "generate",
      "Quote",
      "-o",
      "my-org",
      "-r",
      RECORD,
      "--out",
      "q.pdf",
      "--json"
    ],
    {
      fetch: stubFetch({
        [`POST ${GENERATE}`]: jsonResponse(succeeded),
        [`GET ${VERSION_DATA}`]: new Response(PDF, { status: 200 })
      }),
      writeFile: async () => {
        throw new Error("EACCES: permission denied");
      }
    }
  );
  assert.equal(unwritable.code, 1);
  const saved = JSON.parse(unwritable.stdout);
  assert.equal(saved.status, "Succeeded");
  assert.equal(saved.generationId, GEN);
  assert.equal(saved.contentVersionId, CV);
  assert.equal(saved.file, null);
  assert.match(saved.message, /Could not write q\.pdf: EACCES/);

  const text = await od(
    ["generate", "Quote", "-o", "my-org", "-r", RECORD, "--out", "q.pdf"],
    {
      fetch: stubFetch({
        [`POST ${GENERATE}`]: jsonResponse(succeeded),
        [`GET ${VERSION_DATA}`]: new Response(PDF, { status: 200 })
      }),
      writeFile: async () => {
        throw new Error("EACCES");
      }
    }
  );
  assert.equal(text.code, 1);
  assert.match(text.stdout, new RegExp(`^File version: ${CV}$`, "m"));
  assert.equal(text.stderr, "Error: Could not write q.pdf: EACCES\n");
});

test("an answer without a status is an error", async () => {
  const r = await od(["generate", "Quote", "-o", "my-org", "-r", RECORD], {
    fetch: stubFetch({ [`POST ${GENERATE}`]: jsonResponse({ success: true }) })
  });
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "Error: Salesforce returned no generation status.\n");
});
