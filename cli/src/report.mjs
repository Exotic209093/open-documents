// Text output for the org commands that help write templates: describe, lint and grammar.
// Each takes the endpoint's JSON (docs/contracts.md, Automation entry points) and returns text.
import path from "node:path";
import { CSS_FILE, HTML_FILE } from "./format.mjs";

// GET /opendocs/v1/describe/{path} → { o, p?, f: ["Name:type[:Label]"], r: {}, c?: {} }.
export function formatDescribe(result) {
  const lines = [
    result.p ? `${result.o} (merge fields start with ${result.p})` : result.o
  ];
  const fields = (result.f || []).map((entry) => {
    const [name, type, ...label] = entry.split(":");
    return [name, type, label.join(":")];
  });
  const section = (title, rows) => {
    if (!rows.length) return;
    const width = Math.max(...rows.map((row) => row[0].length));
    lines.push(`${title}:`);
    for (const [name, ...rest] of rows) {
      lines.push(
        `  ${[name.padEnd(width), ...rest.filter(Boolean)].join("  ")}`.trimEnd()
      );
    }
  };
  const pairs = (map) =>
    Object.entries(map || {}).map(([name, target]) => [name, `-> ${target}`]);
  section("Fields", fields);
  section("Lookups", pairs(result.r));
  section("Children", pairs(result.c));
  if (lines.length === 1) lines.push("No matching fields or relationships.");
  return lines.join("\n") + "\n";
}

function problem(dir, kind, item) {
  const file = path.join(dir, item.source === "css" ? CSS_FILE : HTML_FILE);
  return {
    file,
    line: item.line ?? null,
    col: item.column ?? null,
    severity: kind === "error" ? "error" : item.severity || "warning",
    message: item.message,
    ...(item.feature ? { feature: item.feature } : {})
  };
}

// POST /opendocs/v1/lint?verbose=1 → ValidationResult { valid, errors, warnings }. Returns
// { ok, problems: [{ file, line, col, severity, message, feature? }] }, errors first.
export function lintProblems(dir, result) {
  const problems = [
    ...(result.errors || []).map((e) => problem(dir, "error", e)),
    ...(result.warnings || []).map((w) => problem(dir, "warning", w))
  ];
  const ok =
    result.valid !== false && !problems.some((p) => p.severity === "error");
  return { ok, problems };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Compiler style: file:line:col: severity: message [feature]; file: when there is no position.
export function formatLint(dir, { ok, problems }) {
  const lines = problems.map((p) => {
    const where = p.line == null ? p.file : `${p.file}:${p.line}:${p.col ?? 1}`;
    const feature = p.feature ? ` [${p.feature}]` : "";
    return `${where}: ${p.severity}: ${p.message}${feature}`;
  });
  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.length - errors;
  lines.push(
    problems.length
      ? `${dir}: ${plural(errors, "error")}, ${plural(warnings, "warning")}${ok ? "" : " (not valid)"}`
      : `${dir}: no problems`
  );
  return lines.join("\n") + "\n";
}

// GET /opendocs/v1/grammar → { helpers: { name: [min, max, example?] }, blocks, loopVars, globals, whereOps,
// limits: { maxParentHops, maxLoopDepth, maxModelNodes } }.
export function formatGrammar(grammar) {
  const list = (items) => (items || []).join(" ");
  const lines = [
    `Blocks:          ${list(grammar.blocks)}`,
    `Loop variables:  ${list(grammar.loopVars)}`,
    `Globals:         ${list(grammar.globals)}`,
    `where operators: ${list(grammar.whereOps)}`
  ];
  const limits = grammar.limits;
  if (limits) {
    lines.push(
      `Limits:          ${limits.maxParentHops} lookups in a path, ${limits.maxLoopDepth} levels of loops`
    );
  }
  lines.push("Helpers (arguments):");
  const helpers = Object.entries(grammar.helpers || {}).sort(([a], [b]) =>
    a.localeCompare(b, "en", { sensitivity: "base" })
  );
  const width = Math.max(0, ...helpers.map(([name]) => name.length));
  for (const [name, [min, max, example]] of helpers) {
    const args =
      max === -1 ? `${min}+` : min === max ? `${min}` : `${min}-${max}`;
    lines.push(
      `  ${name.padEnd(width)}  ${args}${example ? `  e.g. ${example}` : ""}`
    );
  }
  return lines.join("\n") + "\n";
}
