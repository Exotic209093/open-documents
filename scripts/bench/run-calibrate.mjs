#!/usr/bin/env node
// Runs scripts/bench/calibrate-data.apex once per operation, size and run (one transaction each)
// and prints the median of each figure as JSON. The platform checks (s2 to s5) run once and are
// printed as returned.
//
//   node scripts/bench/run-calibrate.mjs --org <alias> [--seed] [--runs 3] [--op list,chain]
//
// --seed first creates the calibration records (a scratch org only; see calibrate-data.apex).
// Needs the Salesforce CLI (`sf`) logged in to the org. Nothing about the org is printed.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SEED = [
  ["seed-big", 500],
  ["seed-big", 500],
  ["seed-big", 500],
  ["seed-big", 500],
  ["seed-bulk", 100],
  ["seed-bulk", 100],
  ["seed-chain", 1]
];
const PLAN = {
  list: [1, 6, 12],
  bulk: [50, 200],
  keyed: [1],
  chain: [5, 10, 25, 50],
  rawkeyed: [200, 2000],
  rawrequery: [200, 2000],
  merge: [1, 6, 12],
  s2: [1],
  s3: [1],
  s4: [1],
  s5: [1]
};

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const next = argv[i + 1];
  return next && !next.startsWith("--") ? next : true;
};
const org = arg("org");
const runs = Number(arg("runs") ?? 3);
const ops = String(arg("op") ?? Object.keys(PLAN).join(",")).split(",");
if (
  typeof org !== "string" ||
  !/^[A-Za-z0-9._@-]+$/.test(org) ||
  !Number.isInteger(runs) ||
  runs < 1 ||
  ops.some((op) => !Object.hasOwn(PLAN, op))
) {
  console.error(
    "Usage: node scripts/bench/run-calibrate.mjs --org <alias> [--seed] [--runs 3] [--op list,chain]"
  );
  process.exit(2);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, "calibrate-data.apex"), "utf8");
const opLine = /^final String OP = [^;]*;/m;
const sizeLine = /^final Integer SIZE = [^;]*;/m;
const scratch = mkdtempSync(path.join(tmpdir(), "od-calibrate-"));

function runApex(op, size) {
  const file = path.join(scratch, `calibrate-${op}-${size}.apex`);
  writeFileSync(
    file,
    source
      .replace(opLine, `final String OP = '${op}';`)
      .replace(sizeLine, `final Integer SIZE = ${size};`)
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
  const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const match = text.match(/\|USER_DEBUG\|[^\n]*?OD_CAL (\{[^\n]*\})/);
  if (!match) {
    const reason =
      text.match(/(?:Error|Exception)[^\n]{0,300}/)?.[0] ?? "no output";
    return { op, size, failure: reason };
  }
  return JSON.parse(match[1]);
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

const results = [];
try {
  if (arg("seed")) {
    for (const [op, size] of SEED) {
      const r = runApex(op, size);
      console.error(JSON.stringify(r));
      if (r.failure) process.exit(1);
    }
  }
  for (const op of ops) {
    for (const size of PLAN[op]) {
      const samples = [];
      for (let i = 0; i < (op.startsWith("s") ? 1 : runs); i++) {
        const r = runApex(op, size);
        samples.push(r);
        if (r.failure) break;
      }
      const failed = samples.find((s) => s.failure);
      if (failed || samples.length === 1) {
        results.push(failed ?? samples[0]);
        continue;
      }
      const row = { ...samples[0] };
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === "number") row[k] = median(samples.map((s) => s[k]));
      }
      row.runs = samples.length;
      results.push(row);
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 2));
