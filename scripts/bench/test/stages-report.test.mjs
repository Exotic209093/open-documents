import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apexString,
  failureOf,
  median,
  parseStagesLine,
  summarise,
  toMarkdown
} from "../stages-report.mjs";

const sample = (op, size, stages, extra = {}) => ({
  op,
  size,
  stages: stages.map(([stage, cpuMs, wallMs, count = 1]) => ({
    stage,
    cpuMs,
    wallMs,
    count
  })),
  ...extra
});

test("parseStagesLine reads the debug line, not the echoed source", () => {
  const json = JSON.stringify(sample("merge", 1, [["compile", 5, 6]]));
  const text = [
    'Execute Anonymous: // Output: one "OD_STAGES {json}" debug line',
    `01:02:03.4 (5)|USER_DEBUG|[250]|ERROR|OD_STAGES ${json}`
  ].join("\n");
  assert.deepEqual(parseStagesLine(text).stages[0], {
    stage: "compile",
    cpuMs: 5,
    wallMs: 6,
    count: 1
  });
  assert.equal(parseStagesLine('// "OD_STAGES {json}"'), null);
  assert.equal(parseStagesLine(null), null);
});

test("failureOf names limit errors and keeps other messages short", () => {
  assert.equal(
    failureOf("System.LimitException: Apex CPU time limit exceeded"),
    "limit exceeded"
  );
  assert.match(failureOf("Error: Missing data"), /^Error: Missing data/);
  assert.equal(failureOf(""), "no output");
});

test("median handles odd, even and empty lists", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 3);
  assert.equal(median([]), null);
});

test("summarise takes medians per stage and of top-level numbers", () => {
  const s = summarise([
    sample(
      "bulk",
      20,
      [
        ["merge", 10, 12, 20],
        ["toPdf", 100, 110, 20]
      ],
      {
        totalCpuMs: 110,
        queries: 8
      }
    ),
    sample(
      "bulk",
      20,
      [
        ["merge", 30, 32, 20],
        ["toPdf", 300, 310, 20]
      ],
      {
        totalCpuMs: 330,
        queries: 8
      }
    ),
    sample(
      "bulk",
      20,
      [
        ["merge", 20, 22, 20],
        ["toPdf", 200, 210, 20]
      ],
      {
        totalCpuMs: 220,
        queries: 8
      }
    )
  ]);
  assert.deepEqual(s.stages.merge, { cpuMs: 20, wallMs: 22, count: 20 });
  assert.deepEqual(s.stages.toPdf, { cpuMs: 200, wallMs: 210, count: 20 });
  assert.equal(s.totalCpuMs, 220);
  assert.equal(s.queries, 8);
  assert.equal(s.size, undefined);
  assert.equal(summarise([]), null);
});

test("toMarkdown orders stages and shows counts and failures", () => {
  const md = toMarkdown([
    {
      op: "bulk",
      size: 200,
      runs: 1,
      failure: null,
      median: {
        stages: {
          toPdf: { cpuMs: 9, wallMs: 10, count: 200 },
          compile: { cpuMs: 1, wallMs: 2, count: 1 }
        },
        totalCpuMs: 10,
        totalWallMs: 12
      }
    },
    {
      op: "merge",
      size: 1000,
      runs: 0,
      failure: "limit exceeded",
      median: null
    }
  ]).split("\n");
  assert.equal(md[0], "| Operation | Size | Runs | compile | toPdf | Total |");
  assert.equal(md[2], "| bulk | 200 | 1 | 1 / 2 | 9 / 10 (200) | 10 / 12 |");
  assert.equal(md[3], "| merge | 1000 | 0 |  |  | limit exceeded |");
});

test("apexString escapes backslashes, quotes and line breaks", () => {
  assert.equal(apexString("plain"), "'plain'");
  assert.equal(
    apexString('{"m":"doesn\'t \\"x\\""}\n'),
    '\'{"m":"doesn\\\'t \\\\"x\\\\""}\\n\''
  );
});
