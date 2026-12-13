#!/usr/bin/env node
// Click-to-PDF benchmark for the in-browser renderer. Drives the odGenerateDocument component in
// headless Chromium with Playwright and records the timings it shows on screen. Prints JSON to stdout.
//
//   node scripts/bench/bench-browser.mjs --org <alias> --record-name "[OD Demo] Quote 25 lines" \
//        [--object Opportunity] [--template "Opportunity Quote"] [--runs 5] [--warmup 1]
//
// Needs the `playwright` package (`npm i --no-save playwright`; then `npx playwright install chromium`,
// or pass --channel chrome to use an installed Chrome) and the Salesforce CLI logged in to the org.
//
// Options
//   --org <alias>          Salesforce CLI alias or username (required)
//   --record-name <name>   exact Name of the record to open (the demo data names)
//   --record-id <id>       15/18-character record Id (use instead of --record-name)
//   --object <apiName>     object of the record, default Opportunity
//   --template <label>     template to pick in the combobox; default: keep the component's own choice
//   --runs <n>             measured runs, default 5 (each run reloads the record page)
//   --warmup <n>           runs discarded first, default 1 (loads the engine, warms caches)
//   --timeout-ms <n>       per-run limit for the document to finish, default 120000
//   --action-label <text>  if the component is not on the record page, click this button first
//                          (for example the quick action "Generate Document")
//   --channel <name>       Playwright browser channel, for example "chrome" or "msedge"
//   --app <devName>        open this Lightning app first (e.g. Open_Documents), so its record pages apply
//
// Security: the login URL from `sf org open --url-only --json` contains a session token. It is read
// in memory, passed to the browser and never printed, logged or saved. Error messages are scrubbed.
//
// Selector contract (docs/contracts.md, "Timing markup (benchmark contract)"). The odGenerateDocument
// component renders:
//   root element with [data-od-state]   "done" on success, "error" on failure; also data-renderer
//                                       ("In_Browser" | "Native") and data-pages (integer)
//   a timeline with one element per step:
//     [data-step="merge" | "render" | "save" | "total"]
//       data-ms      integer milliseconds, set when the step finishes
//       data-status  "pending" | "running" | "done" | "error"
// Two more hooks are used to drive the component (they match the current markup):
//   .od-template-picker   the lightning-combobox that chooses the template
//   .od-generate          the lightning-button that starts generation
// The measured wall time (clickToDoneMs) is taken in this script from the click on .od-generate to
// the moment [data-od-state] becomes "done" or "error". It includes the step timeline plus UI work.

import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({
  options: {
    org: { type: "string" },
    "record-name": { type: "string" },
    "record-id": { type: "string" },
    object: { type: "string", default: "Opportunity" },
    template: { type: "string" },
    runs: { type: "string", default: "5" },
    warmup: { type: "string", default: "1" },
    "timeout-ms": { type: "string", default: "120000" },
    "action-label": { type: "string" },
    channel: { type: "string" },
    app: { type: "string" }
  }
});

function usage(message) {
  console.error(message);
  console.error(
    'Usage: node scripts/bench/bench-browser.mjs --org <alias> --record-name "[OD Demo] Quote 25 lines" [--template <label>] [--runs 5]'
  );
  process.exit(2);
}

const SAFE_ALIAS = /^[A-Za-z0-9._@-]+$/;
const SAFE_OBJECT = /^[A-Za-z][A-Za-z0-9_]*$/;
if (!opt.org || !SAFE_ALIAS.test(opt.org)) usage("--org <alias> is required");
if (!SAFE_OBJECT.test(opt.object)) usage("--object must be an API name");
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
const warmup = Number(opt.warmup);
const timeoutMs = Number(opt["timeout-ms"]);
if (!(runs >= 1) || !(warmup >= 0) || !(timeoutMs > 0)) {
  usage("--runs must be >= 1, --warmup >= 0, --timeout-ms > 0");
}

// Run the Salesforce CLI. On Windows `sf` is a .cmd file, which needs a shell; the command line is
// built from validated or quoted values only. Returns stdout text; stderr is dropped on purpose.
function sf(args) {
  const quote = (a) => (/^[A-Za-z0-9._@:=/-]+$/.test(a) ? a : `"${a}"`);
  const line = ["sf", ...args.map(quote)].join(" ");
  const r =
    process.platform === "win32"
      ? spawnSync(line, { shell: true, encoding: "utf8", maxBuffer: 16e6 })
      : spawnSync("sf", args, { encoding: "utf8", maxBuffer: 16e6 });
  return { status: r.status, stdout: r.stdout ?? "" };
}

function sfJson(args, what) {
  const r = sf([...args, "--json"]);
  let parsed = null;
  try {
    parsed = JSON.parse(r.stdout);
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
  const soql = `SELECT Id FROM ${opt.object} WHERE Name = '${name}' LIMIT 1`;
  const result = sfJson(
    ["data", "query", "--query", soql, "--target-org", opt.org],
    "record lookup"
  );
  if (!result.records?.length) {
    throw new Error(
      `no ${opt.object} named "${opt["record-name"]}" (seed the demo data first)`
    );
  }
  return result.records[0].Id;
}

// Anything that might contain the login URL is replaced before it is shown.
const scrub = (text) =>
  String(text)
    .replace(/https?:\/\/[^\s"')]+/g, "<url>")
    .replace(/sid=[^&\s]+/g, "sid=<redacted>");

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const percentile = (xs, p) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const summarise = (xs) => ({
  n: xs.filter((x) => Number.isFinite(x)).length,
  min: xs.length ? Math.min(...xs.filter(Number.isFinite)) : null,
  median: median(xs),
  p95: percentile(xs, 95),
  max: xs.length ? Math.max(...xs.filter(Number.isFinite)) : null
});

let playwright;
try {
  playwright = await import("playwright");
} catch {
  try {
    playwright = await import("playwright-core");
  } catch {
    usage(
      "Playwright is not installed. Run: npm i --no-save playwright && npx playwright install chromium (or use --channel chrome)"
    );
  }
}
const { chromium } = playwright;

const SELECTORS = {
  component: "c-od-generate-document",
  root: "c-od-generate-document [data-od-state]",
  finished:
    'c-od-generate-document [data-od-state="done"], c-od-generate-document [data-od-state="error"]',
  picker: "c-od-generate-document .od-template-picker",
  generate: "c-od-generate-document .od-generate button:not([disabled])"
};

// Playwright locators pierce LWC shadow DOM; document.querySelector inside page.evaluate does not.
async function readState(page) {
  const root = page.locator("c-od-generate-document [data-od-state]").first();
  if ((await root.count()) === 0) return null;
  const steps = {};
  const stepEls = root.locator("[data-step]");
  const n = await stepEls.count();
  for (let i = 0; i < n; i++) {
    const el = stepEls.nth(i);
    const raw = await el.getAttribute("data-ms");
    steps[await el.getAttribute("data-step")] = {
      ms: raw === null || raw === "" ? null : Number(raw),
      status: await el.getAttribute("data-status")
    };
  }
  const pages = await root.getAttribute("data-pages");
  return {
    state: await root.getAttribute("data-od-state"),
    renderer: await root.getAttribute("data-renderer"),
    pages: pages === null || pages === "" ? null : Number(pages),
    steps
  };
}

async function oneRun(page, recordUrl) {
  await page.goto(recordUrl, {
    waitUntil: "domcontentloaded",
    timeout: timeoutMs
  });
  const component = page.locator(SELECTORS.component).first();
  try {
    await component.waitFor({
      state: "visible",
      timeout: opt["action-label"] ? 15000 : timeoutMs
    });
  } catch (error) {
    if (!opt["action-label"]) throw error;
    await page
      .getByRole("button", { name: opt["action-label"] })
      .first()
      .click();
    await component.waitFor({ state: "visible", timeout: timeoutMs });
  }
  if (opt.template) {
    const picker = page.locator(SELECTORS.picker).first();
    await picker.waitFor({ state: "visible", timeout: timeoutMs });
    await picker.locator('[role="combobox"]').first().click();
    await page
      .locator('[role="option"]', { hasText: opt.template })
      .first()
      .click();
  }
  const generate = page.locator(SELECTORS.generate).first();
  await generate.waitFor({ state: "visible", timeout: timeoutMs });

  const started = Date.now();
  await generate.click();
  await page
    .locator(SELECTORS.finished)
    .first()
    .waitFor({ state: "attached", timeout: timeoutMs });
  const clickToDoneMs = Date.now() - started;

  const state = await readState(page);
  if (!state) throw new Error("component state not found after generation");
  return { clickToDoneMs, ...state };
}

let browser;
try {
  const recordId = resolveRecordId();
  const loginResult = sfJson(
    ["org", "open", "--url-only", "--target-org", opt.org],
    "org login"
  );
  const loginUrl = loginResult.url;
  if (!loginUrl) throw new Error("org login returned no URL");

  browser = await chromium.launch({ headless: true, channel: opt.channel });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);

  try {
    await page.goto(loginUrl, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
    await page.waitForURL(/\/lightning\//, { timeout: timeoutMs });
  } catch (error) {
    throw new Error(`login failed: ${scrub(error.message).split("\n")[0]}`);
  }
  const origin = new URL(page.url()).origin;
  if (opt.app) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(opt.app))
      throw new Error("--app must be an API name");
    await page.goto(`${origin}/lightning/app/c__${opt.app}`, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
    await page.waitForTimeout(4000);
  }
  const recordUrl = `${origin}/lightning/r/${opt.object}/${recordId}/view`;

  const measured = [];
  const total = warmup + runs;
  for (let i = 0; i < total; i++) {
    const isWarmup = i < warmup;
    let result;
    try {
      result = await oneRun(page, recordUrl);
    } catch (error) {
      result = { state: "error", error: scrub(error.message).split("\n")[0] };
    }
    process.stderr.write(
      `${isWarmup ? "warmup" : "run"} ${isWarmup ? i + 1 : i - warmup + 1}/${isWarmup ? warmup : runs}: ${result.state}${result.clickToDoneMs ? ` ${result.clickToDoneMs} ms` : ""}\n`
    );
    if (!isWarmup) measured.push(result);
  }

  const ok = measured.filter((r) => r.state === "done");
  const stepNames = [...new Set(ok.flatMap((r) => Object.keys(r.steps ?? {})))];
  const steps = Object.fromEntries(
    stepNames.map((s) => [s, summarise(ok.map((r) => r.steps[s]?.ms))])
  );
  const output = {
    benchmark: "browser",
    date: new Date().toISOString(),
    browser: `${browser.browserType().name()} ${browser.version()}`,
    object: opt.object,
    recordName: opt["record-name"] ?? null,
    template: opt.template ?? null,
    warmupRuns: warmup,
    runs: measured.length,
    succeeded: ok.length,
    renderer: [...new Set(ok.map((r) => r.renderer))],
    pages: [...new Set(ok.map((r) => r.pages))],
    summary: {
      clickToDoneMs: summarise(ok.map((r) => r.clickToDoneMs)),
      steps
    },
    samples: measured
  };
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = ok.length === measured.length ? 0 : 1;
} catch (error) {
  console.error(`bench-browser: ${scrub(error.message).split("\n")[0]}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
