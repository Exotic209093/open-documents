#!/usr/bin/env node
// Runs scripts/bench/bench-native.apex once per size (one transaction each, so a governor limit on
// a big size cannot hide the smaller ones) and repeats it, then prints JSON to stdout.
//
//   node scripts/bench/run-native.mjs --org <alias> [--sizes 1,25,200,1000] [--runs 5]
//
// Needs the Salesforce CLI (`sf`) logged in to the org and the demo data seeded.
// Nothing about the org (URL, Id, username) is printed.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1]] : null))
    .filter(Boolean)
);
const org = args.org;
if (!org || !/^[A-Za-z0-9._@-]+$/.test(org)) {
  console.error(
    "Usage: node scripts/bench/run-native.mjs --org <alias> [--sizes 1,25,200,1000] [--runs 5]"
  );
  process.exit(2);
}
const sizes = (args.sizes ?? "1,25,200,1000").split(",").map(Number);
const runs = Number(args.runs ?? 5);
if (sizes.some((n) => !Number.isInteger(n) || n < 1) || !(runs >= 1)) {
  console.error("--sizes must be positive integers and --runs at least 1");
  process.exit(2);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, "bench-native.apex"), "utf8");
const sizesLine = /final List<Integer> SIZES = [^;]*;/;
if (!sizesLine.test(source)) {
  console.error("bench-native.apex: could not find the SIZES line");
  process.exit(1);
}

const scratch = mkdtempSync(path.join(tmpdir(), "od-bench-"));
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

const results = [];
try {
  for (const size of sizes) {
    const file = path.join(scratch, `bench-${size}.apex`);
    writeFileSync(
      file,
      source.replace(
        sizesLine,
        `final List<Integer> SIZES = new List<Integer>{ ${size} };`
      )
    );
    const samples = [];
    let failure = null;
    for (let i = 0; i < runs; i++) {
      const r = spawnSync(
        "sf",
        ["apex", "run", "--file", file, "--target-org", org],
        { encoding: "utf8", shell: process.platform === "win32" }
      );
      const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
      const match = text.match(/\|USER_DEBUG\|[^\n]*?OD_BENCH (\{[^\n]*\})/);
      if (match) {
        samples.push(JSON.parse(match[1]));
      } else {
        failure = /LimitException|Too many|limit/i.test(text)
          ? "limit exceeded"
          : (text.match(/(?:Error|Exception)[^\n]{0,200}/)?.[0] ?? "no output");
        break;
      }
    }
    const keys = samples[0] ? Object.keys(samples[0]) : [];
    results.push({
      size,
      runs: samples.length,
      failure,
      median: Object.fromEntries(
        keys.map((k) => [k, median(samples.map((s) => s[k]))])
      ),
      samples
    });
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  JSON.stringify(
    { benchmark: "native", date: new Date().toISOString(), results },
    null,
    2
  )
);
