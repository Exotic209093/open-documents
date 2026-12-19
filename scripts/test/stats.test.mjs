import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AREAS,
  classify,
  collectStats,
  countApexTestMethods,
  countLines,
  formatMarkdown,
  isApexTestClass
} from "../stats.mjs";

const TEST_CLASS = `/** Tests. @IsTest in a comment does not count. */
@IsTest(SeeAllData=false)
private with sharing class ODThingTest {
    @IsTest
    static void firstCase() {}

    @isTest static void secondCase() {}

    static testMethod void legacyCase() {}

    // @IsTest
    static void helper() {}
}
`;

test("countLines counts newlines and an unterminated last line", () => {
  assert.equal(countLines(Buffer.from("")), 0);
  assert.equal(countLines(Buffer.from("one")), 1);
  assert.equal(countLines(Buffer.from("one\n")), 1);
  assert.equal(countLines(Buffer.from("one\n\nthree")), 3);
  assert.equal(countLines(Buffer.from("one\r\ntwo\r\n")), 2);
});

test("isApexTestClass reads the top-level annotation only", () => {
  assert.equal(isApexTestClass(TEST_CLASS), true);
  assert.equal(isApexTestClass("public class ODThing {}"), false);
  assert.equal(
    isApexTestClass("// @IsTest\npublic class ODThing { @IsTest void x() {} }"),
    false
  );
});

test("countApexTestMethods skips the class annotation and comments", () => {
  assert.equal(countApexTestMethods(TEST_CLASS), 3);
  assert.equal(
    countApexTestMethods(
      "@IsTest\npublic class T { @IsTest static void a() {} }"
    ),
    1
  );
  assert.equal(countApexTestMethods("public class ODThing {}"), 0);
});

test("classify puts tracked paths in their areas", () => {
  const apex = (source) => () => source;
  const cls = "force-app/main/default/classes";
  const lwc = "force-app/main/default/lwc/odThing";
  assert.equal(
    classify(`${cls}/ODThing.cls`, apex("public class X {}")),
    "Apex source"
  );
  assert.equal(
    classify(`${cls}/ODThingTest.cls`, apex(TEST_CLASS)),
    "Apex tests"
  );
  assert.equal(classify(`${cls}/ODThing.cls-meta.xml`, apex("")), null);
  assert.equal(
    classify("force-app/main/default/triggers/T.trigger"),
    "Apex source"
  );
  assert.equal(classify(`${lwc}/odThing.js`), "LWC source");
  assert.equal(classify(`${lwc}/odThing.js-meta.xml`), null);
  assert.equal(classify(`${lwc}/__tests__/odThing.test.js`), "Jest tests");
  assert.equal(classify("docs/contracts.md"), "Docs");
  assert.equal(classify("hosted/src/server.mjs"), "Hosted");
  assert.equal(classify("extension/manifest.json"), "Extension");
  assert.equal(classify("scripts/stats.mjs"), "Scripts");
  assert.equal(classify("README.md"), null);
  assert.equal(
    classify("force-app/main/default/objects/X__c/X__c.object-meta.xml"),
    null
  );
});

test("collectStats totals files, lines, tests, resources and baseline", () => {
  const files = {
    "force-app/main/default/classes/ODThing.cls": "public class ODThing {\n}\n",
    "force-app/main/default/classes/ODThingTest.cls": TEST_CLASS,
    "force-app/main/default/lwc/odThing/odThing.js": "export default 1;\n",
    "force-app/main/default/lwc/odThing/__tests__/odThing.test.js": "a\nb\n",
    "force-app/main/default/lwc/odThing/__tests__/data/mock.json": "{}\n",
    "force-app/main/default/staticresources/odPack.resource": Buffer.from([
      0x50, 0x4b, 0, 0, 1
    ]),
    "docs/code-analyzer-baseline.json": JSON.stringify({
      accepted: [{ rule: "A" }, { rule: "B" }]
    }),
    "extension/icon.png": Buffer.from([0x89, 0, 0x0a, 0x0a]),
    "scripts/gone.mjs": null
  };
  const stats = collectStats(Object.keys(files), (path) => {
    const value = files[path];
    return value === null || Buffer.isBuffer(value)
      ? value
      : Buffer.from(value);
  });
  const byArea = Object.fromEntries(stats.areas.map((a) => [a.area, a]));

  assert.deepEqual(
    stats.areas.map((a) => a.area),
    AREAS
  );
  assert.deepEqual(byArea["Apex source"], {
    area: "Apex source",
    files: 1,
    lines: 2
  });
  assert.deepEqual(byArea["Apex tests"], {
    area: "Apex tests",
    files: 1,
    lines: 13
  });
  assert.deepEqual(byArea["Jest tests"], {
    area: "Jest tests",
    files: 2,
    lines: 3
  });
  assert.equal(byArea.Docs.files, 1);
  assert.deepEqual(byArea.Extension, { area: "Extension", files: 1, lines: 0 });
  assert.equal(byArea.Scripts.files, 0);
  assert.equal(stats.apexTestMethods, 3);
  assert.equal(stats.jestTestFiles, 1);
  assert.equal(stats.baselineEntries, 2);
  assert.deepEqual(stats.staticResources, [{ name: "odPack", bytes: 5 }]);

  const markdown = formatMarkdown(stats);
  assert.match(markdown, /\| Apex tests \| 1 \| 13 \|/);
  assert.match(markdown, /\| \*\*Total\*\* \| 7 \| 20 \|/);
  assert.match(markdown, /\| Apex test methods \| 3 \|/);
  assert.match(markdown, /\| odPack \| 5 \|/);
});
