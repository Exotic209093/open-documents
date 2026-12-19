// Pure helpers for bench-throughput.mjs, no I/O, so they can be unit tested:
// node --test "scripts/bench/test/*.test.mjs"

import { parseArgs } from "node:util";

export const MODES = ["batch", "queueable", "bulkrun", "listview"];
/**
 * Flex queue holds at most 100 batch jobs; one transaction may enqueue at most 50 Queueables.
 * bulkrun and listview take their job count from Bulk_Parallel_Jobs__c, so --jobs only labels
 * the run.
 */
export const MAX_JOBS = {
  batch: 100,
  queueable: 50,
  bulkrun: 40,
  listview: 40
};
const BENCH_ACCOUNT = "[OD Demo] Batch Benchmark";

export const USAGE =
  "Usage: node scripts/bench/bench-throughput.mjs --org <alias> [--records 1000] " +
  "[--mode batch|queueable|bulkrun|listview] [--jobs 1,5,10,20,40] [--scope 20] [--runs 1] " +
  '[--template "Contact Letter"] [--poll-s 5] [--timeout-s 1800] [--cleanup]';

function positiveInt(name, value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`--${name} must be a positive integer`);
  }
  return n;
}

/** Parses and checks the command line; throws an Error with a readable message. */
export function parseOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      org: { type: "string" },
      records: { type: "string", default: "1000" },
      mode: { type: "string", default: "batch" },
      jobs: { type: "string", default: "1" },
      scope: { type: "string", default: "20" },
      runs: { type: "string", default: "1" },
      template: { type: "string", default: "Contact Letter" },
      "poll-s": { type: "string", default: "5" },
      "timeout-s": { type: "string", default: "1800" },
      cleanup: { type: "boolean", default: false }
    },
    strict: true
  });
  if (!values.org || !/^[A-Za-z0-9._@-]+$/.test(values.org)) {
    throw new Error("--org must be an org alias or username");
  }
  if (!MODES.includes(values.mode)) {
    throw new Error(`--mode must be one of ${MODES.join(", ")}`);
  }
  const records = positiveInt("records", values.records);
  const jobs = values.jobs.split(",").map((j) => positiveInt("jobs", j));
  const max = MAX_JOBS[values.mode];
  if (jobs.some((j) => j > max)) {
    throw new Error(`--jobs is at most ${max} in ${values.mode} mode`);
  }
  if (!values.template.trim()) {
    throw new Error("--template must not be blank");
  }
  return {
    org: values.org,
    records,
    mode: values.mode,
    jobs,
    scope: positiveInt("scope", values.scope),
    runs: positiveInt("runs", values.runs),
    template: values.template,
    pollSeconds: positiveInt("poll-s", values["poll-s"]),
    timeoutSeconds: positiveInt("timeout-s", values["timeout-s"]),
    cleanup: values.cleanup
  };
}

/** An Apex single-quoted string literal holding `s`. */
export function apexString(s) {
  return `'${String(s)
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")}'`;
}

function paramsLine(params) {
  return `Map<String, Object> p = (Map<String, Object>) JSON.deserializeUntyped(${apexString(JSON.stringify(params))});`;
}

/**
 * Anonymous Apex that splits the first `records` benchmark Contacts into `jobs` slices and starts
 * one ODBatchGenerate (batch mode) or ODGenerationJob (queueable mode) per slice, or makes one
 * ODBulkRun.start call (bulkrun mode, which slices by Bulk_Parallel_Jobs__c) or one
 * ODGenerateController.startBatch call (listview mode: what the Generate Documents list button
 * calls). Prints
 * OD_THROUGHPUT {records, jobIds, sinceMs, parallelJobs} or {records, error}.
 */
export function startApex({ mode, records, jobs, scope, template }) {
  return `${paramsLine({ mode, records, jobs, scope, template })}
Integer records = (Integer) p.get('records');
Integer jobs = (Integer) p.get('jobs');
String template = (String) p.get('template');
List<Id> ids = new List<Id>();
for (Contact c : [
  SELECT Id FROM Contact WHERE Account.Name = ${apexString(BENCH_ACCOUNT)}
  WITH USER_MODE ORDER BY LastName LIMIT :records
]) {
  ids.add(c.Id);
}
List<Document_Template__c> templates = [
  SELECT Id FROM Document_Template__c WHERE Name = :template WITH USER_MODE LIMIT 1
];
Map<String, Object> out = new Map<String, Object>{ 'records' => ids.size() };
if (templates.isEmpty()) {
  out.put('error', 'No template named ' + template + '. Install the sample templates.');
} else if (ids.size() < records) {
  out.put('error', 'Only ' + ids.size() + ' benchmark Contacts. Run scripts/bench/bench-batch-seed.apex.');
} else {
  Long sinceMs = System.currentTimeMillis() / 1000 * 1000;
  Integer per = (ids.size() + jobs - 1) / jobs;
  List<Id> jobIds = new List<Id>();
  if ((String) p.get('mode') == 'bulkrun' || (String) p.get('mode') == 'listview') {
    if ((String) p.get('mode') == 'listview') {
      ODGenerateController.startBatch(templates[0].Id, ids);
    } else {
      ODBulkRun.start(templates[0].Id, ids);
    }
    // Every slice's job, not only the first one start returns.
    for (AsyncApexJob j : [
      SELECT Id FROM AsyncApexJob
      WHERE ApexClass.Name IN ('ODBatchGenerate', 'ODGenerationJob')
        AND CreatedById = :UserInfo.getUserId() AND CreatedDate >= :Datetime.newInstance(sinceMs)
      WITH USER_MODE ORDER BY CreatedDate
    ]) {
      jobIds.add(j.Id);
    }
    out.put('parallelJobs', ODSettings.bulkParallelJobs());
  } else {
    for (Integer start = 0; start < ids.size(); start += per) {
      List<Id> part = new List<Id>();
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Integer k = start; k < Math.min(ids.size(), start + per); k++) {
        part.add(ids[k]);
        ODGenerationService.Request r = new ODGenerationService.Request();
        r.templateId = templates[0].Id;
        r.recordId = ids[k];
        reqs.add(r);
      }
      if ((String) p.get('mode') == 'batch') {
        jobIds.add(ODBatchGenerate.run(templates[0].Id, part, (Integer) p.get('scope')));
      } else {
        jobIds.add(System.enqueueJob(new ODGenerationJob(reqs)));
      }
    }
  }
  out.put('jobIds', jobIds);
  out.put('sinceMs', sinceMs);
}
System.debug('OD_THROUGHPUT ' + JSON.serialize(out));
`;
}

const RUN_FILTER =
  "CreatedDate >= :since AND Template_Version__r.Template__r.Name = :template";

/**
 * Anonymous Apex that reports a run's progress: unfinished Open Documents jobs created since the
 * start, Document_Generation__c rows of the template by status with their first and last
 * timestamps, and when the first started job was created. Prints OD_THROUGHPUT {...}.
 */
export function statusApex({ sinceMs, jobIds, template }) {
  return `${paramsLine({ sinceMs, jobIds, template })}
Datetime since = Datetime.newInstance((Long) p.get('sinceMs'));
String template = (String) p.get('template');
List<Id> jobIds = new List<Id>();
for (Object o : (List<Object>) p.get('jobIds')) {
  jobIds.add((Id) (String) o);
}
Set<String> pendingStatuses = new Set<String>{ 'Holding', 'Queued', 'Preparing', 'Processing' };
Integer pendingJobs = [
  SELECT COUNT() FROM AsyncApexJob
  WHERE JobType IN ('BatchApex', 'Queueable')
    AND ApexClass.Name IN ('ODBatchGenerate', 'ODGenerationJob')
    AND Status IN :pendingStatuses AND CreatedDate >= :since
  WITH USER_MODE
];
Map<String, Integer> statuses = new Map<String, Integer>();
Long firstRowMs;
Long lastRowMs;
for (AggregateResult ar : [
  SELECT Status__c s, COUNT(Id) c, MIN(CreatedDate) mn, MAX(LastModifiedDate) mx
  FROM Document_Generation__c WHERE ${RUN_FILTER}
  WITH USER_MODE GROUP BY Status__c
]) {
  statuses.put(String.valueOf(ar.get('s')), (Integer) ar.get('c'));
  Long mn = ((Datetime) ar.get('mn')).getTime();
  Long mx = ((Datetime) ar.get('mx')).getTime();
  firstRowMs = firstRowMs == null ? mn : Math.min(firstRowMs, mn);
  lastRowMs = lastRowMs == null ? mx : Math.max(lastRowMs, mx);
}
AggregateResult j = [
  SELECT MIN(CreatedDate) mn, SUM(NumberOfErrors) e FROM AsyncApexJob WHERE Id IN :jobIds WITH USER_MODE
][0];
Datetime firstJob = (Datetime) j.get('mn');
List<String> jobFailures = new List<String>();
for (AsyncApexJob f : [
  SELECT ExtendedStatus FROM AsyncApexJob WHERE Id IN :jobIds AND Status = 'Failed' WITH USER_MODE
]) {
  jobFailures.add(String.valueOf(f.ExtendedStatus).left(200));
}
System.debug('OD_THROUGHPUT ' + JSON.serialize(new Map<String, Object>{
  'pendingJobs' => pendingJobs,
  'statuses' => statuses,
  'firstRowMs' => firstRowMs,
  'lastRowMs' => lastRowMs,
  'firstJobMs' => firstJob == null ? null : firstJob.getTime(),
  'jobErrors' => j.get('e'),
  'jobFailures' => jobFailures
}));
`;
}

/**
 * Anonymous Apex that deletes up to 2,000 of a run's Document_Generation__c rows and their Files,
 * and empties them from the recycle bin. Prints OD_THROUGHPUT {deleted}; run it until 0.
 */
export function cleanupApex({ sinceMs, template }) {
  return `${paramsLine({ sinceMs, template })}
Datetime since = Datetime.newInstance((Long) p.get('sinceMs'));
String template = (String) p.get('template');
List<Document_Generation__c> rows = [
  SELECT Id, Output_File_Id__c FROM Document_Generation__c WHERE ${RUN_FILTER}
  WITH USER_MODE LIMIT 2000
];
Set<Id> fileIds = new Set<Id>();
for (Document_Generation__c g : rows) {
  if (String.isNotBlank(g.Output_File_Id__c)) {
    fileIds.add(Id.valueOf(g.Output_File_Id__c));
  }
}
// Output_File_Id__c holds a ContentDocument Id; accept a ContentVersion Id too.
Set<Id> docIds = new Set<Id>();
for (ContentVersion v : [
  SELECT ContentDocumentId FROM ContentVersion
  WHERE Id IN :fileIds OR ContentDocumentId IN :fileIds WITH USER_MODE
]) {
  docIds.add(v.ContentDocumentId);
}
List<ContentDocument> docs = new List<ContentDocument>();
for (Id docId : docIds) {
  docs.add(new ContentDocument(Id = docId));
}
Database.delete(docs, AccessLevel.USER_MODE);
Database.delete(rows, AccessLevel.USER_MODE);
if (!docs.isEmpty()) {
  Database.emptyRecycleBin(docs);
}
if (!rows.isEmpty()) {
  Database.emptyRecycleBin(rows);
}
System.debug('OD_THROUGHPUT ' + JSON.serialize(new Map<String, Object>{ 'deleted' => rows.size() }));
`;
}

/** The JSON object printed after OD_THROUGHPUT in a debug log, or null. */
export function parseDebugJson(log) {
  const match = String(log ?? "").match(
    /\|USER_DEBUG\|[^\n]*?OD_THROUGHPUT (\{[^\n]*\})/
  );
  return match ? JSON.parse(match[1]) : null;
}

/** True when no job of the run is unfinished and no row is still Queued or Running. */
export function isFinished(status) {
  return (
    status.pendingJobs === 0 &&
    !(status.statuses?.Queued > 0) &&
    !(status.statuses?.Running > 0)
  );
}

/**
 * One run's result. Wall time runs from the first job created to the last row modified; both
 * timestamps have 1 s resolution. Every record without a Succeeded row counts as a failure;
 * `jobFailures` has the ExtendedStatus of each started job that failed (for example on a governor
 * limit before any row was saved).
 */
export function runResult({ records, jobsStarted, sinceMs, status }) {
  const statuses = status.statuses ?? {};
  const documents = statuses.Succeeded ?? 0;
  const startMs = status.firstJobMs ?? sinceMs;
  const wallSeconds =
    status.lastRowMs == null
      ? null
      : Math.max(1, Math.round((status.lastRowMs - startMs) / 1000));
  return {
    documents,
    failures: records - documents,
    wallSeconds,
    documentsPerMinute:
      wallSeconds == null ? 0 : Math.round((documents * 60) / wallSeconds),
    jobsStarted,
    jobErrors: status.jobErrors ?? 0,
    jobFailures: status.jobFailures ?? [],
    statuses
  };
}

/** Median of the finite values, rounded; null when there are none. */
export function median(xs) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** Median, min and max documents a minute and median wall seconds over the runs. */
export function summariseRuns(runs) {
  const rates = runs.map((r) => r.documentsPerMinute);
  const finite = rates.filter((x) => Number.isFinite(x));
  return {
    runs: runs.length,
    documentsPerMinute: {
      median: median(rates),
      min: finite.length ? Math.min(...finite) : null,
      max: finite.length ? Math.max(...finite) : null
    },
    wallSeconds: median(runs.map((r) => r.wallSeconds)),
    failures: runs.reduce((n, r) => n + r.failures, 0)
  };
}
