#!/usr/bin/env node
// Project snapshot: tracked files and lines by area, test counts, static
// resource sizes and the Code Analyzer baseline size. Reads only files that
// `git ls-files` lists; no network and no org.
//
//   npm run stats             Markdown tables
//   npm run stats -- --json   the same figures as JSON

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const BASELINE_PATH = "docs/code-analyzer-baseline.json";

/** Areas in report order. Apex test classes are told apart by content. */
export const AREAS = Object.freeze([
  "Apex source",
  "Apex tests",
  "LWC source",
  "Jest tests",
  "Docs",
  "Hosted",
  "Extension",
  "Scripts"
]);

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/** True when the top-level Apex class is annotated @IsTest. */
export function isApexTestClass(source) {
  const code = stripComments(source);
  const head = code.match(/^([\s\S]*?)\b(class|interface|enum)\s+\w+/i);
  return head ? /@istest\b/i.test(head[1]) : false;
}

/**
 * Number of Apex test methods: `@IsTest` annotations that are not on a class,
 * plus methods declared with the legacy `testMethod` modifier.
 */
export function countApexTestMethods(source) {
  const code = stripComments(source);
  let count = 0;
  for (const match of code.matchAll(/@istest\b(\s*\([^)]*\))?/gi)) {
    const after = code.slice(match.index + match[0].length);
    const onClass =
      /^\s*(@\w+(\s*\([^)]*\))?\s*)*((public|private|global|virtual|abstract|with|without|inherited|sharing)\s+)*class\b/i.test(
        after
      );
    if (!onClass) count++;
  }
  count += (code.match(/\btestmethod\b/gi) ?? []).length;
  return count;
}

/** Lines in a file: newline count, plus one for an unterminated last line. */
export function countLines(buffer) {
  if (buffer.length === 0) return 0;
  let lines = 0;
  for (const byte of buffer) if (byte === 0x0a) lines++;
  return buffer[buffer.length - 1] === 0x0a ? lines : lines + 1;
}

/** True when the content looks binary (has a NUL byte in the first 8 KB). */
export function isBinary(buffer) {
  return buffer.subarray(0, 8192).includes(0);
}

/**
 * The area a tracked path belongs to, or null. `read()` returns the file's
 * text and is called only for Apex classes.
 */
export function classify(path, read) {
  if (path.startsWith("force-app/")) {
    if (path.endsWith("-meta.xml")) return null;
    if (/\.(cls|trigger)$/.test(path)) {
      return path.endsWith(".cls") && isApexTestClass(read())
        ? "Apex tests"
        : "Apex source";
    }
    if (path.includes("/lwc/")) {
      return path.includes("/__tests__/") ? "Jest tests" : "LWC source";
    }
    return null;
  }
  const top = path.split("/")[0];
  if (top === "docs") return "Docs";
  if (top === "hosted") return "Hosted";
  if (top === "extension") return "Extension";
  if (top === "scripts") return "Scripts";
  return null;
}

/**
 * Figures for a list of tracked paths. `readFile(path)` returns a Buffer, or
 * null when the file is missing from the working tree.
 */
export function collectStats(paths, readFile) {
  const areas = new Map(AREAS.map((area) => [area, { files: 0, lines: 0 }]));
  let apexTestMethods = 0;
  let jestTestFiles = 0;
  const staticResources = [];
  let baselineEntries = 0;

  for (const path of paths) {
    const buffer = readFile(path);
    if (!buffer) continue;
    const text = () => buffer.toString("utf8");

    if (/\/staticresources\/[^/]+\.resource$/.test(path)) {
      staticResources.push({
        name: posix.basename(path, ".resource"),
        bytes: buffer.length
      });
    }
    if (path === BASELINE_PATH) {
      baselineEntries = JSON.parse(text()).accepted?.length ?? 0;
    }

    const area = classify(path, text);
    if (!area) continue;
    const totals = areas.get(area);
    totals.files++;
    if (!isBinary(buffer)) totals.lines += countLines(buffer);
    if (area === "Apex tests") apexTestMethods += countApexTestMethods(text());
    if (area === "Jest tests" && path.endsWith(".test.js")) jestTestFiles++;
  }

  staticResources.sort((a, b) => a.name.localeCompare(b.name));
  return {
    areas: [...areas].map(([area, totals]) => ({ area, ...totals })),
    apexTestMethods,
    jestTestFiles,
    staticResources,
    baselineEntries
  };
}

const number = (value) => value.toLocaleString("en-GB");

function table(headers, rows, rightAligned) {
  const align = headers.map((_, i) =>
    rightAligned.includes(i) ? "--:" : "---"
  );
  return [headers, align, ...rows]
    .map((r) => `| ${r.join(" | ")} |`)
    .join("\n");
}

/** The figures as Markdown tables. */
export function formatMarkdown(stats) {
  const total = stats.areas.reduce(
    (sum, { files, lines }) => ({
      files: sum.files + files,
      lines: sum.lines + lines
    }),
    { files: 0, lines: 0 }
  );
  const areas = table(
    ["Area", "Files", "Lines"],
    [
      ...stats.areas.map((a) => [a.area, number(a.files), number(a.lines)]),
      ["**Total**", number(total.files), number(total.lines)]
    ],
    [1, 2]
  );
  const figures = table(
    ["Figure", "Value"],
    [
      ["Apex test methods", number(stats.apexTestMethods)],
      ["Jest test files", number(stats.jestTestFiles)],
      ["Accepted Code Analyzer baseline entries", number(stats.baselineEntries)]
    ],
    [1]
  );
  const resources = table(
    ["Static resource", "Bytes"],
    stats.staticResources.map((r) => [r.name, number(r.bytes)]),
    [1]
  );
  return [
    "## Code by area",
    "",
    "Tracked files (`git ls-files`); lines include blanks and comments, binary files count as files only.",
    "",
    areas,
    "",
    "## Tests and baseline",
    "",
    figures,
    "",
    "## Static resources",
    "",
    resources,
    ""
  ].join("\n");
}

/** Tracked paths under `root`, with forward slashes. */
export function trackedFiles(root) {
  const out = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
  return out.split("\0").filter(Boolean);
}

function main(argv) {
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const stats = collectStats(trackedFiles(root), (path) => {
    const full = join(root, path);
    return existsSync(full) && statSync(full).isFile()
      ? readFileSync(full)
      : null;
  });
  process.stdout.write(
    argv.includes("--json")
      ? `${JSON.stringify(stats, null, 2)}\n`
      : formatMarkdown(stats)
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2));
}
