#!/usr/bin/env node
// Max document size benchmark (docs/benchmarks.md, metric 5) for the in-browser renderer.
// Builds PDFs of about 5, 10, 20, 40 and 60 MB from line items and large pictures, generates each
// with the odGenerateDocument component in headless Chromium, and checks the saved File. Prints
// JSON to stdout and progress to stderr.
//
//   node scripts/bench/bench-large-pdf.mjs --org <alias> [--sizes 5,10,20,40,60] [--runs 1] [--warmup 0]
//        [--record-name "[OD Demo] Quote 1000 lines"] [--keep-files] [--channel chrome]
//
// Needs `playwright` (`npm i --no-save playwright`, then `npx playwright install chromium`) and the
// Salesforce CLI logged in to the org. `pdf-lib` (`npm i --no-save pdf-lib`) is optional: with it the
// downloaded File is parsed and its page count checked, without it only the PDF header and trailer.
//
// Setup the script does itself (idempotent, safe to rerun):
//   - pictures: ContentVersions titled "OD Bench picture NN", each a 1324 x 1324 JPEG of random
//     pixels made in the browser (about 0.5 MB). The engine embeds pictures as decoded RGB with
//     Flate, and random pixels do not compress, so each picture adds 1324 * 1324 * 3 = 5,258,928
//     bytes (5 MiB) to the PDF.
//   - templates: "OD Bench PDF NN pictures" on Opportunity: NN pictures, one per page, then a table
//     of every line item of the record. A target of T MB uses T / 5 pictures.
//
// Each run starts a new browser, so the peak memory figures belong to that run alone. A run:
//   1. logs in (`sf org open --url-only --json`; the URL is read in memory and never printed),
//      opens the Open Documents app and the record page, and picks the template;
//   2. clicks Generate and waits for [data-od-state] "done" or "error" (clickToDoneMs);
//   3. reads data-bytes, data-save-path, data-pages, data-content-version and the step timings
//      (docs/contracts.md, "Timing markup (benchmark contract)");
//   4. reads the peak working set of every browser process from the operating system (Windows:
//      Win32_Process.PeakWorkingSetSize; Linux: VmHWM). That is the figure Chrome's task manager
//      calls memory, at its highest point during the run;
//   5. downloads the saved File the way a user does (/sfc/servlet.shepherd/version/download/<id>),
//      checks its size and that it parses as a PDF with the same page count ("opens from Files");
//   6. reads Document_Generation__c.Status__c for the run;
//   7. deletes the File and empties it from the recycle bin, unless --keep-files. A scratch
//      Developer org has 50 MB of file storage, so the larger PDFs do not fit side by side.
//
// The size of the Lightning response that carries ODGenerateController.prepare (the merged HTML)
// is recorded as prepareResponseBytes, for the 4 MB response check in the method.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({
  options: {
    org: { type: "string" },
    sizes: { type: "string", default: "5,10,20,40,60" },
    runs: { type: "string", default: "1" },
    warmup: { type: "string", default: "0" },
    "record-name": { type: "string", default: "[OD Demo] Quote 1000 lines" },
    app: { type: "string", default: "Open_Documents" },
    "timeout-ms": { type: "string", default: "600000" },
    "keep-files": { type: "boolean", default: false },
    channel: { type: "string" },
    "screenshot-dir": { type: "string" }
  }
});

function usage(message) {
  console.error(message);
  console.error(
    "Usage: node scripts/bench/bench-large-pdf.mjs --org <alias> [--sizes 5,10,20,40,60] [--runs 1]"
  );
  process.exit(2);
}

const SAFE_ALIAS = /^[A-Za-z0-9._@-]+$/;
if (!opt.org || !SAFE_ALIAS.test(opt.org)) usage("--org <alias> is required");
if (/["%^\r\n'\\]/.test(opt["record-name"])) {
  usage("--record-name may not contain quotes, %, ^, \\ or line breaks");
}
if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(opt.app))
  usage("--app must be an API name");
const sizes = opt.sizes.split(",").map((s) => Number(s.trim()));
if (!sizes.length || sizes.some((s) => !(s >= 5) || s % 5 !== 0)) {
  usage("--sizes must be multiples of 5 MB, for example 5,10,20,40,60");
}
const runs = Number(opt.runs);
const warmup = Number(opt.warmup);
const timeoutMs = Number(opt["timeout-ms"]);
if (!(runs >= 1) || !(warmup >= 0) || !(timeoutMs > 0)) {
  usage("--runs must be >= 1, --warmup >= 0, --timeout-ms > 0");
}

// Page loads and clicks; --timeout-ms applies to the generation itself and the download.
const UI_TIMEOUT_MS = 90000;

const PICTURE_SIDE = 1324; // 1324 * 1324 * 3 bytes of RGB = 5 MiB per picture in the PDF
const MB_PER_PICTURE = 5;
const PICTURE_TITLE = (n) => `OD Bench picture ${String(n).padStart(2, "0")}`;
const TEMPLATE_NAME = (k) =>
  `OD Bench PDF ${String(k).padStart(2, "0")} pictures`;

// ---------- Salesforce CLI ----------

// On Windows `sf` is a .cmd file, which needs a shell; the command line is built from validated or
// quoted values only. Returns stdout; stderr is dropped on purpose (it can echo URLs).
function sf(args) {
  const quote = (a) => (/^[A-Za-z0-9._@:=/\\-]+$/.test(a) ? a : `"${a}"`);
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
    const detail = parsed && parsed.message ? `: ${scrub(parsed.message)}` : "";
    throw new Error(`${what} failed (sf exit ${r.status})${detail}`);
  }
  return parsed.result;
}

const query = (soql, what) =>
  sfJson(["data", "query", "--query", soql, "--target-org", opt.org], what)
    .records;

let workDir;
function apex(code, what) {
  const file = join(workDir, `run-${Date.now()}.apex`);
  writeFileSync(file, code);
  const result = sfJson(
    ["apex", "run", "--file", file, "--target-org", opt.org],
    what
  );
  rmSync(file, { force: true });
  if (!result.success) {
    throw new Error(
      `${what} failed: ${scrub(result.compileProblem || result.exceptionMessage || "unknown error")}`
    );
  }
  return result.logs || "";
}

// Anything that might contain a login URL is replaced before it is shown.
function scrub(text) {
  return String(text)
    .replace(/https?:\/\/[^\s"')]+/g, "<url>")
    .replace(/sid=[^&\s]+/g, "sid=<redacted>");
}

// ---------- statistics ----------

const finite = (xs) => xs.filter((x) => Number.isFinite(x));
const median = (xs) => {
  const s = finite(xs).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const percentile = (xs, p) => {
  const s = finite(xs).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const summarise = (xs) => {
  const s = finite(xs);
  return {
    n: s.length,
    min: s.length ? Math.min(...s) : null,
    median: median(s),
    p95: percentile(s, 95),
    max: s.length ? Math.max(...s) : null
  };
};

// ---------- process memory ----------

// Peak memory of the browser process and its children, in bytes, read from the operating system.
function processPeaks(rootPid) {
  if (!rootPid) return null;
  if (process.platform === "win32") {
    const ps =
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq ${rootPid} -or $_.ParentProcessId -eq ${rootPid} } | ` +
      "Select-Object ProcessId, PeakWorkingSetSize, PeakPageFileUsage, CommandLine | ConvertTo-Json -Compress";
    const r = spawnSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", ps],
      { encoding: "utf8", maxBuffer: 16e6 }
    );
    let rows;
    try {
      rows = JSON.parse(r.stdout);
    } catch {
      return null;
    }
    rows = Array.isArray(rows) ? rows : [rows];
    // PeakWorkingSetSize and PeakPageFileUsage are in kilobytes.
    return rows.map((p) => ({
      type: processType(p.CommandLine, p.ProcessId === rootPid),
      peakWorkingSetBytes: Number(p.PeakWorkingSetSize) * 1024,
      peakPrivateBytes: Number(p.PeakPageFileUsage) * 1024
    }));
  }
  if (process.platform === "linux") {
    const r = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
    const pids = r.stdout
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/).map(Number))
      .filter(([pid, ppid]) => pid === rootPid || ppid === rootPid)
      .map(([pid]) => pid);
    return pids.flatMap((pid) => {
      try {
        const status = readFileSync(`/proc/${pid}/status`, "utf8");
        const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
        const hwm = /VmHWM:\s+(\d+) kB/.exec(status);
        return [
          {
            type: processType(cmd.replace(/\0/g, " "), pid === rootPid),
            peakWorkingSetBytes: hwm ? Number(hwm[1]) * 1024 : null,
            peakPrivateBytes: null
          }
        ];
      } catch {
        return [];
      }
    });
  }
  return null;
}

function processType(commandLine, isRoot) {
  if (isRoot) return "browser";
  const m = /--type=([a-z-]+)/.exec(String(commandLine || ""));
  if (!m) return "other";
  if (m[1] === "utility") return "utility";
  return m[1];
}

function memorySummary(peaks) {
  if (!peaks || !peaks.length) return null;
  const renderers = peaks
    .filter((p) => p.type === "renderer")
    .map((p) => p.peakWorkingSetBytes)
    .sort((a, b) => b - a);
  return {
    // The tab that renders the PDF is the largest renderer process.
    rendererPeakBytes: renderers[0] ?? null,
    rendererPeaksBytes: renderers,
    // Each process peaks at a different moment, so this sum is an upper bound.
    allProcessesPeakSumBytes: peaks.reduce(
      (s, p) => s + (p.peakWorkingSetBytes || 0),
      0
    ),
    processes: peaks.length
  };
}

// ---------- PDF checks ----------

let pdfLib = null;
try {
  pdfLib = await import("pdf-lib");
} catch {
  // optional
}

async function checkPdf(bytes) {
  const head = Buffer.from(bytes.subarray(0, 5)).toString("latin1");
  const tail = Buffer.from(
    bytes.subarray(Math.max(0, bytes.length - 1024))
  ).toString("latin1");
  const basic = head === "%PDF-" && tail.includes("%%EOF");
  if (!basic) return { opens: false, method: "header", pages: null };
  if (!pdfLib) return { opens: true, method: "header", pages: null };
  try {
    const doc = await pdfLib.PDFDocument.load(bytes, { updateMetadata: false });
    return { opens: true, method: "pdf-lib", pages: doc.getPageCount() };
  } catch (e) {
    return {
      opens: false,
      method: "pdf-lib",
      pages: null,
      error: String(e.message).split("\n")[0]
    };
  }
}

// ---------- browser ----------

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

// A browser per run, started as a server so its process Id is known for the memory figures.
async function startBrowser() {
  const server = await chromium.launchServer({
    headless: true,
    channel: opt.channel
  });
  const browser = await chromium.connect(server.wsEndpoint());
  return { server, browser, pid: server.process()?.pid };
}

async function login(browser) {
  const loginResult = sfJson(
    ["org", "open", "--url-only", "--target-org", opt.org],
    "org login"
  );
  if (!loginResult.url) throw new Error("org login returned no URL");
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: false
  });
  const page = await context.newPage();
  page.setDefaultTimeout(UI_TIMEOUT_MS);
  try {
    await page.goto(loginResult.url, {
      waitUntil: "domcontentloaded",
      timeout: 120000
    });
    await page.waitForURL(/\/lightning\//, { timeout: 120000 });
  } catch (error) {
    throw new Error(`login failed: ${scrub(error.message).split("\n")[0]}`);
  }
  return { context, page, origin: new URL(page.url()).origin };
}

// ---------- setup: pictures and templates ----------

async function makePicture(page) {
  const b64 = await page.evaluate(async (side) => {
    const canvas = new OffscreenCanvas(side, side);
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(side, side);
    const chunk = new Uint8Array(65536);
    for (let i = 0; i < img.data.length; i += chunk.length) {
      crypto.getRandomValues(chunk);
      img.data.set(
        chunk.subarray(0, Math.min(chunk.length, img.data.length - i)),
        i
      );
    }
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    ctx.putImageData(img, 0, 0);
    const blob = await canvas.convertToBlob({
      type: "image/jpeg",
      quality: 0.3
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 32768) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    }
    return btoa(s);
  }, PICTURE_SIDE);
  return Buffer.from(b64, "base64");
}

async function ensurePictures(count) {
  const titles = Array.from({ length: count }, (_, i) => PICTURE_TITLE(i + 1));
  const existing = () =>
    new Map(
      query(
        "SELECT Id, Title, ContentSize FROM ContentVersion WHERE Title LIKE 'OD Bench picture %' AND IsLatest = true",
        "picture lookup"
      ).map((r) => [r.Title, r])
    );
  let found = existing();
  const missing = titles.filter((t) => !found.has(t));
  if (missing.length) {
    const { server, browser } = await startBrowser();
    try {
      const page = await browser.newPage();
      for (const title of missing) {
        const file = join(workDir, `${title.replace(/ /g, "-")}.jpg`);

        writeFileSync(file, await makePicture(page));
        sfJson(
          [
            "data",
            "create",
            "file",
            "--file",
            file,
            "--title",
            title,
            "--target-org",
            opt.org
          ],
          `upload ${title}`
        );
        rmSync(file, { force: true });
        process.stderr.write(`setup: uploaded ${title}\n`);
      }
    } finally {
      await browser.close();
      await server.close();
    }
    found = existing();
  }
  return titles.map((t) => {
    const row = found.get(t);
    if (!row) throw new Error(`${t} was not created`);
    return { title: t, id: row.Id, bytes: row.ContentSize };
  });
}

function templateBody(pictures) {
  const pics = pictures
    .map(
      (p, i) =>
        `<div class="pic"><div class="cap">Picture ${i + 1} of ${pictures.length}</div>{{image "${p.id}"}}</div>`
    )
    .join("\n");
  return [
    "<h1>{{Name}}</h1>",
    `<p>Large-document benchmark: ${pictures.length} pictures and {{count OpportunityLineItems}} line items.</p>`,
    pics,
    '<table class="items"><thead><tr><th>#</th><th>Item</th><th>Description</th><th>Amount</th></tr></thead><tbody>',
    "{{#each OpportunityLineItems}}<tr><td>{{@number}}</td><td>{{Product2.Name}}</td><td>{{Description}}</td><td>{{currency TotalPrice}}</td></tr>{{/each}}",
    "</tbody></table>"
  ].join("\n");
}

const TEMPLATE_CSS =
  ".pic { page-break-after: always; } .pic img { width: 100%; } .cap { font-size: 9pt; color: #555; } " +
  ".items { width: 100%; border-collapse: collapse; font-size: 8pt; } .items th, .items td { border-bottom: 1px solid #ddd; padding: 2px 4px; text-align: left; }";

const apexString = (s) =>
  "'" +
  String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n") +
  "'";

function ensureTemplate(pictures) {
  const name = TEMPLATE_NAME(pictures.length);
  const found = query(
    `SELECT Id FROM Document_Template__c WHERE Name = '${name}' AND Active_Version__c != null`,
    "template lookup"
  );
  if (found.length) return name;
  // Same steps as ODSampleInstaller: compile, plan the query, publish version 1.
  apex(
    `String body = ${apexString(templateBody(pictures))};
ODTemplateCompiler.Template tpl = ODTemplateCompiler.compile(body);
Map<String, Set<String>> paths = tpl.collectFieldPaths();
paths.get('').addAll(ODTemplateCompiler.compile(ODMergeService.DEFAULT_FILE_NAME_PATTERN).collectFieldPaths().get(''));
ODQueryPlanner.Plan plan = ODQueryPlanner.plan('Opportunity', paths);
Document_Template__c t = new Document_Template__c(Name = ${apexString(name)}, Root_Object__c = 'Opportunity',
  Page_Size__c = 'A4', Orientation__c = 'Portrait', Margin_mm__c = 15,
  Preferred_Renderer__c = 'In_Browser', Active__c = true);
Database.insert(t, AccessLevel.USER_MODE);
Document_Template_Version__c v = new Document_Template_Version__c(Template__c = t.Id, Version_Number__c = 1,
  Status__c = 'Published', Published_Date__c = Datetime.now(), Body_Html__c = body, Css__c = ${apexString(TEMPLATE_CSS)},
  Query_Tree__c = JSON.serialize(plan));
Database.insert(v, AccessLevel.USER_MODE);
t.Active_Version__c = v.Id;
Database.update(t, AccessLevel.USER_MODE);`,
    `create template ${name}`
  );
  process.stderr.write(`setup: created template ${name}\n`);
  return name;
}

// ---------- one run ----------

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
  const num = async (attr) => {
    const v = await root.getAttribute(attr);
    return v === null || v === "" ? null : Number(v);
  };
  return {
    state: await root.getAttribute("data-od-state"),
    renderer: await root.getAttribute("data-renderer"),
    pages: await num("data-pages"),
    pdfBytes: await num("data-bytes"),
    savePath: await root.getAttribute("data-save-path"),
    contentVersionId: await root.getAttribute("data-content-version"),
    steps,
    error:
      scrub(
        (await page
          .locator("c-od-generate-document .od-generate-error")
          .first()
          .textContent()
          .catch(() => null)) || ""
      ).trim() || undefined
  };
}

async function oneRun(recordId, templateName, label) {
  const { server, browser, pid } = await startBrowser();
  let stage = "login";
  let page;
  try {
    const session = await login(browser);
    page = session.page;
    const { context, origin } = session;
    let prepareResponseBytes = null;
    page.on("response", async (response) => {
      const request = response.request();
      if (request.method() !== "POST" || !request.url().includes("/aura"))
        return;
      let body = request.postData() || "";
      try {
        body = decodeURIComponent(body.replace(/\+/g, " "));
      } catch {
        // keep the raw body
      }
      if (
        !body.includes('"ODGenerateController"') ||
        !body.includes('"method":"prepare"')
      ) {
        return;
      }
      try {
        prepareResponseBytes = (await response.body()).length;
      } catch {
        // the page navigated away
      }
    });
    stage = "open the record page";
    await page.goto(`${origin}/lightning/app/c__${opt.app}`, {
      waitUntil: "domcontentloaded"
    });
    await page.waitForTimeout(4000);
    await page.goto(`${origin}/lightning/r/Opportunity/${recordId}/view`, {
      waitUntil: "domcontentloaded"
    });
    const component = page.locator("c-od-generate-document").first();
    await component.waitFor({ state: "visible" });
    const picker = page
      .locator("c-od-generate-document .od-template-picker")
      .first();
    stage = "pick the template";
    await picker.waitFor({ state: "visible" });
    const option = page
      .locator('[role="option"]', { hasText: templateName })
      .first();
    // The list sometimes opens before the templates arrive and stays empty; open it again.
    for (let attempt = 1; ; attempt++) {
      await picker.locator('[role="combobox"]').first().click();
      try {
        await option.click({ timeout: 15000 });
        break;
      } catch (error) {
        if (attempt >= 4) throw error;

        await page.keyboard.press("Escape");
      }
    }
    const generate = page
      .locator("c-od-generate-document .od-generate button:not([disabled])")
      .first();
    stage = "wait for Generate";
    await generate.waitFor({ state: "visible" });
    stage = "generate";

    const started = Date.now();
    await generate.click();
    await page
      .locator(
        'c-od-generate-document [data-od-state="done"], c-od-generate-document [data-od-state="error"]'
      )
      .first()
      .waitFor({ state: "attached", timeout: timeoutMs });
    const clickToDoneMs = Date.now() - started;
    const state = await readState(page);
    const memory = memorySummary(processPeaks(pid));
    stage = "check the saved File";

    let file = null;
    if (state && state.state === "done" && state.contentVersionId) {
      const downloadStarted = Date.now();
      const response = await context.request.get(
        `${origin}/sfc/servlet.shepherd/version/download/${state.contentVersionId}`,
        { timeout: timeoutMs }
      );
      const bytes = new Uint8Array(await response.body());
      const check = await checkPdf(bytes);
      file = {
        httpStatus: response.status(),
        downloadedBytes: bytes.length,
        sameSize: bytes.length === state.pdfBytes,
        downloadMs: Date.now() - downloadStarted,
        ...check,
        samePages: check.pages === null ? null : check.pages === state.pages
      };
    }
    const generation = query(
      `SELECT Status__c, Renderer__c, Duration_ms__c FROM Document_Generation__c WHERE Record_Id__c = '${recordId}' ORDER BY CreatedDate DESC LIMIT 1`,
      "generation lookup"
    )[0];
    if (state && state.contentVersionId && !opt["keep-files"]) {
      deleteFile(state.contentVersionId);
    }
    return {
      clickToDoneMs,
      prepareResponseBytes,
      ...state,
      generationStatus: generation ? generation.Status__c : null,
      file,
      memory
    };
  } catch (error) {
    if (page && opt["screenshot-dir"]) {
      await page
        .screenshot({
          path: join(opt["screenshot-dir"], `${label}.png`),
          fullPage: true
        })
        .catch(() => {});
    }
    throw new Error(`${stage}: ${error.message}`);
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

function deleteFile(contentVersionId) {
  if (!/^[A-Za-z0-9]{15,18}$/.test(contentVersionId)) return;
  apex(
    `List<ContentDocument> docs = [SELECT Id FROM ContentDocument WHERE Id IN (SELECT ContentDocumentId FROM ContentVersion WHERE Id = '${contentVersionId}')];
delete docs;
Database.emptyRecycleBin(docs);`,
    "delete the generated File"
  );
}

// ---------- main ----------

try {
  workDir = mkdtempSync(join(tmpdir(), "od-bench-large-"));
  const recordRows = query(
    `SELECT Id FROM Opportunity WHERE Name = '${opt["record-name"]}' LIMIT 1`,
    "record lookup"
  );
  if (!recordRows.length) {
    throw new Error(
      `no Opportunity named "${opt["record-name"]}" (seed the demo data first)`
    );
  }
  const recordId = recordRows[0].Id;
  const lineItems = query(
    `SELECT COUNT(Id) n FROM OpportunityLineItem WHERE OpportunityId = '${recordId}'`,
    "line item count"
  )[0].n;

  const counts = sizes.map((mb) => mb / MB_PER_PICTURE);
  const pictures = await ensurePictures(Math.max(...counts));
  const results = [];
  for (const [index, targetMb] of sizes.entries()) {
    const k = counts[index];
    const templateName = ensureTemplate(pictures.slice(0, k));
    const measured = [];
    for (let i = 0; i < warmup + runs; i++) {
      const isWarmup = i < warmup;
      let result;
      try {
        // Runs are sequential on purpose: each one owns the browser it measures.
        result = await oneRun(
          recordId,
          templateName,
          `${targetMb}mb-${isWarmup ? "warmup" : "run"}-${isWarmup ? i + 1 : i - warmup + 1}`
        );
      } catch (error) {
        result = { state: "error", error: scrub(error.message).split("\n")[0] };
      }
      process.stderr.write(
        `${targetMb} MB ${isWarmup ? "warmup" : "run"} ${isWarmup ? i + 1 : i - warmup + 1}: ${result.state}` +
          (result.pdfBytes ? ` ${result.pdfBytes} bytes` : "") +
          (result.clickToDoneMs ? ` ${result.clickToDoneMs} ms` : "") +
          (result.savePath ? ` via ${result.savePath}` : "") +
          (result.error ? ` (${result.error})` : "") +
          "\n"
      );
      if (!isWarmup) measured.push(result);
    }
    const ok = measured.filter((r) => r.state === "done");
    const stepNames = [
      ...new Set(ok.flatMap((r) => Object.keys(r.steps ?? {})))
    ];
    results.push({
      targetMb,
      pictures: k,
      template: templateName,
      runs: measured.length,
      succeeded: ok.length,
      opensFromFiles:
        ok.length > 0 &&
        ok.every((r) => r.file && r.file.opens && r.file.sameSize),
      pdfBytes: summarise(ok.map((r) => r.pdfBytes)),
      pages: [...new Set(ok.map((r) => r.pages))],
      savePath: [...new Set(ok.map((r) => r.savePath))],
      prepareResponseBytes: summarise(
        measured.map((r) => r.prepareResponseBytes)
      ),
      clickToDoneMs: summarise(ok.map((r) => r.clickToDoneMs)),
      steps: Object.fromEntries(
        stepNames.map((s) => [s, summarise(ok.map((r) => r.steps[s]?.ms))])
      ),
      rendererPeakBytes: summarise(
        measured.map((r) => r.memory?.rendererPeakBytes)
      ),
      samples: measured
    });
  }

  const probe = await chromium.launch({ headless: true, channel: opt.channel });
  const browserVersion = `${probe.browserType().name()} ${probe.version()}`;
  await probe.close();
  console.log(
    JSON.stringify(
      {
        benchmark: "large-pdf",
        date: new Date().toISOString(),
        browser: browserVersion,
        platform: `${process.platform} ${process.arch}`,
        recordName: opt["record-name"],
        lineItems,
        pictureSide: PICTURE_SIDE,
        pictureBytes: pictures.map((p) => p.bytes),
        warmupRuns: warmup,
        results
      },
      null,
      2
    )
  );
  process.exitCode = results.every((r) => r.succeeded === r.runs) ? 0 : 1;
} catch (error) {
  console.error(`bench-large-pdf: ${scrub(error.message).split("\n")[0]}`);
  process.exitCode = 1;
} finally {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
}
