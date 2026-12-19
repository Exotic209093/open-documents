#!/usr/bin/env node
// Max line items in one document (docs/benchmarks.md, metric 4; issue #40). For each size it runs
// scripts/bench/bench-lines.apex once per operation, each in its own transaction, and prints JSON
// to stdout.
//
//   node scripts/bench/bench-max-lines.mjs --org <alias> --lines 10000,25000 [--seed] [--runs 3]
//        [--ops prepare,native] [--wait-s 600]
//
// --seed creates "[OD Demo] Quote <N> lines" for each size first (bench-lines-seed.apex, 2,000
// lines per transaction). It needs the demo data (scripts/seed/seed-demo-data.apex) and the sample
// templates. Raise Max Child Rows in Document Settings to at least the largest size, or the list
// is cut off (the `prepare` result then has a warning and fewer rows).
//
// When `native` is Queued (the data is too large for a synchronous transaction), the script waits
// up to --wait-s for the background job and reports the generation as `background`.
//
// Needs the Salesforce CLI (`sf`) logged in to the org. Nothing about the org is printed.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith("--")) continue;
  const next = argv[i + 1];
  args[argv[i].slice(2)] = next && !next.startsWith("--") ? argv[++i] : true;
}
const org = args.org;
const sizes = String(args.lines ?? "10000")
  .split(",")
  .map(Number);
const ops = String(args.ops ?? "prepare,native").split(",");
const runs = Number(args.runs ?? 3);
const waitS = Number(args["wait-s"] ?? 600);
if (
  typeof org !== "string" ||
  !/^[A-Za-z0-9._@-]+$/.test(org) ||
  sizes.some((n) => !Number.isInteger(n) || n < 1) ||
  ops.some((o) => !["prepare", "native"].includes(o)) ||
  !(runs >= 1)
) {
  console.error(
    "Usage: node scripts/bench/bench-max-lines.mjs --org <alias> --lines 10000,25000 [--seed] [--runs 3] [--ops prepare,native] [--wait-s 600]"
  );
  process.exit(2);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), "od-bench-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (xs) => {
  const s = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** Runs an .apex file with its constants replaced; returns the JSON after `marker`, or an error. */
function runApex(fileName, constants, marker) {
  let source = readFileSync(path.join(here, fileName), "utf8");
  for (const [name, value] of Object.entries(constants)) {
    const line = new RegExp(`final (Integer|String) ${name} = [^;]*;`);
    if (!line.test(source)) throw new Error(`${fileName}: no ${name} line`);
    source = source.replace(
      line,
      (_, type) =>
        `final ${type} ${name} = ${type === "String" ? `'${value}'` : value};`
    );
  }
  const file = path.join(scratch, fileName);
  writeFileSync(file, source);
  const r = spawnSync(
    "sf",
    ["apex", "run", "--file", file, "--target-org", org],
    {
      encoding: "utf8",
      shell: process.platform === "win32",
      maxBuffer: 256 * 1024 * 1024
    }
  );
  const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const match = text.match(
    new RegExp(`\\|USER_DEBUG\\|[^\\n]*?${marker} (\\{[^\\n]*\\})`)
  );
  if (match) return JSON.parse(match[1]);
  return {
    failure: /LimitException|Too many|limit exceeded/i.test(text)
      ? (text.match(/System\.LimitException: [^\n]{0,120}/)?.[0] ??
        "limit exceeded")
      : (text.match(/(?:Error|Exception)[^\n]{0,200}/)?.[0] ?? "no output")
  };
}

function summarise(samples) {
  const keys = [
    "cpuMs",
    "wallMs",
    "heapBytes",
    "queryRows",
    "queries",
    "htmlChars",
    "rows",
    "pdfBytes",
    "pages",
    "mergeMs",
    "renderMs",
    "durationMs",
    "elapsedS"
  ];
  const out = {};
  for (const k of keys) {
    const m = median(samples.map((s) => s[k]));
    if (m !== null) out[k] = m;
  }
  return out;
}

const results = [];
try {
  for (const lines of sizes) {
    if (args.seed) {
      for (let i = 0; i < 40; i++) {
        const s = runApex(
          "bench-lines-seed.apex",
          { TARGET: lines },
          "OD_SEED"
        );
        if (s.failure) throw new Error(`seed ${lines}: ${s.failure}`);
        console.error(`[max-lines] seeded ${s.lines} of ${lines}`);
        if (s.lines >= lines) break;
      }
    }
    const entry = { lines };
    for (const op of ops) {
      const samples = [];
      const background = [];
      for (let i = 0; i < runs; i++) {
        const s = runApex(
          "bench-lines.apex",
          { LINES: lines, OP: op },
          "OD_BENCH"
        );
        samples.push(s);
        console.error(
          `[max-lines] ${lines} ${op} run ${i + 1}: ${s.failure ?? s.exception ?? s.status ?? (s.background ? "background" : "merged")}`
        );
        if (s.failure) break;
        if (op === "native" && s.status === "Queued") {
          const deadline = Date.now() + waitS * 1000;
          let g = {};
          while (Date.now() < deadline) {
            await sleep(10000);
            g = runApex(
              "bench-lines.apex",
              { LINES: lines, OP: "result" },
              "OD_BENCH"
            );
            if (g.status && g.status !== "Queued" && g.status !== "Running")
              break;
          }
          background.push(g);
          console.error(
            `[max-lines] ${lines} background: ${g.status ?? "no row"}`
          );
        }
      }
      entry[op] = { median: summarise(samples), samples };
      if (background.length) {
        entry.background = {
          median: summarise(background),
          samples: background
        };
      }
    }
    results.push(entry);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  JSON.stringify(
    { benchmark: "max-lines", date: new Date().toISOString(), results },
    null,
    2
  )
);
