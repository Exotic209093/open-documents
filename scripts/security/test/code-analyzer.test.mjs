import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  compareWithBaseline,
  formatReport,
  isGating,
  normalisePath,
  validateBaseline
} from "../code-analyzer.mjs";

const fixture = (name) =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
  );

const RESULTS = fixture("results.json");
const BASELINE = fixture("baseline.json");

test("the committed baseline is well formed", () => {
  const baseline = JSON.parse(
    readFileSync(
      new URL("../../../docs/code-analyzer-baseline.json", import.meta.url),
      "utf8"
    )
  );
  assert.deepEqual(validateBaseline(baseline), []);
  for (const entry of baseline.accepted) {
    assert.match(
      entry.see,
      /^docs\/security-review\.md#/,
      `${entry.rule} links its section`
    );
  }
});

test("Security and AppExchange tags, and severity 1-2, gate", () => {
  assert.equal(isGating({ severity: 3, tags: ["Security"] }), true);
  assert.equal(isGating({ severity: 4, tags: ["appexchange"] }), true);
  assert.equal(isGating({ severity: 2, tags: ["Recommended"] }), true);
  assert.equal(isGating({ severity: 1, tags: [] }), true);
  assert.equal(
    isGating({ severity: 3, tags: ["Recommended", "Design"] }),
    false
  );
  assert.equal(isGating({ severity: 5 }), false);
});

test("paths are compared repository-relative with forward slashes", () => {
  assert.equal(
    normalisePath("force-app\\main\\default\\classes\\A.cls"),
    "force-app/main/default/classes/A.cls"
  );
  assert.equal(normalisePath("./force-app/x.cls"), "force-app/x.cls");
});

test("findings in the baseline pass; rule and file must both match", () => {
  const result = compareWithBaseline(RESULTS, BASELINE);
  assert.deepEqual(
    result.accepted.map((f) => `${f.rule} ${f.file}`),
    [
      "ApexFlsViolation force-app/main/default/classes/ODGenerateController.cls",
      "ApexFlsViolation force-app/main/default/classes/ODGenerateController.cls",
      "AvoidUnauthorizedApiSessionIdInVisualforce force-app/main/default/pages/ODUploadBridge.page"
    ]
  );
  // Same rule as a baseline entry, different file: new.
  assert.deepEqual(
    result.newFindings.map((f) => `${f.rule} ${f.file}:${f.line}`),
    [
      "ApexCRUDViolation force-app/main/default/classes/ODProbe.cls:3",
      "ApexFlsViolation force-app/main/default/classes/ODProbe.cls:9"
    ]
  );
  assert.deepEqual(
    result.others.map((f) => f.rule),
    ["ApexDoc", "CyclomaticComplexity"]
  );
  assert.deepEqual(
    result.stale.map((e) => `${e.rule} ${e.file}`),
    [
      "ProtectSensitiveData force-app/main/default/objects/Gone__mdt/fields/Key__c.field-meta.xml"
    ]
  );
});

test("with every gating finding accepted, nothing is new", () => {
  const results = {
    ...RESULTS,
    violations: RESULTS.violations.filter(
      (v) => !v.locations[0].file.includes("ODProbe")
    )
  };
  assert.deepEqual(compareWithBaseline(results, BASELINE).newFindings, []);
});

test("absolute paths are made relative to the run folder", () => {
  const results = {
    runDir: "/work/repo/",
    violations: [
      {
        rule: "ApexFlsViolation",
        engine: "sfge",
        severity: 2,
        tags: ["Security"],
        primaryLocationIndex: 0,
        locations: [
          {
            file: "/work/repo/force-app/main/default/classes/ODGenerateController.cls"
          }
        ],
        message: "FLS validation is missing"
      }
    ]
  };
  assert.equal(compareWithBaseline(results, BASELINE).accepted.length, 1);
});

test("the report names the rule and file of each new finding", () => {
  const lines = formatReport(compareWithBaseline(RESULTS, BASELINE));
  assert.match(
    lines[0],
    /^Code Analyzer: 2 new gating, 3 accepted by the baseline, 2 other\.$/
  );
  const text = lines.join("\n");
  assert.match(
    text,
    /ApexCRUDViolation \(pmd, severity 3, Recommended\/Security\/Apex\) in force-app\/main\/default\/classes\/ODProbe\.cls:3/
  );
  assert.match(
    text,
    /ProtectSensitiveData in force-app\/main\/default\/objects\/Gone__mdt/
  );
  assert.match(text, /4 \(Low\): 1/);
});

test("baseline entries need a rule, a file and a reason, once each", () => {
  assert.deepEqual(validateBaseline({}), [
    "Baseline must be an object with an `accepted` array"
  ]);
  assert.deepEqual(
    validateBaseline({
      accepted: [
        { rule: "A", file: "x.cls", reason: "ok" },
        { rule: "A", file: "x.cls", reason: "again" },
        { rule: "B", file: "y.cls" }
      ]
    }),
    ["Baseline entry 2 repeats A in x.cls", "Baseline entry 3 has no reason"]
  );
});
