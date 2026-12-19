import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  LIST_COLUMN_COUNT,
  buildTagSheetDocx,
  documentXml
} from "../seed/word-tag-sheet.mjs";

const resource = fileURLToPath(
  new URL(
    "../../force-app/main/default/staticresources/odWordTagSheet.resource",
    import.meta.url
  )
);

test("the tag sheet resource is current with its script", () => {
  assert.ok(
    readFileSync(resource).equals(buildTagSheetDocx()),
    "Run node scripts/seed/word-tag-sheet.mjs"
  );
});

test("the tag sheet is the same on every run", () => {
  assert.ok(buildTagSheetDocx().equals(buildTagSheetDocx()));
});

test("the tag sheet's tags read only the data tagSheet gives", () => {
  const text = documentXml()
    .match(/<w:t[^>]*>[^<]*<\/w:t>/g)
    .map((t) => t.replace(/<[^>]+>/g, ""))
    .join("");
  const tags = [...text.matchAll(/\{\{([^}]*)\}\}/g)].map((m) => m[1]);
  const names = new Set(
    tags
      .filter((t) => !/^(else|\/each)$/.test(t))
      .map((t) => t.replace(/^#each /, ""))
  );
  const cells = [];
  for (let i = 1; i <= LIST_COLUMN_COUNT; i++) {
    cells.push(`h${i}`, `c${i}`);
  }
  assert.deepEqual(
    [...names].sort(),
    [
      "apiName",
      "fields",
      "label",
      "lists",
      "objectLabel",
      "objectName",
      "rowEnd",
      "rowStart",
      "rules",
      "tag",
      "text",
      ...cells
    ].sort()
  );
  // Rows repeat with {{#each}} in the first cell and {{/each}} in the last.
  assert.match(
    documentXml(),
    /\{\{#each fields\}\}.*?\{\{label\}\}.*?\{\{tag\}\}.*?\{\{\/each\}\}/
  );
});
