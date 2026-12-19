import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LWC = fileURLToPath(
  new URL("../../force-app/main/default/lwc", import.meta.url)
);

// Components with a template whose Jest tests don't assert toBeAccessible() yet (#101).
// Template Studio and bulk generation are being reworked in other branches; their
// assertions land with that work. Remove a name once its tests have the assertion.
const PENDING = new Set([
  "odBulkGenerate",
  "odStudioBlocks",
  "odStudioCodeEditor",
  "odStudioCodeMirror",
  "odStudioCommands",
  "odStudioDiff",
  "odStudioFieldPicker",
  "odStudioGallery",
  "odStudioHeader",
  "odStudioNewTemplate",
  "odStudioPreview",
  "odStudioPublish",
  "odStudioRail",
  "odStudioRightPanel",
  "odStudioSettings",
  "odStudioSplitter",
  "odStudioStatusBar",
  "odStudioTabs",
  "odStudioTagMenu",
  "odStudioTemplateCard",
  "odStudioTest",
  "odStudioVersions",
  "odStudioVisualEditor",
  "odStudioWordImport",
  "odStudioWordImportReview",
  "odTemplateStudio"
]);

/** Components that render something: those with an HTML template. */
function components() {
  return readdirSync(LWC, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(LWC, name, `${name}.html`)))
    .sort();
}

function assertsAccessibility(name) {
  const dir = join(LWC, name, "__tests__");
  return (
    existsSync(dir) &&
    readdirSync(dir)
      .filter((file) => file.endsWith(".test.js"))
      .some((file) =>
        readFileSync(join(dir, file), "utf8").includes(".toBeAccessible(")
      )
  );
}

test("every component with a template asserts toBeAccessible() in its Jest tests", () => {
  const missing = components().filter(
    (name) => !PENDING.has(name) && !assertsAccessibility(name)
  );
  assert.deepEqual(
    missing,
    [],
    "Add `await expect(element).toBeAccessible()` to the loaded, empty and error " +
      "states (CONTRIBUTING.md, Accessibility)"
  );
});

test("the pending list names only components that still need the assertion", () => {
  const all = new Set(components());
  for (const name of PENDING) {
    assert.ok(all.has(name), `${name} has no template or no longer exists`);
    assert.ok(
      !assertsAccessibility(name),
      `${name} asserts toBeAccessible(); remove it from PENDING`
    );
  }
});
