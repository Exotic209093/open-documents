#!/usr/bin/env node
// Template Studio preview benchmark: one keystroke in the code (or CSS) editor to the preview redrawn.
// Drives the Studio in headless Chromium with Playwright and prints JSON to stdout.
//
//   node scripts/bench/bench-studio.mjs --org <alias> --template "Opportunity Quote" \
//        --record-name "[OD Demo] Quote 150 lines" [--tab code|css] [--runs 7] [--warmup 1]
//
// Needs the `playwright` package (`npm i --no-save playwright`; then `npx playwright install chromium`,
// or pass --channel chrome to use an installed Chrome) and the Salesforce CLI logged in to the org.
//
// Options
//   --org <alias>          Salesforce CLI alias or username (required)
//   --template <name>      Name of the Document_Template__c to open, default "Opportunity Quote"
//   --record-name <name>   exact name of the preview record to pick (required)
//   --tab <code|css>       editor to type in, default code
//   --runs <n>             measured keystrokes, default 7
//   --warmup <n>           keystrokes discarded first, default 1
//   --timeout-ms <n>       limit for each wait, default 120000
//   --channel <name>       Playwright browser channel, for example "chrome" or "msedge"
//
// What it does: opens the Studio on the template (Studio open to first preview is timed once), picks
// the preview record, opens the editor tab, then for each run puts the caret at the end, types one
// space and watches data-status on .od-preview-panel. Afterwards it deletes the spaces it typed and
// waits for the autosave, so the draft text is as it was. If the template had no draft, the first
// keystroke starts one (as it does for a user); the draft is left in place, with the original text.
//
// Security: the login URL from `sf org open --url-only --json` contains a session token. It is read
// in memory, passed to the browser and never printed, logged or saved. Error messages are scrubbed.
//
// Selector contract (docs/contracts.md, "Timing markup (benchmark contract)"):
//   .od-preview-panel[data-status]   "idle" | "merging" (Apex previewDraft call in flight) |
//                                    "rendering" (engine drawing the pages) | "ready" | "error"
//   .od-timings [data-timing]        "query" | "merge" | "render" | "roundtrip"; the shown time is
//                                    the <strong> text ("85 ms" or "1.2 s")
//   .od-preview-panel[data-pages-drawn]  pages shown; at "ready" the first 2, the rest follow when idle
//   .od-pages img.od-page            one per page drawn
//   .od-studio[data-save-state]      "idle" | "dirty" | "saving" | "saved" | "error" | "conflict"
// Measured per keystroke, in the page with performance.now():
//   keystrokeToReadyMs   key typed to data-status "ready"
//   waitBeforeCallMs     key typed to "merging" (the Studio's debounce); to "rendering" when the
//                        preview is redrawn from the last merge without Apex (CSS edits)
//   serverRoundTripMs    "merging" to "rendering" (the Apex round trip); 0 without Apex
//   drawMs               "rendering" to "ready" (engine load if needed, layout and the first PNG pages)
//   pagesAtReady         data-pages-drawn at "ready"; pagesDrawn is the count once the timings are read
//   apexCalled           whether the keystroke called previewDraft ("merging" was shown)

import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { parseShownMs, sampleFromMarks, summarise } from "./studio-timing.mjs";

const { values: opt } = parseArgs({
  options: {
    org: { type: "string" },
    template: { type: "string", default: "Opportunity Quote" },
    "record-name": { type: "string" },
    tab: { type: "string", default: "code" },
    runs: { type: "string", default: "7" },
    warmup: { type: "string", default: "1" },
    "timeout-ms": { type: "string", default: "120000" },
    channel: { type: "string" }
  }
});

function usage(message) {
  console.error(message);
  console.error(
    'Usage: node scripts/bench/bench-studio.mjs --org <alias> --template "Opportunity Quote" --record-name "[OD Demo] Quote 150 lines" [--tab code|css] [--runs 7]'
  );
  process.exit(2);
}

const SAFE_ALIAS = /^[A-Za-z0-9._@-]+$/;
const UNSAFE_NAME = /["%^\r\n]/;
if (!opt.org || !SAFE_ALIAS.test(opt.org)) usage("--org <alias> is required");
if (!opt["record-name"]) usage("--record-name is required");
if (UNSAFE_NAME.test(opt["record-name"]) || UNSAFE_NAME.test(opt.template)) {
  usage('--record-name and --template may not contain ", %, ^ or line breaks');
}
if (opt.tab !== "code" && opt.tab !== "css") usage("--tab must be code or css");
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

function resolveTemplateId() {
  const name = opt.template.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const soql = `SELECT Id FROM Document_Template__c WHERE Name = '${name}' LIMIT 1`;
  const result = sfJson(
    ["data", "query", "--query", soql, "--target-org", opt.org],
    "template lookup"
  );
  if (!result.records?.length) {
    throw new Error(
      `no template named "${opt.template}" (install the samples first)`
    );
  }
  return result.records[0].Id;
}

// Anything that might contain the login URL is replaced before it is shown.
const scrub = (text) =>
  String(text)
    .replace(/https?:\/\/[^\s"')]+/g, "<url>")
    .replace(/sid=[^&\s]+/g, "sid=<redacted>");

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
  studio: "c-od-template-studio .od-studio",
  panel: "c-od-studio-preview .od-preview-panel",
  ready: 'c-od-studio-preview .od-preview-panel[data-status="ready"]',
  search: "c-od-studio-preview .od-record-search input",
  picker: "c-od-studio-preview .od-record-picker",
  pages: "c-od-studio-preview .od-pages img.od-page",
  pageSummary: "c-od-studio-preview .od-page-summary",
  timing: (key) =>
    `c-od-studio-preview .od-timings [data-timing="${key}"] strong`,
  editor:
    opt.tab === "css"
      ? "c-od-studio-code-editor.od-css-editor textarea.od-code"
      : "c-od-studio-code-editor:not(.od-css-editor) textarea.od-code"
};

async function waitForReady(page) {
  await page.locator(SELECTORS.ready).first().waitFor({ state: "attached" });
}

/** Picks the preview record by exact name: search, then choose it in the combobox. */
async function pickRecord(page) {
  const name = opt["record-name"];
  await page.locator(SELECTORS.search).first().fill(name);
  const picker = page.locator(SELECTORS.picker).first();
  const combobox = picker.locator('[role="combobox"]').first();
  const option = picker
    .locator('[role="option"]:visible')
    .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(name)}\\s*$`) })
    .first();
  for (let attempt = 1; ; attempt++) {
    try {
      // The search is debounced; give it time to replace the options.
      await page.waitForTimeout(1000);
      await combobox.click({ timeout: 10000 });
      await option.click({ timeout: 5000 });
      await page.waitForFunction(
        ([el, text]) => `${el.value ?? ""} ${el.textContent}`.includes(text),
        [await combobox.elementHandle(), name],
        { timeout: 5000 }
      );
      break;
    } catch (error) {
      if (attempt >= 5) throw new Error(`could not pick record "${name}"`);
      await page.keyboard.press("Escape").catch(() => {});
    }
  }
  await page.waitForTimeout(300);
  await waitForReady(page);
}

/** Waits until the Studio has no unsaved change, so a run does not overlap the last autosave. */
async function waitForSaved(page) {
  await page
    .locator(
      `${SELECTORS.studio}:not([data-save-state="dirty"]):not([data-save-state="saving"])`
    )
    .first()
    .waitFor({ state: "attached" });
}

async function oneKeystroke(page, area) {
  await area.click();
  await page.keyboard.press("Control+End");
  // Watch data-status from just before the keystroke; the marks stay in the page.
  await page
    .locator(SELECTORS.panel)
    .first()
    .evaluate((el) => {
      const marks = {
        t0: null,
        merging: null,
        rendering: null,
        ready: null,
        error: null,
        pagesAtReady: null
      };
      window.__odStudioBench = marks;
      const observer = new MutationObserver(() => {
        const s = el.dataset.status;
        const t = performance.now();
        if (s === "merging" && marks.merging === null) marks.merging = t;
        // A CSS edit redraws from the last merge: "rendering" with no "merging" before it.
        if (
          s === "rendering" &&
          marks.t0 !== null &&
          marks.rendering === null
        ) {
          marks.rendering = t;
        }
        if (s === "ready" && marks.rendering !== null && marks.ready === null) {
          marks.ready = t;
          marks.pagesAtReady = Number(el.dataset.pagesDrawn) || null;
          observer.disconnect();
        }
        if (
          s === "error" &&
          (marks.merging !== null || marks.rendering !== null)
        ) {
          marks.error = t;
          observer.disconnect();
        }
      });
      observer.observe(el, {
        attributes: true,
        attributeFilter: ["data-status"]
      });
      document.addEventListener(
        "keydown",
        () => {
          if (marks.t0 === null) marks.t0 = performance.now();
        },
        { capture: true, once: true }
      );
    });
  await page.keyboard.type(" ");
  await page.waitForFunction(
    () =>
      window.__odStudioBench.ready !== null ||
      window.__odStudioBench.error !== null,
    null,
    { timeout: timeoutMs, polling: 10 }
  );
  const marks = await page.evaluate(() => window.__odStudioBench);
  if (marks.error !== null) throw new Error("the preview showed an error");
  const shown = {};
  for (const [key, field] of [
    ["query", "queryMs"],
    ["merge", "mergeMs"],
    ["render", "renderMs"],
    ["roundtrip", "roundTripMs"]
  ]) {
    const el = page.locator(SELECTORS.timing(key)).first();
    shown[field] = (await el.count())
      ? parseShownMs(await el.textContent())
      : null;
  }
  return {
    ...sampleFromMarks(marks),
    pagesAtReady: marks.pagesAtReady,
    pagesDrawn: await page.locator(SELECTORS.pages).count(),
    shown
  };
}

let browser;
let page;
let area;
let original = null;
let typed = 0;
let restored = null;
try {
  const templateId = resolveTemplateId();
  const loginResult = sfJson(
    ["org", "open", "--url-only", "--target-org", opt.org],
    "org login"
  );
  const loginUrl = loginResult.url;
  if (!loginUrl) throw new Error("org login returned no URL");

  browser = await chromium.launch({ headless: true, channel: opt.channel });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 }
  });
  page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);

  try {
    await page.goto(loginUrl, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/lightning\//);
  } catch (error) {
    throw new Error(`login failed: ${scrub(error.message).split("\n")[0]}`);
  }
  const origin = new URL(page.url()).origin;

  const openStarted = Date.now();
  await page.goto(
    `${origin}/lightning/n/OD_Template_Studio?c__templateId=${templateId}`,
    {
      waitUntil: "domcontentloaded"
    }
  );
  await waitForReady(page);
  const studioOpenToFirstPreviewMs = Date.now() - openStarted;
  process.stderr.write(
    `studio open to first preview: ${studioOpenToFirstPreviewMs} ms\n`
  );

  await pickRecord(page);

  await page
    .getByRole(
      "tab",
      opt.tab === "css" ? { name: "CSS", exact: true } : { name: /^Code/ }
    )
    .first()
    .click();
  area = page.locator(SELECTORS.editor).first();
  await area.waitFor({ state: "visible" });
  if ((await area.getAttribute("readonly")) !== null) {
    throw new Error("the editor is read-only for this user or template");
  }
  original = await area.inputValue();
  // Switching tabs can start a preview; let it finish.
  await page.waitForTimeout(1000);
  await waitForReady(page);

  const measured = [];
  for (let i = 0; i < warmup + runs; i++) {
    const isWarmup = i < warmup;
    let result;
    try {
      typed++;
      result = await oneKeystroke(page, area);
    } catch (error) {
      result = { error: scrub(error.message).split("\n")[0] };
    }
    process.stderr.write(
      `${isWarmup ? "warmup" : "run"} ${isWarmup ? i + 1 : i - warmup + 1}/${isWarmup ? warmup : runs}: ${result.error ?? `${result.keystrokeToReadyMs} ms (wait ${result.waitBeforeCallMs}, Apex ${result.serverRoundTripMs}, draw ${result.drawMs}, ${result.pagesAtReady} then ${result.pagesDrawn} pages)`}\n`
    );
    if (!isWarmup) measured.push(result);
    await waitForSaved(page);
    await waitForReady(page);
    await page.waitForTimeout(300);
  }

  const ok = measured.filter((r) => !r.error);
  const col = (f) => ok.map(f);
  const output = {
    benchmark: "studio-preview",
    date: new Date().toISOString(),
    browser: `${browser.browserType().name()} ${browser.version()}`,
    template: opt.template,
    recordName: opt["record-name"],
    tab: opt.tab,
    warmupRuns: warmup,
    runs: measured.length,
    succeeded: ok.length,
    pagesAtReady: [...new Set(col((r) => r.pagesAtReady))],
    pagesDrawn: [...new Set(col((r) => r.pagesDrawn))],
    pageSummary:
      (
        await page.locator(SELECTORS.pageSummary).first().textContent()
      )?.trim() ?? null,
    studioOpenToFirstPreviewMs,
    summary: {
      keystrokeToReadyMs: summarise(col((r) => r.keystrokeToReadyMs)),
      waitBeforeCallMs: summarise(col((r) => r.waitBeforeCallMs)),
      serverRoundTripMs: summarise(col((r) => r.serverRoundTripMs)),
      drawMs: summarise(col((r) => r.drawMs)),
      apexCalls: ok.filter((r) => r.apexCalled).length,
      shown: Object.fromEntries(
        ["queryMs", "mergeMs", "renderMs", "roundTripMs"].map((k) => [
          k,
          summarise(col((r) => r.shown[k]))
        ])
      )
    },
    samples: measured
  };
  const k = output.summary.keystrokeToReadyMs;
  process.stderr.write(
    `keystroke to preview: median ${k.median} ms, p95 ${k.p95} ms\n`
  );
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = ok.length === measured.length ? 0 : 1;
} catch (error) {
  console.error(`bench-studio: ${scrub(error.message).split("\n")[0]}`);
  process.exitCode = 1;
} finally {
  // Remove the typed spaces and let the autosave run, so the draft text is as it was.
  if (page && area && typed > 0 && original !== null) {
    try {
      await area.click();
      await page.keyboard.press("Control+End");
      for (let i = 0; i < typed; i++) await page.keyboard.press("Backspace");
      if ((await area.inputValue()) !== original) await area.fill(original);
      await page.waitForTimeout(500);
      await waitForSaved(page);
      restored = (await area.inputValue()) === original;
    } catch {
      restored = false;
    }
    process.stderr.write(
      restored
        ? `removed the ${typed} typed characters; draft saved\n`
        : "could not confirm the typed characters were removed: check the draft in the Studio\n"
    );
    if (!restored) process.exitCode = 1;
  }
  await browser?.close();
}
