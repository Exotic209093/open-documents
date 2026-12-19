import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apexString,
  cleanupApex,
  isFinished,
  parseDebugJson,
  parseOptions,
  runResult,
  startApex,
  statusApex,
  summariseRuns
} from "../throughput.mjs";

test("options have defaults and parse job lists", () => {
  const o = parseOptions([
    "--org",
    "od-bench",
    "--mode",
    "queueable",
    "--jobs",
    "1,5,10,20,40"
  ]);
  assert.equal(o.org, "od-bench");
  assert.equal(o.records, 1000);
  assert.equal(o.mode, "queueable");
  assert.deepEqual(o.jobs, [1, 5, 10, 20, 40]);
  assert.equal(o.scope, 20);
  assert.equal(o.runs, 1);
  assert.equal(o.template, "Contact Letter");
  assert.equal(o.cleanup, false);
});

test("bad options are refused", () => {
  assert.throws(() => parseOptions([]), /--org/);
  assert.throws(() => parseOptions(["--org", "a b"]), /--org/);
  assert.throws(
    () => parseOptions(["--org", "x", "--mode", "future"]),
    /--mode/
  );
  assert.throws(() => parseOptions(["--org", "x", "--jobs", "1,0"]), /--jobs/);
  assert.throws(() => parseOptions(["--org", "x", "--scope", "2.5"]), /scope/);
  assert.throws(
    () => parseOptions(["--org", "x", "--mode", "queueable", "--jobs", "51"]),
    /at most 50/
  );
  assert.throws(
    () => parseOptions(["--org", "x", "--mode", "bulkrun", "--jobs", "41"]),
    /at most 40/
  );
  assert.equal(
    parseOptions(["--org", "x", "--mode", "listview", "--jobs", "10"]).mode,
    "listview"
  );
  assert.throws(() => parseOptions(["--org", "x", "--unknown", "1"]));
});

test("Apex strings are escaped", () => {
  assert.equal(apexString("it's"), "'it\\'s'");
  assert.equal(apexString("a\\b\nc"), "'a\\\\b\\nc'");
});

test("generated Apex carries the parameters as JSON and uses user mode", () => {
  const start = startApex({
    mode: "batch",
    records: 1000,
    jobs: 5,
    scope: 20,
    template: "O'Brien Letter"
  });
  assert.match(start, /JSON\.deserializeUntyped\('\{/);
  assert.match(start, /O\\'Brien Letter/);
  assert.match(start, /ODBatchGenerate\.run\(/);
  assert.match(start, /new ODGenerationJob\(reqs\)/);
  assert.match(start, /WITH USER_MODE/);
  const bulk = startApex({
    mode: "bulkrun",
    records: 1000,
    jobs: 10,
    scope: 20,
    template: "Contact Letter"
  });
  assert.match(bulk, /ODBulkRun\.start\(templates\[0\]\.Id, ids\)/);
  assert.match(bulk, /'parallelJobs', ODSettings\.bulkParallelJobs\(\)/);
  const listView = startApex({
    mode: "listview",
    records: 1000,
    jobs: 10,
    scope: 20,
    template: "Contact Letter"
  });
  assert.match(
    listView,
    /ODGenerateController\.startBatch\(templates\[0\]\.Id, ids\)/
  );
  assert.match(listView, /'parallelJobs', ODSettings\.bulkParallelJobs\(\)/);
  const status = statusApex({
    sinceMs: 1765000000000,
    jobIds: ["707000000000001AAA"],
    template: "Contact Letter"
  });
  assert.match(status, /1765000000000/);
  assert.match(status, /707000000000001AAA/);
  assert.match(status, /GROUP BY Status__c/);
  const cleanup = cleanupApex({
    sinceMs: 1765000000000,
    template: "Contact Letter"
  });
  assert.match(cleanup, /AccessLevel\.USER_MODE/);
  assert.match(cleanup, /emptyRecycleBin/);
});

test("the OD_THROUGHPUT line is read from a debug log", () => {
  const log =
    "02:04:01.637 (1)|USER_DEBUG|[1]|DEBUG|other\n" +
    '02:04:01.638 (2)|USER_DEBUG|[40]|DEBUG|OD_THROUGHPUT {"records":1000,"jobIds":["707"]}\n';
  assert.deepEqual(parseDebugJson(log), { records: 1000, jobIds: ["707"] });
  assert.equal(parseDebugJson("nothing here"), null);
  assert.equal(parseDebugJson(undefined), null);
});

test("a run is finished when no job is pending and no row is Queued or Running", () => {
  assert.equal(
    isFinished({ pendingJobs: 0, statuses: { Succeeded: 10 } }),
    true
  );
  assert.equal(
    isFinished({ pendingJobs: 1, statuses: { Succeeded: 10 } }),
    false
  );
  assert.equal(
    isFinished({ pendingJobs: 0, statuses: { Succeeded: 9, Queued: 1 } }),
    false
  );
  assert.equal(
    isFinished({ pendingJobs: 0, statuses: { Succeeded: 9, Running: 1 } }),
    false
  );
});

test("wall time runs from the first job to the last row", () => {
  const r = runResult({
    records: 1000,
    jobsStarted: 1,
    sinceMs: 1000,
    status: {
      statuses: { Succeeded: 998, Failed: 2 },
      firstJobMs: 2000,
      lastRowMs: 302000,
      jobErrors: 0
    }
  });
  assert.equal(r.documents, 998);
  assert.equal(r.failures, 2);
  assert.equal(r.wallSeconds, 300);
  assert.equal(r.documentsPerMinute, 200);
});

test("a run with no rows has no wall time and counts every record as failed", () => {
  const r = runResult({
    records: 20,
    jobsStarted: 1,
    sinceMs: 1000,
    status: {
      statuses: {},
      firstJobMs: null,
      lastRowMs: null,
      jobFailures: ["Apex CPU time limit exceeded"]
    }
  });
  assert.deepEqual(r.jobFailures, ["Apex CPU time limit exceeded"]);
  assert.equal(r.wallSeconds, null);
  assert.equal(r.documentsPerMinute, 0);
  assert.equal(r.failures, 20);
});

test("runs are summarised by median, min and max", () => {
  const s = summariseRuns([
    { documentsPerMinute: 186, wallSeconds: 331, failures: 0 },
    { documentsPerMinute: 200, wallSeconds: 300, failures: 1 },
    { documentsPerMinute: 190, wallSeconds: 316, failures: 0 }
  ]);
  assert.deepEqual(s, {
    runs: 3,
    documentsPerMinute: { median: 190, min: 186, max: 200 },
    wallSeconds: 316,
    failures: 1
  });
});
