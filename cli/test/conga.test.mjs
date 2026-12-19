// od import --from conga: the converter and the command. The Conga-style .docx is built here
// from made-up content; no Conga file is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main, API } from "../src/cli.mjs";
import {
  APPROXIMATE,
  CONVERTED,
  UNRESOLVED,
  UNSUPPORTED,
  convertCongaDocx,
  convertPart,
  convertTag,
  datePattern,
  newState,
  numberHelper
} from "../src/migrate/conga.mjs";
import {
  indexDescribe,
  nameKey,
  resolveField
} from "../src/migrate/schema.mjs";
import {
  entryData,
  newEntry,
  readZip,
  writeZip,
  ZipError
} from "../src/zip.mjs";

const ROOT = {
  o: "Opportunity",
  f: [
    "Amount:currency:Amount",
    "CloseDate:date:Close Date",
    "Name:string:Opportunity Name",
    "PO_Number__c:string:Purchase Order",
    "Probability:percent:Probability (%)",
    "StageName:picklist:Stage"
  ],
  r: { Account: "Account", Owner: "User" },
  c: { OpportunityLineItems: "OpportunityLineItem:Opportunity Product" }
};
const LINES = {
  o: "OpportunityLineItem",
  f: [
    "Name:string:Opportunity Product Name",
    "Quantity:double:Quantity",
    "TotalPrice:currency:Total Price",
    "UnitPrice:currency:Sales Price"
  ],
  r: { Product2: "Product2" }
};
const ACCOUNT = {
  o: "Account",
  f: ["BillingCity:string:Billing City", "Name:string:Account Name"],
  r: {}
};
const DESCRIBES = {
  root: ROOT,
  children: { OpportunityLineItems: LINES },
  lookups: { Account: ACCOUNT }
};

const state = (options = { describes: DESCRIBES }) => newState(options);
const last = (s) => s.report[s.report.length - 1];

// ---------- field names ----------

test("names match by API name or label, ignoring case, spaces and underscores", () => {
  const root = indexDescribe(ROOT);
  const resolve = (name, options) => resolveField(name, root, options).path;
  assert.equal(nameKey("Close_Date "), "CLOSEDATE");
  assert.equal(resolve("OPPORTUNITY_CLOSEDATE"), "CloseDate");
  assert.equal(resolve("OPPORTUNITY_CLOSE_DATE"), "CloseDate");
  assert.equal(resolve("OPPORTUNITY_NAME"), "Name");
  assert.equal(resolve("STAGE"), "StageName"); // by label
  assert.equal(resolve("PO_NUMBER"), "PO_Number__c"); // custom suffix left out
  assert.equal(resolve("PURCHASE_ORDER"), "PO_Number__c");
  assert.equal(resolve("OPPORTUNITY_NOPE"), null);
});

test("a lookup's field resolves only with that lookup's describe", () => {
  const root = indexDescribe(ROOT);
  assert.deepEqual(resolveField("OPPORTUNITY_ACCOUNT_NAME", root), {
    path: null,
    lookup: "Account"
  });
  const lookups = new Map([["Account", indexDescribe(ACCOUNT)]]);
  assert.deepEqual(
    resolveField("OPPORTUNITY_ACCOUNT_BILLING_CITY", root, { lookups }),
    { path: "Account.BillingCity" }
  );
});

// ---------- one tag ----------

test("a field becomes its tag, with the object prefix removed", () => {
  const s = state();
  assert.equal(convertTag("OPPORTUNITY_NAME", s), "{{Name}}");
  assert.equal(convertTag("OPPORTUNITY_ACCOUNT_NAME", s), "{{Account.Name}}");
  assert.equal(convertTag("TODAY", s), "{{$Today}}");
  assert.ok(s.report.every((r) => r.status === CONVERTED));
});

test("picture switches become helpers", () => {
  const s = state();
  assert.equal(
    convertTag('OPPORTUNITY_CLOSEDATE \\@ "MMMM d, yyyy"', s),
    '{{date CloseDate "MMMM d, yyyy"}}'
  );
  assert.equal(
    convertTag("TODAY \\@ “dddd, MMM d h:mm am/pm”", s),
    '{{date $Today "EEEE, MMM d h:mm a"}}'
  );
  assert.equal(
    convertTag("OPPORTUNITY_AMOUNT \\# Currency", s),
    "{{currency Amount}}"
  );
  assert.equal(
    convertTag('OPPORTUNITY_AMOUNT \\# "#,##0.00"', s),
    "{{number Amount 2}}"
  );
  assert.equal(
    convertTag('OPPORTUNITY_PROBABILITY \\# "0%"', s),
    "{{percent Probability}}"
  );
  assert.equal(convertTag("OPPORTUNITY_NAME \\* Upper", s), "{{upper Name}}");
  assert.equal(
    convertTag('OPPORTUNITY_CLOSEDATE \\@ "MMMM" \\* Upper \\* MERGEFORMAT', s),
    '{{upper (date CloseDate "MMMM")}}'
  );
  assert.ok(s.report.every((r) => r.status === CONVERTED));
});

test("a result that is not exactly the same is marked to check", () => {
  const s = state();
  assert.equal(
    convertTag('OPPORTUNITY_AMOUNT \\# "$#,##0.00"', s),
    "{{currency Amount}}"
  );
  assert.equal(last(s).status, APPROXIMATE);
  assert.match(last(s).message, /currency symbol/);
  assert.equal(
    convertTag("OPPORTUNITY_NAME \\* Caps", s),
    "{{capitalize Name}}"
  );
  assert.equal(last(s).status, APPROXIMATE);
  assert.equal(convertTag("HTML:OPPORTUNITY_NAME", s), "{{Name}}");
  assert.match(last(s).message, /plain text/);
  assert.deepEqual(numberHelper("0.0 kg"), {
    helper: "number",
    places: 1,
    note: '"0.0 kg" has text the number helper does not print: kg'
  });
  assert.equal(datePattern("ddd d"), "EEE d");
});

test("a field that matches nothing is left as it was and reported", () => {
  const s = state();
  assert.equal(convertTag("OPPORTUNITY_MYSTERY", s), "{{OPPORTUNITY_MYSTERY}}");
  assert.equal(last(s).status, UNRESOLVED);
  assert.match(last(s).message, /"OPPORTUNITY_MYSTERY": "Field__c"/);

  // Without an org nothing is guessed, and the report says how to check.
  const offline = state({ object: "Opportunity" });
  assert.equal(convertTag("OPPORTUNITY_NAME", offline), "{{OPPORTUNITY_NAME}}");
  assert.match(last(offline).message, /--target-org/);

  // The admin's own mapping wins, with or without an org.
  const withMap = state({
    map: { fields: { opportunity_mystery: "Mystery__c" } }
  });
  assert.equal(convertTag("OPPORTUNITY_MYSTERY", withMap), "{{Mystery__c}}");
});

test("Open Documents tags and helper calls are left alone", () => {
  const s = state();
  for (const tag of [
    "#each Lines",
    "/each",
    "!-- note --",
    "$Today",
    "currency Amount",
    "else"
  ]) {
    assert.equal(convertTag(tag, s), null);
  }
  assert.deepEqual(s.report, []);
});

test("a table region becomes a loop over the mapped child relationship", () => {
  const s = state();
  assert.equal(
    convertTag("TableStart:OpportunityLineItems", s),
    "{{#each OpportunityLineItems}}"
  );
  // In the row: the row's fields, and the main record's with ../
  assert.equal(convertTag("OPPORTUNITY_LINEITEM_QUANTITY", s), "{{Quantity}}");
  assert.equal(
    convertTag("OPPORTUNITY_LINEITEM_SALESPRICE \\# Currency", s),
    "{{currency UnitPrice}}"
  );
  assert.equal(convertTag("OPPORTUNITY_STAGE", s), "{{../StageName}}");
  assert.equal(convertTag("TableEnd:OpportunityLineItems", s), "{{/each}}");
  assert.equal(convertTag("OPPORTUNITY_NAME", s), "{{Name}}");
  assert.deepEqual(s.datasets, ["OpportunityLineItems"]);
});

test("a dataset alias needs the admin's mapping, and says so", () => {
  const s = state();
  assert.equal(
    convertTag("TableStart:OPPLINEITEMS", s),
    "{{!-- Conga TableStart:OPPLINEITEMS --}}"
  );
  assert.equal(last(s).status, UNRESOLVED);
  assert.match(last(s).message, /"datasets": \{ "OPPLINEITEMS"/);
  // Fields in an unmapped region are not guessed from the main record.
  assert.equal(
    convertTag("OPPORTUNITY_LINEITEM_QUANTITY", s),
    "{{OPPORTUNITY_LINEITEM_QUANTITY}}"
  );
  assert.equal(
    convertTag("TableEnd:OPPLINEITEMS", s),
    "{{!-- Conga TableEnd:OPPLINEITEMS --}}"
  );

  const mapped = state({
    describes: DESCRIBES,
    map: { datasets: { OppLineItems: "OpportunityLineItems" } }
  });
  assert.equal(
    convertTag("TableStart:OPPLINEITEMS", mapped),
    "{{#each OpportunityLineItems}}"
  );
  assert.equal(
    convertTag("OPPLINEITEMS_TOTAL_PRICE", mapped),
    "{{TotalPrice}}"
  );
});

test("TableHide, TableGroup, IMAGE and unknown fields become comments with advice", () => {
  const s = state();
  assert.equal(
    convertTag("TableHide:OPPLINEITEMS", s),
    "{{!-- Conga TableHide:OPPLINEITEMS --}}"
  );
  assert.match(last(s).message, /\{\{#if <relationship>\}\}/);
  assert.equal(
    convertTag("TableGroup:OPPLINEITEMS:FAMILY:Show", s),
    "{{!-- Conga TableGroup:OPPLINEITEMS:FAMILY:Show --}}"
  );
  assert.match(last(s).message, /groupBy/);
  assert.equal(
    convertTag("IMAGE:OPPORTUNITY_NAME:W=100", s),
    "{{!-- Conga IMAGE:OPPORTUNITY_NAME:W=100 --}}"
  );
  assert.match(last(s).message, /alt text to \{\{image Name\}\}/);
  assert.equal(convertTag("BARCODE:X", s), "{{!-- Conga BARCODE:X --}}");
  assert.ok(s.report.every((r) => r.status === UNSUPPORTED));
  assert.equal(
    convertTag("TableEnd:NOPE", s),
    "{{!-- Conga TableEnd:NOPE --}}"
  );
});

// ---------- Word XML ----------

const p = (...runs) => `<w:p>${runs.join("")}</w:p>`;
const r = (text, props = "") =>
  `<w:r>${props}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const texts = (xml) =>
  [...xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]);

test("a tag Word split across runs is converted in its first run", () => {
  const bold = "<w:rPr><w:b/></w:rPr>";
  const xml = p(
    r("Dear {{OPPOR", bold),
    r("TUNITY_"),
    r("NAME}}, total «OPPORTUNITY_AMOUNT \\# Currency» due"),
    r(" {{TODAY}}.")
  );
  const out = convertPart(xml, state());
  assert.deepEqual(texts(out), [
    "Dear {{Name}}",
    "",
    ", total {{currency Amount}} due",
    " {{$Today}}."
  ]);
  // The first run keeps its formatting.
  assert.ok(
    out.includes(`<w:r>${bold}<w:t xml:space="preserve">Dear {{Name}}</w:t>`)
  );
});

test("text is escaped again, and a paragraph without tags is not touched", () => {
  const plain = p(r("Terms &amp; conditions &lt;apply&gt;"));
  assert.equal(convertPart(plain, state()), plain);
  const out = convertPart(
    p(r("A &amp; B: {{OPPORTUNITY_NAME}} &lt;ok&gt;")),
    state()
  );
  assert.deepEqual(texts(out), ["A &amp; B: {{Name}} &lt;ok&gt;"]);
});

test("tags do not join across paragraphs", () => {
  const xml = p(r("{{OPPORTUNITY_")) + p(r("NAME}}"));
  assert.equal(convertPart(xml, state()), xml);
});

test("Word merge fields, simple and complex, become tags", () => {
  const simple = `<w:fldSimple w:instr=" MERGEFIELD  OPPORTUNITY_NAME  \\* MERGEFORMAT "><w:r><w:rPr><w:i/></w:rPr><w:t>«OPPORTUNITY_NAME»</w:t></w:r></w:fldSimple>`;
  const complex = [
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r>`,
    `<w:r><w:instrText xml:space="preserve"> MERGEFIELD OPPORTUNITY_CLOSEDATE \\@ &quot;d MMMM</w:instrText></w:r>`,
    `<w:r><w:instrText xml:space="preserve"> yyyy&quot; </w:instrText></w:r>`,
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r>`,
    `<w:r><w:rPr><w:b/></w:rPr><w:t>«OPPORTUNITY_CLOSEDATE»</w:t></w:r>`,
    `<w:r><w:fldChar w:fldCharType="end"/></w:r>`
  ].join("");
  const page = `<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>`;
  const s = state();
  const out = convertPart(p(simple, r(" closes "), complex, page), s);
  assert.deepEqual(texts(out), [
    "{{Name}}",
    " closes ",
    '{{date CloseDate "d MMMM yyyy"}}',
    "1"
  ]);
  // The formatting of the field's result is kept, and other fields are untouched.
  assert.ok(out.includes("<w:rPr><w:i/></w:rPr>"));
  assert.ok(out.includes("<w:rPr><w:b/></w:rPr>"));
  assert.ok(out.includes(page));
  assert.ok(!out.includes("fldChar"));
});

test("an IF field is reported and left as it is", () => {
  const field = [
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r>`,
    `<w:r><w:instrText> IF "</w:instrText></w:r>`,
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r>`,
    `<w:r><w:instrText> MERGEFIELD OPPORTUNITY_STAGE </w:instrText></w:r>`,
    `<w:r><w:fldChar w:fldCharType="end"/></w:r>`,
    `<w:r><w:instrText>" = "Closed Won" "Thank you" "" </w:instrText></w:r>`,
    `<w:r><w:fldChar w:fldCharType="end"/></w:r>`
  ].join("");
  const s = state();
  const out = convertPart(p(field), s);
  assert.equal(out, p(field));
  assert.equal(s.report.length, 1);
  assert.equal(s.report[0].status, UNSUPPORTED);
  assert.match(s.report[0].source, /^IF field: IF "/);
  assert.match(s.report[0].message, /\{\{#if \(eq Field "value"\)\}\}/);
});

test("a region left open in a part is reported", () => {
  const s = state();
  convertPart(p(r("{{TableStart:OpportunityLineItems}}")), s);
  assert.match(last(s).message, /has no TableEnd/);
});

// ---------- the .docx ----------

const row = (...cells) =>
  `<w:tr>${cells.map((c) => `<w:tc>${p(r(c))}</w:tc>`).join("")}</w:tr>`;
const DOCUMENT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p(
  r(
    "Quote for {{OPPORTUNITY_ACCOUNT_NAME}}, {{OPPORTUNITY_CLOSEDATE \\@ &quot;d MMMM yyyy&quot;}}"
  )
)}<w:tbl>${row("Product", "Qty", "Total")}${row(
  "{{TableStart:OPPLINEITEMS}}{{OPPORTUNITY_LINEITEM_NAME}}",
  "{{OPPORTUNITY_LINEITEM_QUANTITY}}",
  "{{OPPORTUNITY_LINEITEM_TOTAL_PRICE \\# Currency}}{{TableEnd:OPPLINEITEMS}}"
)}</w:tbl>${p(r("{{TableHide:OPPLINEITEMS}}Ref {{OPPORTUNITY_REFERENCE}}"))}</w:body></w:document>`;
const HEADER = `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${p(
  r("«OPPORTUNITY_NAME»")
)}</w:hdr>`;
const STYLES = "<w:styles/>";

function congaDocx() {
  return writeZip([
    newEntry("[Content_Types].xml", "<Types/>"),
    newEntry("word/document.xml", DOCUMENT),
    newEntry("word/header1.xml", HEADER),
    newEntry("word/styles.xml", STYLES)
  ]);
}

const partText = (docx, name) =>
  entryData(readZip(docx).find((e) => e.name === name)).toString("utf8");

test("the zip reader and writer round-trip a file and reject what is not a zip", () => {
  const zip = congaDocx();
  const entries = readZip(zip);
  assert.deepEqual(
    entries.map((e) => e.name),
    [
      "[Content_Types].xml",
      "word/document.xml",
      "word/header1.xml",
      "word/styles.xml"
    ]
  );
  assert.equal(entryData(entries[1]).toString("utf8"), DOCUMENT);
  // A stored (uncompressed) entry reads too.
  const stored = {
    ...newEntry("a.txt", "hello"),
    method: 0,
    raw: Buffer.from("hello")
  };
  assert.equal(entryData(readZip(writeZip([stored]))[0]).toString(), "hello");
  assert.throws(
    () => readZip(Buffer.from("not a zip at all, just text")),
    ZipError
  );
  assert.throws(
    () => entryData({ ...entries[1], crc: 1 }),
    /word\/document\.xml is damaged/
  );
});

test("a Conga .docx converts to a Word template, other parts untouched", () => {
  const source = congaDocx();
  const result = convertCongaDocx(source, {
    describes: DESCRIBES,
    map: { datasets: { OPPLINEITEMS: "OpportunityLineItems" } }
  });
  const body = texts(partText(result.docx, "word/document.xml"));
  assert.deepEqual(body, [
    'Quote for {{Account.Name}}, {{date CloseDate "d MMMM yyyy"}}',
    "Product",
    "Qty",
    "Total",
    "{{#each OpportunityLineItems}}{{Name}}",
    "{{Quantity}}",
    "{{currency TotalPrice}}{{/each}}",
    "{{!-- Conga TableHide:OPPLINEITEMS --}}Ref {{OPPORTUNITY_REFERENCE}}"
  ]);
  assert.deepEqual(texts(partText(result.docx, "word/header1.xml")), [
    "{{Name}}"
  ]);
  // Unchanged parts keep their bytes.
  const before = readZip(source).find((e) => e.name === "word/styles.xml");
  const after = readZip(result.docx).find((e) => e.name === "word/styles.xml");
  assert.ok(before.raw.equals(after.raw));
  assert.deepEqual(result.summary, {
    [CONVERTED]: 8,
    [APPROXIMATE]: 0,
    [UNRESOLVED]: 1,
    [UNSUPPORTED]: 1
  });
  assert.deepEqual(result.datasets, ["OPPLINEITEMS"]);
});

test("a file that is not a Word document is refused", () => {
  assert.throws(
    () => convertCongaDocx(writeZip([newEntry("a.txt", "x")])),
    /no word\/document\.xml/
  );
});

// ---------- the command ----------

const TOKEN = "00DTOKEN000000!AQ.secret-token-value_789";
const INSTANCE = "https://example.my.salesforce.com";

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

async function stubSf(args) {
  const result =
    args[1] === "display"
      ? { id: "00DTEST", username: "a@example.com", instanceUrl: INSTANCE }
      : { accessToken: TOKEN };
  return JSON.stringify({ status: 0, result });
}

/** Answers describe calls by path and records them. */
function describeFetch(answers) {
  const calls = [];
  const fetch = async (url, init) => {
    const call = url.slice((INSTANCE + API).length);
    calls.push([call, init.method]);
    const body = answers[call.split("?")[0]];
    return body
      ? Response.json(body)
      : Response.json(
          { errorCode: "OBJECT_NOT_FOUND", message: "No" },
          { status: 404 }
        );
  };
  fetch.calls = calls;
  return fetch;
}

async function od(argv, deps = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, runSf: stubSf, ...deps });
  assert.ok(!stdout.text.includes(TOKEN) && !stderr.text.includes(TOKEN));
  return { code, stdout: stdout.text, stderr: stderr.text };
}

async function workspace(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "od-conga-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, "quote.docx"), congaDocx());
  return cwd;
}

test("od import --from conga checks names in the org and writes a new file", async (t) => {
  const cwd = await workspace(t);
  await writeFile(
    path.join(cwd, "map.json"),
    JSON.stringify({ datasets: { OPPLINEITEMS: "OpportunityLineItems" } })
  );
  const fetch = describeFetch({
    "/describe/Opportunity": ROOT,
    "/describe/Opportunity.OpportunityLineItems": LINES,
    "/describe/Opportunity.Account": ACCOUNT
  });
  const args = [
    "import",
    "quote.docx",
    "--from",
    "conga",
    "--object",
    "Opportunity",
    "--map",
    "map.json",
    "-o",
    "my-org"
  ];
  const result = await od(args, { cwd, fetch });
  assert.equal(result.code, 0, result.stderr);
  // Reads only: the root, the mapped child relationship, then the lookup a name needed.
  assert.deepEqual(fetch.calls, [
    ["/describe/Opportunity?labels=true", "GET"],
    [
      "/describe/Opportunity.OpportunityLineItems?labels=true&children=false",
      "GET"
    ],
    ["/describe/Opportunity.Account?labels=true&children=false", "GET"]
  ]);
  assert.match(
    result.stdout,
    /^Converted quote\.docx to quote\.open-documents\.docx\n/
  );
  assert.match(
    result.stdout,
    / {2}8 converted, 0 to check, 1 need a mapping, 1 not converted\n/
  );
  assert.match(
    result.stdout,
    /Need a mapping \(left as they were\):\n {2}\{\{OPPORTUNITY_REFERENCE\}\}\n/
  );
  assert.match(
    result.stdout,
    /Not converted:\n {2}\{\{TableHide:OPPLINEITEMS\}\} -> \{\{!-- Conga TableHide:OPPLINEITEMS --\}\}\n/
  );
  const written = await readFile(path.join(cwd, "quote.open-documents.docx"));
  assert.ok(
    partText(written, "word/document.xml").includes(
      "{{#each OpportunityLineItems}}"
    )
  );
  // The source file is never changed, and the output is never overwritten.
  assert.ok((await readFile(path.join(cwd, "quote.docx"))).equals(congaDocx()));
  const again = await od(args, { cwd, fetch });
  assert.equal(again.code, 1);
  assert.match(again.stderr, /quote\.open-documents\.docx already exists/);
});

test("without an org it converts with the map only, and --json has the report", async (t) => {
  const cwd = await workspace(t);
  await writeFile(
    path.join(cwd, "map.json"),
    JSON.stringify({
      fields: { OPPORTUNITY_ACCOUNT_NAME: "Account.Name" },
      datasets: { OPPLINEITEMS: "OpportunityLineItems" }
    })
  );
  const fetch = describeFetch({});
  const result = await od(
    [
      "import",
      "quote.docx",
      "--from",
      "conga",
      "--map",
      "map.json",
      "--out",
      "out.docx",
      "--json"
    ],
    { cwd, fetch }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(fetch.calls, []);
  const json = JSON.parse(result.stdout);
  assert.equal(json.file, "out.docx");
  assert.equal(json.summary[CONVERTED], 3); // the mapped field and the region's two tags
  assert.ok(json.summary[UNRESOLVED] >= 5);
  assert.ok(
    json.report.some(
      (r) =>
        r.source === "{{OPPORTUNITY_ACCOUNT_NAME}}" &&
        r.result === "{{Account.Name}}"
    )
  );
});

test("usage errors name the fix", async (t) => {
  const cwd = await workspace(t);
  const run = (...argv) =>
    od(["import", ...argv], { cwd, fetch: describeFetch({}) });
  let result = await run("quote.docx", "--from", "word");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--from must be one of: conga/);
  result = await run("quote.docx", "--from", "conga", "-o", "my-org");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Missing --object/);
  result = await run("missing.docx", "--from", "conga");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /missing\.docx was not found/);
  await writeFile(path.join(cwd, "notes.docx"), "plain text");
  result = await run("notes.docx", "--from", "conga");
  assert.equal(result.code, 1);
  assert.match(
    result.stderr,
    /notes\.docx could not be converted: The file is not a zip package/
  );
  await writeFile(path.join(cwd, "bad.json"), '{"fields": []}');
  result = await run("quote.docx", "--from", "conga", "--map", "bad.json");
  assert.match(result.stderr, /bad\.json must be a JSON object/);
});
