# Benchmarks

Scripts that measure the numbers in [docs/benchmarks.md](../../docs/benchmarks.md). Run them in a scratch org with the demo data loaded.

## Setup

```sh
sf org create scratch --definition-file config/project-scratch-def.json --alias od-bench --target-dev-hub <dev-hub> --duration-days 1
sf project deploy start --source-dir force-app --target-org od-bench
sf apex run --file scripts/seed/seed-demo-data.apex --target-org od-bench
```

The seed script creates `[OD Demo] Quote 1 line`, `… 5 lines`, `… 25 lines`, `… 150 lines` (about 10 pages), `… 200 lines` and `… 1000 lines`. Remove everything again with `scripts/seed/cleanup-demo-data.apex`.

## Native renderer (`Blob.toPdf`)

`bench-native.apex` queries each demo quote (user mode), merges a quote template and renders it with `Blob.toPdf`. It uses no Open Documents classes: the merge is inlined. Once `ODMergeService` exists, replace the `merge` block with `ODMergeService.mergeDraft(...).html`.

One transaction, all four sizes:

```sh
sf apex run --file scripts/bench/bench-native.apex --target-org od-bench
```

Look for the `OD_BENCH {…}` lines in the debug log. Fields: `lines`, `queryCpuMs`, `mergeCpuMs`, `renderCpuMs`, `totalCpuMs`, the same as `…WallMs`, `htmlBytes`, `pdfBytes`, `heapBytes`.

For repeatable numbers, run each size in its own transaction several times and take the median. A governor-limit error cannot be caught in Apex, so a size that exceeds a limit would hide the others in a single run:

```sh
node scripts/bench/run-native.mjs --org od-bench --runs 5            # JSON on stdout
node scripts/bench/run-native.mjs --org od-bench --sizes 1000 --runs 3
```

The first render in a transaction is slower (about 0.4 s of CPU for a single line) because the renderer warms up. That is why the 1-line row is not the fastest in the output.

## Per-stage timings (merge, render, save)

`bench-stages.apex` times each step of a native generation with `Limits.getCpuTime()` and `System.currentTimeMillis()`, calling only the package's public classes in the order `ODMergeService` and `ODGenerationService` call them: load version, compile, plan, query, merge, `contentHash`, `prepareHtml`, `Blob.toPdf`, File insert, log insert. (`ODGenerationService` hashes the merged HTML for `Content_Hash__c` when it writes the log; the script times it on its own before rendering.) Use it for a before and after on any change to one of those steps. It needs the demo data, the sample templates (Open Documents home, or `ODSampleInstaller.installSamples()`) and, for `bulk`, the 1,000 benchmark Contacts (`bench-batch-seed.apex`).

```sh
node scripts/bench/run-stages.mjs --org od-bench --runs 5                    # all three operations, JSON on stdout
node scripts/bench/run-stages.mjs --org od-bench --op preview --sizes 1 --runs 7
node scripts/bench/run-stages.mjs --org od-bench --op preview,reuse --sizes 1 --runs 9   # first and second preview of a draft
node scripts/bench/run-stages.mjs --org od-bench --op merge --markdown       # a table for docs/benchmarks.md
```

Each run is one transaction (`sf apex run`), so a limit error in one size cannot hide the others; a failed size reports `failure` and stops its runs.

| `--op`    | Template            | Sizes (default)                                | Stages                                                                                                                                                                          |
| --------- | ------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `merge`   | `Opportunity Quote` | `[OD Demo] Quote N lines`: 1, 25, 150, 1,000   | All ten, one document                                                                                                                                                           |
| `bulk`    | `Contact Letter`    | The first N benchmark Contacts: 20, 200, 1,000 | Load to merge for all N in one query set; `contentHash`, `prepareHtml` and `Blob.toPdf` for up to 200; File and log inserts for up to 20 (one `ODBatchGenerate` chunk)          |
| `preview` | `Opportunity Quote` | The quote, as a draft: 1, 25, 150, 1,000       | What `ODTemplateController.previewDraft` does (compile with no cache, plan from describes, query, merge), then `previewDraftWarm`: the real call, warm, in the same transaction |
| `reuse`   | `Opportunity Quote` | The quote, as a draft: 1, 25, 150, 1,000       | `previewDraft`: the Studio's second preview of the draft, cold, passing the query plan the first preview returned (the runner gets it from one `OP = 'plan'` run per size)      |

The JSON has, per operation and size, `median.stages.<stage>.{cpuMs, wallMs, count}` (`count` is how many documents the stage handled, so divide for a per-document cost), `median.totalCpuMs`, `totalWallMs`, `queries`, `recordQueries`, `dmlRows`, `heapBytes`, `htmlBytes`, `pdfBytes`, and every run in `samples`. `planStored` is true when the version's query plan stored at publish was used (then `plan` is about 0). For `reuse`, `planReused` is true when `previewDraft` used the plan it was given.

- `merge` includes loading `$User`, `$Org` and `$Brand` when the template uses them. The first `Blob.toPdf` in a transaction includes the renderer's warm-up.
- The Files a run saves are tagged with the description `OD bench-stages`. A File can't be deleted in the transaction that created it, so the runner deletes them and their log rows at the end (`OP = 'cleanup'`). If a run is interrupted, run that operation by hand: set `OP` to `'cleanup'` in a copy of the script.
- `sf apex run` always captures a debug log, which adds CPU to Apex-heavy stages (merge most). Compare a before and an after from the same runner and org, not with numbers from other scripts.

## Data resolution costs (heap, CPU and rows per row and per query step)

`calibrate-data.apex` measures what `ODDataResolver` and `ODMergeService` cost per resolved row, per query step and per merged row, compares a keyed query with a parent re-query at 200 and 2,000 parents, and runs the SOQL checks the data models design depends on (repeated child relationships, nested subqueries, `TYPEOF`, `UserFieldAccess`). The results and what they mean are in [architecture.md](../../docs/architecture.md#data-resolution-costs). Use a scratch org: `--seed` creates an Account with 2,000 Contacts and Cases, 200 Accounts with 10 Contacts each and a chain of 51 Accounts, all named `OD Calib …`.

```sh
node scripts/bench/run-calibrate.mjs --org od-calib --seed --op s2   # seed once
node scripts/bench/run-calibrate.mjs --org od-calib --runs 3         # every measurement, medians as JSON
node scripts/bench/run-calibrate.mjs --org od-calib --op chain,list
```

## In-browser renderer (Docify, headless Chromium)

`bench-browser.mjs` logs in with `sf org open --url-only --json` (the URL is read in memory and never printed), opens the record page, optionally picks a template, clicks **Generate** and reads the step timings the component shows. Run it once the Open Documents components are deployed and an active template exists for the object.

```sh
npm i --no-save playwright          # not a project dependency; do not commit it
npx playwright install chromium     # or add --channel chrome below to use installed Chrome

node scripts/bench/bench-browser.mjs --org od-bench \
  --record-name "[OD Demo] Quote 25 lines" --template "Opportunity Quote" --runs 5 > quote-25.json
```

Repeat for the 1, 5, 25, 150, 200 and 1,000-line records. The 1-page and 10-page quote cases in `docs/benchmarks.md` are the 1-line and 150-line quotes (check `pages` in the output).

The output holds `summary.clickToDoneMs` (click on Generate to the finished state, measured by the script), `summary.clickToReadyMs` (click to the moment the rendered file is offered to the user, before the Salesforce File is saved), `summary.engineLoadMs` (`engineInfo().loadMs`) and `summary.steps.{merge,render,save,total}` (the component's own timings), each with `min`, `median`, `p95`, `max`. `samples` has every run.

More options:

- `--hover-ms <n>` hovers over **Generate** for n ms before the click, as a user does. With intent shown and the preview drawn, the component renders the file ahead of the click; `renderedAhead` counts the runs that used that file, and `summary.pageMs` is the click event to the file in hand on the page's own clock (`clickToReadyMs` without Playwright's `clickMs` and `noticeMs`). On a record page the render engine starts on a signal of intent (hover or focus on Generate, the picker or the preview, or choosing a template), so this measures warming. Picking a template with `--template` is itself a signal.
- `--profile` records every Apex call between the click and the end: `Class.method` only (never the request body), bytes sent, start time after the click, wait (request sent to first response byte) and total time. `summary.apex` has the medians per method. The parsing is in `aura-actions.mjs`.
- `--idle-check-ms <n>` first opens the record page in a fresh browser context (empty cache), touches nothing for n ms and reports `idleCheck.engineBytes`: the bytes downloaded for the engine and font static resources. The target is 0.

Without warming, use a record whose object has one template (it is chosen automatically, which is not a signal of intent) and no `--template`, for example `--object Account --record-name "[OD Demo] Acme Corporation Ltd"`. With `--hover-ms 0` the engine then starts at the click.

The selector contract the script relies on is in the header of `bench-browser.mjs` and in [docs/contracts.md](../../docs/contracts.md) ("Timing markup (benchmark contract)"). If the component markup changes, change both.

## Template Studio preview (keystroke to preview)

`bench-studio.mjs` logs in the same way, opens the Template Studio on a template, picks the preview record, opens the **Code** (or **CSS**) tab and types one space at the end of the editor per run. For each keystroke it watches `data-status` on the preview panel (`merging`, `rendering`, `ready`) and reads the times the preview shows (`data-timing`). Afterwards it deletes the spaces it typed and waits for the autosave, so the draft text is as it was (a template without a draft gets one, as it would for a user).

```sh
node scripts/bench/bench-studio.mjs --org od-bench --template "Opportunity Quote" \
  --record-name "[OD Demo] Quote 150 lines" --tab code --runs 7 > studio-150.json
```

Repeat for the 1 and 1,000-line quotes, and once with `--tab css`. `summary.keystrokeToReadyMs` is the key typed to the preview redrawn; it splits into `waitBeforeCallMs` (the Studio's debounce), `serverRoundTripMs` (the `previewDraft` call) and `drawMs` (drawing the pages). Each has `min`, `median`, `p95` and `max`; `summary.shown` has the query, merge, render and round-trip times the Studio shows, `studioOpenToFirstPreviewMs` is opening the Studio to the first preview (once per run of the script), `pagesAtReady` is the number of pages shown when the preview became `ready` (the first 2) and `pagesDrawn` the number drawn by the time the timings are read (the preview draws at most 30; the pages after the second follow when the browser is idle). The median and p95 also go to stderr. Options: `--warmup <n>` (default 1), `--timeout-ms <n>`, `--channel <name>`. The pure helpers are in `studio-timing.mjs`, tested with the other bench tests.

## Data that leaves the org (network capture)

`bench-network.mjs` checks metric 7: that no record data leaves the org on the default paths. It needs the same Playwright setup as the browser benchmark, an active `Opportunity Quote` template and the demo data.

```sh
node scripts/bench/bench-network.mjs --org od-bench --record-name "[OD Demo] Quote 25 lines" > network-25.json
node scripts/bench/bench-network.mjs --org od-bench --path native     # native path only, no browser
```

- **In-browser:** a fresh browser context (empty cache) records every request from opening the record page to `--settle-ms` (default 5 s) after the document is saved, with its host, bytes sent and received, and whether its URL or body holds the record's data (Id, Name, line item names and descriptions). Requests made while logging in are not recorded, because they carry the session token.
- **Native:** runs `bench-network-native.apex`, which calls `ODGenerateController.generateNative` and reads `Limits.getCallouts()`; the script also reads "Number of callouts" from the debug log's cumulative limit usage.

Hosts are classed as `org` (its My Domain label is in the host), `salesforce` (shared Salesforce hosts such as `b.static.lightning.force.com`) or `other`, and printed as patterns (`<org>.my.salesforce.com`), so the output names no org. `pass` is true only when there is no request to an `other` host, no record data on any host but the org's own, the in-browser document was saved, and the native transaction made 0 callouts; the exit code is 1 otherwise. `recordDataSeenOnOrgHosts` above 0 shows the detector works (the org's own requests carry the record).

The host rules live in `network-hosts.mjs`; their tests, and those of `aura-actions.mjs`, `browser-timing.mjs` (how `bench-browser.mjs` splits click to file in hand), `studio-timing.mjs` and `stages-report.mjs` (the parsing and medians of `run-stages.mjs`), run with `node --test "scripts/bench/test/*.test.mjs"`.

## Max document size (in-browser, 5 to 60 MB)

`bench-large-pdf.mjs` measures metric 5. It uploads up to 12 pictures (`OD Bench picture NN`, 1,324 × 1,324 random-pixel JPEGs of about 0.5 MB, made in the browser) and creates templates `OD Bench PDF NN pictures` on Opportunity: NN pictures, one per page, then every line item of the record. The engine embeds each picture as 5 MiB of pixels, so a target of T MB uses T / 5 pictures. Both steps are idempotent.

```sh
npm i --no-save playwright pdf-lib  # neither is a project dependency; do not commit them
npx playwright install chromium

node scripts/bench/bench-large-pdf.mjs --org od-bench --sizes 5,10,20,40,60 --runs 5 --warmup 1 > large-pdf.json
```

Each run starts a new browser, logs in, generates with the component and then:

- reads `data-bytes`, `data-save-path` (`complete` or `upload`), `data-pages` and the step timings;
- reads the peak working set of each browser process from the operating system (Windows and Linux), so `memory.rendererPeakBytes` is the tab's highest memory use in that run;
- downloads the saved File from `/sfc/servlet.shepherd/version/download/<id>`, checks its size, and parses it with pdf-lib to compare the page count (`file.opens`);
- reads `Document_Generation__c.Status__c`;
- deletes the File and empties it from the recycle bin (pass `--keep-files` to keep it). A scratch Developer org has 50 MB of file storage, so a 40 MB and a 60 MB PDF do not fit together.

`prepareResponseBytes` is the size of the Lightning response that carried the merged HTML, for the 4 MB response check. The default record is `[OD Demo] Quote 1000 lines`. `--screenshot-dir <dir>` saves a screenshot when a run fails.

## Consolidated bulk output (ZIP and combined PDF)

Install the sample templates (Open Documents home, or `ODSampleInstaller.installSamples()`), seed the 1,000 benchmark Contacts, then start a run of the first 200 with a ZIP and a combined PDF:

```sh
sf apex run --file scripts/bench/bench-batch-seed.apex --target-org od-bench
sf apex run --file scripts/bench/bench-batch-consolidated.apex --target-org od-bench
```

Change `RECORDS` at the top of the script for other sizes (the cap is 500). Set `PER_RECORD_FILES = false` for a print run: only the combined PDF, with no file per record (`OD_RECORD_FILES` then counts the per-record log rows, which have no file). When the job has finished, and a few seconds more for its `finish` step, print the results:

```sh
sf apex run --file scripts/bench/bench-batch-consolidated-result.apex --target-org od-bench
```

`OD_JOB` has the batch job's wall time; each `OD_CONSOLIDATED` line has a file's format, record count, size in bytes, build time and the time from job start to the file being saved. Leave debug logging off for timings: a trace flag makes the `finish` step several times slower.

## Bulk throughput (documents a minute)

`bench-throughput.mjs` measures metric 3. It needs the sample templates (Open Documents home, or `ODSampleInstaller.installSamples()`) and the 1,000 benchmark Contacts (`sf apex run --file scripts/bench/bench-batch-seed.apex --target-org od-bench`). It renders the "Contact Letter" sample with the default renderer (native unless a hosted renderer is set up).

```sh
node scripts/bench/bench-throughput.mjs --org od-bench --records 1000 --mode batch --jobs 1 --scope 20 --runs 3 --cleanup > batch-1.json
node scripts/bench/bench-throughput.mjs --org od-bench --mode queueable --jobs 5,10,20,40 --runs 3 --cleanup > queueable.json
```

For each job count and run it starts the work with anonymous Apex, splitting the records into equal slices:

- `--mode batch` starts one `ODBatchGenerate` job per slice with `--scope` records per transaction (clamped to 1–100, as in the product).
- `--mode queueable` enqueues one `ODGenerationJob` per slice (at most 50 from one transaction). `--scope` is not used.
- `--mode bulkrun` makes one `ODBulkRun.start` call for all the records, the way the product fans out: it uses as many `ODGenerationJob` slices as the org's `Bulk_Parallel_Jobs__c` setting allows (25 to 200 records a slice), or one `ODBatchGenerate` job when the setting is 1 or the slices would hold more than 200 records. Its `jobsStarted` counts every slice's job. Set the setting in Document Settings first; `--jobs` only labels the results, and each run reports the setting as `parallelJobs`. `--scope` is not used.
- `--mode listview` makes one `ODGenerateController.startBatch` call for all the records (at most 2,000): the Apex the Generate Documents list button calls. It starts the run through `ODBulkRun.start`, so it slices like `bulkrun` and reports `parallelJobs` the same way. `--scope` is not used.

It then polls (`--poll-s`, default 5) until no `ODBatchGenerate` or `ODGenerationJob` job created since the start is pending and no `Document_Generation__c` row of the template is Queued or Running, or `--timeout-s` (default 1,800) passes. The JSON on stdout has, per job count, every run's `documents` (Succeeded rows), `failures` (records without one), `wallSeconds` (the first started job's `CreatedDate` to the last row's `LastModifiedDate`) `documentsPerMinute` and `jobFailures` (why a started job failed, for example a governor limit before any row was saved), and a `summary` with the median, min and max. Progress goes to stderr. `--cleanup` deletes each run's rows and Files after measuring it and empties them from the recycle bin, so runs do not fill the org's file storage. Other options: `--records` (default 1,000), `--template` (default `Contact Letter`).

Read the numbers with care:

- `CreatedDate` and `LastModifiedDate` have 1 s resolution, so a 20 s run carries about 5% error.
- The result depends on how much asynchronous capacity the org has free. Salesforce runs at most 5 batch jobs at once and does not publish how many Queueables run in parallel; other jobs in the org, and other orgs on the same instance, change the result. Run each case three times and report the spread.
- Rows from other generations of the same template started during a run are counted with it, so do not generate with that template while the benchmark runs.

## Max line items (2,500 to 25,000 lines in one document)

`bench-max-lines.mjs` measures the Apex side of metric 4 above the demo data's 1,000 lines. It needs the demo data and the sample templates, and Max Child Rows (Document Settings) at least as high as the largest size, or the list is cut off.

```sh
node scripts/bench/bench-max-lines.mjs --org od-bench --lines 2500,5000,7500,10000 --seed --runs 3 > lines.json
```

- `--seed` creates `[OD Demo] Quote <N> lines` for each size first (`bench-lines-seed.apex`, 2,000 lines a transaction, so 10,000 lines take five).
- For each size and run it runs `bench-lines.apex` in a transaction of its own, once per operation (`--ops prepare,native`): `prepare` is `ODGenerateController.prepare`, the server half of an in-browser generation; `native` is `ODGenerationService.generate` with the native renderer.
- The output has `cpuMs`, `heapBytes`, `queryRows`, `queries`, `htmlChars`, `rows` and `pdfBytes` for each, with the median. A limit error can't be caught in Apex, so it is reported as `failure` for that size and the others still run.
- When `native` is `Queued` (the data is too large for a synchronous transaction) the script waits up to `--wait-s` for the background job and reports its generation as `background`.

For the in-browser renderer, run `bench-browser.mjs` on the same records with a longer limit:

```sh
node scripts/bench/bench-browser.mjs --org od-bench --record-name "[OD Demo] Quote 10000 lines" \
  --template "Opportunity Quote" --app Open_Documents --runs 3 --timeout-ms 300000 > browser-10000.json
```

## Record page load (cost of the Generate component)

`bench-page-load.mjs` measures metric 8: what the Generate component adds to a record page. It opens the record in a fresh browser context (cold) and again in the same context (warm), and times the navigation until the record header and the first detail field are on screen.

```sh
node scripts/bench/bench-page-load.mjs --org od-bench --record-name "[OD Demo] Quote 25 lines" --runs 30 --label with > with.json
```

To compare, take the `odGenerateDocument` component off the record page (for Opportunity, `flexipages/OD_Opportunity_Record_Page`), deploy only that page to the org, run again with `--label without`, then deploy the shipped page again. Do not commit the edited page.

The output has `cold` and `warm` summaries (`readyMs`, `componentMs`, `idleMs` with min, median and max; `requests`, `transferBytes`, `engineRequests`, `engineBytes`; `apex` with the calls per method) and every run in `samples`. `engineBytes` must be 0. Page loads vary by a second and more between runs, so use 30 runs and compare the fastest quarter as well as the median.

## Time to first document (fresh org)

`bench-first-document.mjs` measures metric 1 in a new scratch org. Use a new org for each run and delete it afterwards.

```sh
sf org create scratch --definition-file config/project-scratch-def.json --alias od-first --target-dev-hub <dev-hub> --duration-days 1
node scripts/bench/bench-first-document.mjs --org od-first --package <04t id> > first-1.json
sf org delete scratch --target-org od-first --no-prompt
```

A new org's domain can take a few minutes to resolve; if the login fails, wait and run it again (leave out `--package` once the package is installed).

What it does, in order:

1. Before the stopwatch: `bench-first-document-seed.apex` creates an Account and an Opportunity with three line items (or pass `--record-id`), then `sf package install` (`installS`).
2. The stopwatch starts. The permission set by CLI (`--permset`, default `Open_Documents_Admin`), log in, open the Open Documents app.
3. Clicks, each counted: **Install sample templates**, the Opportunities tab, the list view picker and **All Opportunities** when the record is not in the list shown, the record, the template picker, the template (`--template`, default Opportunity Quote), **Generate**.
4. The stopwatch stops when the Generate component reports done (`totalS`; `steps` has each part).
5. After the stopwatch it looks for the File on the record by query (`fileSaved`, `fileBytes`). The exit code is 1 when the document did not finish or no File was found.

When the app has no Opportunities tab, the record is opened by its address and the output says `recordOpenedBy: "url"`; the clicks a user needs to get there are then not counted. `--samples-installed` skips the first click in an org that has the sample templates already.

## Measuring the other benchmarks

`docs/benchmarks.md` lists the exact method for each metric, including the ones these scripts do not cover (engine download size, and bulk throughput through the hosted renderer, which needs a deployed render service).

## Agent token budgets

`bench-agent-tokens.mjs` measures the bytes, and tokens estimated as bytes / 4, that an agent reads: sObject describe against the compact describe for Opportunity, Account and OpportunityLineItem, `contracts.md` against `agent-guide.md`, verbose validate against terse lint, and an end-to-end task that writes, checks, saves, publishes and generates one template. It uses the `od` CLI's `sf` session and prints a Markdown table (`--json` for the raw rows). It saves, publishes and generates `OD Bench Agent Quote` once, so run it in a scratch org.

```sh
node scripts/bench/bench-agent-tokens.mjs --org od-bench --record <opportunity Id>
```
