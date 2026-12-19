// od import <file.docx>: Word import into a template folder, offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.mjs";
import { zipStore } from "../../scripts/seed/word-sample.mjs";
import {
  ENGINE_HINT,
  REPO_ROOT,
  folderFromImport,
  formatImport,
  isWordFile,
  loadImporter,
  loadWordModule,
  tagsToCheck
} from "../src/word.mjs";

const ENGINE_BUILT =
  existsSync(path.join(REPO_ROOT, "hosted", "engine", "docify_wasm_bg.wasm")) &&
  existsSync(path.join(REPO_ROOT, "hosted", "engine", "docifyGlue.mjs"));
const NO_ENGINE = ENGINE_BUILT ? false : ENGINE_HINT;

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

// A one-page Word file: "Dear " then a MERGEFIELD for FirstName, as Word writes it
// (begin, instruction, separator, the «FirstName» placeholder, end).
function mergeFieldDocx() {
  const run = (inner) => `<w:r>${inner}</w:r>`;
  const body =
    `<w:p>${run('<w:t xml:space="preserve">Dear </w:t>')}` +
    run('<w:fldChar w:fldCharType="begin"/>') +
    run(
      '<w:instrText xml:space="preserve"> MERGEFIELD FirstName </w:instrText>'
    ) +
    run('<w:fldChar w:fldCharType="separate"/>') +
    run("<w:t>«FirstName»</w:t>") +
    run('<w:fldChar w:fldCharType="end"/>') +
    `${run("<w:t>,</w:t>")}</w:p>` +
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>' +
    '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>';
  const text = (s) => Buffer.from(s, "utf8");
  return zipStore([
    [
      "[Content_Types].xml",
      text(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
      )
    ],
    [
      "_rels/.rels",
      text(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="word/document.xml"/></Relationships>`
      )
    ],
    [
      "word/document.xml",
      text(
        `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`
      )
    ]
  ]);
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

async function od(argv, deps = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, ...deps });
  return { code, stdout: stdout.text, stderr: stderr.text };
}

async function tempDir(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-word-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}

test("isWordFile accepts the Word package extensions only", () => {
  assert.ok(isWordFile("Letter.DOCX"));
  assert.ok(isWordFile("a/b.dotm"));
  assert.ok(!isWordFile("templates.json"));
  assert.ok(!isWordFile("letter.doc"));
});

test("the shared wordImport module joins split tags in Node", async () => {
  const { joinSplitTags, templateFromImport } = await loadWordModule();
  assert.deepEqual(joinSplitTags("<p>{{Quan<strong>tity}}</strong></p>"), {
    html: "<p>{{Quantity}}</p>",
    joined: ["Quantity"]
  });
  const template = templateFromImport({
    body: "<p>{{Name}}</p>",
    pageSetup: { pageSize: "Letter", marginTopCm: 2, marginLeftCm: 1.5 },
    tags: [
      { path: "Name", syntax: "mergefield", original: "Name", occurrences: 1 }
    ]
  });
  assert.equal(template.html, "<p>{{Name}}</p>");
  assert.equal(template.pageSize, "Letter");
  assert.equal(template.marginMm, 15);
  assert.deepEqual(
    template.tags.map((t) => t.path),
    ["Name"]
  );
});

test(
  "od import turns a .docx with a MERGEFIELD into a template folder with {{Field}}",
  { skip: NO_ENGINE },
  async (t) => {
    const cwd = await tempDir(t);
    await writeFile(path.join(cwd, "Welcome Letter.docx"), mergeFieldDocx());
    const result = await od(
      [
        "import",
        "Welcome Letter.docx",
        "--object",
        "Contact",
        "--dir",
        "letter"
      ],
      { cwd }
    );
    assert.equal(result.code, 0, result.stderr);
    const html = await readFile(
      path.join(cwd, "letter", "template.html"),
      "utf8"
    );
    assert.match(html, /\{\{FirstName\}\}/);
    assert.doesNotMatch(html, /«FirstName»/);
    const settings = JSON.parse(
      await readFile(path.join(cwd, "letter", "template.json"), "utf8")
    );
    assert.equal(settings.name, "Welcome Letter");
    assert.equal(settings.rootObject, "Contact");
    assert.equal(settings.pageSize, "Letter");
    assert.equal(settings.marginMm, 20);
    assert.match(result.stdout, /^Imported into letter\n/);
    assert.match(result.stdout, /Merge fields: \{\{FirstName\}\}/);

    // A folder with files is refused, and so is a file that is not a Word document.
    const again = await od(
      [
        "import",
        "Welcome Letter.docx",
        "--object",
        "Contact",
        "--dir",
        "letter"
      ],
      { cwd }
    );
    assert.equal(again.code, 1);
    assert.match(again.stderr, /letter is not empty/);
    await writeFile(path.join(cwd, "broken.docx"), "not a zip");
    const broken = await od(
      ["import", "broken.docx", "--object", "Contact", "--dir", "other"],
      { cwd }
    );
    assert.equal(broken.code, 1);
    assert.match(broken.stderr, /not a readable Word document/);
  }
);

test("od import needs --object and --dir for a Word file, and only then", async (t) => {
  const cwd = await tempDir(t);
  const base = ["import", "letter.docx"];
  assert.equal((await od([...base, "--dir", "x"], { cwd })).code, 2);
  assert.equal((await od([...base, "--object", "Contact"], { cwd })).code, 2);
  const json = await od(["import", "t.json", "--object", "Contact"], { cwd });
  assert.equal(json.code, 2);
  assert.match(json.stderr, /are for Word files/);
});

test("od import reports a missing Word file and missing engine files", async (t) => {
  const cwd = await tempDir(t);
  const argv = ["import", "nope.docx", "--object", "Contact", "--dir", "x"];
  const missing = await od(argv, {
    cwd,
    loadImporter: async () => () => ({})
  });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /nope\.docx was not found/);
  await mkdir(path.join(cwd, "root"));
  await assert.rejects(loadImporter({ root: path.join(cwd, "root") }), {
    message: ENGINE_HINT
  });
});

test("formatImport lists fields, tags to check, warnings and pictures", () => {
  const text = formatImport("letter", {
    tags: [
      { path: "Name", original: "Name", occurrences: 2 },
      { path: "else", original: "else", occurrences: 1 },
      {
        path: "Account_Name",
        original: "«Account Name»",
        renamed: true,
        occurrences: 1
      }
    ],
    warnings: [{ severity: "loss", message: "Text box dropped", count: 2 }],
    images: [{ sha8: "abc" }]
  });
  assert.equal(
    text,
    [
      "Imported into letter",
      "Merge fields: {{Name}} (2x), {{Account_Name}}",
      "Check these tags, which could not be mapped as written:",
      "  «Account Name» -> {{Account_Name}}",
      "Warning (loss): Text box dropped (2x)",
      "1 picture(s) are inline data URIs in template.html. Upload them to Files and replace the data URIs before publishing large templates.",
      "Check field names against the org: od lint letter -o <alias>",
      ""
    ].join("\n")
  );
  assert.deepEqual(
    tagsToCheck([{ path: "a b" }, { path: "Ok" }]).map((t) => t.path),
    ["a b"]
  );
});

test("folderFromImport keeps valid settings and falls back for others", () => {
  const folder = folderFromImport(
    { html: "<p/>", pageSize: "B5", orientation: "Landscape", marginMm: 12.7 },
    { name: "Letter", rootObject: "Contact" }
  );
  assert.equal(folder.settings.pageSize, "A4");
  assert.equal(folder.settings.orientation, "Landscape");
  assert.equal(folder.settings.marginMm, 12.7);
  assert.equal(folder.css, "");
});
