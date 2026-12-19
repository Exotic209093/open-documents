// Builds the Word tag sheet template, force-app/main/default/staticresources/odWordTagSheet.resource
// (#222), from code, so the repository holds no hand-edited binary. Run it after editing:
//
//   node scripts/seed/word-tag-sheet.mjs
//
// ODTemplateController.tagSheet(rootObject) fills the file with ODDocxMerge for one object. Every
// tag the reader sees on the sheet ({{Name}}, {{#each Contacts}}, the rules) is a merged value, so
// the bundled file needs no escaping and the printed tags are never merged themselves. The data:
//
//   objectLabel, objectName              the object
//   rowStart, rowEnd                     "{{#each …}}" and "{{/each}}", for the Lists text
//   rules[]   { text }                   how tags work in Word, one bullet each
//   fields[]  { label, apiName, tag }    one table row per field the user can read (and a row for
//                                        each lookup's name, such as {{Account.Name}})
//   lists[]   { label, h1..h5, c1..c5 }  one ready-made table per child list: column labels, then
//                                        the row that repeats ({{#each}} in c1, {{/each}} in c5)
//
// The file is the same byte for byte on every run (stored zip entries, fixed date). Tests:
// scripts/test/word-tag-sheet.test.mjs checks the resource matches this script.

import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { zipStore } from "./word-sample.mjs";

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DECLARATION =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

const BRAND = "1F4E79";
const MUTED = "595959";
const HEAD_FILL = "DEEAF6";
// A4 with 25.4 mm margins: the text is 9026 twips wide.
const TEXT_WIDTH = 9026;
const FIELD_COLUMNS = [3200, 2826, 3000];
const LIST_COLUMNS = [1805, 1805, 1805, 1805, 1806];
/** How many columns a list's table has; ODTemplateController.TAG_SHEET_COLUMNS matches it. */
export const LIST_COLUMN_COUNT = LIST_COLUMNS.length;

export const RESOURCE_PATH = join(
  "force-app",
  "main",
  "default",
  "staticresources",
  "odWordTagSheet.resource"
);

const escapeXml = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function runProps({ bold, color, mono } = {}) {
  const props = [
    mono
      ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'
      : "",
    bold ? "<w:b/>" : "",
    color ? `<w:color w:val="${color}"/>` : ""
  ].join("");
  return props ? `<w:rPr>${props}</w:rPr>` : "";
}

/** A run of text; each tag stays whole in one run. */
function run(text, props) {
  return `<w:r>${runProps(props)}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function para(content, { style, keepNext } = {}) {
  const props = [
    style ? `<w:pStyle w:val="${style}"/>` : "",
    keepNext ? "<w:keepNext/>" : ""
  ].join("");
  const body = typeof content === "string" ? run(content) : content.join("");
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${body}</w:p>`;
}

function cell(width, runs, { fill } = {}) {
  const props =
    `<w:tcW w:w="${width}" w:type="dxa"/>` +
    (fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "");
  return `<w:tc><w:tcPr>${props}</w:tcPr>${para(runs)}</w:tc>`;
}

function row(cells, { header } = {}) {
  const props = header ? "<w:trPr><w:tblHeader/></w:trPr>" : "";
  return `<w:tr>${props}${cells.join("")}</w:tr>`;
}

function table(columns, rows) {
  const grid = columns.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
  return (
    "<w:tbl>" +
    `<w:tblPr><w:tblStyle w:val="TagTable"/><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>` +
    `<w:tblGrid>${grid}</w:tblGrid>` +
    rows.join("") +
    "</w:tbl>"
  );
}

function fieldTable() {
  const head = { bold: true };
  const [label, api, tag] = FIELD_COLUMNS;
  return table(FIELD_COLUMNS, [
    row(
      [
        cell(label, [run("Field", head)], { fill: HEAD_FILL }),
        cell(api, [run("API name", head)], { fill: HEAD_FILL }),
        cell(tag, [run("Tag to copy", head)], { fill: HEAD_FILL })
      ],
      { header: true }
    ),
    // Repeats once per field: {{#each}} opens in the first cell and {{/each}} closes in the last.
    row([
      cell(label, [run("{{#each fields}}"), run("{{label}}")]),
      cell(api, [run("{{apiName}}", { color: MUTED })]),
      cell(tag, [run("{{tag}}", { mono: true }), run("{{/each}}")])
    ])
  ]);
}

function listTable() {
  return table(LIST_COLUMNS, [
    row(
      LIST_COLUMNS.map((w, i) =>
        cell(w, [run(`{{h${i + 1}}}`, { bold: true })], { fill: HEAD_FILL })
      ),
      { header: true }
    ),
    row(
      LIST_COLUMNS.map((w, i) =>
        cell(w, [run(`{{c${i + 1}}}`, { mono: true })])
      )
    )
  ]);
}

export function documentXml() {
  const body = [
    para("Tags for {{objectLabel}}", { style: "Title" }),
    para("API name {{objectName}}. Made by Open Documents.", {
      style: "Muted"
    }),
    para(
      "Copy a tag and paste it into your Word template where the value should go. When the document is made, each tag is replaced by the record's value."
    ),
    para("How tags work in Word", { style: "Heading1", keepNext: true }),
    para("{{#each rules}}"),
    para("{{text}}", { style: "ListBullet" }),
    para("{{/each}}"),
    para("Fields", { style: "Heading1", keepNext: true }),
    para(
      "Every field of {{objectLabel}} you can read. A lookup also lists the name of the record it points to."
    ),
    fieldTable(),
    para("Lists", { style: "Heading1", keepNext: true }),
    para(
      // rowStart and rowEnd print {{#each …}} and {{/each}}: typed here they would be compiled.
      "Each list is a ready-made table with up to five of its fields. Copy the whole table into your template: its second row repeats once per record. Change the columns as you like, keeping {{rowStart}} at the start of the first cell and {{rowEnd}} at the end of the last."
    ),
    para("{{#each lists}}"),
    para("{{label}}", { style: "Heading2", keepNext: true }),
    listTable(),
    para("{{else}}"),
    para("{{objectLabel}} has no lists you can read."),
    para("{{/each}}")
  ];
  const sect =
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  return `${DECLARATION}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${body.join("")}${sect}</w:body></w:document>`;
}

function style(id, name, { type = "paragraph", basedOn, next, pPr, rPr } = {}) {
  return (
    `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>` +
    (basedOn ? `<w:basedOn w:val="${basedOn}"/>` : "") +
    (next ? `<w:next w:val="${next}"/>` : "") +
    "<w:qFormat/>" +
    (pPr ? `<w:pPr>${pPr}</w:pPr>` : "") +
    (rPr ? `<w:rPr>${rPr}</w:rPr>` : "") +
    "</w:style>"
  );
}

function stylesXml() {
  const border = (side) =>
    `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map(border)
    .join("");
  return (
    `${DECLARATION}<w:styles xmlns:w="${W_NS}">` +
    "<w:docDefaults>" +
    '<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
    "</w:docDefaults>" +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    style("Title", "Title", {
      basedOn: "Normal",
      next: "Normal",
      pPr: '<w:spacing w:before="240" w:after="40"/>',
      rPr: `<w:b/><w:color w:val="${BRAND}"/><w:sz w:val="48"/><w:szCs w:val="48"/>`
    }) +
    style("Muted", "Muted", {
      basedOn: "Normal",
      rPr: `<w:color w:val="${MUTED}"/>`
    }) +
    style("Heading1", "heading 1", {
      basedOn: "Normal",
      next: "Normal",
      pPr: '<w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/>',
      rPr: `<w:b/><w:color w:val="${BRAND}"/><w:sz w:val="30"/><w:szCs w:val="30"/>`
    }) +
    style("Heading2", "heading 2", {
      basedOn: "Normal",
      next: "Normal",
      pPr: '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/>',
      rPr: `<w:b/><w:color w:val="${BRAND}"/><w:sz w:val="24"/><w:szCs w:val="24"/>`
    }) +
    style("ListBullet", "List Bullet", {
      basedOn: "Normal",
      pPr: '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="80"/>'
    }) +
    '<w:style w:type="table" w:styleId="TagTable"><w:name w:val="Tag Table"/>' +
    `<w:tblPr><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    '<w:pPr><w:spacing w:after="0"/></w:pPr>' +
    "</w:style>" +
    "</w:styles>"
  );
}

function numberingXml() {
  return (
    `${DECLARATION}<w:numbering xmlns:w="${W_NS}">` +
    '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>' +
    '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/>' +
    '<w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    "</w:numbering>"
  );
}

function rels(list) {
  const items = list
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${REL_TYPE}/${type}" Target="${target}"/>`
    )
    .join("");
  return `${DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`;
}

function contentTypesXml() {
  const ct = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const override = (part, type) =>
    `<Override PartName="${part}" ContentType="${ct}.${type}+xml"/>`;
  return (
    `${DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    override("/word/document.xml", "document.main") +
    override("/word/styles.xml", "styles") +
    override("/word/numbering.xml", "numbering") +
    "</Types>"
  );
}

/** The tag sheet template as a Buffer. */
export function buildTagSheetDocx() {
  const text = (s) => Buffer.from(s, "utf8");
  return zipStore([
    ["[Content_Types].xml", text(contentTypesXml())],
    [
      "_rels/.rels",
      text(rels([["rId1", "officeDocument", "word/document.xml"]]))
    ],
    ["word/document.xml", text(documentXml())],
    [
      "word/_rels/document.xml.rels",
      text(
        rels([
          ["rIdStyles", "styles", "styles.xml"],
          ["rIdNumbering", "numbering", "numbering.xml"]
        ])
      )
    ],
    ["word/styles.xml", text(stylesXml())],
    ["word/numbering.xml", text(numberingXml())]
  ]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const out = join(root, RESOURCE_PATH);
  const docx = buildTagSheetDocx();
  writeFileSync(out, docx);
  console.log(`Wrote ${RESOURCE_PATH} (${docx.length} bytes)`);
}
