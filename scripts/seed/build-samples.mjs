#!/usr/bin/env node
// Builds samples/samples.json from samples/templates/<name>.html + <name>.css, and the Word sample
// samples/templates/opportunity-proposal.docx from scripts/seed/word-sample.mjs.
//
//   node scripts/seed/build-samples.mjs          write samples/samples.json and the .docx
//   node scripts/seed/build-samples.mjs --check  fail if either is out of date
//
// samples.json is an array of
//   { name, templateType, rootObject, description, pageSize, orientation, marginMm,
//     fileNamePattern, bodyHtml, css }
// with the HTML and CSS inlined. templateType is "HTML", "Word" or "Block". A Word sample has
// docxBase64 (the .docx file, base64), and empty bodyHtml and css so readers of HTML samples
// still work. A block, reusable markup, has { name, templateType, description, bodyHtml } only.
// samples/templates/edge-cases.* is a test fixture and is not included.
//
// Before writing, every template is checked against the tag language in docs/contracts.md:
// balanced blocks, known helpers, no stray braces. Problems are reported with line numbers and
// stop the build, so a typo never reaches samples.json.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildOpportunityProposalDocx,
  opportunityProposalParts
} from "./word-sample.mjs";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const templatesDir = path.join(root, "samples", "templates");
const outFile = path.join(root, "samples", "samples.json");

// Order is the order shown in the sample picker.
const SAMPLES = [
  {
    file: "project-terms",
    name: "Project Terms",
    templateType: "Block",
    description: "Shared review and change terms for Opportunity documents."
  },
  {
    file: "opportunity-quote",
    name: "Opportunity Quote",
    rootObject: "Opportunity",
    description:
      "One- or multi-page quote with line items, subtotal, terms and a signature block.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Quote - {{Name}}"
  },
  {
    file: "opportunity-proposal",
    name: "Opportunity Proposal",
    rootObject: "Opportunity",
    description:
      "Multi-page proposal: cover page with QR code, summary, product table, investment, next steps and terms.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Proposal - {{Name}}"
  },
  {
    file: "opportunity-proposal",
    templateType: "Word",
    name: "Opportunity Proposal (Word)",
    rootObject: "Opportunity",
    description:
      "Word template: proposal letter with a logo in the header, a product table with one row per line item, an optional description and page numbers.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 25,
    fileNamePattern: "Proposal - {{Name}}"
  },
  {
    file: "order-confirmation",
    name: "Order Confirmation",
    rootObject: "Opportunity",
    description:
      "Order confirmation with ship-to and bill-to addresses, line items with delivery dates and the order total.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Order Confirmation - {{Name}}"
  },
  {
    file: "opportunity-invoice",
    name: "Opportunity Invoice",
    rootObject: "Opportunity",
    description:
      "Invoice with line items, subtotal, tax and total worked out with the arithmetic helpers, due date and payment details.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Invoice - {{Name}}"
  },
  {
    file: "account-statement",
    name: "Account Statement",
    rootObject: "Account",
    description:
      "Account details with summary figures, open opportunities, the open pipeline by stage and open cases.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Statement - {{Name}}"
  },
  {
    file: "contact-letter",
    name: "Contact Letter",
    rootObject: "Contact",
    description:
      "Formal letter with letterhead, address block, salutation that adapts to the contact, and sign-off.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 25,
    fileNamePattern: "Letter - {{Name}}"
  },
  {
    file: "contact-certificate",
    name: "Certificate of Completion",
    rootObject: "Contact",
    description:
      "Landscape workshop certificate with the recipient, optional account, issue date and authorising user.",
    pageSize: "A4",
    orientation: "Landscape",
    marginMm: 20,
    fileNamePattern: "Certificate - {{Name}}"
  },
  {
    file: "mutual-nda",
    name: "Mutual NDA",
    rootObject: "Account",
    description:
      "Mutual non-disclosure agreement with signature, full name and date fields for DocuSign or Adobe Acrobat Sign.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Mutual NDA - {{Name}}"
  },
  {
    file: "project-brief",
    name: "Project Brief",
    rootObject: "Opportunity",
    description:
      "Project scope, fee, decision date and work plan with a reusable Project Terms content block.",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Project Brief - {{Name}}"
  },
  {
    file: "case-summary",
    name: "Case Summary",
    rootObject: "Case",
    description:
      "Case details, description and public comments (when the user can read them).",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileNamePattern: "Case {{CaseNumber}} summary"
  }
];

// Test fixtures: validated, never written to samples.json.
const FIXTURES = ["edge-cases"];

// Word samples: file name to the builder of the .docx and of its XML text parts.
const WORD_BUILDERS = {
  "opportunity-proposal": {
    docx: buildOpportunityProposalDocx,
    parts: opportunityProposalParts
  }
};
const isWord = (s) => s.templateType === "Word";

// ---- tag language check (docs/contracts.md) ----
// Must match ODTemplateCompiler.HELPERS (case-insensitive); scripts/test/sample-helpers.test.mjs
// fails when they differ.
const HELPERS = new Set([
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "and",
  "or",
  "not",
  "date",
  "number",
  "currency",
  "percent",
  "sum",
  "count",
  "default",
  "upper",
  "lower",
  "image",
  "qr",
  "add",
  "sub",
  "mul",
  "div",
  "round",
  "barcode",
  "where",
  "sortBy",
  "limit",
  "groupBy",
  "concat",
  "addDays",
  "addMonths",
  "daysBetween",
  "truncate",
  "replace",
  "trim",
  "capitalize",
  "lines",
  "value",
  "yesno",
  "chart",
  "typeOf"
]);
const BLOCKS = new Set(["each", "if", "unless"]);

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

// The text of a WordprocessingML part: its <w:t> elements, one line per paragraph.
function wordText(xml) {
  return xml
    .split("</w:p>")
    .map((p) =>
      [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)]
        .map((m) => m[1])
        .join("")
    )
    .join("\n")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

const blockNames = new Set(
  SAMPLES.filter((s) => s.templateType === "Block").map((s) =>
    s.name.trim().replace(/\s/g, "_").toLowerCase()
  )
);

// chrome: false for content blocks and Word parts, which have no od-header or od-footer.
function validate(file, text, { chrome = true } = {}) {
  const errors = [];
  const stack = [];
  const stripped = text.replace(/\{\{!--[\s\S]*?--\}\}/g, (m) =>
    m.replace(/[^\n]/g, " ")
  );
  if (/\{\{!--/.test(stripped)) {
    errors.push(`${file}: unterminated comment`);
  }
  const tag = /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}/g;
  let m;
  while ((m = tag.exec(stripped))) {
    const where = `${file}:${lineOf(stripped, m.index)}`;
    const raw = (m[1] ?? m[2]).trim();
    if (!raw) {
      errors.push(`${where}: empty tag`);
      continue;
    }
    if (m[2] !== undefined && raw.startsWith(">")) {
      const name = raw.slice(1).trim();
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
        errors.push(`${where}: invalid content block name "${name}"`);
      } else if (!blockNames.has(name.toLowerCase())) {
        errors.push(`${where}: unknown content block "${name}"`);
      }
      continue;
    }
    if (raw.startsWith("#")) {
      const block = raw.slice(1).split(/\s+/)[0];
      if (!BLOCKS.has(block)) errors.push(`${where}: unknown block "${block}"`);
      stack.push({ block, where });
    } else if (raw.startsWith("/")) {
      const top = stack.pop();
      if (!top || top.block !== raw.slice(1).trim()) {
        errors.push(
          `${where}: closing "${raw}" does not match ${top ? `"#${top.block}" at ${top.where}` : "any open block"}`
        );
      }
    } else if (raw === "else") {
      if (!stack.length) errors.push(`${where}: "else" outside a block`);
    } else {
      // A leading word that is a helper, otherwise a path. Subexpressions are checked below.
      const head = raw.replace(/^\(+/, "").split(/\s+/)[0];
      const isPath = /^[@$.A-Za-z_][\w.$/]*$/.test(head);
      if (!isPath && !HELPERS.has(head)) {
        errors.push(`${where}: cannot parse "${raw}"`);
      }
    }
    for (const sub of raw.matchAll(/\(\s*([A-Za-z_]\w*)/g)) {
      if (!HELPERS.has(sub[1])) {
        errors.push(`${where}: unknown helper "${sub[1]}"`);
      }
    }
    const first = raw.replace(/^[#/]/, "").split(/\s+/)[0];
    const looksLikeHelperCall =
      !raw.startsWith("#") && !raw.startsWith("/") && /\s/.test(raw);
    if (looksLikeHelperCall && !HELPERS.has(first)) {
      errors.push(`${where}: unknown helper "${first}"`);
    }
  }
  for (const open of stack) {
    errors.push(`${open.where}: block "#${open.block}" is never closed`);
  }
  // Braces left over after removing every valid tag.
  const leftover = stripped.replace(tag, "");
  const stray = /\{\{|\}\}/.exec(leftover);
  if (stray) errors.push(`${file}: stray "${stray[0]}" outside a tag`);
  if (
    chrome &&
    (!/class="od-header"/.test(text) || !/class="od-footer"/.test(text))
  ) {
    errors.push(`${file}: missing od-header or od-footer`);
  }
  return errors;
}

// ---- build ----
const read = (name, ext) =>
  readFileSync(path.join(templatesDir, `${name}.${ext}`), "utf8").replace(
    /\r\n/g,
    "\n"
  );

const problems = [];
for (const { file, templateType } of [
  ...SAMPLES.filter((s) => !isWord(s)),
  ...FIXTURES.map((file) => ({ file }))
]) {
  problems.push(
    ...validate(`${file}.html`, read(file, "html"), {
      chrome: templateType !== "Block"
    })
  );
}
const docxFiles = {};
for (const s of SAMPLES.filter(isWord)) {
  const builder = WORD_BUILDERS[s.file];
  for (const [part, xml] of Object.entries(builder.parts())) {
    problems.push(
      ...validate(`${s.file}.docx/${part}`, wordText(xml), { chrome: false })
    );
  }
  docxFiles[s.file] = builder.docx();
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

const output = SAMPLES.map(({ file, templateType = "HTML", ...meta }) => {
  const entry = { name: meta.name, templateType, ...meta };
  if (templateType === "Word") {
    return {
      ...entry,
      bodyHtml: "",
      css: "",
      docxBase64: docxFiles[file].toString("base64")
    };
  }
  if (templateType === "Block") {
    return { ...entry, bodyHtml: read(file, "html") };
  }
  return { ...entry, bodyHtml: read(file, "html"), css: read(file, "css") };
});
const docxPath = (file) => path.join(templatesDir, `${file}.docx`);
const json = `${JSON.stringify(output, null, 2)}\n`;

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(outFile, "utf8").replace(/\r\n/g, "\n");
  } catch {
    // missing file counts as out of date
  }
  if (current !== json) {
    console.error(
      "samples/samples.json is out of date. Run: node scripts/seed/build-samples.mjs"
    );
    process.exit(1);
  }
  for (const [file, docx] of Object.entries(docxFiles)) {
    let onDisk = null;
    try {
      onDisk = readFileSync(docxPath(file));
    } catch {
      // missing file counts as out of date
    }
    if (!onDisk || !onDisk.equals(docx)) {
      console.error(
        `samples/templates/${file}.docx is out of date. Run: node scripts/seed/build-samples.mjs`
      );
      process.exit(1);
    }
  }
  console.log(`samples.json is up to date (${output.length} samples).`);
} else {
  writeFileSync(outFile, json);
  for (const [file, docx] of Object.entries(docxFiles)) {
    writeFileSync(docxPath(file), docx);
  }
  // The package installs samples from this static resource (ODSampleInstaller).
  writeFileSync(
    path.join(
      root,
      "force-app",
      "main",
      "default",
      "staticresources",
      "odSamples.resource"
    ),
    json
  );
  console.log(
    `Wrote samples/samples.json: ${output.length} samples, ${Buffer.byteLength(json)} bytes.`
  );
}
