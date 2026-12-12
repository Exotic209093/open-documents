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

## In-browser renderer (Docify, headless Chromium)

`bench-browser.mjs` logs in with `sf org open --url-only --json` (the URL is read in memory and never printed), opens the record page, optionally picks a template, clicks **Generate** and reads the step timings the component shows. Run it once the Open Documents components are deployed and an active template exists for the object.

```sh
npm i --no-save playwright          # not a project dependency; do not commit it
npx playwright install chromium     # or add --channel chrome below to use installed Chrome

node scripts/bench/bench-browser.mjs --org od-bench \
  --record-name "[OD Demo] Quote 25 lines" --template "Opportunity Quote" --runs 5 > quote-25.json
```

Repeat for the 1, 5, 25, 150, 200 and 1,000-line records. The 1-page and 10-page quote cases in `docs/benchmarks.md` are the 1-line and 150-line quotes (check `pages` in the output).

The output holds `summary.clickToDoneMs` (click on Generate to the finished state, measured by the script) and `summary.steps.{merge,render,save,total}` (the component's own timings), each with `min`, `median`, `p95`, `max`. `samples` has every run.

The selector contract the script relies on is in the header of `bench-browser.mjs` and in [docs/contracts.md](../../docs/contracts.md) ("Timing markup (benchmark contract)"). If the component markup changes, change both.

## Measuring the other benchmarks

`docs/benchmarks.md` lists the exact method for each metric, including the ones these scripts do not cover (time to first document, bulk throughput, engine download size).
