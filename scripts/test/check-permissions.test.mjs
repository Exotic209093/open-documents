import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkPermissions,
  fieldTakesFls,
  isTestClass
} from "../check-permissions.mjs";

const FIXTURE = fileURLToPath(
  new URL("./fixtures/permissions", import.meta.url)
);
const REPO_SOURCE = fileURLToPath(new URL("../../force-app", import.meta.url));
const SETS = "main/default/permissionsets";
const ADMIN = `${SETS}/Open_Documents_Admin.permissionset-meta.xml`;
const USER = `${SETS}/Open_Documents_User.permissionset-meta.xml`;
const OPTIONS = {
  adminOnlyClasses: ["ODAdminOnly"],
  adminOnlyPages: [],
  adminOnlyTabs: ["Studio"]
};

/** A copy of the fixture, changed by `edit(root)`, checked, then removed. */
function check(edit = () => {}, options = OPTIONS) {
  const root = mkdtempSync(join(tmpdir(), "od-permissions-"));
  try {
    cpSync(FIXTURE, root, { recursive: true });
    edit(root);
    return checkPermissions(root, options);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function replaceIn(root, file, from, to) {
  const path = join(root, file);
  const xml = readFileSync(path, "utf8");
  assert.ok(xml.includes(from), `fixture ${file} should contain ${from}`);
  writeFileSync(path, xml.replace(from, to));
}

function block(tagName, inner) {
  return new RegExp(`\\s*<${tagName}>\\s*${inner}[\\s\\S]*?</${tagName}>`);
}

function removeBlock(root, file, tagName, inner) {
  const path = join(root, file);
  const xml = readFileSync(path, "utf8");
  const re = block(tagName, inner);
  assert.match(
    xml,
    re,
    `fixture ${file} should have a ${tagName} with ${inner}`
  );
  writeFileSync(path, xml.replace(re, ""));
}

const fieldEntry = (field) =>
  `<editable>\\w+</editable>\\s*<field>${field.replace(".", "\\.")}</field>`;

test("the fixture passes", () => {
  assert.deepEqual(check(), []);
});

test("the permission sets in force-app pass", () => {
  assert.deepEqual(checkPermissions(REPO_SOURCE), []);
});

test("a missing fieldPermissions entry fails and names the field", () => {
  const problems = check((root) =>
    removeBlock(root, USER, "fieldPermissions", fieldEntry("Thing__c.Color__c"))
  );
  assert.deepEqual(problems, [
    "Open_Documents_User: field Thing__c.Color__c has no fieldPermissions entry"
  ]);
});

test("a field that is not readable fails", () => {
  const problems = check((root) =>
    replaceIn(
      root,
      ADMIN,
      "<readable>true</readable>",
      "<readable>false</readable>"
    )
  );
  assert.deepEqual(problems, [
    "Open_Documents_Admin: field Thing__c.Color__c is not readable"
  ]);
});

test("a missing classAccesses entry fails and names the class", () => {
  const problems = check((root) =>
    removeBlock(root, ADMIN, "classAccesses", "<apexClass>ODA</apexClass>")
  );
  assert.deepEqual(problems, [
    "Open_Documents_Admin: Apex class ODA has no classAccesses entry"
  ]);
});

test("a class missing from User points to the admin-only allowlist", () => {
  const problems = check((root) =>
    removeBlock(root, USER, "classAccesses", "<apexClass>ODA</apexClass>")
  );
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /^Open_Documents_User: Apex class ODA has no classAccesses entry/
  );
  assert.match(problems[0], /ADMIN_ONLY_CLASSES/);
});

test("an admin-only class is required in Admin, and must not be granted to User", () => {
  assert.deepEqual(
    check((root) =>
      removeBlock(
        root,
        ADMIN,
        "classAccesses",
        "<apexClass>ODAdminOnly</apexClass>"
      )
    ),
    ["Open_Documents_Admin: Apex class ODAdminOnly has no classAccesses entry"]
  );
  assert.deepEqual(
    check((root) =>
      replaceIn(
        root,
        USER,
        "<classAccesses>",
        "<classAccesses>\n<apexClass>ODAdminOnly</apexClass>\n<enabled>true</enabled>\n</classAccesses>\n<classAccesses>"
      )
    ),
    [
      "Open_Documents_User: Apex class ODAdminOnly is granted but listed in ADMIN_ONLY_CLASSES"
    ]
  );
});

test("without the allowlist entry, an admin-only class must be in User", () => {
  const problems = check(() => {}, { ...OPTIONS, adminOnlyClasses: [] });
  assert.equal(problems.length, 1);
  assert.match(
    problems[0],
    /Open_Documents_User: Apex class ODAdminOnly has no classAccesses entry/
  );
});

test("an allowlist entry for a class that does not exist fails", () => {
  const problems = check(() => {}, {
    ...OPTIONS,
    adminOnlyClasses: ["ODAdminOnly", "ODGone"]
  });
  assert.deepEqual(problems, [
    "ADMIN_ONLY_CLASSES lists Apex class ODGone, which does not exist"
  ]);
});

test("test classes need no access, and granting one fails", () => {
  const problems = check((root) =>
    replaceIn(
      root,
      ADMIN,
      "<apexClass>ODA</apexClass>",
      "<apexClass>ODATest</apexClass>"
    )
  );
  assert.deepEqual(problems.sort(), [
    "Open_Documents_Admin: Apex class ODA has no classAccesses entry",
    "Open_Documents_Admin: classAccesses names test class ODATest"
  ]);
});

test("references to components that no longer exist fail", () => {
  const problems = check((root) => {
    rmSync(
      join(root, "main/default/objects/Thing__c/fields/Color__c.field-meta.xml")
    );
    rmSync(join(root, "main/default/classes/ODA.cls"));
    rmSync(join(root, "main/default/pages/Bridge.page-meta.xml"));
    rmSync(
      join(
        root,
        "main/default/customPermissions/Manage.customPermission-meta.xml"
      )
    );
  });
  for (const set of ["Open_Documents_Admin", "Open_Documents_User"]) {
    assert.ok(
      problems.includes(
        `${set}: classAccesses names Apex class ODA, which does not exist`
      )
    );
    assert.ok(
      problems.includes(
        `${set}: fieldPermissions names field Thing__c.Color__c, which does not exist`
      )
    );
    assert.ok(
      problems.includes(
        `${set}: pageAccesses names page Bridge, which does not exist`
      )
    );
  }
  assert.ok(
    problems.includes(
      "Open_Documents_Admin: customPermissions names Manage, which does not exist"
    )
  );
  assert.equal(problems.length, 7);
});

test("standard objects, fields and tabs are not reported as missing", () => {
  const problems = check((root) =>
    replaceIn(
      root,
      USER,
      "<hasActivationRequired>",
      [
        "<fieldPermissions><editable>false</editable><field>Account.Industry</field><readable>true</readable></fieldPermissions>",
        "<tabSettings><tab>standard-Account</tab><visibility>Visible</visibility></tabSettings>",
        "<hasActivationRequired>"
      ].join("\n")
    )
  );
  assert.deepEqual(problems, []);
});

test("required, master-detail, metadata and settings fields need no FLS, and granting it fails", () => {
  const problems = check((root) =>
    replaceIn(
      root,
      ADMIN,
      "<hasActivationRequired>",
      "<fieldPermissions><editable>true</editable><field>Thing__c.Parent__c</field><readable>true</readable></fieldPermissions>\n<hasActivationRequired>"
    )
  );
  assert.deepEqual(problems, [
    "Open_Documents_Admin: fieldPermissions names field Thing__c.Parent__c, which cannot take field-level security"
  ]);
  assert.equal(
    fieldTakesFls("Thing__c", "", "<type>Text</type><required>true</required>"),
    false
  );
  assert.equal(fieldTakesFls("Config__mdt", "", "<type>Text</type>"), false);
  assert.equal(fieldTakesFls("Happened__e", "", "<type>Text</type>"), false);
  assert.equal(
    fieldTakesFls(
      "Setting__c",
      "<customSettingsType>List</customSettingsType>",
      "<type>Text</type>"
    ),
    false
  );
  assert.equal(fieldTakesFls("Thing__c", "", "<type>Text</type>"), true);
});

test("objects, metadata types and pages must be granted in both sets", () => {
  const problems = check((root) => {
    removeBlock(root, USER, "objectPermissions", "<allowCreate>");
    removeBlock(root, USER, "customMetadataTypeAccesses", "<enabled>");
    removeBlock(root, USER, "pageAccesses", "<apexPage>Bridge</apexPage>");
  });
  assert.deepEqual(problems.map((p) => p.replace(/ \(.*\)$/, "")).sort(), [
    "Open_Documents_User: custom metadata type Config__mdt has no customMetadataTypeAccesses entry",
    "Open_Documents_User: object Thing__c has no objectPermissions entry",
    "Open_Documents_User: page Bridge has no pageAccesses entry"
  ]);
});

test("tabs: Visible in Admin, shown in User unless admin-only", () => {
  assert.deepEqual(
    check((root) =>
      removeBlock(root, USER, "tabSettings", "<tab>Thing__c</tab>")
    ).map((p) => p.replace(/ \(.*\)$/, "")),
    ["Open_Documents_User: tab Thing__c has no tabSettings entry"]
  );
  assert.deepEqual(
    check((root) =>
      replaceIn(
        root,
        ADMIN,
        "<tab>Studio</tab>\n        <visibility>Visible</visibility>",
        "<tab>Studio</tab>\n        <visibility>Available</visibility>"
      )
    ),
    ["Open_Documents_Admin: tab Studio is Available, expected Visible"]
  );
  assert.deepEqual(
    check((root) =>
      replaceIn(
        root,
        USER,
        "<hasActivationRequired>",
        "<tabSettings><tab>Studio</tab><visibility>Available</visibility></tabSettings>\n<hasActivationRequired>"
      )
    ),
    [
      "Open_Documents_User: tab Studio is Available but listed in ADMIN_ONLY_TABS"
    ]
  );
});

test("an entry listed twice fails", () => {
  const problems = check((root) =>
    replaceIn(
      root,
      USER,
      "<classAccesses>",
      "<classAccesses>\n<apexClass>ODA</apexClass>\n<enabled>true</enabled>\n</classAccesses>\n<classAccesses>"
    )
  );
  assert.deepEqual(problems, [
    "Open_Documents_User: classAccesses lists ODA more than once"
  ]);
});

test("isTestClass reads the annotation on the top-level class only", () => {
  assert.equal(isTestClass("@IsTest\nprivate class FooTest {}"), true);
  assert.equal(
    isTestClass("@isTest(SeeAllData=false)\npublic class FooTest {}"),
    true
  );
  assert.equal(
    isTestClass("/** @IsTest in a comment */\npublic class Foo {}"),
    false
  );
  assert.equal(
    isTestClass("public class Foo {\n  @IsTest\n  static void inner() {}\n}"),
    false
  );
});
