#!/usr/bin/env node
// Metric 7 of docs/benchmarks.md: proves with a network capture that no record data leaves the org
// on the default paths. Prints JSON to stdout and exits 1 if the check fails.
//
//   node scripts/bench/bench-network.mjs --org <alias> [--record-name "[OD Demo] Quote 25 lines"] \
//        [--object Opportunity] [--template "Opportunity Quote"] [--path both|browser|native]
//
// In-browser path: logs in to headless Chromium, opens the record page and generates the document
// with odGenerateDocument, while recording every request the browser context makes
// (Playwright context.on("request"), plus WebSockets). Each request gets a phase:
//   page      loading the record page and the component, up to the click on Generate
//   generate  from the click on Generate until the document is saved, plus --settle-ms
// (Requests made while logging in are not recorded: they carry the session token.)
// For every request the script records the host, the bytes sent (request headers and body) and
// received, and whether the URL or body contains record data: the record Id, its Name and, for an
// Opportunity, its line item names and descriptions. Hosts are classified by
// scripts/bench/network-hosts.mjs as "org", "salesforce" (shared Salesforce hosts) or "other".
// Pass: no request to an "other" host, and no record data sent to any host but the org's own.
//
// Native path: runs scripts/bench/bench-network-native.apex, which calls
// ODGenerateController.generateNative (what the Generate button calls for the native renderer) and
// reads Limits.getCallouts(). The script also reads the platform's own count from the debug log
// ("Number of callouts: N out of 100" under CUMULATIVE_LIMIT_USAGE, every namespace).
// Pass: the document is saved and both counts are 0.
//
// Needs the `playwright` package for the browser path (`npm i --no-save playwright`; then
// `npx playwright install chromium`, or --channel chrome) and the Salesforce CLI logged in.
//
// Options
//   --org <alias>          Salesforce CLI alias or username (required)
//   --record-name <name>   exact Name of the record, default "[OD Demo] Quote 25 lines"
//   --object <apiName>     object of the record, default Opportunity
//   --template <label>     template to pick (browser) and to generate (native), default
//                          "Opportunity Quote"
//   --path <which>         both (default), browser or native
//   --settle-ms <n>        how long to keep capturing after the document is saved, default 5000
//   --timeout-ms <n>       limit for page loads and the generation, default 120000
//   --channel <name>       Playwright browser channel, for example "chrome"
//   --action-label <text>  if the component is not on the record page, click this button first
//
// Security: the login URL from `sf org open --url-only --json` contains a session token. It is read
// in memory, passed to the browser and never printed. The output names no org: hosts are printed
// as patterns (<org>.my.salesforce.com) and no URL, Id or record value is printed.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  calloutsFromLog,
  classifyHost,
  containsMarker,
  orgLabelOf,
  summariseCapture
} from "./network-hosts.mjs";

const { values: opt } = parseArgs({
  options: {
    org: { type: "string" },
    "record-name": { type: "string", default: "[OD Demo] Quote 25 lines" },
    object: { type: "string", default: "Opportunity" },
    template: { type: "string", default: "Opportunity Quote" },
    path: { type: "string", default: "both" },
    "settle-ms": { type: "string", default: "5000" },
    "timeout-ms": { type: "string", default: "120000" },
    channel: { type: "string" },
    "action-label": { type: "string" }
  }
});

function usage(message) {
  console.error(message);
  console.error(
    'Usage: node scripts/bench/bench-network.mjs --org <alias> [--record-name "[OD Demo] Quote 25 lines"] [--path both|browser|native]'
  );
  process.exit(2);
}

if (!opt.org || !/^[A-Za-z0-9._@-]+$/.test(opt.org)) {
  usage("--org <alias> is required");
}
if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(opt.object)) {
  usage("--object must be an API name");
}
for (const key of ["record-name", "template"]) {
  if (/["%^\r\n]/.test(opt[key])) {
    usage(`--${key} may not contain ", %, ^ or line breaks`);
  }
}
if (!["both", "browser", "native"].includes(opt.path)) {
  usage("--path must be both, browser or native");
}
const settleMs = Number(opt["settle-ms"]);
const timeoutMs = Number(opt["timeout-ms"]);
if (!(settleMs >= 0) || !(timeoutMs > 0)) {
  usage("--settle-ms must be >= 0 and --timeout-ms > 0");
}

// ------------------------------------------------------------------ Salesforce CLI

// On Windows `sf` is a .cmd file, which needs a shell; the command line is built from validated or
// quoted values only. Returns stdout text; stderr is dropped on purpose.
function sf(args) {
  const quote = (a) => (/^[A-Za-z0-9._@:=/-]+$/.test(a) ? a : `"${a}"`);
  const line = ["sf", ...args.map(quote)].join(" ");
  const r =
    process.platform === "win32"
      ? spawnSync(line, { shell: true, encoding: "utf8", maxBuffer: 64e6 })
      : spawnSync("sf", args, { encoding: "utf8", maxBuffer: 64e6 });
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

const soqlString = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const query = (soql, what) =>
  sfJson(["data", "query", "--query", soql, "--target-org", opt.org], what)
    .records ?? [];

// The record and the values that count as its data. None of them is ever printed.
function recordMarkers() {
  const rows = query(
    `SELECT Id, Name FROM ${opt.object} WHERE Name = '${soqlString(opt["record-name"])}' LIMIT 1`,
    "record lookup"
  );
  if (!rows.length) {
    throw new Error(
      `no ${opt.object} named "${opt["record-name"]}" (seed the demo data first)`
    );
  }
  const id = rows[0].Id;
  const markers = [id, id.slice(0, 15), rows[0].Name];
  if (opt.object === "Opportunity") {
    for (const li of query(
      `SELECT Name, Description FROM OpportunityLineItem WHERE OpportunityId = '${id}' LIMIT 200`,
      "line item lookup"
    )) {
      markers.push(li.Name, li.Description);
    }
  }
  return {
    id,
    markers: [...new Set(markers.filter((m) => typeof m === "string"))]
  };
}

// Anything that might contain the login URL is replaced before it is shown.
const scrub = (text) =>
  String(text)
    .replace(/(https?|wss?):\/\/[^\s"')]+/g, "<url>")
    .replace(/sid=[^&\s]+/g, "sid=<redacted>");

// ------------------------------------------------------------------ in-browser path

// Runs one UI step and names it in the error, so a timeout says where it happened.
async function step(name, fn) {
  try {
    return await fn();
  } catch (error) {
    throw new Error(`${name}: ${scrub(error.message).split("\n")[0]}`);
  }
}

async function browserPath(record) {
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
  const loginUrl = sfJson(
    ["org", "open", "--url-only", "--target-org", opt.org],
    "org login"
  ).url;
  if (!loginUrl) throw new Error("org login returned no URL");

  const browser = await playwright.chromium.launch({
    headless: true,
    channel: opt.channel
  });
  try {
    // A fresh context has an empty cache, so the engine download is part of the capture.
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
    const orgLabel = orgLabelOf(new URL(origin).hostname);
    if (!orgLabel) throw new Error("could not tell the org's My Domain label");

    // ---- capture starts after login
    let phase = "page";
    const captured = [];
    const pending = new Set();
    const entries = new WeakMap();
    let skippedSchemes = 0;
    const onRequest = (req) => {
      let url;
      try {
        url = new URL(req.url());
      } catch {
        skippedSchemes += 1;
        return;
      }
      if (!/^(https?|wss?):$/.test(url.protocol)) {
        skippedSchemes += 1; // data:, blob:, chrome-extension: never leave the machine
        return;
      }
      const body = req.postDataBuffer();
      const entry = {
        host: url.hostname,
        cls: classifyHost(url.hostname, orgLabel),
        phase,
        sentBytes: body ? body.length : 0,
        receivedBytes: 0,
        recordData:
          containsMarker(req.url(), record.markers) ||
          (body ? containsMarker(body.toString("utf8"), record.markers) : false)
      };
      captured.push(entry);
      entries.set(req, entry);
    };
    const finished = (req) => {
      const entry = entries.get(req);
      if (!entry) return;
      const p = req
        .sizes()
        .then((s) => {
          entry.sentBytes = s.requestHeadersSize + s.requestBodySize;
          entry.receivedBytes = s.responseHeadersSize + s.responseBodySize;
        })
        .catch(() => {
          // sizes are not available for some requests (cached, aborted); keep the body length
        })
        .finally(() => pending.delete(p));
      pending.add(p);
    };
    context.on("request", onRequest);
    context.on("requestfinished", finished);
    context.on("requestfailed", finished);
    page.on("websocket", (ws) => {
      let url;
      try {
        url = new URL(ws.url());
      } catch {
        return;
      }
      const entry = {
        host: url.hostname,
        cls: classifyHost(url.hostname, orgLabel),
        phase,
        sentBytes: 0,
        receivedBytes: 0,
        recordData: containsMarker(ws.url(), record.markers)
      };
      captured.push(entry);
      ws.on("framesent", (f) => {
        const payload =
          typeof f.payload === "string"
            ? f.payload
            : f.payload.toString("utf8");
        entry.sentBytes += Buffer.byteLength(payload);
        if (containsMarker(payload, record.markers)) entry.recordData = true;
      });
      ws.on("framereceived", (f) => {
        entry.receivedBytes += Buffer.byteLength(f.payload);
      });
    });

    await page.goto(`${origin}/lightning/r/${opt.object}/${record.id}/view`, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
    const component = page.locator("c-od-generate-document").first();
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
    const picker = page
      .locator("c-od-generate-document .od-template-picker")
      .first();
    await picker.waitFor({ state: "visible", timeout: timeoutMs });
    // Scoped to the picker: other comboboxes on a Lightning page have hidden options too. While
    // the page is still loading, the list can fail to open or re-render under the click, so open,
    // pick and check the picked value, a few times if needed.
    const combobox = picker.locator('[role="combobox"]').first();
    const option = picker
      .locator('[role="option"]:visible', { hasText: opt.template })
      .first();
    await step("pick the template", async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          await combobox.click({ timeout: 10000 });
          await option.click({ timeout: 5000 });
          await page.waitForFunction(
            ([el, text]) =>
              `${el.value ?? ""} ${el.textContent}`.includes(text),
            [await combobox.elementHandle(), opt.template],
            { timeout: 5000 }
          );
          return;
        } catch (error) {
          if (attempt >= 5) throw error;
          await page.keyboard.press("Escape").catch(() => {});
          await page.waitForTimeout(1000);
        }
      }
    });
    const generate = page
      .locator("c-od-generate-document .od-generate button:not([disabled])")
      .first();
    await step("wait for Generate", () =>
      generate.waitFor({ state: "visible", timeout: timeoutMs })
    );

    phase = "generate";
    const started = Date.now();
    await step("click Generate", () => generate.click());
    await step("wait for the document", () =>
      page
        .locator(
          'c-od-generate-document [data-od-state="done"], c-od-generate-document [data-od-state="error"]'
        )
        .first()
        .waitFor({ state: "attached", timeout: timeoutMs })
    );
    const clickToDoneMs = Date.now() - started;
    const root = page.locator("c-od-generate-document [data-od-state]").first();
    const state = {
      state: await root.getAttribute("data-od-state"),
      renderer: await root.getAttribute("data-renderer"),
      pages: Number(await root.getAttribute("data-pages")) || null
    };
    await page.waitForTimeout(settleMs);
    await Promise.all([...pending]);
    phase = "closed";
    await context.close();

    const summary = summariseCapture(captured, orgLabel);
    const generated = state.state === "done" && state.renderer === "In_Browser";
    return {
      browser: `${browser.browserType().name()} ${browser.version()}`,
      ...state,
      clickToDoneMs,
      requests: captured.length,
      skippedNonNetworkRequests: skippedSchemes,
      // The detector found the record in requests to the org: proof it would see a leak elsewhere.
      recordDataSeenOnOrgHosts: summary.hosts
        .filter((h) => h.class === "org")
        .reduce((n, h) => n + h.recordDataRequests, 0),
      ...summary,
      pass: generated && summary.pass
    };
  } finally {
    await browser.close();
  }
}

// ------------------------------------------------------------------ native path

function nativePath() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  let source = readFileSync(
    path.join(here, "bench-network-native.apex"),
    "utf8"
  );
  const apexString = (s) =>
    `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  const setLine = (name, value) => {
    const re = new RegExp(`String ${name} = '[^\\n]*';`);
    if (!re.test(source)) {
      throw new Error(`bench-network-native.apex: no ${name} line`);
    }
    source = source.replace(re, `String ${name} = ${apexString(value)};`);
  };
  setLine("RECORD_NAME", opt["record-name"]);
  setLine("TEMPLATE_NAME", opt.template);

  const scratch = mkdtempSync(path.join(tmpdir(), "od-net-"));
  try {
    const file = path.join(scratch, "native.apex");
    writeFileSync(file, source);
    const result = sfJson(
      ["apex", "run", "--file", file, "--target-org", opt.org],
      "native generation"
    );
    const logs = String(result.logs ?? "");
    const line = logs.match(/\|USER_DEBUG\|[^\n]*?OD_NET (\{[^\n]*\})/);
    if (!result.success || !line) {
      return {
        pass: false,
        error: scrub(
          result.exceptionMessage ?? result.compileProblem ?? "no OD_NET line"
        )
      };
    }
    const out = JSON.parse(line[1]);
    delete out.record;
    // The platform's own count, from the log's cumulative limit usage (null if the block is absent).
    const calloutsInLog = calloutsFromLog(logs);
    return {
      ...out,
      calloutsInLog,
      pass:
        out.status === "Succeeded" &&
        out.callouts === 0 &&
        out.calloutsInTransaction === 0 &&
        calloutsInLog === 0
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ main

try {
  const output = {
    benchmark: "network",
    date: new Date().toISOString(),
    object: opt.object,
    recordName: opt["record-name"],
    template: opt.template
  };
  if (opt.path !== "native") {
    const record = recordMarkers();
    output.recordDataMarkers = record.markers.length;
    output.inBrowser = await browserPath(record);
  }
  if (opt.path !== "browser") {
    output.native = nativePath();
  }
  output.pass = [output.inBrowser, output.native]
    .filter(Boolean)
    .every((r) => r.pass);
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = output.pass ? 0 : 1;
} catch (error) {
  console.error(`bench-network: ${scrub(error.message).split("\n")[0]}`);
  process.exitCode = 1;
}
