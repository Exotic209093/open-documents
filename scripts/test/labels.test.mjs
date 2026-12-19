import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const {
  LABELS_FILE,
  LABEL_IMPORT,
  inlineLabels,
  parseLabels
} = require("../jest/labels.js");

const LWC = fileURLToPath(
  new URL("../../force-app/main/default/lwc", import.meta.url)
);

/** Component sources (not tests) under force-app/main/default/lwc. */
function componentSources(dir = LWC) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : componentSources(path);
    }
    return entry.name.endsWith(".js") ? [path] : [];
  });
}

/** Label name to the component files that import it. */
function importedLabels() {
  const used = new Map();
  for (const file of componentSources()) {
    for (const match of readFileSync(file, "utf8").matchAll(LABEL_IMPORT)) {
      const files = used.get(match[4]) || [];
      used.set(match[4], [...files, file]);
    }
  }
  return used;
}

const labels = parseLabels(readFileSync(LABELS_FILE, "utf8"));
const names = labels.map((l) => l.fullName);

test("every label a component imports is in the labels file", () => {
  const missing = [...importedLabels().keys()].filter(
    (name) => !names.includes(name)
  );
  assert.deepEqual(missing, []);
});

test("every label in the file is used by a component", () => {
  const used = importedLabels();
  assert.deepEqual(
    names.filter((name) => !used.has(name)),
    []
  );
});

test("labels are named OD_<Area>_<Name>, unique and in alphabetical order", () => {
  for (const name of names) {
    assert.match(name, /^OD_[A-Z][A-Za-z0-9]*_[A-Z][A-Za-z0-9]*$/);
    assert.ok(name.length <= 80, `${name} is longer than 80 characters`);
  }
  assert.equal(new Set(names).size, names.length, "duplicate label names");
  assert.deepEqual(
    names,
    [...names].sort((a, b) => (a < b ? -1 : 1))
  );
});

test("each label is English, translatable by subscribers and described", () => {
  for (const label of labels) {
    const name = label.fullName;
    assert.equal(label.language, "en_US", name);
    // A protected label can't be translated in a subscriber org.
    assert.equal(label.protected, "false", name);
    assert.equal(label.categories, "Open Documents", name);
    assert.ok(label.value && label.value.length <= 1000, `${name}: value`);
    assert.ok(
      label.shortDescription && label.shortDescription.length <= 80,
      `${name}: shortDescription is required, at most 80 characters`
    );
  }
});

test("placeholders count up from {0} with no gaps", () => {
  for (const label of labels) {
    const used = [
      ...new Set(
        [...label.value.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]))
      )
    ].sort((a, b) => a - b);
    assert.deepEqual(
      used,
      used.map((_, i) => i),
      label.fullName
    );
  }
});

test("a label import becomes the label's English value", () => {
  const map = new Map([["OD_Test_Title", 'Say "hello" & go']]);
  assert.equal(
    inlineLabels(
      'import TITLE from "@salesforce/label/c.OD_Test_Title";\nexport default TITLE;',
      map
    ),
    'const TITLE = "Say \\"hello\\" & go";\nexport default TITLE;'
  );
  // Other imports are left alone.
  const other = 'import { api } from "lwc";';
  assert.equal(inlineLabels(other, map), other);
});

test("a label that is not in the file fails the transform", () => {
  assert.throws(
    () =>
      inlineLabels(
        'import X from "@salesforce/label/c.OD_Test_Missing";',
        new Map(),
        "lwc/example/example.js"
      ),
    /OD_Test_Missing is not in CustomLabels\.labels-meta\.xml \(imported by lwc\/example\/example\.js\)/
  );
});

test("XML entities in a value are decoded", () => {
  const [label] = parseLabels(
    "<labels><fullName>OD_Test_A</fullName><value>Mobile &amp; Lightning &lt;b&gt; &#39;x&#39;</value></labels>"
  );
  assert.equal(label.value, "Mobile & Lightning <b> 'x'");
});
