#!/usr/bin/env node
// Record page load benchmark (docs/benchmarks.md, metric 8; issue #47). Opens a Lightning record
// page in headless Chromium with Playwright and times navigation to ready, cold (a fresh browser
// context with an empty cache) and warm (the same context again). It also records what the
// Generate component (odGenerateDocument) does on load: its Apex calls and the bytes downloaded
// for the render engine, which must be 0. Prints JSON to stdout.
//
//   node scripts/bench/bench-page-load.mjs --org <alias> --record-name "[OD Demo] Quote 25 lines" \
//        [--object Opportunity] [--app Open_Documents] [--runs 10] [--label with]
//
// To compare a page with and without the component, run it twice on the same record page: once
// as shipped, and once after deploying that page (for Opportunity,
// flexipages/OD_Opportunity_Record_Page) to the org without its odGenerateDocument component.
// Deploy the shipped page again afterwards. Everything else on the page stays the same.
//
// Needs the `playwright` package (`npm i --no-save playwright`; `npx playwright install chromium`,
// or --channel chrome) and the Salesforce CLI logged in to the org.
//
// Options
//   --org <alias>          Salesforce CLI alias or username (required)
//   --record-name <name>   exact Name of the record to open, or --record-id <id>
//   --object <apiName>     object of the record, default Opportunity
//   --app <devName>        Lightning app whose record page to measure, default Open_Documents
//   --runs <n>             cold runs, each followed by one warm run; default 10
//   --label <text>         copied to the output, for example "with" or "without"
//   --settle-ms <n>        how long the page is watched after it is ready, default 3000
//   --timeout-ms <n>       per-navigation limit, default 120000
//   --channel <name>       Playwright browser channel, for example "chrome"
//
// What is timed (per navigation, on the page's own clock, from navigation start):
//   readyMs      the record header (highlights panel) and the first detail field are on screen.
//                The same condition with and without the component, so the two can be compared.
//   componentMs  the Generate component shows its Generate button (null when it is not on the page)
//   idleMs       the last network request finished, among requests started within --settle-ms of ready
// and counted from the start of the navigation until --settle-ms after ready:
//   requests, transferBytes   every request of the page
//   engineRequests, engineBytes   the engine and font static resources (odDocify*, odPdfLib)
//   apex   Apex methods called (class and method only), with a count each
//
// Security: the login URL from `sf org open --url-only --json` contains a session token. It is
// read in memory, passed to the browser and never printed, logged or saved. Request bodies are
// never printed: only Apex class and method names are read from them.

import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { apexActionsOf } from "./aura-actions.mjs";

const { values: opt } = parseArgs({
  options: {
    org: { type: "string" },
    "record-name": { type: "string" },
    "record-id": { type: "string" },
    object: { type: "string", default: "Opportunity" },
    app: { type: "string", default: "Open_Documents" },
    runs: { type: "string", default: "10" },
    label: { type: "string", default: "" },
    "settle-ms": { type: "string", default: "3000" },
    "timeout-ms": { type: "string", default: "120000" },
    channel: { type: "string" }
  }
});

function usage(message) {
  console.error(message);
  console.error(
    'Usage: node scripts/bench/bench-page-load.mjs --org <alias> --record-name "[OD Demo] Quote 25 lines" [--runs 10] [--label with]'
  );
  process.exit(2);
}

const SAFE_ALIAS = /^[A-Za-z0-9._@-]+$/;
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
if (!opt.org || !SAFE_ALIAS.test(opt.org)) usage("--org <alias> is required");
if (!SAFE_NAME.test(opt.object)) usage("--object must be an API name");
if (!SAFE_NAME.test(opt.app)) usage("--app must be an API name");
if (!opt["record-name"] && !opt["record-id"]) {
  usage("Give --record-name or --record-id");
}
if (
  opt["record-id"] &&
  !/^[A-Za-z0-9]{15}([A-Za-z0-9]{3})?$/.test(opt["record-id"])
) {
  usage("--record-id must be a 15 or 18 character Id");
}
if (opt["record-name"] && /["%^\r\n]/.test(opt["record-name"])) {
  usage('--record-name may not contain ", %, ^ or line breaks');
}
const runs = Number(opt.runs);
const settleMs = Number(opt["settle-ms"]);
const timeoutMs = Number(opt["timeout-ms"]);
if (!(runs >= 1) || !(settleMs >= 0) || !(timeoutMs > 0)) {
  usage("--runs must be >= 1, --settle-ms >= 0, --timeout-ms > 0");
}

// On Windows `sf` is a .cmd file, which needs a shell; the command line is built from validated
// or quoted values only. stderr is dropped on purpose.
function sfJson(args, what) {
  const quote = (a) => (/^[A-Za-z0-9._@:=/-]+$/.test(a) ? a : `"${a}"`);
  const all = [...args, "--json"];
  const r =
    process.platform === "win32"
      ? spawnSync(["sf", ...all.map(quote)].join(" "), {
          shell: true,
          encoding: "utf8",
          maxBuffer: 16e6
        })
      : spawnSync("sf", all, { encoding: "utf8", maxBuffer: 16e6 });
  let parsed = null;
  try {
    parsed = JSON.parse(r.stdout ?? "");
  } catch {
    // fall through to the error below
  }
  if (!parsed || parsed.status !== 0) {
    throw new Error(`${what} failed (sf exit ${r.status})`);
  }
  return parsed.result;
}

function resolveRecordId() {
  if (opt["record-id"]) return opt["record-id"];
  const name = opt["record-name"].replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const result = sfJson(
    [
      "data",
      "query",
      "--query",
      `SELECT Id FROM ${opt.object} WHERE Name = '${name}' LIMIT 1`,
      "--target-org",
      opt.org
    ],
    "record lookup"
  );
  const id = result?.records?.[0]?.Id;
  if (!id) throw new Error("record not found");
  return id;
}

/** Removes anything that could hold a session token from an error message. */
function scrub(text) {
  return String(text)
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/sid=[^&\s]+/g, "sid=<hidden>");
}

let playwright;
try {
  playwright = await import("playwright");
} catch {
  console.error(
    "Playwright is not installed. Run: npm i --no-save playwright && npx playwright install chromium (or use --channel chrome)"
  );
  process.exit(1);
}
const { chromium } = playwright;

const ENGINE_RESOURCE =
  /\/resource\/(\d+\/)?([A-Za-z0-9]+__)?od(Docify|PdfLib)/;
const HEADER = "records-highlights2, .forceHighlightsPanel";
const DETAIL_FIELD =
  "records-record-layout-item, force-record-layout-item, .forcePageBlockItem";
const COMPONENT = "c-od-generate-document";
const COMPONENT_READY = "c-od-generate-document .od-generate";

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const stats = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length
    ? { min: s[0], median: median(s), max: s[s.length - 1], n: s.length }
    : null;
};

/** One navigation to the record page: times and what the page loaded. */
async function navigate(page, recordUrl) {
  const requests = [];
  const pending = [];
  const apex = {};
  const onRequest = (req) => {
    if (req.method() !== "POST" || !/\/aura\b/.test(req.url())) return;
    for (const name of apexActionsOf(req.postData())) {
      apex[name] = (apex[name] ?? 0) + 1;
    }
  };
  const onFinished = (req) => {
    const entry = {
      engine: ENGINE_RESOURCE.test(new URL(req.url()).pathname),
      bytes: 0,
      endMs: Date.now()
    };
    requests.push(entry);
    pending.push(
      req
        .sizes()
        .then((s) => {
          entry.bytes = s.responseHeadersSize + s.responseBodySize;
        })
        .catch(() => {})
    );
  };
  page.on("request", onRequest);
  page.on("requestfinished", onFinished);
  const startedMs = Date.now();
  try {
    await page.goto(recordUrl, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
    await page
      .locator(HEADER)
      .first()
      .waitFor({ state: "visible", timeout: timeoutMs });
    await page
      .locator(DETAIL_FIELD)
      .first()
      .waitFor({ state: "visible", timeout: timeoutMs });
    // The page's own clock: navigation start to now.
    const readyMs = Math.round(await page.evaluate(() => performance.now()));
    const readyAt = Date.now();
    let componentMs = null;
    if ((await page.locator(COMPONENT).count()) > 0) {
      await page
        .locator(COMPONENT_READY)
        .first()
        .waitFor({ state: "visible", timeout: timeoutMs });
      componentMs = Math.round(await page.evaluate(() => performance.now()));
    }
    const remaining = settleMs - (Date.now() - readyAt);
    if (remaining > 0) await page.waitForTimeout(remaining);
    await Promise.all(pending);
    const offset = readyAt - readyMs;
    const lastEnd = requests.reduce((a, r) => Math.max(a, r.endMs), startedMs);
    const engine = requests.filter((r) => r.engine);
    return {
      readyMs,
      componentMs,
      idleMs: Math.max(0, lastEnd - offset),
      requests: requests.length,
      transferBytes: requests.reduce((a, r) => a + r.bytes, 0),
      engineRequests: engine.length,
      engineBytes: engine.reduce((a, r) => a + r.bytes, 0),
      apex
    };
  } finally {
    page.off("request", onRequest);
    page.off("requestfinished", onFinished);
  }
}

function summarise(samples) {
  const apex = {};
  for (const s of samples) {
    for (const [name, count] of Object.entries(s.apex)) {
      (apex[name] ??= []).push(count);
    }
  }
  return {
    readyMs: stats(samples.map((s) => s.readyMs)),
    componentMs: stats(samples.map((s) => s.componentMs)),
    idleMs: stats(samples.map((s) => s.idleMs)),
    requests: median(samples.map((s) => s.requests)),
    transferBytes: median(samples.map((s) => s.transferBytes)),
    engineRequests: Math.max(...samples.map((s) => s.engineRequests)),
    engineBytes: Math.max(...samples.map((s) => s.engineBytes)),
    // Calls per page load, median over the runs that made the call, and how many runs did.
    apex: Object.fromEntries(
      Object.entries(apex)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, counts]) => [
          name,
          { calls: median(counts), runs: counts.length }
        ])
    )
  };
}

let browser;
try {
  const recordId = resolveRecordId();
  const loginUrl = sfJson(
    ["org", "open", "--url-only", "--target-org", opt.org],
    "org login"
  ).url;
  if (!loginUrl) throw new Error("org login returned no URL");

  browser = await chromium.launch({ headless: true, channel: opt.channel });
  const viewport = { width: 1440, height: 900 };
  const first = await browser.newContext({ viewport });
  let origin;
  let storageState;
  try {
    const page = await first.newPage();
    try {
      await page.goto(loginUrl, {
        waitUntil: "domcontentloaded",
        timeout: timeoutMs
      });
      await page.waitForURL(/\/lightning\//, { timeout: timeoutMs });
    } catch (error) {
      throw new Error(`login failed: ${scrub(error.message).split("\n")[0]}`);
    }
    origin = new URL(page.url()).origin;
    // Select the app once, so its record page applies to every later context.
    await page.goto(`${origin}/lightning/app/c__${opt.app}`, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
    await page.waitForTimeout(4000);
    // The session cookies only, held in memory: nothing is written to disk.
    storageState = await first.storageState();
  } finally {
    await first.close();
  }
  const recordUrl = `${origin}/lightning/r/${opt.object}/${recordId}/view`;

  const cold = [];
  const warm = [];
  for (let i = 0; i < runs; i++) {
    // A new context has an empty HTTP cache: a cold load. The second navigation in it is warm.
    const context = await browser.newContext({ viewport, storageState });
    try {
      const page = await context.newPage();
      cold.push(await navigate(page, recordUrl));
      warm.push(await navigate(page, recordUrl));
      process.stderr.write(
        `[page-load] run ${i + 1} of ${runs}: cold ${cold.at(-1).readyMs} ms, warm ${warm.at(-1).readyMs} ms\n`
      );
    } finally {
      await context.close();
    }
  }
  console.log(
    JSON.stringify(
      {
        benchmark: "page-load",
        date: new Date().toISOString(),
        label: opt.label,
        object: opt.object,
        app: opt.app,
        runs,
        settleMs,
        componentOnPage: cold.some((s) => s.componentMs !== null),
        cold: summarise(cold),
        warm: summarise(warm),
        samples: { cold, warm }
      },
      null,
      2
    )
  );
} catch (error) {
  console.error(`bench-page-load: ${scrub(error.message).split("\n")[0]}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
