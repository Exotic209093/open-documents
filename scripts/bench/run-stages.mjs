#!/usr/bin/env node
// Runs scripts/bench/bench-stages.apex once per operation, size and run (one transaction each)
// and prints the median CPU and wall milliseconds per stage as JSON.
//
//   node scripts/bench/run-stages.mjs --org <alias> [--op merge,bulk,preview,reuse] [--sizes 1,25] [--runs 5] [--markdown]
//
// Default sizes: merge, preview and reuse 1, 25, 150 and 1,000 quote lines; bulk 20, 200 and 1,000
// Contacts. --sizes applies to every operation given. --markdown prints a table instead of JSON.
// reuse first runs OP = 'plan' once per size to get the plan the first preview returns.
// Needs the Salesforce CLI (`sf`) logged in to the org, the demo data, the sample templates and
// the benchmark Contacts (scripts/bench/README.md). Nothing about the org is printed.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SIZES,
  apexString,
  failureOf,
  parseStagesLine,
  summarise,
  toMarkdown
} from "./stages-report.mjs";

const argv = process.argv.slice(2);
const args = Object.fromEntries(
  argv
    .map((a, i) =>
      a.startsWith("--")
        ? [
            a.slice(2),
            argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : true
          ]
        : null
    )
    .filter(Boolean)
);
const usage =
  "Usage: node scripts/bench/run-stages.mjs --org <alias> [--op merge,bulk,preview,reuse] [--sizes 1,25] [--runs 5] [--markdown]";
const org = args.org;
if (typeof org !== "string" || !/^[A-Za-z0-9._@-]+$/.test(org)) {
  console.error(usage);
  process.exit(2);
}
const ops = String(args.op ?? "merge,bulk,preview").split(",");
const runs = Number(args.runs ?? 5);
const sizesArg =
  typeof args.sizes === "string" ? args.sizes.split(",").map(Number) : null;
if (
  ops.some((op) => !Object.hasOwn(DEFAULT_SIZES, op)) ||
  !Number.isInteger(runs) ||
  runs < 1 ||
  (sizesArg && sizesArg.some((n) => !Number.isInteger(n) || n < 1))
) {
  console.error(
    `${usage}\n--op is merge, bulk, preview or reuse; --sizes positive integers; --runs at least 1`
  );
  process.exit(2);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, "bench-stages.apex"), "utf8");
const opLine = /^final String OP = [^;]*;/m;
const sizeLine = /^final Integer SIZE = [^;]*;/m;
const planLine = /^final String PREVIEW_PLAN = null;/m;
if (!opLine.test(source) || !sizeLine.test(source) || !planLine.test(source)) {
  console.error(
    "bench-stages.apex: could not find the OP, SIZE and PREVIEW_PLAN lines"
  );
  process.exit(1);
}

const scratch = mkdtempSync(path.join(tmpdir(), "od-stages-"));
const runApex = (op, size, plan = null) => {
  const file = path.join(scratch, `stages-${op}-${size}.apex`);
  writeFileSync(
    file,
    source
      .replace(opLine, `final String OP = '${op}';`)
      .replace(sizeLine, `final Integer SIZE = ${size};`)
      .replace(planLine, () =>
        plan === null
          ? "final String PREVIEW_PLAN = null;"
          : `final String PREVIEW_PLAN = ${apexString(plan)};`
      )
  );
  const r = spawnSync(
    "sf",
    ["apex", "run", "--file", file, "--target-org", org],
    {
      encoding: "utf8",
      shell: process.platform === "win32",
      maxBuffer: 64 * 1024 * 1024
    }
  );
  return `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
};

const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
  cwd: here
}).stdout?.trim();

const results = [];
let cleanup = null;
try {
  for (const op of ops) {
    for (const size of sizesArg ?? DEFAULT_SIZES[op]) {
      const samples = [];
      let failure = null;
      let plan = null;
      if (op === "reuse") {
        const text = runApex("plan", size);
        plan = parseStagesLine(text)?.plan ?? null;
        if (typeof plan !== "string") failure = `plan: ${failureOf(text)}`;
      }
      for (let i = 0; i < runs && !failure; i++) {
        const text = runApex(op, size, plan);
        const parsed = parseStagesLine(text);
        if (!parsed) {
          failure = failureOf(text);
          break;
        }
        samples.push(parsed);
      }
      results.push({
        op,
        size,
        runs: samples.length,
        failure,
        median: summarise(samples),
        samples
      });
    }
  }
} finally {
  if (ops.some((op) => op === "merge" || op === "bulk")) {
    cleanup = parseStagesLine(runApex("cleanup", 1));
  }
  rmSync(scratch, { recursive: true, force: true });
}

if (args.markdown) {
  console.log(toMarkdown(results));
} else {
  console.log(
    JSON.stringify(
      {
        benchmark: "stages",
        date: new Date().toISOString(),
        commit,
        cleanup,
        results
      },
      null,
      2
    )
  );
}
