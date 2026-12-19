#!/usr/bin/env node
// Time to first document in a fresh org (docs/benchmarks.md, metric 1; issue #39). Installs the
// package, then does what a new admin does, in headless Chromium with Playwright: opens the Open
// Documents app, installs the sample templates from the home page, opens an Opportunity with line
// items, picks a template and clicks Generate. The stopwatch starts when the package install
// reports success and stops when the document is saved in the record's Files. Every click is
// counted. Prints JSON to stdout.
//
//   node scripts/bench/bench-first-document.mjs --org <alias> --package <04t id>
//        [--template "Opportunity Quote"] [--record-id <id>] [--permset Open_Documents_Admin]
//
// Use a new scratch org for each run and delete it afterwards.
//
// Options
//   --org <alias>         Salesforce CLI alias or username of the fresh org (required)
//   --package <04t id>    package version to install first; its install time is reported apart
//                         from the stopwatch. Leave out when the package is already installed
//   --permset <name>      permission set assigned by CLI once the install is done, inside the
//                         stopwatch; default Open_Documents_Admin
//   --record-id <id>      Opportunity to generate for (its Name must be the only one like it).
//                         Default: before the install, bench-first-document-seed.apex creates
//                         an Opportunity with three line items
//   --template <label>    template to pick, default "Opportunity Quote"
//   --samples-installed   the sample templates are in the org already: skip that click
//   --timeout-ms <n>      limit for each step, default 180000
//   --channel <name>      Playwright browser channel, for example "chrome" or "msedge"
//
// Needs the `playwright` package (`npm i --no-save playwright`; `npx playwright install chromium`,
// or pass --channel chrome) and the Salesforce CLI logged in to the org.
//
// Security: the login URL from `sf org open --url-only --json` contains a session token. It is
// read in memory, passed to the browser and never printed, logged or saved. Error messages are
// scrubbed. Nothing that names the org is printed.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({
  options: {
    org: { type: "string" },
    package: { type: "string" },
    permset: { type: "string", default: "Open_Documents_Admin" },
    "record-id": { type: "string" },
    template: { type: "string", default: "Opportunity Quote" },
    "samples-installed": { type: "boolean", default: false },
    "timeout-ms": { type: "string", default: "180000" },
    channel: { type: "string" }
  }
});
const timeoutMs = Number(opt["timeout-ms"]);
if (
  !opt.org ||
  !/^[A-Za-z0-9._@-]+$/.test(opt.org) ||
  (opt.package && !/^04t[A-Za-z0-9]{12,15}$/.test(opt.package)) ||
  !/^[A-Za-z0-9_]+$/.test(opt.permset) ||
  (opt["record-id"] && !/^006[A-Za-z0-9]{12,15}$/.test(opt["record-id"])) ||
  !(timeoutMs > 0)
) {
  console.error(
    "Usage: node scripts/bench/bench-first-document.mjs --org <alias> [--package <04t id>] [--template <label>] [--record-id <Opportunity id>]"
  );
  process.exit(2);
}

// On Windows `sf` is a .cmd file, which needs a shell; the command line is built from validated
// or quoted values only. stderr is dropped on purpose.
function sfJson(args, what) {
  const quote = (a) => (/^[A-Za-z0-9._@:=/\\-]+$/.test(a) ? a : `"${a}"`);
  const all = [...args, "--json"];
  const r =
    process.platform === "win32"
      ? spawnSync(["sf", ...all.map(quote)].join(" "), {
          shell: true,
          encoding: "utf8",
          maxBuffer: 64e6
        })
      : spawnSync("sf", all, { encoding: "utf8", maxBuffer: 64e6 });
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

/** Removes anything that could hold a session token from an error message. */
function scrub(text) {
  return String(text)
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/sid=[^&\s]+/g, "sid=<hidden>");
}

const seconds = (from) => Math.round((Date.now() - from) / 100) / 10;
const here = path.dirname(fileURLToPath(import.meta.url));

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

const COMPONENT = "c-od-generate-document";
const FINISHED = `${COMPONENT} [data-od-state="done"], ${COMPONENT} [data-od-state="error"]`;

let browser;
try {
  // Before the stopwatch: the record a real org already has.
  let record;
  if (opt["record-id"]) {
    record = sfJson(
      [
        "data",
        "query",
        "--query",
        `SELECT Id, Name FROM Opportunity WHERE Id = '${opt["record-id"]}'`,
        "--target-org",
        opt.org
      ],
      "record lookup"
    ).records?.[0];
  } else {
    const run = sfJson(
      [
        "apex",
        "run",
        "--file",
        path.relative(
          process.cwd(),
          path.join(here, "bench-first-document-seed.apex")
        ),
        "--target-org",
        opt.org
      ],
      "seeding the Opportunity"
    );
    const marker = /DEBUG\|OD_BENCH (\{.*\})/.exec(run.logs ?? "");
    if (marker) {
      const seeded = JSON.parse(marker[1]);
      record = { Id: seeded.id, Name: seeded.name };
    }
  }
  if (!record?.Id) throw new Error("no Opportunity to generate for");

  let installS = null;
  if (opt.package) {
    const installStart = Date.now();
    sfJson(
      [
        "package",
        "install",
        "--package",
        opt.package,
        "--wait",
        "30",
        "--no-prompt",
        "--target-org",
        opt.org
      ],
      "package install"
    );
    installS = seconds(installStart);
  }

  // The stopwatch starts here: the installer has reported success.
  const start = Date.now();
  const steps = {};
  const clicks = [];
  let mark = Date.now();
  const lap = (name) => {
    steps[name] = seconds(mark);
    mark = Date.now();
  };
  const click = async (locator, what) => {
    try {
      await locator.click({ timeout: timeoutMs });
    } catch (error) {
      throw new Error(`click on "${what}": ${error.message}`);
    }
    clicks.push(what);
  };

  try {
    sfJson(
      [
        "org",
        "assign",
        "permset",
        "--name",
        opt.permset,
        "--target-org",
        opt.org
      ],
      "permission set assignment"
    );
  } catch (error) {
    // The CLI reports a failure when the user has the permission set already.
    const assigned = sfJson(
      [
        "data",
        "query",
        "--query",
        `SELECT COUNT() FROM PermissionSetAssignment WHERE PermissionSet.Name = '${opt.permset}' AND Assignee.Username != null`,
        "--target-org",
        opt.org
      ],
      "permission set lookup"
    ).totalSize;
    if (!assigned) throw error;
  }
  lap("permissionSetS");

  const loginUrl = sfJson(
    ["org", "open", "--url-only", "--target-org", opt.org],
    "org login"
  ).url;
  if (!loginUrl) throw new Error("org login returned no URL");
  browser = await chromium.launch({ headless: true, channel: opt.channel });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }
  });
  const page = await context.newPage();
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
  await page.goto(`${origin}/lightning/app/c__Open_Documents`, {
    waitUntil: "domcontentloaded",
    timeout: timeoutMs
  });
  const installSamples = page
    .getByRole("button", { name: "Install sample templates" })
    .first();
  const studio = page.getByRole("button", { name: "Template Studio" }).first();
  await studio.waitFor({ state: "visible", timeout: timeoutMs });
  lap("openAppS");

  if (!opt["samples-installed"]) {
    await click(installSamples, "Install sample templates");
    // The button goes away once the templates are in the org.
    await installSamples.waitFor({ state: "hidden", timeout: timeoutMs });
    lap("installSamplesS");
  }

  // To the record, as a user goes: the Opportunities tab, the list of all Opportunities (a new
  // user's Recently Viewed list is empty), the record.
  const nav = page.locator("one-app-nav-bar");
  const tab = nav
    .getByRole("link", { name: "Opportunities", exact: true })
    .first();
  const tabShown = await tab
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  let recordOpenedBy = "clicks";
  if (tabShown) {
    await click(tab, "Opportunities tab");
    const recordLink = page
      .locator("table")
      .getByRole("link", { name: record.Name, exact: true })
      .first();
    const listPicker = page
      .getByRole("button", { name: /Select a List View/ })
      .first();
    await listPicker.waitFor({ state: "visible", timeout: timeoutMs });
    const inList = await recordLink
      .waitFor({ state: "visible", timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (!inList) {
      await click(listPicker, "List view picker");
      await click(
        page.getByRole("option", { name: "All Opportunities" }).first(),
        "All Opportunities"
      );
    }
    await click(recordLink, "The Opportunity");
  } else {
    // The app has no Opportunities tab: open the record by its address. A user gets there by
    // search or the App Launcher, which this script does not drive, so no click is counted.
    recordOpenedBy = "url";
    await page.goto(`${origin}/lightning/r/Opportunity/${record.Id}/view`, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
  }
  await page.waitForURL(
    (url) => url.pathname.includes(record.Id.slice(0, 15)),
    { timeout: timeoutMs }
  );
  const picker = page.locator(`${COMPONENT} .od-template-picker`).first();
  await picker.waitFor({ state: "visible", timeout: timeoutMs });
  lap("openRecordS");

  // While the page is still loading, the list can fail to open or re-render under the click, so
  // open, pick and check the picked value, a few times if needed (as bench-browser.mjs does).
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
  clicks.push("Template picker", opt.template);
  await click(
    page.locator(`${COMPONENT} .od-generate button:not([disabled])`).first(),
    "Generate"
  );
  await page
    .locator(FINISHED)
    .first()
    .waitFor({ state: "attached", timeout: timeoutMs });
  lap("generateS");
  const totalS = seconds(start);
  const root = page.locator(`${COMPONENT} [data-od-state]`).first();
  const state = await root.getAttribute("data-od-state");
  const renderer = await root.getAttribute("data-renderer");
  const pages = Number(await root.getAttribute("data-pages")) || null;

  // After the stopwatch: the File on the record, by query (a few tries: the link to the record
  // can show up in a query a moment after the component reports the save).
  let files = [];
  for (let attempt = 0; attempt < 10 && !files.length; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 3000));
    files =
      sfJson(
        [
          "data",
          "query",
          "--query",
          `SELECT ContentDocument.Title, ContentDocument.FileExtension, ContentDocument.ContentSize FROM ContentDocumentLink WHERE LinkedEntityId = '${record.Id}'`,
          "--target-org",
          opt.org
        ],
        "file lookup"
      ).records ?? [];
  }
  const file = files[0]?.ContentDocument;

  console.log(
    JSON.stringify(
      {
        benchmark: "first-document",
        date: new Date().toISOString(),
        packageVersionId: opt.package ?? null,
        template: opt.template,
        installS,
        totalS,
        steps,
        clicks: clicks.length,
        clickList: clicks,
        recordOpenedBy,
        state,
        renderer,
        pages,
        fileSaved: Boolean(file),
        fileExtension: file?.FileExtension ?? null,
        fileBytes: file?.ContentSize ?? null
      },
      null,
      2
    )
  );
  if (state !== "done" || !file) process.exitCode = 1;
} catch (error) {
  console.error(`bench-first-document: ${scrub(error.message).split("\n")[0]}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
