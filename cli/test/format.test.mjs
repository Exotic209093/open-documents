import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { main } from "../src/cli.mjs";
import {
  SETTINGS,
  formatSettings,
  readTemplateFolder,
  starterTemplate,
  validateSettings,
  writeTemplateFolder
} from "../src/format.mjs";

async function tempDir(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "od-format-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function sink() {
  let text = "";
  return {
    write(chunk) {
      text += chunk;
      return true;
    },
    get text() {
      return text;
    }
  };
}

async function od(argv, cwd) {
  const stdout = sink();
  const stderr = sink();
  const fail = () => {
    throw new Error("init must not call sf or fetch");
  };
  const code = await main(argv, {
    stdout,
    stderr,
    cwd,
    runSf: fail,
    fetch: fail
  });
  return { code, stdout: stdout.text, stderr: stderr.text };
}

const FULL = {
  name: "Opportunity Quote",
  rootObject: "Opportunity",
  description: "Quote with line items.\nSecond line.",
  pageSize: "Letter",
  orientation: "Landscape",
  marginMm: 12.5,
  fileNamePattern: "Quote - {{Name}}",
  outputFormat: "DOCX",
  preferredRenderer: "In_Browser",
  emailSubject: "Your quote {{Name}}"
};

test("SETTINGS lists every template.json field from the contract", () => {
  assert.deepEqual(Object.keys(SETTINGS), [
    "name",
    "rootObject",
    "description",
    "pageSize",
    "orientation",
    "marginMm",
    "fileNamePattern",
    "outputFormat",
    "preferredRenderer",
    "emailSubject"
  ]);
});

test("round trip: read, write, read gives the same template and the same files", async (t) => {
  const a = await tempDir(t);
  const b = await tempDir(t);
  const html = "<h1>{{Name}}</h1>\n<p>Café – {{Amount}}</p>\r\n";
  const css = "h1 { color: #123; }\n";
  // Keys out of order: the written file uses SETTINGS order.
  const { emailSubject, ...rest } = FULL;
  await writeFile(path.join(a, "template.html"), html);
  await writeFile(path.join(a, "template.css"), css);
  await writeFile(
    path.join(a, "template.json"),
    JSON.stringify({ emailSubject, ...rest })
  );

  const first = await readTemplateFolder(a);
  assert.deepEqual(first, { settings: FULL, html, css });

  await writeTemplateFolder(b, first);
  const second = await readTemplateFolder(b);
  assert.deepEqual(second, first);
  assert.deepEqual((await readdir(b)).sort(), [
    "template.css",
    "template.html",
    "template.json"
  ]);
  const json = await readFile(path.join(b, "template.json"), "utf8");
  assert.equal(json, formatSettings(FULL));
  assert.deepEqual(Object.keys(JSON.parse(json)), Object.keys(SETTINGS));

  // Writing what was read again changes nothing.
  await writeTemplateFolder(b, second);
  assert.equal(await readFile(path.join(b, "template.json"), "utf8"), json);
  assert.deepEqual(await readTemplateFolder(b), first);
});

test("only name and rootObject are required; template.css is optional", async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, "template.html"), "<p>{{Name}}</p>");
  await writeFile(
    path.join(dir, "template.json"),
    JSON.stringify({ name: "Letter", rootObject: "Contact" })
  );
  const read = await readTemplateFolder(dir);
  assert.deepEqual(read.settings, { name: "Letter", rootObject: "Contact" });
  assert.equal(read.css, "");
});

test("a bad template.json gives one error per field, named", () => {
  const errors = validateSettings({
    name: "",
    rootObject: "Opportunity; DROP",
    description: 42,
    pageSize: "A5",
    orientation: "portrait",
    marginMm: "20",
    fileNamePattern: "x".repeat(256),
    outputFormat: "PNG",
    preferredRenderer: "Cloud",
    emailSubject: ["Hi"],
    colour: "red"
  });
  assert.deepEqual(
    errors.map((e) => e.field),
    [
      "name",
      "rootObject",
      "description",
      "pageSize",
      "orientation",
      "marginMm",
      "fileNamePattern",
      "outputFormat",
      "preferredRenderer",
      "emailSubject",
      "colour"
    ]
  );
  const byField = Object.fromEntries(errors.map((e) => [e.field, e.message]));
  assert.equal(byField.name, "must not be empty");
  assert.match(byField.rootObject, /object API name/);
  assert.equal(byField.pageSize, "must be one of A4, Letter, Legal, A3");
  assert.equal(byField.outputFormat, "must be one of PDF, DOCX, EMAIL");
  assert.equal(byField.marginMm, "must be a number");
  assert.equal(byField.fileNamePattern, "must be at most 255 characters");
  assert.equal(byField.colour, "is not a template setting");
});

test("EMAIL is an output format (email-only templates)", () => {
  assert.deepEqual(
    validateSettings({
      name: "Payment reminder",
      rootObject: "Account",
      outputFormat: "EMAIL"
    }),
    []
  );
});

test("missing required fields and bad margins are reported", () => {
  assert.deepEqual(validateSettings({}), [
    { field: "name", message: "is required" },
    { field: "rootObject", message: "is required" }
  ]);
  const margin = (marginMm) =>
    validateSettings({ name: "n", rootObject: "Case", marginMm });
  assert.deepEqual(margin(0), []);
  assert.deepEqual(margin(999.9), []);
  assert.equal(margin(-1)[0].message, "must be between 0 and 999.9");
  assert.equal(margin(1000)[0].message, "must be between 0 and 999.9");
  assert.equal(margin(1.25)[0].message, "must have at most one decimal place");
  assert.equal(margin(Infinity)[0].message, "must be a number");
  for (const notObject of [null, [], "x", 3]) {
    assert.deepEqual(validateSettings(notObject), [
      { field: "(root)", message: "must be a JSON object" }
    ]);
  }
});

test("readTemplateFolder names each bad field in the error", async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, "template.html"), "<p></p>");
  await writeFile(
    path.join(dir, "template.json"),
    JSON.stringify({ name: "Q", pageSize: "A5", marginMm: -2 })
  );
  await assert.rejects(readTemplateFolder(dir), (error) => {
    assert.equal(error.name, "OdError");
    assert.deepEqual(
      error.errors.map((e) => e.field),
      ["rootObject", "pageSize", "marginMm"]
    );
    assert.match(error.message, /^template\.json is not valid:/);
    assert.match(error.message, /\n {2}rootObject: is required/);
    assert.match(error.message, /\n {2}pageSize: must be one of/);
    assert.match(error.message, /\n {2}marginMm: must be between/);
    return true;
  });
});

test("readTemplateFolder reports bad JSON and missing files", async (t) => {
  const dir = await tempDir(t);
  await assert.rejects(readTemplateFolder(dir), /template\.json not found/);
  await writeFile(path.join(dir, "template.json"), "{ name: ");
  await assert.rejects(readTemplateFolder(dir), (error) => {
    assert.equal(error.errors.length, 1);
    assert.equal(error.errors[0].field, "(root)");
    assert.match(error.message, /is not valid JSON/);
    return true;
  });
  await writeFile(
    path.join(dir, "template.json"),
    JSON.stringify({ name: "Q", rootObject: "Case" })
  );
  await assert.rejects(readTemplateFolder(dir), /template\.html not found/);
});

test("writeTemplateFolder validates before writing anything", async (t) => {
  const dir = path.join(await tempDir(t), "out");
  await assert.rejects(
    writeTemplateFolder(dir, { settings: { name: "Q" }, html: "<p></p>" }),
    /rootObject: is required/
  );
  await assert.rejects(readdir(dir), { code: "ENOENT" });
});

test("the starter template is valid for any object", () => {
  for (const object of ["Opportunity", "Invoice__c", "ns__Thing__c"]) {
    const starter = starterTemplate(object);
    assert.deepEqual(validateSettings(starter.settings), []);
    assert.equal(starter.settings.rootObject, object);
  }
});

test("od init writes a starter folder that reads back", async (t) => {
  const cwd = await tempDir(t);
  const r = await od(["init", "quote", "--object", "Opportunity"], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Wrote a starter Opportunity template to quote/);
  const folder = await readTemplateFolder(path.join(cwd, "quote"));
  assert.deepEqual(folder, starterTemplate("Opportunity"));
  assert.equal(folder.settings.rootObject, "Opportunity");
  assert.match(folder.html, /\{\{\$Org\.Name\}\}/);
});

test("od init writes into an existing empty folder", async (t) => {
  const cwd = await tempDir(t);
  const r = await od(["init", ".", "--object", "Case"], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.equal((await readTemplateFolder(cwd)).settings.rootObject, "Case");
});

test("od init refuses a folder with files and leaves them alone", async (t) => {
  const cwd = await tempDir(t);
  await writeFile(path.join(cwd, "template.html"), "mine");
  const r = await od(["init", ".", "--object", "Case"], cwd);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /is not empty/);
  assert.equal(await readFile(path.join(cwd, "template.html"), "utf8"), "mine");
  assert.deepEqual(await readdir(cwd), ["template.html"]);
});

test("od init usage errors", async (t) => {
  const cwd = await tempDir(t);
  const noObject = await od(["init", "x"], cwd);
  assert.equal(noObject.code, 2);
  assert.match(noObject.stderr, /Missing --object/);
  const noDir = await od(["init", "--object", "Case"], cwd);
  assert.equal(noDir.code, 2);
  assert.match(noDir.stderr, /Usage: od init <dir> --object <name>/);
  const extra = await od(["init", "a", "b", "--object", "Case"], cwd);
  assert.equal(extra.code, 2);
  assert.match(extra.stderr, /Unexpected argument: b/);
  const badObject = await od(["init", "x", "--object", "Bad Object"], cwd);
  assert.equal(badObject.code, 1);
  assert.match(badObject.stderr, /rootObject: must be an object API name/);
  assert.deepEqual(await readdir(cwd), []);
});
