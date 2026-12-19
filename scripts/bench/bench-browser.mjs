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
//   --hover-ms <n>         hover over Generate for n ms before clicking, as a user does (the hover is
//                          a signal of intent that starts the render engine); default 0
//   --profile              also record every Apex call (Aura request) from the click to the end:
//                          class and method only, bytes sent, wait and total time
//   --idle-check-ms <n>    before the runs, open the record page in a fresh browser context (empty
//                          cache), touch nothing for n ms and count the engine bytes downloaded
//                          (static resources odDocify*, odPdfLib); the target is 0
//
// Security: the login URL from `sf org open --url-only --json` contains a session token. It is read
// in memory, passed to the browser and never printed, logged or saved. Error messages are scrubbed.
//
// Selector contract (docs/contracts.md, "Timing markup (benchmark contract)"). The odGenerateDocument
// component renders:
//   root element with [data-od-state]   "done" on success, "error" on failure; also data-renderer
//                                       ("In_Browser" | "Native") and data-pages (integer)
//   a timeline with one element per step:
//     [data-step="merge" | "engine" | "render" | "offer" | "save" | "total"]
//       data-ms      integer milliseconds, set when the step finishes
//       data-status  "pending" | "running" | "done" | "error"
//     engine, render and offer run from the click to the file in hand: waiting for the engine,
//     the render, and preparing the file (local copy, base64) until it is on screen
//     (with data-rendered-ahead="true" on the root the render ran before the click: the file
//     was rendered ahead and kept, and the render step shows what that render took)
//   the root's data-od-state is "saving" while the rendered file is already in the user's hands
//   and the Salesforce File is being saved; data-engine ("idle" | "loading" | "ready" | "failed")
//   and data-engine-ms (engineInfo().loadMs) describe the render engine.
// Two more hooks are used to drive the component (they match the current markup):
//   .od-template-picker   the lightning-combobox that chooses the template
//   .od-generate          the lightning-button that starts generation
// The measured wall time (clickToDoneMs) is taken in this script from the click on .od-generate to
// the moment [data-od-state] becomes "done" or "error". It includes the step timeline plus UI work.
// clickToReadyMs ends when the rendered file is in the user's hands ("saving" or "done").
// The page records, on the same system clock, the click event (performance.timeOrigin +
// event.timeStamp) and the moment the root's data-od-state turns "saving", "done" or "error". clickMs is
// Playwright's time to click (it waits until the button is stable and can take the click, which a
// page busy with a preview render delays); noticeMs is its time to see the change; pageMs is the
// rest, the click event to the file in hand on the page's own clock. Each sample's attributedMs is
// clickMs + noticeMs + engine + render + offer (without render when it ran before the click), and
// attributedShare that sum as a share of clickToReadyMs; the rest is time between the
// component's steps.

import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { apexActionsOf, requestTiming } from "./aura-actions.mjs";
import { attributeClickToReady, harnessTimes } from "./browser-timing.mjs";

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
    app: { type: "string" },
    "hover-ms": { type: "string", default: "0" },
    profile: { type: "boolean", default: false },
    "idle-check-ms": { type: "string" }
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
const hoverMs = Number(opt["hover-ms"]);
const idleCheckMs =
  opt["idle-check-ms"] === undefined ? null : Number(opt["idle-check-ms"]);
if (!(runs >= 1) || !(warmup >= 0) || !(timeoutMs > 0) || !(hoverMs >= 0)) {
  usage(
    "--runs must be >= 1, --warmup >= 0, --timeout-ms > 0, --hover-ms >= 0"
  );
}
if (idleCheckMs !== null && !(idleCheckMs > 0)) {
  usage("--idle-check-ms must be > 0");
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
  ready:
    'c-od-generate-document [data-od-state="saving"], c-od-generate-document [data-od-state="done"], c-od-generate-document [data-od-state="error"]',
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
  const engineMs = await root.getAttribute("data-engine-ms");
  return {
    state: await root.getAttribute("data-od-state"),
    renderer: await root.getAttribute("data-renderer"),
    renderedAhead: (await root.getAttribute("data-rendered-ahead")) === "true",
    pages: pages === null || pages === "" ? null : Number(pages),
    engine: await root.getAttribute("data-engine"),
    engineLoadMs:
      engineMs === null || engineMs === "" ? null : Number(engineMs),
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
    // Scoped to the picker: other comboboxes on a Lightning page have hidden options too. While
    // the page is still loading, the list can fail to open or re-render under the click, so open,
    // pick and check the picked value, a few times if needed (as bench-network.mjs does).
    const combobox = picker.locator('[role="combobox"]').first();
    const option = picker
      .locator('[role="option"]:visible', { hasText: opt.template })
      .first();
    for (let attempt = 1; ; attempt++) {
      try {
        await combobox.click({ timeout: 10000 });
        await option.click({ timeout: 5000 });
        await page.waitForFunction(
          ([el, text]) => `${el.value ?? ""} ${el.textContent}`.includes(text),
          [await combobox.elementHandle(), opt.template],
          { timeout: 5000 }
        );
        break;
      } catch (error) {
        if (attempt >= 5) throw error;
        await page.keyboard.press("Escape").catch(() => {});
        await page.waitForTimeout(1000);
      }
    }
  }
  const generate = page.locator(SELECTORS.generate).first();
  await generate.waitFor({ state: "visible", timeout: timeoutMs });
  if (hoverMs > 0) {
    await generate.hover();
    await page.waitForTimeout(hoverMs);
  }

  const requests = [];
  let started = 0;
  const onFinished = async (req) => {
    if (!started || req.method() !== "POST" || !/\/aura\b/.test(req.url())) {
      return;
    }
    const apex = apexActionsOf(req.postData());
    if (!apex.length) return;
    const entry = {
      apex,
      startMs: null,
      sentBytes: req.postDataBuffer()?.length ?? 0,
      ...requestTiming(req.timing())
    };
    const t = req.timing();
    if (Number.isFinite(t.startTime)) {
      entry.startMs = Math.round(t.startTime - started);
    }
    requests.push(entry);
  };
  if (opt.profile) page.on("requestfinished", onFinished);

  // The page's own times for the click and for the file in hand, so the wall time can be split
  // into Playwright's part and the component's steps. Runs in the page, outside Lightning's
  // sandbox; the locator reaches the root inside the component's shadow tree.
  await page
    .locator(SELECTORS.root)
    .first()
    .evaluate((root) => {
      const marks = { clickAt: null, readyAt: null };
      window.__odBenchMarks = marks;
      window.addEventListener(
        "click",
        (event) => {
          marks.clickAt = performance.timeOrigin + event.timeStamp;
        },
        { capture: true, once: true }
      );
      const observer = new MutationObserver(() => {
        const state = root.getAttribute("data-od-state");
        if (["saving", "done", "error"].includes(state)) {
          marks.readyAt = performance.timeOrigin + performance.now();
          observer.disconnect();
        }
      });
      observer.observe(root, {
        attributes: true,
        attributeFilter: ["data-od-state"]
      });
    });
  started = Date.now();
  await generate.click();
  await page
    .locator(SELECTORS.ready)
    .first()
    .waitFor({ state: "attached", timeout: timeoutMs });
  const clickToReadyMs = Date.now() - started;
  const harness = harnessTimes(
    started,
    clickToReadyMs,
    await page.evaluate(() => window.__odBenchMarks)
  );
  await page
    .locator(SELECTORS.finished)
    .first()
    .waitFor({ state: "attached", timeout: timeoutMs });
  const clickToDoneMs = Date.now() - started;

  const state = await readState(page);
  if (opt.profile) {
    // Let the last response events arrive before the listener goes.
    await page.waitForTimeout(500);
    page.off("requestfinished", onFinished);
  }
  if (!state) throw new Error("component state not found after generation");
  return {
    clickToReadyMs,
    clickToDoneMs,
    ...harness,
    ...attributeClickToReady(
      state.steps,
      clickToReadyMs,
      harness,
      state.renderedAhead
    ),
    ...state,
    ...(opt.profile ? { requests } : {})
  };
}

// Engine and font static resources: /resource/<timestamp>/[ns__]odDocify…/… and odPdfLib.
const ENGINE_RESOURCE =
  /\/resource\/(\d+\/)?([A-Za-z0-9]+__)?od(Docify|PdfLib)/;

/** Opens the record page in a fresh context, touches nothing and sums the engine bytes. */
async function idleCheck(storageState, recordUrl) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState
  });
  try {
    const page = await context.newPage();
    const engine = [];
    const pending = [];
    page.on("requestfinished", (req) => {
      if (!ENGINE_RESOURCE.test(new URL(req.url()).pathname)) return;
      pending.push(
        req
          .sizes()
          .then((s) => engine.push(s.responseBodySize))
          .catch(() => engine.push(0))
      );
    });
    await page.goto(recordUrl, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
    await page
      .locator(SELECTORS.component)
      .first()
      .waitFor({ state: "attached", timeout: timeoutMs });
    await page.waitForTimeout(idleCheckMs);
    await Promise.all(pending);
    return {
      idleMs: idleCheckMs,
      engineRequests: engine.length,
      engineBytes: engine.reduce((a, b) => a + b, 0)
    };
  } finally {
    await context.close();
  }
}

/** Per Apex method: how many calls, and median bytes sent, wait and total time. */
function profileSummary(samples) {
  const by = new Map();
  for (const r of samples) {
    for (const q of r.requests ?? []) {
      const key = q.apex.join("+");
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(q);
    }
  }
  return Object.fromEntries(
    [...by].map(([key, qs]) => [
      key,
      {
        calls: qs.length,
        sentBytes: median(qs.map((q) => q.sentBytes)),
        startMs: median(qs.map((q) => q.startMs)),
        waitMs: summarise(qs.map((q) => q.waitMs)),
        totalMs: summarise(qs.map((q) => q.totalMs))
      }
    ])
  );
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

  let idle = null;
  if (idleCheckMs !== null) {
    // The session cookies only, held in memory: nothing is written to disk.
    idle = await idleCheck(await context.storageState(), recordUrl);
    process.stderr.write(
      `idle check: ${idle.engineRequests} engine requests, ${idle.engineBytes} bytes\n`
    );
  }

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
    hoverMs,
    renderer: [...new Set(ok.map((r) => r.renderer))],
    renderedAhead: ok.filter((r) => r.renderedAhead).length,
    pages: [...new Set(ok.map((r) => r.pages))],
    idleCheck: idle,
    summary: {
      clickToReadyMs: summarise(ok.map((r) => r.clickToReadyMs)),
      clickToDoneMs: summarise(ok.map((r) => r.clickToDoneMs)),
      engineLoadMs: summarise(ok.map((r) => r.engineLoadMs)),
      clickMs: summarise(ok.map((r) => r.clickMs)),
      noticeMs: summarise(ok.map((r) => r.noticeMs)),
      pageMs: summarise(ok.map((r) => r.pageMs)),
      attributedMs: summarise(ok.map((r) => r.attributedMs)),
      attributedShare: summarise(ok.map((r) => r.attributedShare)),
      steps,
      ...(opt.profile ? { apex: profileSummary(ok) } : {})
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
