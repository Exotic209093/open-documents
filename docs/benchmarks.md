# Benchmarks

Status: targets set 12 December 2026, before the renderer was measured end to end. Competitor figures and their sources are in [competitors.md](competitors.md) (source ids `S1` to `S34`). Read them with the same tags:

- **[V]** vendor-published, **[C]** community-reported (unverified), **[E]** our estimate.
- **Measured** means we ran it, on the date and setup given.

Most vendors publish no performance figures at all. Where a number is missing, the target is set against the closest published limit or a reviewer's report, and the method below says how to measure the competitor ourselves if we want a head-to-head. A target is a number to beat, not a promise. If a measurement misses its target, change the product or change the target in the same pull request, with the reason.

## How to measure, in general

- Use a fresh scratch org (`config/project-scratch-def.json`, Developer edition) with the package deployed and the demo data loaded: `scripts/seed/seed-demo-data.apex`. Scripts and commands are in [scripts/bench/README.md](../scripts/bench/README.md).
- One run discards the first (cold) result, then takes at least 5 measured runs. Report the **median** and **p95** (nearest rank). Report the cold run separately where it matters.
- Record: date, org edition, API version, package build or commit, browser and version, machine, and network (location and speed). Do not compare numbers taken on different setups.
- Never put an org Id, a login URL or customer data in a result.
- Competitor trials: use the same Developer org and the same quote shape (see [the demo quote](#the-reference-document)). Record the product version.

## The reference document

All document benchmarks use the `Opportunity Quote` sample (`samples/templates/opportunity-quote`) merged against the demo data (`[OD Demo] Quote N lines`):

| Scenario      | Record                       | Line items | Pages (estimate) |
| ------------- | ---------------------------- | ---------- | ---------------- |
| 1-page quote  | `[OD Demo] Quote 1 line`     | 1          | 1                |
| 10-page quote | `[OD Demo] Quote 150 lines`  | 150        | 10               |
| Large quote   | `[OD Demo] Quote 200 lines`  | 200        | 13               |
| Stress quote  | `[OD Demo] Quote 1000 lines` | 1,000      | 60               |

Page counts are **[E]** from rendering the sample in headless Chrome with a mock merge on 12 December 2026 (150 lines gave 10 pages, 200 gave 13, 1,000 gave 60). The real count depends on the renderer. Record the `data-pages` value the component reports and, if the 150-line quote is not 10 pages, pick the line count that is and say so in the results.

## Metrics

### 1. Time to first document from install

| Competitor                     | Figure                                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conga Composer                 | n/p. Free trial "with setup help" and a subscription [V S1]. A solution needs a template, queries and a button [C S7]                                                        |
| PDF Butler                     | n/p. 30-day trial "with guided help at the start". Setup steps: permissions, templates, field mapping, automation rules, test run [C S13]                                    |
| S-Docs                         | n/p                                                                                                                                                                          |
| Salesforce Document Generation | n/p. Server-side generation is not on by default and has to be enabled first [V S25 excerpt]. Templates are built in Word or PowerPoint and mapped with Data Mappers [V S26] |
| SmartCOMM                      | n/p. Implementation takes "between a week to several months" [V S29]. Reviewers report a steep learning curve and a hard first setup [C S34]                                 |

No vendor publishes a time. Both leaders need a Word template built and fields mapped before the first document, so we expect them to take well over ten minutes. **[E]**, unmeasured.

**Target:** 5 minutes or less from "package install finished" to "first PDF saved in Files", with 8 clicks or fewer, using a bundled sample template.

**Method:**

1. Fresh Developer Edition org. Install the package (unmanaged or managed build under test). Start the stopwatch when the installer reports success.
2. Assign the **Open Documents Admin** permission set. Open the **Open Documents** app. On the home page, install the sample templates.
3. Open an Opportunity with line items. Click **Generate Document**, pick **Opportunity Quote**, click **Generate**.
4. Stop when the PDF appears in the record's Files.
5. Screen-record each run. Count clicks and screens. Do 3 runs in 3 fresh orgs and report the median time and the click count.
6. Optional head-to-head: do the same with a Conga Composer trial and a PDF Butler trial, starting from the same moment. Include the time to build or import their first template, since our samples come with the package.

Steps 1 to 4 are scripted for a scratch org: `node scripts/bench/bench-first-document.mjs --org <alias> --package <04t id>` (see [scripts/bench/README.md](../scripts/bench/README.md)). It counts every click it makes.

### 2. Click-to-PDF latency

The time from clicking **Generate** to the PDF being saved and ready to open.

| Competitor                     | Figure                                                                                                                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Conga Composer                 | None published. Reviewers: proposal generation "about ten to twenty seconds" [C S12 PeerSpot]; "a few seconds" once a template is set [C S12 TrustRadius]; sluggish for large multi-page documents and at peak hours [C S12 AWS Marketplace, Capterra] |
| PDF Butler                     | n/p                                                                                                                                                                                                                                                    |
| S-Docs                         | n/p                                                                                                                                                                                                                                                    |
| Salesforce Document Generation | n/p. Omnistudio can render in the browser (client-side); Salesforce advises server-side for more than 200 line items [V S25 excerpt]                                                                                                                   |
| SmartCOMM                      | n/p. One reviewer: "Speed of processing keeps up with our current volume with room to grow" [C S34]                                                                                                                                                    |

**Target (median, warm, in-browser renderer):**

| Scenario      | Target      |
| ------------- | ----------- |
| 1-page quote  | 2 s or less |
| 10-page quote | 6 s or less |

Rationale **[E]**: the only reported Composer figure is 10 to 20 seconds for a proposal. Halving the low end of that gives a number we can defend.

**Method:**

1. Seed the demo data and activate the Opportunity Quote template in the test org.
2. Run `node scripts/bench/bench-browser.mjs --org <alias> --record-name "<record>" --template "Opportunity Quote" --runs 10 --warmup 1` for each scenario. It logs in headlessly, reloads the record page for each run, clicks **Generate** and waits for `data-od-state="done"`.
3. `summary.clickToDoneMs` is the click-to-PDF latency, measured in the script. `summary.clickToReadyMs` ends earlier, when the rendered file is offered to the user (open and download from the browser) while the Salesforce File is still saving. `summary.steps.merge`, `engine`, `render`, `offer`, `save` and `total` are the component's own step timings (selector contract in [contracts.md](contracts.md)). `summary.clickMs` and `summary.noticeMs` are Playwright's own share of `clickToReadyMs` (clicking, then seeing the file offered), and `summary.attributedShare` is the share of `clickToReadyMs` that those and the `engine`, `render` and `offer` steps explain ([breakdown](#click-to-file-in-hand-breakdown-15-december-2026)). Add `--profile` to see each Apex call's bytes and wait time.
4. Report median and p95 for the click-to-done time and for each step, and the `data-pages` value.
5. Server-side check for the same record: `ODMergeService` returns `queryMs`, `mergeMs`, `cpuMs` and `heapBytes`. Record them for the 1-page and 10-page quotes. CPU must stay under 10,000 ms and heap under 10 MB (synchronous limits; see below).
6. Run with the native renderer (`generateNative`) too and report both. They have different trade-offs, so show both.
7. Competitor trial: time with a stopwatch from the click to the file appearing, 10 runs, same record shape. Say so when the competitor figure was measured by hand.

**Measured so far (baseline only, not the product):** native renderer, `Blob.toPdf`, an inlined minimal merge, scratch Developer org, median of 3 transactions, 12 December 2026:

| Lines | Total CPU ms | Total wall ms | Merge CPU ms | PDF bytes | Heap bytes |
| ----- | ------------ | ------------- | ------------ | --------- | ---------- |
| 1     | 402          | 449           | 2            | 2,159     | 6,237      |
| 25    | 85           | 100           | 14           | 6,964     | 19,843     |
| 200   | 346          | 374           | 56           | 42,303    | 105,509    |
| 1,000 | 625          | 662           | 264          | 202,774   | 499,487    |

The 1-line row includes the renderer's warm-up (about 0.4 s). A warm render of a tiny document cost about 8 ms of CPU each over 20 documents. This baseline uses a simpler template than the sample quote, so treat it as a floor for the native path and replace it with `ODMergeService` numbers once that exists. It uses the same limits as production: 10,000 ms CPU and 10,000,000 bytes of heap in a synchronous transaction (`Limits.getLimitCpuTime()` and `Limits.getLimitHeapSize()` in the scratch org).

### 3. Bulk throughput (documents per minute)

| Competitor                     | Figure                                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Salesforce Document Generation | 2,500 documents per hour per org for files under 1 MB, which is about 42 per minute; 60,000 per day. Sandboxes: 300 per hour, 5 per minute. One batch request runs at a time [V S23, S25 excerpt] |
| Conga Batch                    | Per run: 200 records consolidated, 1,000 distributed [V S4 excerpt]. Throughput n/p                                                                                                               |
| PDF Butler BULK Butler         | Recommended batch size 5 to 10. 25 records in non-production. Over 50 documents use Batch Backend. Throughput n/p [V S15 excerpt]                                                                 |
| S-Docs                         | About 200 records per mass merge, set by governor limits [V S18]. Throughput n/p                                                                                                                  |
| SmartCOMM                      | "High Volume Batch Communications" [V S30]. Throughput n/p                                                                                                                                        |

The only derivable rate is Salesforce's own, about 42 per minute.

**Target:** at least **1,500 documents per minute** for a 1,000-record bulk run of 1-page documents with the native renderer and the shipped settings (`Bulk_Parallel_Jobs__c` at 10), with no failures, in an org with free asynchronous capacity. With one batch job (the setting at 1, a run of more than 2,000 records, or a zip or combined PDF), at least **120 per minute** (7,200 per hour, nearly three times Salesforce's published hourly limit). For the hosted renderer, at least 60 per minute. **[E]**: warm native rendering cost about 8 ms of CPU per tiny document in our baseline, so rendering is not the constraint. The limits that will bind are the batch scope, ContentVersion inserts and how many batch jobs Salesforce runs at once.

**Method:**

1. Create 1,000 Opportunities that each have 5 line items (copy `[OD Demo] Quote 5 lines`, or insert from a script, using the `[OD Demo]` prefix so cleanup finds them).
2. Start `ODBatchGenerate` with the Opportunity Quote template, scope 20 (and again with scope 1, 5, 10 and 100 to see the effect), for all 1,000 records.
3. Throughput = 1,000 divided by the minutes between the first `Document_Generation__c.CreatedDate` and the last record reaching `Succeeded`. Query both from `Document_Generation__c`.
4. Report documents per minute, failures, and the p95 per-document `Duration_ms__c`. Note the org's batch queue position at the start, because other jobs affect the result.
5. Repeat three times on different days (queue and platform load vary). Report the median run and the spread.
6. Competitor trial: use the same 1,000 records and each product's batch tool at the documented batch size.

Steps 2 to 4 are scripted for 1,000 one-page Contact letters: `node scripts/bench/bench-throughput.mjs --org <alias> --mode batch --jobs 1 --scope 20 --runs 3` (see [scripts/bench/README.md](../scripts/bench/README.md)). It also runs the same records split across several batch jobs or Queueables; results are in [Bulk throughput by job count](#bulk-throughput-by-job-count-15-december-2026).

### 4. Max line items

| Competitor                      | Figure                                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Conga Composer 8                | 5,000 rows per report; per query 5,000 (Business) or 25,000 (Enterprise); per solution 25,000 or 50,000 [V S3 excerpt]                      |
| Conga Composer 7                | 1,500 rows per report [V excerpt]                                                                                                           |
| S-Docs                          | PDF: no row limit published; response under 15 MB and PDF under 60 MB [V S18]. DOCX or PPTX uploads: 10 related lists, 20 pages out [V S18] |
| Salesforce Document Generation  | No row limit published. Salesforce advises server-side generation for more than 200 line items [V S25 excerpt]                              |
| PDF Butler, SmartCOMM           | n/p                                                                                                                                         |
| Open Documents today (contract) | 2,000 rows per child relationship, with a warning on truncation [contracts.md]                                                              |

**Target:** render **5,000 line items** correctly in one document, in-browser and native, with no truncation and no limit error, matching Conga's per-report limit. This needs the 2,000-row cap in `contracts.md` raised to a setting with a default of 5,000.

Headroom **[E]**: in the baseline above, 1,000 lines used about 0.5 MB of heap and 264 ms of merge CPU in the native path, and scaled roughly linearly (200 lines: 56 ms; 1,000 lines: 264 ms). Five thousand lines would be about 2.5 MB and 1.3 s of CPU, well inside 10 MB and 10 s, but the data-resolver tree and the HTML string add to it. Measure it.

**Method:**

1. Add a stress Opportunity with N line items. Use the seed script's pattern (`Quote 1000 lines`), inserting in chunks of 200, and raise N through 1,000, 2,000, 5,000, 10,000 (insert more than one batch of 5,000 per script run).
2. Generate the Opportunity Quote with both renderers. Record: whether it completes, `warnings` (truncation), `cpuMs`, `heapBytes`, HTML size, PDF size, pages, click-to-done time.
3. Verify the last row of the PDF is line N (open the PDF and check the last row and the total).
4. The **max line items** result is the largest N that completes, is not truncated and stays under 80% of the CPU and heap limits.

Steps 1 and 2 are scripted: `node scripts/bench/bench-max-lines.mjs --org <alias> --lines 2500,5000,7500,10000 --seed` for the Apex side (merge and native renderer), and `bench-browser.mjs` on the same records for the in-browser renderer (see [scripts/bench/README.md](../scripts/bench/README.md)).

### 5. Max document size

| Competitor                      | Figure                                                                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Conga Composer 8                | Template 10 MB; aggregate output 40 MB; templates per operation 20 or 40 [V S3 excerpt]. Mail Merge output 40 MB [V excerpt]                                                                                                   |
| S-Docs                          | PDF up to 60 MB, response under 15 MB, images up to 30 MB in total. DOCX or PPTX via Jobs about 120 KB [V S18]                                                                                                                 |
| Salesforce Document Generation  | PDF up to 10 MB standard, and 10 MB client-side; 10 to 200 MB only for large-file generation with Revenue Cloud Advanced, at 50 documents per hour; PDF merges up to 300 MB with the Public Sector add-on [V S23, S25 excerpt] |
| PDF Butler, SmartCOMM           | n/p                                                                                                                                                                                                                            |
| Open Documents today (contract) | PDFs up to 3 MB through `complete`; larger through `odDocify.uploadPdf` and `completeUploaded` [contracts.md]                                                                                                                  |

**Target:** generate and save a **40 MB** PDF, matching Conga's aggregate output limit, with the in-browser renderer, without the browser tab crashing. 40 MB must go through the upload path, not the 3 MB path.

**Method:**

1. Build a document that reaches the size: line items (the stress quote) and large images (`{{image}}` with a ContentVersion Id of a multi-megabyte picture) until the PDF is about 5, 10, 20, 40 and 60 MB.
2. Generate each in-browser. Record: PDF bytes, whether it saves (`Succeeded`), whether it opens from Files, click-to-done time, peak browser memory (Chrome task manager or `performance.measureUserAgentSpecificMemory()`), and which path was used (`complete` or `completeUploaded`).
3. The result is the largest PDF that saves and opens correctly. Report the memory used at that size, because memory is the realistic ceiling in a browser.
4. Check separately that the merged HTML that Apex returns to the browser stays under the Lightning response limit (about 4 MB; our estimate from the contract). The stress quote's HTML was about 216 KB for 1,000 lines in the baseline, so about 18,000 lines would reach 4 MB **[E]**; image-heavy templates reach it sooner unless images are fetched in the browser.

### 6. Engine download size

Most competitors render on a server (Conga, PDF Butler, SmartCOMM, Salesforce's server-side generation) or inside Apex (S-Docs), so they send no rendering engine to the user's browser. For them the comparable figure is bytes that reach the browser for a document, which is the finished file. The exception is Salesforce's Omnistudio client-side generation, which renders in the browser; its download size is not published, and under Document Generation 2.0 its PDF requests move to Hyperforce servers [V S25 excerpt]. This metric exists because an in-browser renderer costs a download that server renderers do not.

| Competitor                           | Figure                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conga, PDF Butler, S-Docs, SmartCOMM | No client-side engine. Download is the output file only                                                                                                                                                                                                                                                                                                                                                                   |
| Salesforce Document Generation       | Server-side: output file only. Omnistudio client-side: renders in the browser; size n/p [V S25 excerpt]                                                                                                                                                                                                                                                                                                                   |
| Open Documents today                 | Static resources on `main` at 0be4fd3, 15 December 2026 (unchanged since 50a8a19): `odDocify.resource` 4,516,028 bytes and `odDocifyFonts.resource` 455,731 bytes, 4,971,759 bytes (4.97 MB) together (on-disk size; measured). Headroom: 28,241 bytes against the 5 MB target below; `odDocify.resource` alone is 483,972 bytes under 5,000,000 bytes, the strictest reading of Salesforce's 5 MB static resource limit. |

**Target:**

- First load (cold cache): at most **5 MB transferred** for the engine and fonts together, and under 4 s on a 50 Mbit/s connection **[E]**.
- Later loads: 0 bytes (served from the browser cache) and `engineInfo().loadMs` of 1 s or less.
- No engine download on pages that do not generate. On a record page the engine starts on a signal of intent (hover or focus on **Generate**, the template picker or the preview, or choosing a template), never on page load.

**Method:**

1. Fresh browser profile, cache disabled for the first run. Open a record page that hosts `odGenerateDocument`, but do not click anything. Record the bytes transferred for `/resource/odDocify*` in the network panel (Playwright: sum `response.body().length` for URLs containing `/resource/`). It should be 0 here. `bench-browser.mjs --idle-check-ms 8000` does this step.
2. Click **Generate**. Record the bytes transferred for the engine and fonts (transfer size, not on-disk size) and `engineInfo().loadMs`.
3. Reload and generate again with the cache enabled. Record bytes (expect 0) and `loadMs`.
4. Report the on-disk size of `vendor/docify/` and the static resources at the commit tested.

### 7. Data that leaves the org

| Competitor                     | Figure                                                                                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conga Composer                 | Not stated by Conga on the pages read [V S2]. **[E]**: merged data goes to Conga's cloud. A credential-store incident in November 2026 led Salesforce to disable the Conga connected app [C S6] |
| PDF Butler                     | Callout from Salesforce to PDF Butler [V S16 excerpt]. In memory, nothing stored, per the vendor [C S13, S14]                                                                                   |
| SmartCOMM                      | SaaS run by Smart Communications on AWS (US, EMEA, APAC) or in co-location data centres [V S32]. **[E]**: merged data goes to Smart Communications' cloud                                       |
| S-Docs                         | None. Native, processed only in the org [V S17]                                                                                                                                                 |
| Salesforce Document Generation | None (platform feature)                                                                                                                                                                         |

**Target:** **0 bytes of record data leave the org** on the default paths (in-browser and native renderers), proven by network capture. For the hosted renderer (opt-in): the request body is the merged HTML only, it is never stored, and it is logged as exactly one callout per document.

**Method:**

1. Open a record page with the component, start a network capture (Playwright `page.on("request")`, or the browser's network panel), and generate the Opportunity Quote with the in-browser renderer.
2. List every request host during the run. Pass: every host is a Salesforce domain of the org (`*.salesforce.com`, `*.force.com`, `*.salesforce-sites.com`, the org's `*.my.salesforce.com`), and the total bytes sent to any other host is **0**.
3. Native path: run `generateNative` and read `Limits.getCallouts()` in the transaction (or the debug log). Pass: 0 callouts.
4. Hosted path: with `Hosted_Renderer_Enabled__c` on, record the callout count (1 per document) and the request body size (the merged HTML). Pass: only the configured Named Credential host receives anything, and nothing is written back to the hosted service's disk (a statement we can only back with the renderer's own tests).
5. Competitor trial: repeat step 1 against a trial of each product, from a record page, and list hosts and bytes sent. Where the merge is server-side, capture it from Salesforce's side with the debug log's callout lines, since the browser will not see it.

Steps 1 to 3 are scripted: `node scripts/bench/bench-network.mjs --org <alias>` (see [scripts/bench/README.md](../scripts/bench/README.md)).

### 8. Record page load cost

No vendor publishes what their component adds to a record page. Buttons and quick actions add nothing until they are clicked; a component on the page, like ours, runs on every load.

**Target:** the Generate component adds **100 ms or less** to the record page becoming ready, cold and warm **[E]**, and downloads **0 bytes** of the render engine on load.

**Method:**

1. Use one record page with the component (`OD_Opportunity_Record_Page` in the Open Documents app) and one record with line items.
2. Cold: open the record in a fresh browser context with an empty cache. Warm: open it again in the same context. Time from the start of the navigation until the record header and the first detail field are on screen. Count the requests, the bytes, the Apex calls of the component and the engine bytes until 3 s after that.
3. Deploy the same page without the component to the same org and repeat. Deploy the shipped page again afterwards.
4. Do at least 30 cold and 30 warm loads of each. Report the median and the fastest quarter of each, and the difference. Page loads in a shared org vary by far more than the component costs, so compare the distributions, not single runs.

Scripted: `node scripts/bench/bench-page-load.mjs --org <alias> --record-name "[OD Demo] Quote 25 lines" --runs 30 --label with` (see [scripts/bench/README.md](../scripts/bench/README.md)).

## Results

The **Open Documents** column holds measured results. Cells say so where something is not measured yet. Competitor figures are the best published number found (see the sections above for sources and tags).

| Metric                       | Scenario                                                        | Best competitor figure                                                                     | Target                                            | Open Documents                                                                                                                                                                                                                                                                                                                                                                                                                                 | Measured on (date, org, build)                                                              | Notes                                                                                                                                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time to first document       | Install to first PDF                                            | n/p                                                                                        | 5 min or less, 8 clicks or fewer                  | **37 s and 8 clicks** from "install finished" to the document done (median of 3 fresh orgs, 35 to 38 s), after a **47 s** install (43 to 55 s). 13 Dec: 58 s install + 4.6 s and 6 clicks from opening the app                                                                                                                                                                                                                                 | 19 Dec 2026, unlocked package 0.2.0-2 in 3 fresh scratch orgs; 13 Dec 2026, package 0.1.0-1 | Permission set assigned by CLI inside the stopwatch. The File on the record was not confirmed by query in these runs: see [detail](#time-to-first-document-19-december-2026)                                                                            |
| Click-to-PDF latency, median | 1-page quote (1 line)                                           | Composer: 10 to 20 s for a proposal [C S12]                                                | 2 s or less                                       | **0.98 s**                                                                                                                                                                                                                                                                                                                                                                                                                                     | 13 Dec 2026, Developer sandbox, Docify e6de438                                              | In-browser, 5 runs after 1 warm-up, headless Chromium. Merge 61 ms, render 5 ms, save 825 ms                                                                                                                                                            |
| Click-to-PDF latency, p95    | 1-page quote (1 line)                                           | n/p                                                                                        | 4 s or less                                       | **1.40 s**                                                                                                                                                                                                                                                                                                                                                                                                                                     | same                                                                                        |                                                                                                                                                                                                                                                         |
| Click-to-PDF latency, median | 10-page quote (150 lines)                                       | Composer: 10 to 20 s for a proposal [C S12]                                                | 6 s or less                                       | **1.41 s** (12 pages)                                                                                                                                                                                                                                                                                                                                                                                                                          | same                                                                                        | 4 of 5 runs; one run timed out in the harness waiting for the button. Merge 170 ms, render 28 ms                                                                                                                                                        |
| Click-to-PDF latency, p95    | 10-page quote (150 lines)                                       | n/p                                                                                        | 10 s or less                                      | **1.50 s**                                                                                                                                                                                                                                                                                                                                                                                                                                     | same                                                                                        |                                                                                                                                                                                                                                                         |
| File in hand, median         | 1-page quote (1 line)                                           | n/p                                                                                        | 0.5 s or less **[E]**, proposed                   | **0.14 s** (was 0.92 s); saved as a File at 0.95 s                                                                                                                                                                                                                                                                                                                                                                                             | 14 Dec 2026, scratch org, this branch                                                       | The PDF opens and downloads from the browser while the File saves. See [detail](#save-step-and-engine-warm-up-14-december-2026)                                                                                                                         |
| Save step, median            | 1-page quote (1 line)                                           | n/p                                                                                        | 0.4 s or less (issue #42): **not met**            | **0.65 s** (was 0.65 s)                                                                                                                                                                                                                                                                                                                                                                                                                        | same                                                                                        | The `ContentVersion` insert is the floor, by any API. Off the user's path now                                                                                                                                                                           |
| Bulk throughput              | 1,000 documents, native                                         | Salesforce Document Generation: about 42 per minute (5 in sandboxes) [V S23]               | 1,500 per minute or more (120 with one batch job) | **1,875 per minute** (1,714–2,143): 1,000 Contact letters in 28–35 s with the shipped setting of 10 parallel jobs, 0 failures in 3 runs. One batch job: 197 per minute (194–204)                                                                                                                                                                                                                                                               | 19 Dec 2026, Developer Edition scratch org                                                  | Repeat with `scripts/bench/bench-throughput.mjs --mode bulkrun`. Depends on the org's free asynchronous capacity. [Choice of the default](#bulk-parallel-jobs-default-19-december-2026), [by job count](#bulk-throughput-by-job-count-15-december-2026) |
| Consolidated bulk output     | 200 Contact letters, native, ZIP and one combined PDF           | Conga Batch: 200 records consolidated; PDF Butler: 1,000 per merged PDF or ZIP [V S4, S15] | 200 records or more in one file                   | **200 of 200 records in each file, 0 errors.** Combined PDF: 200 pages, 222 KB, built in 0.7–0.9 s. ZIP: 200 PDFs, 333 KB, built in 17–22 s. Whole run 89–91 s (67–71 s per-record batch, then `finish`). **500 records:** PDF 554 KB in 1.9 s, ZIP 831 KB in 32 s, run 191 s                                                                                                                                                                  | 14 Dec 2026, scratch org, native renderer                                                   | `scripts/bench/bench-batch-consolidated.apex` and `…-result.apex`, scope 20, debug logging off. Two 200-record runs and one 500-record run; see below                                                                                                   |
| Bulk throughput              | 1,000 quotes, hosted                                            | n/p                                                                                        | 60 per minute or more                             | **2,358 per minute** rendering 44-page (1,000-line) quotes at 4 concurrent requests; p95 115 ms                                                                                                                                                                                                                                                                                                                                                | 13 Dec 2026, local machine, 4 workers                                                       | Render service only (`hosted/bench/bench.mjs`); Salesforce callout and File limits apply on top. End-to-end callout from Salesforce proven                                                                                                              |
| Max line items               | One document, both renderers                                    | Composer 8: 5,000 per report [V S3 excerpt]                                                | 5,000 or more                                     | **5,000 tested**: 359 pages, 2.45 MB PDF, 3.6 s click-to-PDF in the browser (render 664 ms; Apex merge 4.5 s CPU of the 10 s limit). **19 Dec, in the browser: 7,500 lines** inside 80% of the Apex limits (537 pages, 13.9 s to the saved File); **10,000 lines complete** (716 pages, 25.6 s) with the merge at the CPU limit. **Native: 5,000 lines** (1.13 MB PDF, 7.9 s CPU) with the fix for issue #538; 2,500 and more failed before it | 13 Dec 2026, scratch org; 19 Dec 2026, scratch org, `main` at 4f15684                       | Cap is a setting (`Max_Child_Rows__c`, default 5,000; raised to 25,000 for the larger sizes). The 13 Dec test found and fixed a bug that silently cut child lists at 999 rows. [Beyond 5,000](#max-line-items-beyond-5000-19-december-2026)             |
| Max document size            | In-browser                                                      | Composer 8: 40 MB aggregate output [V S3 excerpt]                                          | 40 MB or more                                     | **61.6 MB saved and opened** (33 pages). **40 MB: 41.1 MB PDF**, 22.2 s median click-to-PDF (p95 26.1 s), 1.11 GB peak tab memory                                                                                                                                                                                                                                                                                                              | 14 Dec 2026, scratch org, Docify 9829e47                                                    | `bench-large-pdf.mjs`, detail below. All sizes saved through the upload bridge. Fixed: `{{image}}` Files never loaded in-browser                                                                                                                        |
| Engine download size         | Cold cache, on first use                                        | Only Salesforce's Omnistudio client-side generation renders in the browser; size n/p       | 5 MB or less; 0 on warm loads                     | **4.97 MB** zipped, on-disk size (engine 4.52 MB + fonts 0.46 MB). **Target met, with 28 KB to spare**; warm loads come from the browser cache                                                                                                                                                                                                                                                                                                 | 13 Dec 2026                                                                                 | Engine start: 300–750 ms cold, 180–260 ms warm (WebAssembly compile)                                                                                                                                                                                    |
| Engine download size         | Record page, no intent                                          | Server renderers: 0                                                                        | 0 bytes                                           | **0 bytes**, 0 requests in 8 s on a fresh context (was 4 requests, 10.5 MB uncompressed)                                                                                                                                                                                                                                                                                                                                                       | 14 Dec 2026, scratch org, this branch                                                       | The engine starts on a signal of intent. `bench-browser.mjs --idle-check-ms 8000`                                                                                                                                                                       |
| Data that leaves the org     | In-browser and native                                           | S-Docs and Salesforce: none. Others: vendor cloud                                          | 0 bytes to non-Salesforce hosts                   | **0 bytes, measured**: no request to a non-Salesforce host, no record data outside the org's own hosts (1, 150 and 1,000-line quotes); native: 0 callouts                                                                                                                                                                                                                                                                                      | 14 Dec 2026, fresh scratch org, commit 6239c97                                              | `scripts/bench/bench-network.mjs`, about 200 requests per run. See [detail](#data-that-leaves-the-org-14-december-2026)                                                                                                                                 |
| Data that leaves the org     | Hosted renderer (opt-in)                                        | PDF Butler: merged data, in memory. Conga, SmartCOMM: vendor cloud                         | Merged HTML only, 1 callout per document          | Merged HTML only, 1 callout per document (by design)                                                                                                                                                                                                                                                                                                                                                                                           | Code review                                                                                 | Not deployed                                                                                                                                                                                                                                            |
| Record page load cost        | Opportunity record page with and without the Generate component | n/p                                                                                        | 100 ms or less added; 0 engine bytes              | **0 engine bytes**, 3 Apex calls, 4 more requests and 137 KB more on a cold load. Added time to ready: about **0.12 to 0.25 s cold** and **0.05 to 0.14 s warm**, inside the run-to-run spread of 1 s and more. **Target not shown to be met**                                                                                                                                                                                                 | 19 Dec 2026, scratch org, 30 cold and 30 warm loads of each page                            | `scripts/bench/bench-page-load.mjs`. See [detail](#record-page-load-cost-19-december-2026)                                                                                                                                                              |

Template Studio preview latency (keystroke to preview redrawn) has no target yet; its baseline is in [Template Studio preview](#template-studio-preview-15-december-2026).

### Measured detail (13 December 2026)

In-browser renderer, Developer sandbox, headless Chromium, median of 3 runs after 1 warm-up (`scripts/bench/bench-browser.mjs`):

| Quote       | Pages | Click to PDF saved | Merge (Apex query + merge) | Render (in browser) | Save (Salesforce File) |
| ----------- | ----- | ------------------ | -------------------------- | ------------------- | ---------------------- |
| 1 line      | 1     | 1.02 s             | 73 ms                      | 6 ms                | 639 ms                 |
| 25 lines    | 3     | 0.89 s             | 72 ms                      | 11 ms               | 776 ms                 |
| 200 lines   | 16    | 0.90 s             | 169 ms                     | 32 ms               | 766 ms                 |
| 1,000 lines | 74    | 1.55 s             | 682 ms                     | 133 ms              | 1,176 ms               |

Saving the File is the largest step. About 225 ms of it is the `ContentVersion` insert on the server; the rest is the Lightning request round trip.

Native renderer, server-side end to end (merge, render, save the File, log the generation), median of 3 (`scripts/bench/bench-native-service.apex`):

| Quote       | Wall time | CPU      | PDF bytes | Queries |
| ----------- | --------- | -------- | --------- | ------- |
| 1 line      | 0.80 s    | 230 ms   | 2,608     | 10      |
| 25 lines    | 0.68 s    | 316 ms   | 8,779     | 10      |
| 200 lines   | 0.85 s    | 510 ms   | 49,795    | 10      |
| 1,000 lines | 2.34 s    | 1,865 ms | 237,055   | 10      |

The native renderer is CSS 2.1 only, so the same template looks plainer than in the browser; the browser engine is the default whenever a user is present.

### Save step and engine warm-up (14 December 2026)

Issues #42 and #43. `scripts/bench/bench-browser.mjs --profile`, fresh Developer edition scratch org (API 68.0) with the demo data and sample templates, headless Chromium 160 on Windows 11, `Opportunity Quote` picked in the combobox, 7 measured runs after 1 warm-up per row, each run on a freshly loaded record page (engine bytes from the browser cache). **Before** is `main` at 8b60659; **after** is this change. Median / p95 in ms.

| Quote       | Pages | Click to file in hand, before | after           | Click to File saved, before | after         | Save step, before | after       | Render, after | Engine `loadMs`, after |
| ----------- | ----- | ----------------------------- | --------------- | --------------------------- | ------------- | ----------------- | ----------- | ------------- | ---------------------- |
| 1 line      | 1     | 924 / 941                     | **136 / 551**   | 930 / 949                   | 945 / 1,513   | 652 / 780         | 654 / 1,005 | 13 / 57       | 298 / 359              |
| 25 lines    | 3     | 1,027 / 1,055                 | **127 / 358**   | 1,035 / 1,061               | 950 / 1,426   | 691 / 743         | 720 / 950   | 12 / 40       | 215 / 372              |
| 200 lines   | 16    | 1,517 / 1,629                 | **248 / 451**   | 1,521 / 1,633               | 1,082 / 1,310 | 819 / 983         | 599 / 793   | 50 / 107      | 208 / 637              |
| 1,000 lines | 74    | 1,566 / 1,685                 | **481 / 1,054** | 1,578 / 1,689               | 1,476 / 2,026 | 846 / 1,124       | 911 / 1,106 | 215 / 406     | 205 / 318              |

"File in hand" is `clickToReadyMs`: before this change it was the same moment as the File being saved; now the component offers the rendered PDF (**Open**, **Download** from the browser) as soon as it is rendered and shows "Saving to Salesforce Files…" until the save finishes. If the save fails, the local copy stays downloadable, the error says so and the generation is logged as Failed, as before.

**Where the save time goes.** The `complete` request is one Aura call: 20 KB of base64 for the 1-line quote, 770 KB at 1,000 lines. Its wait (request sent to first response byte) was 615 ms median for the 1-line quote, against about 90 ms for a trivial Apex call on the same page (`getHistory`), so the time is server work, not transfer. In the Apex, everything but the `ContentVersion` insert takes about 30 ms (load the generation row, decode, query the new `ContentDocumentId`, update the row); the insert and its commit take the rest. The same insert through the REST API from the browser (the upload bridge's path) took 450–650 ms per request too, whether through `sobjects/ContentVersion` (multipart or JSON), with `FirstPublishLocationId` or with an explicit `ContentDocumentLink` (16 interleaved runs each: 615 and 668 ms median), against 150–200 ms for a plain record insert. So neither the REST path nor a different link saves time, and the REST path would add the bridge's cold start and a second round trip to log the generation. The issue's target, a median save under 400 ms, is **not met**. The save can't get much faster, so it is now off the user's path, and the "file in hand" target above is proposed in its place. Issue #42 stays open until the maintainer accepts or rejects that replacement.

**Engine warm-up.** The engine is no longer loaded when the component appears on a record page. It starts on hover or focus on **Generate**, the template picker or the preview area, on choosing a template, on **Show preview**, or at the latest on the click. Opening the quick action counts as intent. A record whose object has one template still merges straight away, but its preview waits for intent. The fonts now download while the engine downloads and compiles, instead of after it.

On a record page with no intent, a fresh browser context downloaded **0 engine bytes in 8 s** (before: 4 requests, 10,540,100 bytes uncompressed, `--idle-check-ms 8000`). With and without warming, Account Statement on `[OD Demo] Acme Corporation Ltd` (one template, so it is chosen automatically and nothing warms the engine before the hover):

| Account Statement, 1 page           | Click to file in hand | Click to File saved | Engine `loadMs` |
| ----------------------------------- | --------------------- | ------------------- | --------------- |
| Before: engine loaded at page load  | 977 / 1,084           | 979 / 1,086         | not recorded    |
| After, no warming (starts at click) | 643 / 1,089           | 1,490 / 1,907       | 246 / 371       |
| After, hover 500 ms before click    | **154 / 212**         | 988 / 1,066         | 161 / 383       |
| After, hover 1 s before click       | **100 / 145**         | 921 / 962           | 141 / 295       |

Without any signal before the click, the engine start (about 250 ms from the browser cache) lands on the click, so the saved File comes about 0.5 s later than when the engine loaded with the page; half a second of hover is enough to hide it. A preview that was waiting for intent no longer competes with a click for the single-threaded engine: it renders after the document.

Under Lightning the engine file is served from the static resource as `application/octet-stream`, so `WebAssembly.compileStreaming` fails ("Incorrect response MIME type") and the bytes are compiled after download, as before. Of a warm start, compiling took 17–46 ms and reading the 9.6 MB file from the browser cache 150–600 ms, so a cached compiled module would save little; Chromium no longer stores compiled modules in IndexedDB, and the module is kept for the rest of the page session. `engineInfo()` now reports `fetchMs` and `compileMs` separately.

### Click to file in hand, breakdown (15 December 2026)

Issue #230. Before this change about 200 ms of the 217 ms from the click to the file in hand (600 ms for the 150-line quote) was not explained by the component's steps. `odGenerateDocument` now times the three steps between the click and the file in hand, and `bench-browser.mjs` times its own part:

- `clickMs`: from the script's click call to the click event in the page. Playwright waits until the button is stable and can take the click; while the page is busy (here, drawing the preview that starts when the merge returns, the moment **Generate** enables) that wait grows. A person's click has no such wait: its delay behind a busy page is counted in `engine`.
- `engine`: from the click event's `timeStamp` until the engine is ready.
- `render`: the engine's render.
- `offer`: from handing over the rendered bytes (local copy, base64) until the file is on screen.
- `noticeMs`: from the file being on screen (`data-od-state="saving"`, recorded in the page) until Playwright sees it.

`scripts/bench/bench-browser.mjs`, Developer edition scratch org (API 68.0) with the demo data and sample templates, headless Chromium 160 on Windows 11, 7 measured runs after 1 warm-up, each on a freshly loaded record page. The quotes pick `Opportunity Quote` in the combobox, which starts the engine; Account Statement is the only template for an Account, so nothing starts the engine before the click. Median / p95 in ms; the parts are medians of their own, so they need not add up to the total.

| Document                       | Click to file in hand | `clickMs` (Playwright) | `engine`  | `render` | `offer` | `noticeMs` (Playwright) | Share explained (min / median) |
| ------------------------------ | --------------------- | ---------------------- | --------- | -------- | ------- | ----------------------- | ------------------------------ |
| Quote, 1 line, 1 page          | 168 / 272             | 29 / 150               | 35 / 41   | 26 / 28  | 24 / 27 | 49 / 59                 | 98.3% / 99.3%                  |
| Quote, 150 lines, 12 pages     | 162 / 568             | 42 / 193               | 12 / 69   | 47 / 110 | 22 / 76 | 55 / 164                | 98.1% / 99.3%                  |
| Account Statement, cold engine | 482 / 708             | 73 / 393               | 267 / 304 | 34 / 188 | 18 / 27 | 31 / 60                 | 99.3% / 99.6%                  |

The missing 200 to 600 ms was mostly the benchmark itself: Playwright waiting for the busy page before it could click (up to 393 ms), then 25 to 165 ms to notice the result. Of the component's own time, the render is 25 to 50 ms and preparing the file about 20 ms. Waiting for the engine is about 10 to 40 ms when choosing the template already started it, and about 250 ms when the click is the first signal of intent. So rendering the document before the click would save at most the render and the engine wait: about 40 to 80 ms when the engine is already started, and about 300 ms when it is not.

### Rendering ahead of the click (19 December 2026)

Issue #231. Once the preview is drawn, `odGenerateDocument` renders the file in the browser's idle time and keeps it; the click offers the kept file and starts the save. Nothing is saved or logged before the click, and the kept file is dropped when the template, the format, the watermark or the record changes.

`node scripts/bench/bench-browser.mjs --hover-ms 1000 --channel chrome`, Developer edition scratch org (API 68.0) with the demo data, Chrome 159 on Windows 11, `Opportunity Quote`. The component from `main` (commit 30686f5) and from this change were deployed in turn to the same org, twice (main, change, main, change): 7 measured runs for the 1-line quote and 5 for the 1,000-line quote after 1 warm-up, each on a freshly loaded record page. Medians in ms, first round / second round. `pageMs` is new in the script: from the click event to the file on screen on the page's own clock, so without Playwright's wait before the click (`clickMs`) and its delay in noticing the result (`noticeMs`).

| Document                     | Component | Rendered ahead | Click to file in hand | In the page (`pageMs`) | `clickMs` | `noticeMs` |
| ---------------------------- | --------- | -------------- | --------------------- | ---------------------- | --------- | ---------- |
| Quote, 1 line, 1 page        | `main`    | no             | 75 / 174              | 38 / 98                | 19 / 27   | 16 / 39    |
| Quote, 1 line, 1 page        | change    | 7 of 7, 7 of 7 | 69 / 83               | **25 / 31**            | 21 / 21   | 23 / 31    |
| Quote, 1,000 lines, 74 pages | `main`    | no             | 1,048 / 1,192         | 774 / 666              | 154 / 369 | 110 / 26   |
| Quote, 1,000 lines, 74 pages | change    | 3 of 5, 5 of 5 | 442 / 144             | **83 / 84**            | 39 / 30   | 40 / 26    |

- **1-line quote.** In the page the click now takes 25 to 31 ms (the slowest of 14 runs: 61 ms). The script's own figure is 69 to 83 ms, because about 45 to 50 ms of it is Playwright's click and its notice of the result, which a person does not have. So the 50 ms target of the issue is met on the page's clock and not by the script's wall-clock figure. The 217 ms of the issue was measured before #230; on this machine `main` now takes 75 to 174 ms.
- **1,000-line quote.** A click that finds the file ready takes about 83 ms in the page: 13 to 15 ms until the handler has the file and about 65 ms to copy the 74-page PDF and put it on screen. In the first round 2 of the 5 clicks came before the preview was drawn (the merge alone takes about 0.8 s of the 1 s hover), so nothing had been rendered and those clicks took 665 and 849 ms in the page, as on `main`.
- **Cost.** The render runs on the page's main thread, as the preview does: 6 to 20 ms for the 1-line quote (about 80 ms in 2 of 14 runs) and about 200 ms for the 1,000-line quote (measured ahead of the click; 530 ms on the click on `main`, where it competes with the preview). It is requested with `requestIdleCallback` (200 ms timeout). A click during the render waits for it; nothing is rendered twice.
- **No intent, no download.** `--idle-check-ms 8000` on the change: 0 engine requests and 0 engine bytes in 8 s on a record page that nobody touches (3 runs).

### Data that leaves the org (14 December 2026)

`scripts/bench/bench-network.mjs`, fresh Developer edition scratch org (API 68.0) with the package source at commit 6239c97, demo data and the sample templates, headless Chromium 160 on Windows 11 with an empty cache. The browser context recorded every request from opening the record page to 5 s after the document was saved (about 200 per run; requests made while logging in are not recorded because they carry the session token). The script also searched the URL and body of every request for the record's data: its Id (15 and 18 characters), Name, and line item names and descriptions.

| Host (pattern)                          | Class              | What it served                                                                       | Record data found |
| --------------------------------------- | ------------------ | ------------------------------------------------------------------------------------ | ----------------- |
| `<org>.scratch.lightning.force.com`     | The org            | Lightning page, Apex calls (`prepare`, `complete`), static resources (engine, fonts) | Yes (expected)    |
| `<org>.scratch.my.salesforce.com`       | The org            | Session and API                                                                      | No                |
| `<org>.scratch.file.force.com`          | The org            | File content                                                                         | No                |
| `<org>.scratch.my.salesforce-setup.com` | The org            | One request, no body                                                                 | No                |
| `b.static.lightning.force.com`          | Salesforce, shared | Lightning framework code (`auraCmpDef`), the same for every org                      | No                |
| Any other host                          | Not Salesforce     | Nothing: 0 requests                                                                  | n/a               |

| Quote       | Pages | Requests (page + generate) | Sent to the org while generating | Sent to the shared Salesforce host | Sent elsewhere | Native callouts (`Limits` / log) |
| ----------- | ----- | -------------------------- | -------------------------------- | ---------------------------------- | -------------- | -------------------------------- |
| 1 line      | 1     | 203                        | 550 KB                           | 90 KB (framework requests only)    | **0**          | **0 / 0**                        |
| 150 lines   | 12    | 201                        | 210 KB                           | 88 KB (framework requests only)    | **0**          | **0 / 0**                        |
| 1,000 lines | 74    | 201                        | 1,292 KB                         | 90 KB (framework requests only)    | **0**          | **0 / 0**                        |

Bytes sent include request headers. The record data the detector found in requests to the org's own host (about 60 requests per run) shows it would have found a leak elsewhere. Lightning loads framework code from the shared host lazily, so whether it falls in the generate window varies between runs. Native path: `ODGenerateController.generateNative` saved the File with `Limits.getCallouts()` at 0 and the log's cumulative limit usage at "Number of callouts: 0 out of 100".

Not covered by these runs: PDFs over 3 MB (the upload bridge, a Visualforce page on the org's own `--c` Visualforce host), Word output, and packs. The hosted renderer row is unchanged.

### Max document size (14 December 2026)

In-browser renderer, scratch Developer org (API 68.0), Docify 9829e47, branch `test/bench-40mb` on 6239c97. Chrome Headless Shell 160.0.8195.19 (Playwright), Windows 11, Intel Core Ultra X7 358H, 31 GB RAM, home broadband (the save step implies 2 to 5 MB/s upload). Each run starts a new browser; 5 measured runs per size after 1 warm-up (`scripts/bench/bench-large-pdf.mjs --sizes 5,10,20,40,60 --runs 5 --warmup 1`). Six runs failed in the harness before the click (the template list did not open); the script now reopens it, and those runs were repeated afterwards with the same setup.

The document is the 1,000-line demo quote's line items plus N pictures, one per page (1,324 x 1,324 random-pixel JPEGs of about 0.45 MB each, `{{image "068..."}}` with a ContentVersion Id). MB here is 1,000,000 bytes.

| Target | Pictures | PDF bytes  | Pages | Saved (Succeeded) | Opens from Files | Click to PDF saved, median (p95) | Render, median | Save, median (p95) | Peak tab memory, median | Lightning response with the merged HTML |
| ------ | -------- | ---------- | ----- | ----------------- | ---------------- | -------------------------------- | -------------- | ------------------ | ----------------------- | --------------------------------------- |
| 5 MB   | 1        | 5,339,054  | 22    | 5 of 5            | 5 of 5           | 3.6 s (4.3 s)                    | 1.2 s          | 1.9 s (3.1 s)      | 796 MB                  | 143 KB                                  |
| 10 MB  | 2        | 10,452,937 | 23    | 5 of 5            | 5 of 5           | 5.7 s (7.0 s)                    | 2.4 s          | 3.0 s (4.1 s)      | 819 MB                  | 143 KB                                  |
| 20 MB  | 4        | 20,680,065 | 25    | 5 of 5            | 5 of 5           | 7.6 s (9.0 s)                    | 2.4 s          | 4.8 s (6.1 s)      | 893 MB                  | 144 KB                                  |
| 40 MB  | 8        | 41,138,724 | 29    | 5 of 5            | 5 of 5           | 22.2 s (26.1 s)                  | 3.9 s          | 16.4 s (21.9 s)    | 1,109 MB                | 144 KB                                  |
| 60 MB  | 12       | 61,593,594 | 33    | 5 of 5            | 5 of 5           | 17.0 s (24.3 s)                  | 4.8 s          | 12.2 s (17.8 s)    | 1,265 MB                | 145 KB                                  |

- **Save path:** every size used the upload bridge (`data-save-path="upload"`, then `completeUploaded`); `complete` takes only PDFs up to 3 MB. `Document_Generation__c.Status__c` was `Succeeded` for every run.
- **Opens from Files:** the script downloaded each saved File from `/sfc/servlet.shepherd/version/download/<id>`, as the Files download button does, checked that it had the same byte count, and parsed it with pdf-lib to the same page count.
- **Memory** is the peak working set of the tab's renderer process (Windows `PeakWorkingSetSize`, what Chrome's task manager shows). The Lightning record page alone accounts for about 700 MB; the PDF adds roughly 8 MB of memory per MB of output. 60 MB used 1.3 GB, well inside a 64-bit tab, so memory is not yet the ceiling. The largest size tested is 61.6 MB; larger was not tried.
- **Time** above 20 MB is mostly the upload: the save step varied from 9 to 22 s for the same 41 MB file, which is why the 40 MB median is above the 60 MB one. Render time grows with the pixels to compress (1.2 s for one picture, 4.8 s for twelve).
- **Merged HTML:** 143 to 145 KB at every size, far below the 4 MB Lightning response limit, because pictures are fetched in the browser, not merged into the HTML.
- **Storage:** the script deletes each File after checking it. The scratch org has 50 MB of file storage and still accepted the 61.6 MB File.

What this test found and fixed: `{{image}}` with a ContentVersion Id never reached an in-browser PDF. On a Lightning page `/sfc/servlet.shepherd/version/download/<id>` redirects to the org's file domain, the browser blocks the cross-origin redirect, and the renderer left the picture out with a warning. The renderer now reads such Files through the `ODUploadBridge` page (REST API, as the user) and caches them for the page ([contracts.md](contracts.md), "odDocify interface"). Docify also embeds each picture as decoded pixels, so a 0.45 MB JPEG adds 5.3 MB to the PDF; templates with many photos make large PDFs quickly. Changing that is an engine change for the maintainer.

### Consolidated bulk output (14 December 2026)

`ODBatchGenerate` with a ZIP and a combined PDF (`ODConsolidatedOutput`, issue #16), the "Contact Letter" sample (1 page with running header and footer, native renderer), scope 20, in a Developer Edition scratch org with debug logging off (`scripts/bench/bench-batch-consolidated.apex`, results from `bench-batch-consolidated-result.apex`):

| Records | Per-record batch (wall) | Combined PDF: pages, size, build | ZIP: files, size, build | Job start to both files saved | Left out |
| ------- | ----------------------- | -------------------------------- | ----------------------- | ----------------------------- | -------- |
| 200     | 67–71 s                 | 200, 222 KB, 0.7–0.9 s           | 200, 333 KB, 17–22 s    | 89–91 s                       | 0        |
| 500     | 156 s                   | 500, 554 KB, 1.9 s               | 500, 831 KB, 32 s       | 191 s                         | 0        |

- The ZIP's time is almost all fetching file bytes: loading `ContentVersion.VersionData` costs about 60 ms of wall time per file, whether 10 or 50 files are fetched per query, and little CPU (fetching and zipping 100 files used 0.8 s of CPU in all). Building the archive for 50 files took 51 ms. Wall time is not a governor limit; CPU is (60 s in asynchronous Apex).
- The combined PDF re-merges the records (one query set per 50) and renders once with `Blob.toPdf`: 200 one-page letters rendered in about 0.2 s.
- `-fs-page-sequence: start` on each record makes `od-page` and `od-pages` count per record in the native renderer (checked: two 3-page records print "Page 1 of 3" to "Page 3 of 3" twice).
- Heap: a batch transaction, `finish` included, has a 25,000,000-byte heap limit in this org (from the debug log's limit usage; older Apex documentation says 12 MB for asynchronous Apex). The same 200-record build also succeeded in a synchronous transaction with 10 MB of heap. The ZIP may use 40% of the free heap for file bytes, so about 10 MB of files with a 25 MB heap; the combined PDF's merged HTML may use 35% (20% until 19 December 2026; see [Combined PDF by record count](#combined-pdf-by-record-count-19-december-2026)). Records beyond that are left out and reported, never the whole file.
- **Cap:** 500 records per run with a ZIP (`ODBatchGenerate.MAX_CONSOLIDATED_RECORDS`); a combined PDF without a ZIP takes up to 2,000 (`MAX_COMBINED_RECORDS`, since 19 December 2026). Larger documents reach the heap budget sooner: with about 10 MB of ZIP budget, 500 files average up to 20 KB each; a 1,000-line quote (237 KB as a PDF) fits about 40 per ZIP. Split those runs, or leave the ZIP off.
- With a trace flag on, the combined PDF took 6 s instead of under 1 s, so leave debug logging off for timings. A synchronous build of the same 200 files (no batch) took 0.9 s for the PDF and 13 s for the ZIP.

### Combined PDF by record count (19 December 2026)

Issue #272. A combined PDF without a ZIP is no longer stopped at 500 records: it takes up to 2,000 (`ODBatchGenerate.MAX_COMBINED_RECORDS`) and its heap and CPU budgets decide what fits. The HTML heap ratio was set from these runs.

`ODBatchGenerate.run` with `combinedPdf` and `perRecordFiles = false` (no file per record, one chunk, everything in `finish`), native renderer, Developer Edition scratch org (API 68.0, heap limit 25,000,000 bytes and CPU limit 60 s in `finish`), debug logging off. The figures were read inside `ODConsolidatedOutput.buildCombinedPdf` with `Limits` by a temporary patch that is not in the package. One run per row. "Contact Letter" is the one-page sample; the quote is `Opportunity Quote` on an Opportunity with 25 line items.

| Records              | In the file | Left out | Merged HTML | Peak heap (share of limit) | CPU    | Queries | PDF     | Build (wall) |
| -------------------- | ----------- | -------- | ----------- | -------------------------- | ------ | ------- | ------- | ------------ |
| 500 letters          | 500         | 0        | 0.87 MB     | 1.91 MB (7.6%)             | 1.7 s  | 15      | 0.55 MB | 1.8 s        |
| 1,000 letters        | 1,000       | 0        | 1.74 MB     | 3.78 MB (15.1%)            | 3.0 s  | 25      | 1.11 MB | 3.0 s        |
| 2,000 letters        | 2,000       | 0        | 3.47 MB     | 7.51 MB (30.1%)            | 6.6 s  | 45      | 2.21 MB | 6.8 s        |
| 100 quotes, 25 lines | 100         | 0        | 1.36 MB     | 2.84 MB (11.3%)            | 3.1 s  | 7       | 0.78 MB | 3.2 s        |
| 200 quotes, 25 lines | 200         | 0        | 2.72 MB     | 5.59 MB (22.3%)            | 5.7 s  | 9       | 1.56 MB | 6.1 s        |
| 400 quotes, 25 lines | 400         | 0        | 5.44 MB     | 11.08 MB (44.3%)           | 11.7 s | 13      | 3.12 MB | 12.6 s       |
| 700 quotes, 25 lines | 641         | 59       | 8.73 MB     | 17.70 MB (70.8%)           | 18.7 s | 18      | 4.99 MB | 20.4 s       |

- **Heap.** The peak is where the records' bodies are joined into one page (`String.join`): the bodies and the joined page are both held, 2.03 to 2.20 times the merged HTML in every run. The render and the save stay below it (2,000 letters: 3.85 MB after `Blob.toPdf`).
- **Ratio.** The budget for the merged HTML is now 35% of the free heap (`htmlHeapRatio`; 20% before), so the build peaks at about 71% of the heap limit when the budget is full, as the 700-quote run shows: 641 records filled the 8.73 MB budget, the other 59 were left out with "The combined PDF reached its size limit (heap)." and are `Failed` rows, and the file was saved. With the 20% budget (4.99 MB) the same template stopped at 366 of 400 quotes.
- **What fits.** A one-page letter is about 1,740 characters of merged HTML and a 25-line quote about 13,600, so the 35% budget holds about 5,000 letters or 640 quotes with a 25 MB heap, and about 2,400 letters or 300 quotes if the limit is 12 MB. The 2,000-record cap is reached first for one-page documents.
- **CPU.** 3.0 to 3.5 ms per letter and 28 to 31 ms per quote, merge and render together. The combined PDF stops adding records at 50% of the CPU limit (30 s); the largest run used 18.7 s.
- **Queries.** One query set per 50 records: 45 for 2,000 letters, of 200.

The list-view path, which also saves one file per record: `ODGenerateController.startBatch` for 1,000 letters with a combined PDF and no ZIP ran as one batch job of scope 10 and finished in 353 s with 1,000 files and a combined PDF of 1,000 records, 0 left out. `getBatchProgress` reported the run unfinished for the 5 s between the job completing and the combined PDF being saved.

### Bulk throughput by job count (15 December 2026)

Issue #165. `scripts/bench/bench-throughput.mjs --records 1000 --runs 3 --cleanup`: 1,000 "Contact Letter" sample documents (1 page, native renderer, one File each), split into equal slices across the given number of jobs, in a Developer Edition scratch org (API 68.0) with nothing else running, `main` at b63311e, no trace flag set. Wall time is the first job's `CreatedDate` to the last row's `LastModifiedDate` (1 s resolution). Documents a minute, median of 3 runs (min to max); 0 failed documents in every run except where stated.

| Jobs | Records per job | `batch` (`ODBatchGenerate`, scope 20) | `queueable` (`ODGenerationJob`, enqueued by the script)                         |
| ---- | --------------- | ------------------------------------- | ------------------------------------------------------------------------------- |
| 1    | 1,000           | **214** (205–221), 271–292 s          | 1 of 3 runs failed (Apex CPU time limit, no rows); 202 and 293 in the other two |
| 5    | 200             | 896 (822–968)                         | 938 (882–952)                                                                   |
| 10   | 100             | 938 (923–968)                         | 1,667 (1,017–1,667)                                                             |
| 20   | 50              | 896 (896–896)                         | 3,529 (2,400–3,529)                                                             |
| 40   | 25              | 857 (857–909)                         | 4,615 (4,000–6,667)                                                             |

- The single-job baseline (214 a minute) is within 20% of the 13 December figure (200) and of the 186 measured by hand earlier on 15 December.
- Batch mode stops gaining at 5 jobs: Salesforce runs at most 5 batch jobs at once, so more jobs wait in the flex queue.
- Queueables keep gaining up to 40 jobs in this org, but runs of 9 to 17 s carry 6 to 11% timestamp error, and the gain depends on the org's free asynchronous capacity, which Salesforce does not publish. A busy production org will see less.
- One Queueable with 1,000 records is at the edge of the 60 s asynchronous CPU limit: one run failed before saving a row, and the two that finished took 205 and 297 s. Slices of 200 or fewer finished every time.
- Issue #169, `--mode bulkrun` (one `ODBulkRun.start` call, `Bulk_Parallel_Jobs__c` set to 10, so 10 slices of 100), same org shape and template: **1,667** a minute (1,579–1,714), 35–38 s, 1,000 documents and 0 failures in each of 3 runs.
- Issue #170, `--mode listview` (one `ODGenerateController.startBatch` call, the Apex behind the **Generate Documents** list button, which now starts the run through `ODBulkRun.start`; `Bulk_Parallel_Jobs__c` set to 10, so 10 slices of 100), 19 December 2026, Developer Edition scratch org: **1,538** a minute (1,500–1,579), 38–40 s, 1,000 documents and 0 failures in each of 3 runs. With the setting at 1 (the default) the button starts one `ODBatchGenerate` job, as before.

### Bulk parallel jobs default (19 December 2026)

Issue #226: which value of `Bulk_Parallel_Jobs__c` to ship. `node scripts/bench/bench-throughput.mjs --org <alias> --mode bulkrun --records 1000 --runs 3 --cleanup`, with the setting deployed to 1, 5, 10, 20 and 40 in turn: each run is one `ODBulkRun.start` call for 1,000 "Contact Letter" sample documents (1 page, native renderer, one File each), as the list button and the Flow action make it. Developer Edition scratch org (API 68.0) with nothing else running, `main` at 8e2b6a7, no trace flag set. Wall time is the first job's `CreatedDate` to the last row's `LastModifiedDate` (1 s resolution). All 15 runs generated 1,000 documents with 0 failures and no job errors.

| Setting | Jobs started | Records per job | Documents a minute, median (min to max) | Wall time of the 3 runs |
| ------- | ------------ | --------------- | --------------------------------------- | ----------------------- |
| 1       | 1 (batch)    | 1,000           | 197 (194–204)                           | 310, 304, 294 s         |
| 5       | 5            | 200             | 1,176 (1,000–1,200)                     | 51, 50, 60 s            |
| **10**  | 10           | 100             | **1,875** (1,714–2,143)                 | 28, 32, 35 s            |
| 20      | 20           | 50              | 4,000 (3,333–4,286)                     | 18, 15, 14 s            |
| 40      | 40           | 25              | 7,500 (3,529–7,500)                     | 17, 8, 8 s              |

The setting-1 row was measured before issue #518 sized a one-job run from the template's data. One batch job for these letters now runs at about 221 a minute ([Batch scope without a batch size](#batch-scope-without-a-batch-size-19-december-2026)); the rows with several jobs don't use that scope and were not measured again.

**The shipped default is 10.** The reasons, and what the numbers do not show:

- The issue's rule was the smallest value within 15% of the best median. Throughput did not level off in this org, so that rule gives 40, the highest value the setting takes. It was not followed, for the reasons below. Changing the default again is one line in `Document_Settings.Default`.
- The 20 and 40 rows are too short to rank. A run of 8 s timed to the second carries about 12% error, one of the three 40-job runs took twice as long as the others, and the 15 December runs at 40 also differed by 1.5x. The 10 row's runs are 28 to 35 s and within 25% of each other.
- A scratch org with nothing else running is the best case. The jobs of a bulk run share the org's asynchronous Apex capacity with every other job, and Salesforce does not publish how many Queueables an org runs at once. A default of 40 lets one bulk run take 40 of those places in a busy production org; 10 leaves room, and an admin with spare capacity can raise it.
- 10 already meets the target: every run was above 1,500 a minute, 9.5 times the one batch job measured here. It is also the setting the list button was measured at (1,538 a minute, issue #170, above).
- With 10, a run of 50 to 2,000 records uses parallel jobs. A larger run, or one that makes a zip or a combined PDF, uses one batch job (`ODBulkRun`: slices hold at most 200 records), at about 200 a minute. Raise the setting to cover larger runs: 20 covers 4,000 records and 40 covers 8,000.
- Not tested: whether a package upgrade changes the value in an org that already has an earlier version.

Not done: a run in the maintainer's sandbox, and runs on different days. Both would show how much a shared org takes off these figures.

### Batch scope 100 (19 December 2026)

Issue #227 raised the scope limit of `ODBatchGenerate` from 20 to 100 (`MAX_SCOPE`; the default stays 10). `scripts/bench/bench-throughput.mjs --records 1000 --mode batch --jobs 1 --runs 3 --cleanup` at each scope, one after the other in the same Developer Edition scratch org (API 68.0) with nothing else running and no trace flag set: 1,000 "Contact Letter" documents, native renderer, one File each.

| Scope | Chunks | Documents a minute, median (min to max) | Wall      | Failed documents |
| ----- | ------ | --------------------------------------- | --------- | ---------------- |
| 20    | 50     | 195 (190–205)                           | 293–316 s | 0                |
| 100   | 10     | **221** (214–230)                       | 261–280 s | 0                |

- Scope 100 is 1.13 times scope 20: ten chunks wait to be scheduled instead of fifty. The File insert still sets the pace (about 93% of a document's time; see [Per-stage and throughput baselines](#per-stage-and-throughput-baselines-15-december-2026)), so several jobs at once gain far more than a larger scope ([by job count](#bulk-throughput-by-job-count-15-december-2026)).
- No chunk of 100 one-page letters reached the CPU or heap budget of `ODGenerationService.renderAll`, so nothing was handed to a chained `ODGenerationJob`. A chunk of long documents that would pass the budget saves the rest as `Queued` rows for that job instead of failing (`ODBatchGenerateTest.aChunkOf100OnALowCpuBudgetQueuesTheRemainder`).

### Batch scope without a batch size (19 December 2026)

Issue #518. The **Generate Documents** list button and the Flow action with no Batch Size started `ODBatchGenerate` at scope 10 (`DEFAULT_SCOPE`), whatever the template. A run of one batch job is now sized from the template's stored plan (`ODBatchGenerate.estimatedScope`): the records the data budget estimates for one asynchronous transaction, at most 50 (`ESTIMATED_MAX_SCOPE`), and 10 when the template has no stored plan. Eleven of the twelve sample templates get 50; the one without a stored plan gets 10. An explicit batch size (1 to 100) is used as given.

`scripts/bench/bench-throughput.mjs --records 1000 --mode batch --jobs 1 --scope <n> --runs 3 --cleanup` at each scope, one after the other in the same Developer Edition scratch org (API 68.0) with nothing else running and no trace flag set: 1,000 "Contact Letter" documents, native renderer, one File each.

| Scope            | Chunks | Documents a minute, median (min to max) | Wall      | Failed documents |
| ---------------- | ------ | --------------------------------------- | --------- | ---------------- |
| 10 (before)      | 100    | 185 (179–185)                           | 324–335 s | 0                |
| 50 (now)         | 20     | **221** (220–228)                       | 263–273 s | 0                |
| 100 (by request) | 10     | 250 (228–256)                           | 234–263 s | 0                |

- Scope 50 is 1.19 times scope 10 for the same run, and takes about a minute less for 1,000 documents. Scope 100 is 1.35 times scope 10.
- The limit is 50, not 100, because the estimate knows the template's data but not the size of its documents. A chunk of 50 one-page letters used well under the CPU and heap budget of `ODGenerationService.renderAll`; a chunk that would pass it saves the rest as `Queued` rows for a chained `ODGenerationJob` instead of failing, at any scope.
- A template that loads a lot of data for each record gets a smaller scope from the same estimate (`ODBudgetTest.batchScopeComesFromTheEstimate`), where the old default of 10 could be too many.
- Several jobs at once still gain far more than a larger scope ([by job count](#bulk-throughput-by-job-count-15-december-2026)).

### Template Studio preview (15 December 2026)

Issue #166, baseline for issue #48 (preview latency). `scripts/bench/bench-studio.mjs --template "Opportunity Quote" --runs 7` (1 warm-up keystroke discarded), Developer edition scratch org (API 68.0) with the demo data and sample templates, `main` at db8b34b, headless Chromium 160 on Windows 11, home broadband. One space typed at the end of the **Code** editor (one row in the **CSS** editor) per run, timed from the keystroke to the preview's `data-status` becoming `ready`. Median / p95 in ms.

| Quote, editor     | Pages drawn | Keystroke to preview | Wait before the call | Apex round trip | Draw          | Shown query / merge (median) |
| ----------------- | ----------- | -------------------- | -------------------- | --------------- | ------------- | ---------------------------- |
| 1 line, Code      | 1           | **983 / 1,066**      | 614 / 626            | 280 / 341       | 111 / 125     | 31 / 137                     |
| 150 lines, Code   | 12          | **1,735 / 1,867**    | 614 / 619            | 343 / 611       | 722 / 951     | 58 / 185                     |
| 1,000 lines, Code | 30 of 74    | **3,816 / 4,763**    | 609 / 613            | 980 / 1,071     | 2,215 / 3,174 | 274 / 548                    |
| 150 lines, CSS    | 12          | 1,699 / 3,183        | 620 / 622            | 374 / 993       | 723 / 1,568   | 58 / 192                     |

- **Wait before the call** is the Studio's fixed 600 ms debounce (`PREVIEW_DEBOUNCE_MS`): 60% of the time on a one-page record. **Apex round trip** is the `previewDraft` call, which re-plans the query on every keystroke for a draft. **Draw** is the engine drawing every page as a PNG, up to 30 (`MAX_PREVIEW_PAGES`); on the 1,000-line quote it is 58% of the time.
- A CSS edit takes the same path as an HTML edit today: the whole draft goes back to Apex and every page is redrawn. Its p95 is one slow round trip (993 ms) in 7 runs.
- Opening the Studio on the template to the first preview: 3.3 to 4.8 s (one sample per script run).
- An earlier hand-built script on the same day measured 1,001, 2,106 and 4,965 ms (median) for the three quotes in a scratch org that was also running a batch job; read those as upper bounds.
- Issue #172 made the wait adaptive: 150 ms when the last preview (call plus draw) took under 400 ms, otherwise 600 ms, with one `previewDraft` call in flight at a time. In a fresh scratch org on the same day (1-line quote, Code, two script runs, 22 measured keystrokes), a keystroke after a fast preview reached the preview in 470 to 599 ms (median 515). The Apex round trip there was 241 to 728 ms, so before 13 of the 22 keystrokes the previous call plus draw took 400 ms or more and the wait stayed at 600 ms; the run medians were 933 and 1,001 ms. The 400 ms threshold sits at about the median call plus draw for a one-page record, so the gain depends on the org's round trip.

#### First two pages first (issue #171)

The preview now draws the first 2 pages, shows them as `ready`, then draws the rest (up to 30) when the browser is idle or the author scrolls. Same script and settings as above, Code editor, 7 runs, a Developer edition scratch org (API 68.0) with the demo data and sample templates, Chrome 158 (`--channel chrome`) on Windows 11, on a machine running other builds at the same time. **Before** is `main` at b63311e deployed to the same org just before the change. Median / p95 in ms.

| Quote       | Pages shown at `ready` (then drawn) | Keystroke to preview: before | after             | Draw: before  | after         |
| ----------- | ----------------------------------- | ---------------------------- | ----------------- | ------------- | ------------- |
| 1 line      | 1 (1)                               |                              | 920 / 1,028       |               | 39 / 93       |
| 150 lines   | 2 (12)                              | 1,764 / 1,973                | **1,116 / 1,291** | 842 / 1,010   | **126 / 335** |
| 1,000 lines | 2 (30 of 74)                        | 3,637 / 4,675                | **1,807 / 2,369** | 2,123 / 3,006 | **205 / 342** |

- Draw at 150 lines is 126 ms (target 300 ms or less); the p95 is one run that overlapped other work on the machine. At 1,000 lines the layout of all 74 pages still runs before the first page, so draw stays around 200 ms.
- The remaining pages are drawn by a second `renderPngPages` call (`startPage: 2`), which lays the document out again. It runs after the first pages are on screen, so the keystroke-to-preview time does not include it; a newer edit cancels it. `pagesAtReady` in the script output is the count at `ready`.

### Per-stage timings (15 December 2026)

Issue #164. `node scripts/bench/run-stages.mjs --runs 5` (`bench-stages.apex`), Developer Edition scratch org (API 68.0), package source at commit db8b34b, demo data, sample templates and the 1,000 benchmark Contacts. Median of 5 transactions per row, CPU / wall ms; a number in brackets is how many documents the stage handled (one otherwise). `sf apex run` records a debug log, which adds CPU to the Apex-heavy stages, so compare these numbers only with runs of the same script.

| Operation | Size          | Load version | Compile | Plan      | Query             | Merge                 | `prepareHtml` | `Blob.toPdf`        | File insert        | Log insert | Total          |
| --------- | ------------- | ------------ | ------- | --------- | ----------------- | --------------------- | ------------- | ------------------- | ------------------ | ---------- | -------------- |
| merge     | 1 line        | 8 / 21       | 46 / 50 | 0 / 0     | 22 / 41           | 32 / 54               | 2 / 3         | 28 / 35             | 106 / 307          | 6 / 32     | 246 / 572      |
| merge     | 25 lines      | 9 / 22       | 47 / 52 | 0 / 0     | 26 / 55           | 50 / 74               | 2 / 4         | 24 / 24             | 128 / 370          | 6 / 34     | 288 / 623      |
| merge     | 150 lines     | 9 / 21       | 49 / 50 | 0 / 0     | 58 / 80           | 146 / 156             | 2 / 3         | 101 / 119           | 113 / 378          | 6 / 38     | 475 / 801      |
| merge     | 1,000 lines   | 9 / 17       | 55 / 57 | 0 / 0     | 304 / 370         | 832 / 835             | 10 / 10       | 352 / 361           | 104 / 332          | 6 / 31     | 1,721 / 2,169  |
| bulk      | 20 letters    | 8 / 16       | 27 / 30 | 0 / 0     | 14 / 19 (20)      | 64 / 68 (20)          | 8 / 9 (20)    | 155 / 157 (20)      | 1,119 / 4,031 (20) | 14 / 48    | 1,414 / 4,358  |
| bulk      | 200 letters   | 9 / 23       | 27 / 32 | 0 / 0     | 55 / 65 (200)     | 512 / 521 (200)       | 81 / 81 (200) | 1,204 / 1,244 (200) | 1,205 / 5,680 (20) | 15 / 54    | 3,284 / 7,962  |
| bulk      | 1,000 letters | 9 / 25       | 28 / 33 | 0 / 0     | 208 / 227 (1,000) | 2,696 / 2,715 (1,000) | 80 / 79 (200) | 1,435 / 1,435 (200) | 1,261 / 6,092 (20) | 14 / 52    | 5,654 / 10,984 |
| preview   | 1 line        | n/a          | 56 / 57 | 111 / 133 | 23 / 41           | 24 / 34               | n/a           | n/a                 | n/a                | n/a        | 313 / 367      |
| preview   | 25 lines      | n/a          | 47 / 48 | 105 / 126 | 25 / 39           | 37 / 43               | n/a           | n/a                 | n/a                | n/a        | 319 / 355      |
| preview   | 150 lines     | n/a          | 51 / 51 | 101 / 121 | 60 / 76           | 127 / 131             | n/a           | n/a                 | n/a                | n/a        | 556 / 634      |
| preview   | 1,000 lines   | n/a          | 44 / 44 | 109 / 119 | 300 / 363         | 721 / 738             | n/a           | n/a                 | n/a                | n/a        | 2,353 / 2,501  |

- **merge** is the `Opportunity Quote` sample, one document per transaction. A published version brings its query plan, so planning costs nothing; the record query is one SOQL statement at every size. The File insert is the largest wall-time stage up to 150 lines; at 1,000 lines the merge (832 ms CPU) and `Blob.toPdf` (352 ms) pass it.
- **bulk** is the `Contact Letter` sample (one page). Load to merge run for all records in one query set; `Blob.toPdf` for up to 200 and the File and log inserts for 20 (one `ODBatchGenerate` chunk) to stay inside the synchronous CPU limit. Per letter: merge 2.6 to 3.2 ms of CPU, `Blob.toPdf` 6 to 8 ms, File insert 56 to 63 ms of CPU and 200 to 300 ms of wall time. The File insert is 92% of the 20-letter run's wall time.
- **preview** is what `ODTemplateController.previewDraft` does with the quote as an unsaved draft. Planning from describes costs about 105 ms of CPU at every size, a third of the 1-line preview. The total includes `previewDraftWarm`, the real `previewDraft` call made afterwards in the same transaction (95 ms at 1 line, 1,133 ms at 1,000 lines): describes are then cached, so the cold call costs roughly the sum of the other stages.
- **reuse** (`--op reuse`, added after this table) is the Studio's second preview of the same draft: `previewDraft` in a new transaction with the query plan the first preview returned (#229). On the 1-line quote in a Developer edition scratch org (9 runs, 15 December 2026, branch off commit e0a06d1) it used a median of 100 ms of CPU (93 to 111), against 184 ms (166 to 260) for the same cold call without a plan. Planning (98 ms in the `preview` run beside it) drops to nothing; the rest is compiling the draft (44 ms), the record query, `$Brand`, `$User` and `$Org`, and the merge.

### Merge engine CPU (19 December 2026)

Issue #276. `node scripts/bench/run-stages.mjs --op merge --sizes 1,150,1000 --runs 5`, Developer Edition scratch org (API 68.0), demo data and sample templates, `main` at 47593f4 before and the same commit plus the change after, the same org and runner. Median of 5 transactions, CPU ms. The **merge** stage is `ODMergeEngine.render` (body and file name) with `$User` and `$Org`; **query** is `ODDataResolver.resolve`, which this change doesn't touch (its spread is the org's noise).

| Quote       | Merge before | Merge after | Change | Query before | Query after | Heap after (before) |
| ----------- | -----------: | ----------: | -----: | -----------: | ----------: | ------------------- |
| 1 line      |           31 |          26 |   −16% |           26 |          23 | 67,603 (67,621)     |
| 150 lines   |          130 |         104 |   −20% |           59 |          54 | 110,255 (110,170)   |
| 1,000 lines |          702 |         530 |   −25% |          317 |         367 | 349,029 (348,912)   |

The merged HTML is the same size before and after, and the golden-output test (`ODGoldenMergeTest`) passes unchanged.

- **Where the time went.** Each tag costs 30 to 110 µs of CPU, spread evenly: there is no single hot spot. Per tag on the 1,000-line quote (7 copies of one tag per row, a temporary anonymous Apex script): a field path about 45 µs, `{{currency UnitPrice}}` 97 µs, `{{number Quantity 0}}` 62 µs. Apex charges about 1.5 µs for a method call, an `instanceof` or a map lookup, and 4 to 5 µs for `Decimal.format()` or `setScale()`.
- **What changed.** Formatted numbers are cached for the render (`number`, `currency`, numbers printed as they are), keyed by the value itself, so a value with another scale or type never shares text; each cache stops at 2,000 values. Currency codes are looked up once per transaction; a row's currency is looked up once per list, not once per value; a missing field on a record stops at the first lookup; `escapeHtml` no longer calls `String.isEmpty`.
- **How much is the cache.** The demo quote repeats prices (15 products, 7 quantities). With every price, total and quantity unique (the same quote with its values replaced in memory), the render went from 630 to 611 ms, so about 3% of the gain is the other changes and the rest is the cache. Real quotes repeat catalogue prices and small quantities, but a document of all-different amounts gains little.
- **Target not met.** The issue asked for 30%; this is 25% on the merge stage and 12% on query and merge together. The resolver's share (about 310 ms at 1,000 lines) is next: `toMap` costs about 225 µs a line, of which about 85 µs is converting the same `Product2` again for every line that points to it.

### Content hash cost (15 December 2026)

Issue #273. `node scripts/bench/run-stages.mjs --op bulk --runs 5` with the `contentHash` stage (`ODGenerationService.contentHash`: SHA-256 of the format, renderer and merged HTML of the one-page `Contact Letter`), Developer Edition scratch org (API 68.0), package source at commit c25a4b1 plus this change. Median of 5 transactions, CPU / wall ms, for the documents the stage handled.

| Letters in the run | Hashed | `contentHash` | Per document |
| ------------------ | ------ | ------------- | ------------ |
| 20                 | 20     | 5 / 5         | 0.25 ms      |
| 200                | 200    | 37 / 37       | 0.19 ms      |
| 1,000              | 200    | 29 / 29       | 0.15 ms      |

The hash adds 0.15 to 0.25 ms of CPU per document, under 1 ms, against 2.5 to 3.5 ms for the merge and 6 to 9 ms for `Blob.toPdf` in the same runs.

### Skipping unchanged records (19 December 2026)

Issue #274. With `skipUnchanged`, a bulk run leaves out a record whose merged document has the content hash of its newest generated file of the template: nothing is rendered or saved for it.

Developer Edition scratch org (API 68.0), native renderer, 1,000 benchmark Contacts (`scripts/bench/bench-batch-seed.apex`), `Bulk_Parallel_Jobs__c` at 1, so every run is one batch job. The template is a copy of the "Contact Letter" sample without its `{{date $Today}}` line: the sample prints today's date, so it stores no content hash and is never skipped. Each run is `ODBatchGenerate.run(templateId, ids, 100, options)` with `skipUnchanged` unless the row says otherwise, on the same 1,000 records, one after the other. Job time is the batch job's `CreatedDate` to `CompletedDate`, in whole seconds.

| Run                                         | Since the run before                 | Job time      | Chunks | New Files | New generations |
| ------------------------------------------- | ------------------------------------ | ------------- | ------ | --------- | --------------- |
| 1. First run                                | nothing to compare with              | 321 s         | 10     | 1,000     | 1,000           |
| 2 to 4. Again, three times                  | nothing changed                      | 5 s, 6 s, 5 s | 10     | 0         | 0               |
| 5. Again                                    | 10 Contacts renamed                  | 7 s           | 10     | 10        | 10              |
| 6. Again                                    | the files of 5 other records deleted | 6 s           | 10     | 5         | 5               |
| 7. From the list view (`startBatch`)        | nothing changed                      | 27 s          | 100    | 0         | 0               |
| 8. `ODBatchGenerate.run` with a scope of 10 | nothing changed                      | 21 s          | 100    | 0         | 0               |

- A repeated run of 1,000 unchanged records finishes in 5 to 6 s with one job and creates no File and no `Document_Generation__c` row, against 321 s to generate them. The target was under 30 s.
- The list view starts its batch job with the default scope of 10, so the same run is 100 transactions and takes 21 to 27 s, most of it the platform's time between chunks. The Flow action with **Batch Size** 100 gets the 5 to 6 s.
- A changed record and a record whose file was deleted are generated again, and only those.
- After run 7, `getBatchProgress` with `skipUnchanged` reported 1,000 skipped, 0 succeeded and 0 failed, with 10 queries and 191 ms of CPU.
- In a browser, the bulk page with 20 of these Contacts selected, 10 of them renamed since their last letter, finished after 7 s with "Finished: 10 generated, 10 unchanged and skipped."

### Per-stage and throughput baselines (15 December 2026)

Where the time goes in bulk, how far parallel jobs take it, and what was measured and found not to help, so the next optimisation targets the right stage.

**Setup.** Developer edition scratch org (API 68.0), package source at commit db8b34b, demo data and sample templates, 1,000 benchmark Contacts, the "Contact Letter" sample (one page, native renderer), debug logging off. Server stages were timed by a temporary REST class deployed to that scratch org only (not in the repository), which calls the package's own classes and reads `Limits.getCpuTime()` and `System.currentTimeMillis()` around each stage. Each stage row is the median of 3 or 4 requests. Throughput runs are 1,000 documents, timed from the start of the first job to the last `Document_Generation__c` row saved; every run ended with 1,000 Succeeded and 0 errors. Studio timings: headless Chromium (Playwright) on Windows 11, home broadband, 4 to 7 measured runs a row.

**Caveats.** One org, one evening, small samples. Throughput timestamps have 1 s resolution, so the 20 s and 36 s runs carry about 5% error. Parallel capacity in a scratch org does not predict production: a busy org shares its asynchronous capacity with other jobs, and the two 40-job runs below differed by 1.5x in the same org.

Per document in bulk, inside one transaction:

| Stage                                             | Per document               | Measured as                                                    |
| ------------------------------------------------- | -------------------------- | -------------------------------------------------------------- |
| Query and merge, 20 records in one call           | 4.2 ms CPU                 | 83 to 88 ms for 20                                             |
| Query and merge, 200 or 1,000 records in one call | 1.7 ms CPU                 | 318 to 346 ms for 200; 1,447 to 1,804 ms for 1,000 (7 queries) |
| `Blob.toPdf`, one call per document               | 7.5 ms                     | 1,425 to 1,662 ms for 199                                      |
| `ContentVersion` insert, 20 in one DML            | **276 ms wall, 62 ms CPU** | 5,200 to 6,335 ms for 20                                       |
| `ContentVersion` insert, one DML each             | 290 ms wall, 63 ms CPU     | 5,404 to 6,421 ms for 20                                       |
| `ContentVersion` insert, 100 in one DML           | 320 ms wall, 55 ms CPU     | 30.4 and 33.9 s for 100                                        |
| `Document_Generation__c` log row                  | 1 to 3 ms                  | 45 to 151 ms for 20                                            |
| `generateAll`, 20 documents, whole pipeline       | 248 ms wall, 73 ms CPU     | 4,428 to 5,878 ms wall for 20                                  |

The File insert is about 93% of a bulk document's time and 62 of its 73 ms of CPU. Merge and render together are under 12 ms, so no change to merge or render can make bulk more than about 1.05x faster while every document is saved as a File.

Throughput, 1,000 documents:

| Run                                                              | Wall        | Documents a minute | Against one batch job |
| ---------------------------------------------------------------- | ----------- | ------------------ | --------------------- |
| 1 `ODBatchGenerate` job, scope 20 (the maximum then)             | 331 s       | **186**            | 1x                    |
| 5 `ODBatchGenerate` jobs at once, scope 20                       | 75 s        | 800                | 4.3x                  |
| 10 `ODGenerationJob` Queueables at once, 100 records each        | 36 s        | 1,667              | 9x                    |
| 20 Queueables at once, 50 records each                           | 23 s        | 2,609              | 14x                   |
| 40 Queueables at once, 25 records each, two runs                 | 20 and 31 s | 3,000 and 1,935    | 16x and 10x           |
| 1 batch job, scope 200 (scope limit bypassed by the bench class) | 249 s       | 241                | 1.3x                  |
| 5 batch jobs at once, scope 200                                  | 72 s        | 833                | 4.5x                  |

The single batch job spends about 1.4 s per chunk waiting to be scheduled (50 chunks of about 5.2 s of work in 331 s). Parallel jobs were started directly by the bench class; the product does not fan out a bulk run yet.

Studio preview, keystroke in the code editor to the preview redrawn (`odTemplateStudio`, Opportunity Quote sample):

| Record                     | Pages drawn | Keystroke to preview, median (p95) | Wait before the Apex call | Apex round trip | Draw     |
| -------------------------- | ----------- | ---------------------------------- | ------------------------- | --------------- | -------- |
| Quote, 1 line              | 1           | **1,001 ms** (1,396)               | 619 ms                    | 308 ms          | 85 ms    |
| Quote, 150 lines           | 12          | 2,106 ms (2,490)                   | 611 ms                    | 358 ms          | 1,191 ms |
| Quote, 1,000 lines         | 30 of 74    | 4,965 ms (5,302)                   | 619 ms                    | 893 ms          | 3,242 ms |
| Quote, 150 lines, CSS edit | 12          | 1,839 ms (2,005)                   | 620 ms                    | 371 ms          | 839 ms   |

The wait before the call is the fixed debounce. On the 1-line quote `previewDraft` used 177 ms of CPU: planning the query 100 ms (it is re-planned on every keystroke for a draft), compiling 16 ms, `$Brand`, `$User` and `$Org` 19 ms (4 queries), the record query 18 ms and the merge 6 ms. Drawing costs about 100 ms a page, up to 30 pages. Opening the Studio to the first preview took 4.0 to 4.5 s.

**Measured, no gain:**

- **Batching `ContentVersion` inserts in one DML.** 276 ms a File for 20 in one statement against 290 ms one at a time, and 320 ms each for 100 in one statement: 1.0x. `ODBatchGenerate` already inserts a chunk's Files in one DML.
- **Platform Cache for compiled templates.** Compiling the sample quote costs 16 to 20 ms of CPU once per transaction (under 0.1 ms a document in bulk). The org had no default Platform Cache partition (`Cache.Org.put` throws "A default partition was not found"), so the cache never hits; a packaged partition gets no capacity until an admin allocates some, and Developer and scratch orgs have none.
- **A larger scope when jobs already run in parallel.** Scope 200 lifts one batch job from 186 to 241 a minute (1.3x), but with 5 jobs at once it gives 833 against 800 at scope 20, within the run-to-run spread.

## Agent token budgets

What an agent (Claude Code through `od mcp`, an Agentforce agent, or any HTTP client) has to read to write a template and generate it. Fewer bytes mean fewer tokens and cheaper, faster runs. These figures are the baseline, so a later change that bloats a response shows up here.

**Method.** `node scripts/bench/bench-agent-tokens.mjs --org <alias> --record <opportunity Id>`, run on 19 December 2026 against a fresh Developer edition scratch org (API 68.0) with the demo data and the sample templates. The script uses the `od` CLI's `sf` session and never prints the token. It counts the UTF-8 bytes of each response body (and of each request body in the end-to-end task) and estimates tokens as **bytes / 4**, a rough rule for English and JSON. Real tokenizers differ by perhaps 20% either way, so compare rows with each other rather than reading them as exact. Local files are counted as committed.

| What                                  |   Bytes | Tokens (bytes / 4) |
| ------------------------------------- | ------: | -----------------: |
| Opportunity: sObject describe         |  71,429 |             17,857 |
| Opportunity: compact describe         |   2,404 |                601 |
| Account: sObject describe             | 115,035 |             28,759 |
| Account: compact describe             |   4,317 |              1,079 |
| OpportunityLineItem: sObject describe |  29,218 |              7,305 |
| OpportunityLineItem: compact describe |     535 |                134 |
| `docs/contracts.md`                   | 369,714 |             92,429 |
| `docs/agent-guide.md`                 |   8,179 |              2,045 |
| `llms.txt`                            |   1,245 |                311 |
| validate (`/lint?verbose=1`)          |     218 |                 55 |
| lint (`/lint`, terse)                 |     120 |                 30 |

- **Compact describe** is `GET /opendocs/v1/describe/<path>` (`od describe`, `od_describe`, and the Describe Fields for Template action uses the same list). It is 27 to 55 times smaller than `GET /services/data/vXX.X/sobjects/<object>/describe`, because it keeps only what a merge tag needs: API name and type, lookups by relationship name, and child relationships.
- **The agent guide** is 2.2% of the contract (45 times smaller) and holds the whole tag grammar and every helper. `llms.txt` points agents to it first.
- **Validate and lint** were measured on a 435-byte template with one misspelt field. The terse form saves about 45% here. The saving grows with the number of problems, because each verbose entry repeats key names.

**End-to-end task.** The task is to write a short Opportunity quote (root fields, a lookup and a line item loop, with one misspelt field), check it, save it, publish it and generate it for one opportunity.

| Way                                                                                                                                                 | Calls |   Bytes | Tokens (bytes / 4) |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----: | ------: | -----------------: |
| Compact: read `agent-guide.md`, compact describe of `Opportunity` and `Opportunity.OpportunityLineItems`, terse lint, save draft, publish, generate |     6 |  13,159 |              3,290 |
| Full: read `contracts.md`, sObject describes of Opportunity and OpportunityLineItem, verbose validate, save draft, publish, generate                |     5 | 472,500 |            118,125 |

The compact way costs **36 times fewer tokens**. The agent guide is 62% of the compact total, and the six calls add 4,980 bytes (sent and received): describe 2,404 and 535, lint 435 sent and 120 received, save 435 and 231, publish 44 and 148, generate 71 and 557. The generation succeeded. The template `OD Bench Agent Quote` stays in the org.

**Limits that keep these numbers down.** `scripts/test/agent-guide.test.mjs` fails `npm run verify` when `docs/agent-guide.md` grows past 8 KB (8,192 bytes), and `scripts/test/llms-txt.test.mjs` fails it when `llms.txt` reaches 2 KB (2,048 bytes). Re-run the script after changing a describe, lint or REST response shape, and update this table.

### Max line items beyond 5,000 (19 December 2026)

Issue #40. One Opportunity Quote (the sample template) for Opportunities with 2,500 to 25,000 line items, in a Developer Edition scratch org (API 68.0) with nothing else running, `main` at 4f15684, **Max Child Rows raised from 5,000 to 25,000**. Apex side: `scripts/bench/bench-max-lines.mjs`, each operation in its own synchronous transaction, median of 3 runs (1 run at 10,000 and 25,000). `prepare` is the server half of an in-browser generation (`ODGenerateController.prepare`: load the data, merge the HTML). Browser side: `bench-browser.mjs --runs 3 --warmup 1`, headless Chromium.

| Lines  | Merged HTML  | `prepare`: CPU of 10 s | Heap    | Query rows of 50,000 | In-browser: pages, click to file in hand, to saved File | Native renderer (with the fix for #538) |
| ------ | ------------ | ---------------------- | ------- | -------------------- | ------------------------------------------------------- | --------------------------------------- |
| 2,500  | 0.94 M chars | 3.0 s                  | 0.99 MB | 4,008                | not run                                                 | **568 KB PDF**, 3.6 s CPU               |
| 5,000  | 1.87 M chars | 4.9 s                  | 1.93 MB | 9,008                | 359 pages, 3.6 s (13 December)                          | **1.13 MB PDF**, 7.9 s CPU              |
| 7,500  | 2.81 M chars | 7.8 s                  | 2.86 MB | 14,008               | **537 pages**, 9.5 s, 13.9 s (2 of 3 runs; see below)   | Fails: Apex heap size too large         |
| 10,000 | 3.75 M chars | 10.3 s                 | 3.81 MB | 19,008               | **716 pages**, 17.5 s, 25.6 s (3 of 3 runs)             | Fails: Apex heap size too large         |
| 25,000 | not merged   | stopped by the guard   |         | 35,005               | The card offers background generation, which then fails | Queued, then fails in the background    |

- **Result by the rule of metric 4** (complete, not cut off, under 80% of the CPU and heap limits): **7,500 lines in the browser** (78% of the CPU limit, 29% of the heap) and **5,000 lines native** (79% of the CPU limit).
- **10,000 lines complete in the browser** in every run, with every line in the PDF (716 pages, twice the 359 of 5,000 lines), but the merge uses the whole synchronous CPU limit: 10.3 s measured in `prepare`, 7.3 to 8.2 s as the component's merge step. Treat it as the edge, not as a supported size: a slower moment in the org ends it with a CPU limit error.
- The cost is linear: about 1 ms of CPU, 380 bytes of heap and 375 characters of HTML for each line, and 1.9 query rows (the line item and its product).
- **Native renderer.** On `main` the native renderer failed from 2,500 lines with `System.LimitException: Regex too complicated`: its flexbox and grid check read the whole HTML with one regex, and Apex stops a regex after about a million characters. Issue #538 has the fix; the native column was measured with it deployed. With it, 7,500 lines and more fail on the heap limit instead, so 5,000 is the native ceiling for this template in one synchronous transaction.
- **In-browser at 7,500 lines:** one of the three runs rendered the PDF (537 pages) and then failed in the save step after about two minutes. The other two saved in 2.8 and 3.4 s. A PDF of this size goes through the upload bridge; the failed run's cause was not captured.
- **25,000 lines** do not fit one transaction: line items and products together pass the 50,000 query rows. The guard sees it. `prepare` returns `background: true`, the native call returns `Queued`, and the background job ends as `Failed` with "This record's data is too large for one transaction: the OpportunityLineItems list needs more query rows than this transaction has left. Load fewer rows: fewer records in the template's lists, or a lower Max Child Rows setting." No limit error reaches the user.
- **At the default Max Child Rows (5,000)** the 10,000-line Opportunity gives a document with the first 5,000 lines and the truncation warning: 6.0 s of CPU and 1.93 MB of heap in `prepare`.
- **Guidance for admins:** leave Max Child Rows at 5,000 for documents that must also work with the native renderer or in automation. For in-browser documents it can go up to 7,500 with room to spare. Above 10,000 rows in one list, split the document.

### Record page load cost (19 December 2026)

Issue #47. `scripts/bench/bench-page-load.mjs --record-name "[OD Demo] Quote 25 lines" --runs 30` on the Opportunity record page of the Open Documents app (`OD_Opportunity_Record_Page`), first as shipped and then with the Generate component (`odGenerateDocument`) taken off the same page, in the same Developer Edition scratch org (API 68.0), headless Chromium. 30 cold loads (fresh browser context, empty cache) and 30 warm loads (the same context again) of each. Time is from the start of the navigation until the record header and the first detail field are on screen.

| Load | Page           | Fastest | Fastest quarter (p25) | Median | Slowest | Requests | Bytes    |
| ---- | -------------- | ------- | --------------------- | ------ | ------- | -------- | -------- |
| Cold | With Generate  | 1.86 s  | 1.99 s                | 3.10 s | 5.06 s  | 178      | 10.63 MB |
| Cold | Without        | 1.71 s  | 1.88 s                | 2.84 s | 4.11 s  | 174      | 10.49 MB |
| Cold | **Difference** | 0.15 s  | **0.12 s**            | 0.25 s |         | 4        | 137 KB   |
| Warm | With Generate  | 1.00 s  | 1.14 s                | 2.00 s | 4.86 s  | 155      | 0.27 MB  |
| Warm | Without        | 0.92 s  | 1.00 s                | 1.95 s | 3.04 s  | 148      | 0.28 MB  |
| Warm | **Difference** | 0.08 s  | **0.14 s**            | 0.05 s |         | 7        | none     |

- **The component costs about 0.1 to 0.25 s cold and 0.05 to 0.15 s warm.** The page itself varies by 1 s and more from run to run in both variants (loads fall into a fast group and a slow group about a second apart), so the difference is smaller than the noise and the 100 ms target is neither met nor missed with confidence. An earlier comparison of 10 loads each gave +30 to +75 ms inside the fast group.
- **On load the component makes 3 Apex calls** in every run: `ODGenerateController.getTemplates`, `getPacks` and `getHistory`. It shows its Generate button a median of 9 ms after the page is ready.
- **Engine: 0 requests and 0 bytes** on every load of both pages. The engine starts on a signal of intent, as in metric 6.
- The 137 KB more on a cold load is the component's own code and its three responses. On a warm load it comes from the browser cache.
- To reduce the cost further, the three Apex calls could become one. Not done here.

### Time to first document (19 December 2026)

Issue #39. `scripts/bench/bench-first-document.mjs --package <04t id>` in three new Developer Edition scratch orgs (API 68.0, with Salesforce's sample data), one run each, headless Chromium, unlocked package version 0.2.0-2. Before the stopwatch, the script creates the record a real org already has (an Opportunity with three line items) and installs the package. The stopwatch starts when the installer reports success. Then: the **Open Documents Admin** permission set by CLI, log in and open the Open Documents app, **Install sample templates** on the home page, the Opportunities tab, the All Opportunities list view, the Opportunity, the template picker, **Opportunity Quote**, **Generate**. It stops when the Generate component reports the document done.

| Step                                              | Run 1      | Run 2      | Run 3      | Median     |
| ------------------------------------------------- | ---------- | ---------- | ---------- | ---------- |
| Package install (before the stopwatch)            | 42.9 s     | 54.5 s     | 46.7 s     | 46.7 s     |
| Assign the permission set (CLI)                   | 3.9 s      | 6.4 s      | 9.5 s      | 6.4 s      |
| Log in and open the app until the home page shows | 16.6 s     | 14.3 s     | 12.3 s     | 14.3 s     |
| Install sample templates (1 click)                | 2.4 s      | 3.6 s      | 3.5 s      | 3.5 s      |
| To the Opportunity (4 clicks)                     | 9.7 s      | 9.6 s      | 9.7 s      | 9.7 s      |
| Pick the template and generate (3 clicks)         | 2.1 s      | 2.9 s      | 2.9 s      | 2.9 s      |
| **Install finished to document done**             | **34.7 s** | **36.8 s** | **37.9 s** | **36.8 s** |
| Clicks                                            | 8          | 8          | 8          | 8          |

- **Time: 37 s against a target of 5 minutes.** With the install, a new org has its first document about a minute and a half after the install starts. A person reads the screen between clicks, which a script does not; the figure is the product's share of the time.
- **Clicks: 8, the limit of the target.** Two of them are the list view picker and **All Opportunities**: a new user's Recently Viewed list is empty. With the record in that list it is 6, as on 13 December.
- The 1-page PDF was rendered in the browser in every run (`data-renderer` "In_Browser", `data-od-state` "done").
- **Not confirmed: the File on the record.** After the stopwatch the script looks for the File with a query (`ContentDocumentLink` of the Opportunity). It found none in these three runs, although the component reported done. The same check found the PDF (14 KB) in two runs in orgs that had existed for some minutes: one with this package version and one with `main` deployed from source. Runs 1 and 2 could have opened another Opportunity of the same name (sample data has such pairs); the script now creates its own and checks the address of the page, and run 3 had both. The Dev Hub's daily scratch org limit ran out before a fourth org could be kept for inspection, so the cause is open. Repeat the run and look at the record's Files before quoting the figure as "saved in Files".
- `main` has moved on from 0.2.0-2: its Open Documents app has no Opportunities tab. There the script opens the record by its address and reports `recordOpenedBy: "url"` (no click counted), so its click count is not comparable with the table above. Repeat on the next package version.

## Salesforce limits that bound these numbers

From the scratch org, API 68.0, measured on 12 December 2026 (`Limits.getLimitCpuTime()`, `Limits.getLimitHeapSize()` in a synchronous anonymous transaction): CPU 10,000 ms, heap 10,000,000 bytes. A third party also reports that Salesforce raised asynchronous heap to 25 MB in Winter '27 [C]; confirm in the current Apex limits documentation before relying on it. The contract's note that a Lightning request carries about 4 MB of base64 is our working assumption and is not re-verified here.

An uncatchable `System.LimitException` aborts a whole transaction, so `scripts/bench/run-native.mjs` runs each size in its own transaction.
