// Runs Salesforce Code Analyzer on force-app and compares the findings with the committed baseline
// of accepted findings, docs/code-analyzer-baseline.json. Run with `npm run scan`.
//
// Needs the Salesforce CLI with the code-analyzer plugin (sf plugins install code-analyzer), Java 11
// or later for pmd, cpd and the Graph Engine (sfge), and Python 3.10 or later for the flow engine.
// Not part of `npm run verify` for that reason. Required before a package version.
//
// A finding gates (fails the scan) when it is tagged Security or AppExchange, or has severity 1
// (Critical) or 2 (High), and no baseline entry has the same rule and file. Every other finding is
// printed as a summary only. Baseline entries hold a rule, a file and a reason, with no line
// numbers, so edits elsewhere in a file do not invalidate them.
//
//   npm run scan                          run the analyzer, then compare
//   npm run scan -- --input results.json  compare an existing JSON result without rerunning
//
// Tests for the comparison: node --test "scripts/security/test/*.test.mjs"

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RULE_SELECTORS = Object.freeze([
  "Recommended",
  "AppExchange",
  "Security"
]);
export const GATING_TAGS = Object.freeze(["Security", "AppExchange"]);
export const GATING_MAX_SEVERITY = 2;
export const BASELINE_PATH = "docs/code-analyzer-baseline.json";

const SEVERITY_NAMES = {
  1: "Critical",
  2: "High",
  3: "Moderate",
  4: "Low",
  5: "Info"
};

/** A repository-relative path with forward slashes. */
export function normalisePath(file, runDir = "") {
  let path = String(file ?? "");
  if (runDir && isAbsolute(path)) path = relative(runDir, path);
  path = path.replace(/\\/g, "/");
  return path.startsWith("./") ? path.slice(2) : path;
}

/** The primary file of a Code Analyzer violation. */
export function violationFile(violation, runDir = "") {
  const locations = violation.locations ?? [];
  const primary =
    locations[violation.primaryLocationIndex ?? 0] ?? locations[0];
  return normalisePath(primary?.file, runDir);
}

export function violationLine(violation) {
  const locations = violation.locations ?? [];
  return (locations[violation.primaryLocationIndex ?? 0] ?? locations[0])
    ?.startLine;
}

/** True when a finding must be either fixed or accepted in the baseline. */
export function isGating(violation) {
  const tags = (violation.tags ?? []).map((t) => String(t).toLowerCase());
  return (
    GATING_TAGS.some((t) => tags.includes(t.toLowerCase())) ||
    Number(violation.severity) <= GATING_MAX_SEVERITY
  );
}

/** Checks the shape of a baseline file; returns a list of problems. */
export function validateBaseline(baseline) {
  const problems = [];
  if (!baseline || !Array.isArray(baseline.accepted)) {
    return ["Baseline must be an object with an `accepted` array"];
  }
  const seen = new Set();
  baseline.accepted.forEach((entry, i) => {
    for (const key of ["rule", "file", "reason"]) {
      if (typeof entry?.[key] !== "string" || !entry[key].trim()) {
        problems.push(`Baseline entry ${i + 1} has no ${key}`);
      }
    }
    const key = `${entry?.rule}|${normalisePath(entry?.file)}`;
    if (seen.has(key))
      problems.push(
        `Baseline entry ${i + 1} repeats ${entry.rule} in ${entry.file}`
      );
    seen.add(key);
  });
  return problems;
}

/**
 * Splits Code Analyzer results into:
 *   newFindings  gating findings with no baseline entry (the scan fails if there are any)
 *   accepted     gating findings covered by a baseline entry
 *   others       findings that do not gate
 *   stale        baseline entries that matched no finding (fixed; remove them)
 */
export function compareWithBaseline(results, baseline) {
  const runDir = results.runDir ?? "";
  const entries = (baseline.accepted ?? []).map((entry) => ({
    ...entry,
    file: normalisePath(entry.file),
    matched: 0
  }));
  const index = new Map(entries.map((e) => [`${e.rule}|${e.file}`, e]));
  const newFindings = [];
  const accepted = [];
  const others = [];
  for (const violation of results.violations ?? []) {
    const finding = {
      rule: violation.rule,
      engine: violation.engine,
      severity: Number(violation.severity),
      tags: violation.tags ?? [],
      file: violationFile(violation, runDir),
      line: violationLine(violation),
      message: violation.message ?? ""
    };
    if (!isGating(violation)) {
      others.push(finding);
      continue;
    }
    const entry = index.get(`${finding.rule}|${finding.file}`);
    if (entry) {
      entry.matched += 1;
      accepted.push(finding);
    } else {
      newFindings.push(finding);
    }
  }
  const stale = entries.filter((e) => e.matched === 0);
  return { newFindings, accepted, others, stale };
}

function countBy(items, key) {
  const counts = new Map();
  for (const item of items)
    counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts].sort(
    (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))
  );
}

/** Human-readable report lines for a comparison. */
export function formatReport(comparison) {
  const { newFindings, accepted, others, stale } = comparison;
  const lines = [];
  lines.push(
    `Code Analyzer: ${newFindings.length} new gating, ${accepted.length} accepted by the baseline, ${others.length} other.`
  );
  if (others.length) {
    lines.push("", "Other findings (not gating), by severity:");
    for (const [severity, count] of countBy(others, (f) => f.severity).sort(
      (a, b) => a[0] - b[0]
    )) {
      lines.push(
        `  ${severity} (${SEVERITY_NAMES[severity] ?? "?"}): ${count}`
      );
    }
    lines.push("Most frequent rules:");
    for (const [rule, count] of countBy(others, (f) => f.rule).slice(0, 10)) {
      lines.push(`  ${rule}: ${count}`);
    }
  }
  if (stale.length) {
    lines.push(
      "",
      `Baseline entries that matched nothing (remove them from ${BASELINE_PATH}):`
    );
    for (const entry of stale) lines.push(`  ${entry.rule} in ${entry.file}`);
  }
  if (newFindings.length) {
    lines.push(
      "",
      "New Security, AppExchange or High/Critical findings. Fix them, or, only if they are false",
      `positives, add an entry with a reason to ${BASELINE_PATH}:`
    );
    for (const f of newFindings) {
      lines.push(
        `  ${f.rule} (${f.engine}, severity ${f.severity}, ${f.tags.join("/")}) in ${f.file}${f.line ? `:${f.line}` : ""}`,
        `      ${f.message.split("\n")[0]}`
      );
    }
  }
  return lines;
}

function quoteForCmd(arg) {
  return /[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

/** Runs sf code-analyzer and returns the path of its JSON output. */
export function runCodeAnalyzer(repoRoot) {
  const outDir = mkdtempSync(join(tmpdir(), "od-code-analyzer-"));
  const outFile = join(outDir, "code-analyzer.json");
  const args = [
    "code-analyzer",
    "run",
    "--workspace",
    "force-app",
    "--target",
    "force-app"
  ];
  for (const selector of RULE_SELECTORS) args.push("--rule-selector", selector);
  args.push("--output-file", outFile);
  const windows = process.platform === "win32";
  // sf is a .cmd shim on Windows, which only runs through the shell.
  const result = windows
    ? spawnSync(["sf", ...args].map(quoteForCmd).join(" "), {
        cwd: repoRoot,
        shell: true,
        stdio: "inherit"
      })
    : spawnSync("sf", args, { cwd: repoRoot, stdio: "inherit" });
  if (result.error) {
    throw new Error(
      `Could not run the Salesforce CLI (sf): ${result.error.message}`
    );
  }
  if (!existsSync(outFile)) {
    throw new Error(
      `sf code-analyzer run wrote no results (exit ${result.status}). Install the plugin with: sf plugins install code-analyzer`
    );
  }
  return outFile;
}

function main(argv) {
  const repoRoot = resolve(fileURLToPath(import.meta.url), "../../..");
  const inputIndex = argv.indexOf("--input");
  const input = inputIndex >= 0 ? resolve(argv[inputIndex + 1] ?? "") : null;

  const baseline = JSON.parse(
    readFileSync(join(repoRoot, BASELINE_PATH), "utf8")
  );
  const baselineProblems = validateBaseline(baseline);
  if (baselineProblems.length) {
    for (const problem of baselineProblems) console.error(problem);
    process.exitCode = 1;
    return;
  }

  let resultsFile = input;
  try {
    resultsFile ??= runCodeAnalyzer(repoRoot);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
    return;
  }
  const results = JSON.parse(readFileSync(resultsFile, "utf8"));
  const comparison = compareWithBaseline(results, baseline);
  console.log("");
  for (const line of formatReport(comparison)) console.log(line);
  console.log(`\nFull results: ${resultsFile}`);
  if (comparison.newFindings.length) {
    console.error("\nScan failed: new findings not in the baseline.");
    process.exitCode = 1;
  } else {
    console.log("\nScan passed.");
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2));
}
