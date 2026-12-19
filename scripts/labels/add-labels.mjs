// Adds or updates Custom Labels in CustomLabels.labels-meta.xml and keeps the file sorted.
//
//   node scripts/labels/add-labels.mjs labels.json
//
// labels.json is a list of { "name": "OD_Area_Name", "value": "Text {0}", "description": "Where it shows" }.
// Run `npx prettier --write` on the labels file afterwards.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);
const { LABELS_FILE, parseLabels } = require("../jest/labels.js");

const escape = (text) =>
  String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/** The labels file's XML for a list of parsed labels, sorted by name. */
export function renderLabels(labels) {
  const body = [...labels]
    .sort((a, b) => (a.fullName < b.fullName ? -1 : 1))
    .map(
      (l) => `    <labels>
        <fullName>${escape(l.fullName)}</fullName>
        <categories>${escape(l.categories)}</categories>
        <language>${escape(l.language)}</language>
        <protected>${escape(l.protected)}</protected>
        <shortDescription>${escape(l.shortDescription)}</shortDescription>
        <value>${escape(l.value)}</value>
    </labels>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8" ?>
<CustomLabels xmlns="http://soap.sforce.com/2006/04/metadata">
${body}
</CustomLabels>
`;
}

/** Existing labels with `additions` ({ name, value, description }) added or replaced. */
export function mergeLabels(existing, additions) {
  const byName = new Map(existing.map((l) => [l.fullName, l]));
  for (const { name, value, description } of additions) {
    if (!name || !value || !description) {
      throw new Error(
        `Each label needs a name, value and description: ${JSON.stringify({ name, value, description })}`
      );
    }
    byName.set(name, {
      fullName: name,
      categories: "Open Documents",
      language: "en_US",
      protected: "false",
      shortDescription: description,
      value
    });
  }
  return [...byName.values()];
}

if (process.argv[1] && import.meta.url.endsWith("add-labels.mjs")) {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: node scripts/labels/add-labels.mjs labels.json");
    process.exit(1);
  }
  const existing = existsSync(LABELS_FILE)
    ? parseLabels(readFileSync(LABELS_FILE, "utf8"))
    : [];
  const merged = mergeLabels(existing, JSON.parse(readFileSync(input, "utf8")));
  mkdirSync(dirname(LABELS_FILE), { recursive: true });
  writeFileSync(LABELS_FILE, renderLabels(merged));
  console.log(
    `${merged.length} labels (${merged.length - existing.length} new)`
  );
}
