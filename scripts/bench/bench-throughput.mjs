#!/usr/bin/env node
// Bulk throughput: starts generation for the 1,000 benchmark Contacts with anonymous Apex, polls
// until no Open Documents job is pending and no row is Queued, and prints JSON to stdout.
//
//   node scripts/bench/bench-throughput.mjs --org <alias> --records 1000 \
//     --mode batch|queueable|bulkrun|listview --jobs 1,5,10,20,40 --scope 20 --runs 3 [--cleanup]
//
// batch:     one ODBatchGenerate job per slice of the records, with --scope records per execute.
// queueable: one ODGenerationJob per slice, enqueued by the script; --scope is not used.
// bulkrun:   one ODBulkRun.start call, which slices by the org's Bulk_Parallel_Jobs__c setting;
//            --jobs only labels the results and --scope is not used.
// listview:  one ODGenerateController.startBatch call, the Apex the Generate Documents list
//            button calls; it starts the run through ODBulkRun, so it slices like bulkrun.
// --cleanup deletes each run's Document_Generation__c rows and Files after it is measured.
//
// Needs the Salesforce CLI (`sf`) logged in to the org, the sample templates and
// scripts/bench/bench-batch-seed.apex. Nothing about the org (URL, Id, username) is printed.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  USAGE,
  cleanupApex,
  isFinished,
  parseDebugJson,
  parseOptions,
  runResult,
  startApex,
  statusApex,
  summariseRuns
} from "./throughput.mjs";

let options;
try {
  options = parseOptions(process.argv.slice(2));
} catch (e) {
  console.error(`${e.message}\n${USAGE}`);
  process.exit(2);
}

const scratch = mkdtempSync(path.join(tmpdir(), "od-throughput-"));
const log = (msg) => console.error(`[throughput] ${msg}`);

/** Runs anonymous Apex and returns the OD_THROUGHPUT object it printed. */
function runApex(name, source) {
  const file = path.join(scratch, `${name}.apex`);
  writeFileSync(file, source);
  // On Windows `sf` is a .cmd shim, so it runs through the shell as one command line. The org is
  // checked against [A-Za-z0-9._@-] and the file is in our own temp folder, so quoting is enough.
  const args = ["apex", "run", "--file", file, "--target-org", options.org];
  const r =
    process.platform === "win32"
      ? spawnSync(`sf ${args.map((a) => `"${a}"`).join(" ")} --json`, {
          encoding: "utf8",
          shell: true,
          maxBuffer: 64 * 1024 * 1024
        })
      : spawnSync("sf", [...args, "--json"], {
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024
        });
  let out;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    throw new Error(`${name}: sf printed no JSON (exit ${r.status})`);
  }
  if (out.status !== 0) {
    throw new Error(`${name}: ${out.message ?? "sf apex run failed"}`);
  }
  const res = out.result ?? {};
  if (!res.compiled || !res.success) {
    throw new Error(
      `${name}: ${res.compileProblem || res.exceptionMessage || "failed"}`
    );
  }
  const parsed = parseDebugJson(res.logs);
  if (!parsed) {
    throw new Error(`${name}: no OD_THROUGHPUT line in the debug log`);
  }
  return parsed;
}

async function oneRun(jobs) {
  const { mode, records, scope, template } = options;
  const started = runApex(
    "start",
    startApex({ mode, records, jobs, scope, template })
  );
  if (started.error) {
    throw new Error(started.error);
  }
  const { sinceMs, jobIds } = started;
  const deadline = Date.now() + options.timeoutSeconds * 1000;
  let status;
  for (;;) {
    await delay(options.pollSeconds * 1000);
    status = runApex("status", statusApex({ sinceMs, jobIds, template }));
    if (isFinished(status)) break;
    if (Date.now() > deadline) {
      log(`timed out after ${options.timeoutSeconds} s`);
      break;
    }
  }
  const result = {
    ...runResult({ records, jobsStarted: jobIds.length, sinceMs, status }),
    ...(started.parallelJobs == null
      ? {}
      : { parallelJobs: started.parallelJobs }),
    timedOut: !isFinished(status)
  };
  if (options.cleanup) {
    let deleted;
    do {
      ({ deleted } = runApex("cleanup", cleanupApex({ sinceMs, template })));
    } while (deleted > 0);
  }
  return result;
}

const results = [];
try {
  for (const jobs of options.jobs) {
    const runs = [];
    for (let i = 0; i < options.runs; i++) {
      log(`${options.mode}, ${jobs} job(s), run ${i + 1} of ${options.runs}`);
      const run = await oneRun(jobs);
      log(
        `${run.documents} documents, ${run.failures} failures, ${run.wallSeconds} s, ${run.documentsPerMinute} a minute`
      );
      runs.push(run);
    }
    results.push({ jobs, summary: summariseRuns(runs), runs });
  }
} catch (e) {
  console.error(`[throughput] ${e.message}`);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  JSON.stringify(
    {
      benchmark: "throughput",
      date: new Date().toISOString(),
      mode: options.mode,
      records: options.records,
      scope: options.mode === "batch" ? options.scope : null,
      template: options.template,
      results
    },
    null,
    2
  )
);
