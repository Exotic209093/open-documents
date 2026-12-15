import { test } from "node:test";
import assert from "node:assert/strict";
import { main, HELP } from "../src/cli.mjs";
import { getSession, request, runSf, OdError } from "../src/auth.mjs";

const TOKEN = "00DTOKEN000000!AQ.secret-token-value_123";
const ORG_ID = "00DTEST000000000AAA";
const USERNAME = "agent@example.com";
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

function json(result, status = 0, message) {
  return JSON.stringify(
    status === 0
      ? { status, result, warnings: [] }
      : { status, name: "Error", message }
  );
}

// A stub sf: org display hides the token (as sf 2.x does) unless displayToken is set.
function stubSf({ displayToken, display = {}, showToken = TOKEN, fail } = {}) {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    const key = args.slice(0, 3).join(" ");
    if (fail?.[key]) return fail[key];
    if (key === "org display --target-org") {
      return json({
        id: ORG_ID,
        username: USERNAME,
        instanceUrl: INSTANCE,
        apiVersion: "68.0",
        accessToken:
          displayToken ??
          "[REDACTED] Use 'sf org auth show-access-token' to view",
        ...display
      });
    }
    if (key === "org auth show-access-token")
      return json({ accessToken: showToken });
    throw new Error(`unexpected sf call: ${args.join(" ")}`);
  };
  run.calls = calls;
  return run;
}

function stubFetch(respond) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return respond(url, init);
  };
  fn.calls = calls;
  return fn;
}

const userinfo = () =>
  new Response(
    JSON.stringify({
      organization_id: ORG_ID,
      preferred_username: USERNAME,
      email: "x@example.com"
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );

async function od(argv, deps = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, ...deps });
  return { code, stdout: stdout.text, stderr: stderr.text };
}

// Fails on the whole token or any 12-character piece of it, so a token cut by truncation counts.
function assertNoToken(...texts) {
  for (const text of texts) {
    for (let i = 0; i + 12 <= TOKEN.length; i++) {
      assert.ok(
        !String(text).includes(TOKEN.slice(i, i + 12)),
        `token leaked in: ${text}`
      );
    }
  }
}

test("--help and help print usage and exit 0", async () => {
  for (const argv of [["--help"], ["-h"], ["help"], ["whoami", "--help"]]) {
    const r = await od(argv);
    assert.equal(r.code, 0, argv.join(" "));
    assert.equal(r.stdout, HELP);
    assert.match(r.stdout, /whoami/);
    assert.match(r.stdout, /--target-org/);
  }
});

test("no command, unknown commands and bad options are usage errors", async () => {
  assert.equal((await od([])).code, 2);
  const unknown = await od(["frobnicate"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown command: frobnicate/);
  const bad = await od(["whoami", "--nope"]);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--nope/);
  assert.equal((await od(["whoami", "extra", "-o", "a"])).code, 2);
  assert.equal((await od(["toString"])).code, 2);
});

test("whoami requires --target-org and never calls sf without it", async () => {
  const run = stubSf();
  const r = await od(["whoami"], { runSf: run, fetch: stubFetch(userinfo) });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /Missing --target-org/);
  assert.equal(run.calls.length, 0);
});

test("whoami refuses target orgs with shell characters", async () => {
  const run = stubSf();
  for (const alias of [
    "a&b",
    "a b",
    "x|y",
    '"q"',
    "a;b",
    "$(x)",
    "--help",
    "-x"
  ]) {
    const r = await od(["whoami", `--target-org=${alias}`], { runSf: run });
    assert.equal(r.code, 2, alias);
    assert.match(r.stderr, /--target-org must start with/, alias);
  }
  assert.equal(run.calls.length, 0);
});

test("whoami prints the org id and username only", async () => {
  const run = stubSf();
  const fetch = stubFetch(userinfo);
  const r = await od(["whoami", "--target-org", "my-org"], {
    runSf: run,
    fetch
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, `Org ID:   ${ORG_ID}\nUsername: ${USERNAME}\n`);
  assert.equal(r.stderr, "");
  assert.deepEqual(run.calls, [
    ["org", "display", "--target-org", "my-org", "--json"],
    [
      "org",
      "auth",
      "show-access-token",
      "--target-org",
      "my-org",
      "--json",
      "--no-prompt"
    ]
  ]);
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, `${INSTANCE}/services/oauth2/userinfo`);
  assert.equal(fetch.calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assertNoToken(r.stdout, r.stderr);
});

test("whoami --json prints only orgId and username", async () => {
  const r = await od(["whoami", "-o", "my-org", "--json"], {
    runSf: stubSf(),
    fetch: stubFetch(userinfo)
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { orgId: ORG_ID, username: USERNAME });
});

test("an sf that still shows the token in org display is called once", async () => {
  const run = stubSf({ displayToken: TOKEN });
  const r = await od(["whoami", "-o", "my-org"], {
    runSf: run,
    fetch: stubFetch(userinfo)
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(run.calls.length, 1);
  assertNoToken(r.stdout, r.stderr);
});

test("sf failures are reported with sf's message", async () => {
  const run = stubSf({
    fail: {
      "org display --target-org": json(
        null,
        1,
        "No authorization information found for nope."
      )
    }
  });
  const r = await od(["whoami", "-o", "nope"], {
    runSf: run,
    fetch: stubFetch(userinfo)
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No authorization information found for nope/);

  const missing = await od(["whoami", "-o", "x"], {
    runSf: async () =>
      "'sf' is not recognized as an internal or external command",
    fetch: stubFetch(userinfo)
  });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /Salesforce CLI \(sf\) is installed/);

  const fallback = await od(["whoami", "-o", "my-org"], {
    runSf: stubSf({
      fail: {
        "org auth show-access-token": json(null, 1, "Token unavailable.")
      }
    }),
    fetch: stubFetch(userinfo)
  });
  assert.equal(fallback.code, 1);
  assert.match(
    fallback.stderr,
    /sf org auth show-access-token failed: Token unavailable\./
  );
});

test("a non-https instance URL is refused before any request", async () => {
  const fetch = stubFetch(userinfo);
  const r = await od(["whoami", "-o", "my-org"], {
    runSf: stubSf({
      display: { instanceUrl: "http://example.my.salesforce.com" }
    }),
    fetch
  });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /https instance URL/);
  assert.equal(fetch.calls.length, 0);
});

test("the token never appears in stdout, stderr or error messages", async () => {
  const cases = {
    "HTTP error echoing the token": () =>
      new Response(
        JSON.stringify([
          { errorCode: "INVALID_SESSION_ID", message: `bad ${TOKEN}` }
        ]),
        {
          status: 401
        }
      ),
    "plain-text error echoing the token": () =>
      new Response(`Bad_OAuth_Token ${TOKEN}`, { status: 403 }),
    "token straddling the 200-character detail cut": () =>
      new Response(`${"x".repeat(180)}${TOKEN}`, { status: 500 }),
    "network error mentioning the token": () => {
      throw new TypeError(`fetch failed: Authorization: Bearer ${TOKEN}`);
    },
    "non-JSON success": () =>
      new Response(`<html>${TOKEN}</html>`, { status: 200 }),
    "unexpected error": () => {
      throw new RangeError(`boom ${TOKEN}`);
    }
  };
  for (const [name, respond] of Object.entries(cases)) {
    const r = await od(["whoami", "-o", "my-org"], {
      runSf: stubSf(),
      fetch: stubFetch(respond)
    });
    assert.equal(r.code, 1, name);
    assert.match(r.stderr, /^Error: /, name);
    assertNoToken(r.stdout, r.stderr);
  }

  // Unparseable sf output (which may be the token itself) is never echoed.
  const garbled = await od(["whoami", "-o", "my-org"], {
    runSf: async (args) =>
      args[1] === "display"
        ? json({ instanceUrl: INSTANCE })
        : `${TOKEN} not json`,
    fetch: stubFetch(userinfo)
  });
  assert.equal(garbled.code, 1);
  assertNoToken(garbled.stdout, garbled.stderr);

  // Errors thrown by the modules themselves.
  const session = await getSession("my-org", { run: stubSf() });
  for (const respond of Object.values(cases)) {
    await assert.rejects(
      request(session, "/services/oauth2/userinfo", {
        fetchFn: stubFetch(respond)
      }),
      (error) => {
        assert.ok(error instanceof OdError);
        assertNoToken(error.message, error.stack);
        return true;
      }
    );
  }
});

test("request never sends the session to another host", async () => {
  const session = await getSession("my-org", { run: stubSf() });
  const fetch = stubFetch(userinfo);
  await assert.rejects(
    request(session, "https://evil.example.com/x", { fetchFn: fetch }),
    /another host/
  );
  await assert.rejects(
    request(session, "//evil.example.com/x", { fetchFn: fetch }),
    /another host/
  );
  assert.equal(fetch.calls.length, 0);
});

test("runSf refuses arguments that could reach a shell", async () => {
  await assert.rejects(
    runSf(["org", "display", "--target-org", "a&b"]),
    /unexpected arguments/
  );
});
