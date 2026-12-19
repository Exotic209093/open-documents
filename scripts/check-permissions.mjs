// Checks that the permission sets grant every component in force-app, and nothing that is gone.
// Static: reads the source metadata, needs no org. Run with `npm run check:permissions`.
// See docs/contracts.md, "Permissions". Tests: node --test "scripts/test/*.test.mjs"
//
// Rules (Admin = Open_Documents_Admin, User = Open_Documents_User):
//   Apex classes   every non-test class is in Admin, and in User unless it is in ADMIN_ONLY_CLASSES
//   Fields         every custom field that can take FLS has a readable fieldPermissions entry in
//                  both sets. Fields that cannot take FLS are skipped: required fields,
//                  master-detail fields, and fields of custom metadata types, custom settings
//                  and platform events
//   Objects        every custom object (not metadata or settings) is readable in both sets
//   Metadata types every custom metadata type is granted in both sets
//   Pages          every Visualforce page is in both sets, unless it is in ADMIN_ONLY_PAGES
//   Tabs           every custom tab is Visible in Admin, and visible or available in User unless it
//                  is in ADMIN_ONLY_TABS (then User must not show it)
//   References     nothing in a set names a class, field, object, page, tab, metadata type,
//                  custom permission or app that does not exist, a test class, or a field that
//                  cannot take FLS. No entry appears twice
//
// Exit code 0 when every rule holds, 1 with one line per problem otherwise.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ADMIN_SET = "Open_Documents_Admin";
export const USER_SET = "Open_Documents_User";

// Classes only administrators call: template design, sample install and the setup wizard.
// Users never reach them, so Open_Documents_User does not grant them.
export const ADMIN_ONLY_CLASSES = Object.freeze([
  "ODDataModelController", // Data Models builder; REST reads go through ODDataModelsRest
  "ODGenerationSweeper", // scheduled requeue of stuck Queued generations
  "ODMaintenanceJob", // scheduled generation log maintenance
  "ODNativeCompat", // native renderer warnings in Template Studio, called by ODTemplateController
  "ODRetryGenerationAction", // Retry action and quick action on Document Generation records
  "ODSampleInstaller", // installs the sample templates from the setup wizard
  "ODSetupController", // setup wizard
  "ODStudioTestRun", // Template Studio test mode, called by ODTemplateController
  "ODTemplateController" // Template Studio
]);

// Visualforce pages only administrators open. None today: the upload bridge serves every user.
export const ADMIN_ONLY_PAGES = Object.freeze([]);

// Tabs only administrators see.
export const ADMIN_ONLY_TABS = Object.freeze([
  "OD_Data_Models", // Data Models builder (ODDataModelController is admin only)
  "OD_Template_Studio" // Template Studio
]);

const SKIP_DIRS = new Set(["node_modules", "__tests__", ".sf", ".sfdx"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

function tag(xml, name) {
  const match = xml.match(
    new RegExp(`<${name}>\\s*([\\s\\S]*?)\\s*</${name}>`)
  );
  return match ? match[1].trim() : null;
}

function blocks(xml, name) {
  const re = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g");
  return [...xml.matchAll(re)].map((m) => m[1]);
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/** True when the top-level class is annotated @IsTest. */
export function isTestClass(source) {
  const code = stripComments(source);
  const head = code.match(/^([\s\S]*?)\b(class|interface|enum)\s+\w+/i);
  return head ? /@istest\b/i.test(head[1]) : false;
}

/** True when a field accepts field-level security. */
export function fieldTakesFls(objectName, objectXml, fieldXml) {
  if (objectName.endsWith("__mdt")) return false;
  // Platform event fields have no field-level security; the object grant covers them.
  if (objectName.endsWith("__e")) return false;
  if (objectXml && tag(objectXml, "customSettingsType")) return false;
  if (tag(fieldXml, "required") === "true") return false;
  if (tag(fieldXml, "type") === "MasterDetail") return false;
  return true;
}

/** Reads the components and permission sets under a source folder such as force-app. */
export function loadSource(root) {
  const source = {
    classes: new Map(), // name -> { test }
    objects: new Map(), // name -> { kind: 'object' | 'mdt' | 'setting' }
    fields: new Map(), // Object.Field -> { fls }
    pages: new Set(),
    tabs: new Set(),
    customPermissions: new Set(),
    applications: new Set(),
    permissionSets: new Map() // name -> { file, xml }
  };
  const files = walk(root);
  const objectXml = new Map();
  for (const file of files) {
    if (file.endsWith(".object-meta.xml")) {
      const name = basename(file, ".object-meta.xml");
      const xml = readFileSync(file, "utf8");
      objectXml.set(name, xml);
      const kind = name.endsWith("__mdt")
        ? "mdt"
        : tag(xml, "customSettingsType")
          ? "setting"
          : "object";
      source.objects.set(name, { kind });
    }
  }
  for (const file of files) {
    const name = basename(file);
    if (name.endsWith(".cls")) {
      source.classes.set(basename(file, ".cls"), {
        test: isTestClass(readFileSync(file, "utf8"))
      });
    } else if (name.endsWith(".field-meta.xml")) {
      const objectName = basename(dirname(dirname(file)));
      const fieldName = basename(file, ".field-meta.xml");
      source.fields.set(`${objectName}.${fieldName}`, {
        fls: fieldTakesFls(
          objectName,
          objectXml.get(objectName),
          readFileSync(file, "utf8")
        )
      });
    } else if (name.endsWith(".page-meta.xml")) {
      source.pages.add(basename(file, ".page-meta.xml"));
    } else if (name.endsWith(".tab-meta.xml")) {
      source.tabs.add(basename(file, ".tab-meta.xml"));
    } else if (name.endsWith(".customPermission-meta.xml")) {
      source.customPermissions.add(
        basename(file, ".customPermission-meta.xml")
      );
    } else if (name.endsWith(".app-meta.xml")) {
      source.applications.add(basename(file, ".app-meta.xml"));
    } else if (name.endsWith(".permissionset-meta.xml")) {
      source.permissionSets.set(basename(file, ".permissionset-meta.xml"), {
        file,
        xml: readFileSync(file, "utf8")
      });
    }
  }
  return source;
}

/** The grants in one permission set file. */
export function parsePermissionSet(xml) {
  return {
    classes: blocks(xml, "classAccesses")
      .filter((b) => tag(b, "enabled") === "true")
      .map((b) => tag(b, "apexClass")),
    fields: blocks(xml, "fieldPermissions").map((b) => ({
      field: tag(b, "field"),
      readable: tag(b, "readable") === "true",
      editable: tag(b, "editable") === "true"
    })),
    objects: blocks(xml, "objectPermissions").map((b) => ({
      object: tag(b, "object"),
      read: tag(b, "allowRead") === "true"
    })),
    metadataTypes: blocks(xml, "customMetadataTypeAccesses")
      .filter((b) => tag(b, "enabled") === "true")
      .map((b) => tag(b, "name")),
    pages: blocks(xml, "pageAccesses")
      .filter((b) => tag(b, "enabled") === "true")
      .map((b) => tag(b, "apexPage")),
    tabs: blocks(xml, "tabSettings").map((b) => ({
      tab: tag(b, "tab"),
      visibility: tag(b, "visibility")
    })),
    customPermissions: blocks(xml, "customPermissions")
      .filter((b) => tag(b, "enabled") === "true")
      .map((b) => tag(b, "name")),
    applications: blocks(xml, "applicationVisibilities").map((b) =>
      tag(b, "application")
    )
  };
}

function duplicates(values) {
  const seen = new Set();
  const dupes = new Set();
  for (const value of values) {
    if (seen.has(value)) dupes.add(value);
    seen.add(value);
  }
  return [...dupes];
}

// Standard components (Account, Account.Name, standard-Account tab) are not in force-app.
const isCustomObject = (name) => /__(c|mdt)$/.test(name);
const isCustomField = (name) => /__c$/.test(name.split(".")[1] ?? "");
const isCustomTab = (name) => !name.startsWith("standard-");

/**
 * Checks the permission sets against the components under root.
 * Returns a list of problems; an empty list means every rule holds.
 */
export function checkPermissions(root, options = {}) {
  const adminOnlyClasses = new Set(
    options.adminOnlyClasses ?? ADMIN_ONLY_CLASSES
  );
  const adminOnlyPages = new Set(options.adminOnlyPages ?? ADMIN_ONLY_PAGES);
  const adminOnlyTabs = new Set(options.adminOnlyTabs ?? ADMIN_ONLY_TABS);
  const source = loadSource(root);
  const problems = [];

  const sets = {};
  for (const name of [ADMIN_SET, USER_SET]) {
    const set = source.permissionSets.get(name);
    if (!set) {
      problems.push(`Permission set ${name} not found under ${root}`);
      continue;
    }
    sets[name] = parsePermissionSet(set.xml);
  }
  if (problems.length) return problems;
  const admin = sets[ADMIN_SET];
  const user = sets[USER_SET];

  // Allowlists must name real classes, pages and tabs.
  for (const name of adminOnlyClasses) {
    if (!source.classes.has(name)) {
      problems.push(
        `ADMIN_ONLY_CLASSES lists Apex class ${name}, which does not exist`
      );
    }
  }
  for (const name of adminOnlyPages) {
    if (!source.pages.has(name)) {
      problems.push(
        `ADMIN_ONLY_PAGES lists page ${name}, which does not exist`
      );
    }
  }
  for (const name of adminOnlyTabs) {
    if (!source.tabs.has(name)) {
      problems.push(`ADMIN_ONLY_TABS lists tab ${name}, which does not exist`);
    }
  }

  // Apex classes.
  for (const [name, info] of source.classes) {
    if (info.test) continue;
    if (!admin.classes.includes(name)) {
      problems.push(
        `${ADMIN_SET}: Apex class ${name} has no classAccesses entry`
      );
    }
    const adminOnly = adminOnlyClasses.has(name);
    if (!adminOnly && !user.classes.includes(name)) {
      problems.push(
        `${USER_SET}: Apex class ${name} has no classAccesses entry (add it, or list it in ADMIN_ONLY_CLASSES in scripts/check-permissions.mjs)`
      );
    }
    if (adminOnly && user.classes.includes(name)) {
      problems.push(
        `${USER_SET}: Apex class ${name} is granted but listed in ADMIN_ONLY_CLASSES`
      );
    }
  }

  // Fields.
  for (const [name, info] of source.fields) {
    if (!info.fls) continue;
    for (const [setName, set] of Object.entries(sets)) {
      const entry = set.fields.find((f) => f.field === name);
      if (!entry) {
        problems.push(
          `${setName}: field ${name} has no fieldPermissions entry`
        );
      } else if (!entry.readable) {
        problems.push(`${setName}: field ${name} is not readable`);
      }
    }
  }

  // Objects and custom metadata types.
  for (const [name, info] of source.objects) {
    for (const [setName, set] of Object.entries(sets)) {
      if (info.kind === "object") {
        const entry = set.objects.find((o) => o.object === name);
        if (!entry) {
          problems.push(
            `${setName}: object ${name} has no objectPermissions entry`
          );
        } else if (!entry.read) {
          problems.push(`${setName}: object ${name} is not readable`);
        }
      } else if (info.kind === "mdt" && !set.metadataTypes.includes(name)) {
        problems.push(
          `${setName}: custom metadata type ${name} has no customMetadataTypeAccesses entry`
        );
      }
    }
  }

  // Visualforce pages.
  for (const name of source.pages) {
    if (!admin.pages.includes(name)) {
      problems.push(`${ADMIN_SET}: page ${name} has no pageAccesses entry`);
    }
    const adminOnly = adminOnlyPages.has(name);
    if (!adminOnly && !user.pages.includes(name)) {
      problems.push(
        `${USER_SET}: page ${name} has no pageAccesses entry (add it, or list it in ADMIN_ONLY_PAGES in scripts/check-permissions.mjs)`
      );
    }
    if (adminOnly && user.pages.includes(name)) {
      problems.push(
        `${USER_SET}: page ${name} is granted but listed in ADMIN_ONLY_PAGES`
      );
    }
  }

  // Tabs.
  for (const name of source.tabs) {
    const adminTab = admin.tabs.find((t) => t.tab === name);
    if (!adminTab) {
      problems.push(`${ADMIN_SET}: tab ${name} has no tabSettings entry`);
    } else if (adminTab.visibility !== "Visible") {
      problems.push(
        `${ADMIN_SET}: tab ${name} is ${adminTab.visibility}, expected Visible`
      );
    }
    const userTab = user.tabs.find((t) => t.tab === name);
    const shown =
      userTab &&
      userTab.visibility !== "None" &&
      userTab.visibility !== "Hidden";
    if (adminOnlyTabs.has(name)) {
      if (shown) {
        problems.push(
          `${USER_SET}: tab ${name} is ${userTab.visibility} but listed in ADMIN_ONLY_TABS`
        );
      }
    } else if (!userTab) {
      problems.push(
        `${USER_SET}: tab ${name} has no tabSettings entry (add it, or list it in ADMIN_ONLY_TABS in scripts/check-permissions.mjs)`
      );
    } else if (!shown) {
      problems.push(
        `${USER_SET}: tab ${name} is ${userTab.visibility}, expected Visible or Available`
      );
    }
  }

  // References to components that do not exist, and duplicate entries.
  for (const [setName, set] of Object.entries(sets)) {
    for (const name of set.classes) {
      const info = source.classes.get(name);
      if (!info) {
        problems.push(
          `${setName}: classAccesses names Apex class ${name}, which does not exist`
        );
      } else if (info.test) {
        problems.push(`${setName}: classAccesses names test class ${name}`);
      }
    }
    for (const { field } of set.fields) {
      const info = source.fields.get(field);
      if (!info) {
        if (isCustomField(field)) {
          problems.push(
            `${setName}: fieldPermissions names field ${field}, which does not exist`
          );
        }
      } else if (!info.fls) {
        problems.push(
          `${setName}: fieldPermissions names field ${field}, which cannot take field-level security`
        );
      }
    }
    for (const { object } of set.objects) {
      if (isCustomObject(object) && !source.objects.has(object)) {
        problems.push(
          `${setName}: objectPermissions names object ${object}, which does not exist`
        );
      }
    }
    for (const name of set.metadataTypes) {
      if (source.objects.get(name)?.kind !== "mdt") {
        problems.push(
          `${setName}: customMetadataTypeAccesses names ${name}, which does not exist`
        );
      }
    }
    for (const name of set.pages) {
      if (!source.pages.has(name)) {
        problems.push(
          `${setName}: pageAccesses names page ${name}, which does not exist`
        );
      }
    }
    for (const { tab } of set.tabs) {
      if (isCustomTab(tab) && !source.tabs.has(tab)) {
        problems.push(
          `${setName}: tabSettings names tab ${tab}, which does not exist`
        );
      }
    }
    for (const name of set.customPermissions) {
      if (!source.customPermissions.has(name)) {
        problems.push(
          `${setName}: customPermissions names ${name}, which does not exist`
        );
      }
    }
    for (const name of set.applications) {
      if (!source.applications.has(name) && !name.startsWith("standard__")) {
        problems.push(
          `${setName}: applicationVisibilities names app ${name}, which does not exist`
        );
      }
    }
    const lists = {
      classAccesses: set.classes,
      fieldPermissions: set.fields.map((f) => f.field),
      objectPermissions: set.objects.map((o) => o.object),
      pageAccesses: set.pages,
      tabSettings: set.tabs.map((t) => t.tab)
    };
    for (const [section, values] of Object.entries(lists)) {
      for (const value of duplicates(values)) {
        problems.push(`${setName}: ${section} lists ${value} more than once`);
      }
    }
  }

  return problems;
}

function main(argv) {
  const root = resolve(argv[0] ?? "force-app");
  const problems = checkPermissions(root);
  const where = relative(process.cwd(), root) || ".";
  if (problems.length) {
    console.error(`Permission set check failed (${where}):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`Permission set check passed (${where}).`);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2));
}
