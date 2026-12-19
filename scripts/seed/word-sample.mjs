// Builds the sample Word template samples/templates/opportunity-proposal.docx from code, so the
// repository holds no hand-edited binary. build-samples.mjs calls buildOpportunityProposalDocx()
// and inlines the file in samples.json; run that script, not this module.
//
// The file is the same byte for byte on every run: the zip entries are stored (not compressed)
// with a fixed date, and the logo PNG is drawn here and stored the same way. No dependencies.
//
// Contents: a header with the logo, the organisation name and the opportunity name; the letter;
// a product table whose second row repeats once per line item ({{#each}} in the first and last
// cell); paragraphs shown only when the opportunity has a description; and a footer with
// "Page X of Y" (Word PAGE and NUMPAGES fields).

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP_NS =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PIC_NS = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const REL_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const BRAND = "1F4E79";
const MUTED = "595959";
// A4 with 25.4 mm margins: the text is 9026 twips wide.
const TEXT_WIDTH = 9026;
const COLUMNS = [4226, 1400, 1700, 1700];

// ---------- zip (stored entries, fixed date) ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// 1 January 1980, 00:00, in MS-DOS format.
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const DOS_TIME = 0;

/** A zip archive of [name, Buffer] entries, stored without compression. */
export function zipStore(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

// ---------- PNG (stored zlib blocks) ----------

function adler32(buf) {
  let a = 1;
  let b = 0;
  for (const byte of buf) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** zlib data made of stored (uncompressed) deflate blocks. */
function zlibStored(raw) {
  const parts = [Buffer.from([0x78, 0x01])];
  for (let at = 0; at < raw.length; at += 65535) {
    const end = Math.min(at + 65535, raw.length);
    const head = Buffer.alloc(5);
    head[0] = end === raw.length ? 1 : 0; // last block
    head.writeUInt16LE(end - at, 1);
    head.writeUInt16LE(~(end - at) & 0xffff, 3);
    parts.push(head, raw.subarray(at, end));
  }
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(adler32(raw), 0);
  parts.push(sum);
  return Buffer.concat(parts);
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** An RGBA PNG; pixel(x, y) returns [r, g, b, a]. */
export function png(width, height, pixel) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  let p = 0;
  for (let y = 0; y < height; y++) {
    raw[p++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      raw[p++] = r;
      raw[p++] = g;
      raw[p++] = b;
      raw[p++] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlibStored(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

// "OD" in a 5 x 7 pixel font.
const GLYPHS = {
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."]
};

/** The sample logo: white "OD" on a rounded square in the brand colour, 64 x 64 pixels. */
export function logoPng() {
  const size = 64;
  const radius = 12;
  const scale = 5;
  const brand = [0x1f, 0x4e, 0x79, 255];
  const white = [255, 255, 255, 255];
  const clear = [255, 255, 255, 0];
  const glyphW = 5 * scale;
  const gap = 4;
  const left = Math.floor((size - (2 * glyphW + gap)) / 2);
  const top = Math.floor((size - 7 * scale) / 2);
  const inside = (x, y) => {
    const cx = Math.min(Math.max(x, radius), size - 1 - radius);
    const cy = Math.min(Math.max(y, radius), size - 1 - radius);
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
  };
  const letterAt = (x, y) => {
    const row = Math.floor((y - top) / scale);
    if (row < 0 || row > 6) return false;
    for (const [i, ch] of ["O", "D"].entries()) {
      const col = Math.floor((x - left - i * (glyphW + gap)) / scale);
      const inGlyph = x - left - i * (glyphW + gap) >= 0 && col < 5;
      if (inGlyph && GLYPHS[ch][row][col] === "#") return true;
    }
    return false;
  };
  return png(size, size, (x, y) => {
    if (!inside(x, y)) return clear;
    return letterAt(x, y) ? white : brand;
  });
}

// ---------- WordprocessingML ----------

const DECLARATION =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

const escapeXml = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function runProps({ bold, color, size } = {}) {
  const props = [
    bold ? "<w:b/>" : "",
    color ? `<w:color w:val="${color}"/>` : "",
    size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ""
  ].join("");
  return props ? `<w:rPr>${props}</w:rPr>` : "";
}

/** A run of text; tags stay whole in one run, as Word keeps them when typed in one go. */
function run(text, props) {
  return `<w:r>${runProps(props)}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function para(content, { style, align, keepNext, tabs } = {}) {
  const props = [
    style ? `<w:pStyle w:val="${style}"/>` : "",
    keepNext ? "<w:keepNext/>" : "",
    tabs
      ? `<w:tabs>${tabs.map((t) => `<w:tab w:val="${t.val}" w:pos="${t.pos}"/>`).join("")}</w:tabs>`
      : "",
    align ? `<w:jc w:val="${align}"/>` : ""
  ].join("");
  const body = typeof content === "string" ? run(content) : content.join("");
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${body}</w:p>`;
}

const tab = "<w:r><w:tab/></w:r>";

/** A Word field (PAGE, NUMPAGES) in the begin / separate / end form Word writes. */
function field(code, shown, props) {
  const rp = runProps(props);
  return [
    `<w:r>${rp}<w:fldChar w:fldCharType="begin"/></w:r>`,
    `<w:r>${rp}<w:instrText xml:space="preserve"> ${code} </w:instrText></w:r>`,
    `<w:r>${rp}<w:fldChar w:fldCharType="separate"/></w:r>`,
    `<w:r>${rp}<w:t>${shown}</w:t></w:r>`,
    `<w:r>${rp}<w:fldChar w:fldCharType="end"/></w:r>`
  ].join("");
}

function cell(width, content, { fill, align, span } = {}) {
  const props = [
    `<w:tcW w:w="${width}" w:type="dxa"/>`,
    span ? `<w:gridSpan w:val="${span}"/>` : "",
    fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""
  ].join("");
  const runs = Array.isArray(content) ? content : [content];
  return `<w:tc><w:tcPr>${props}</w:tcPr>${para(runs, { align })}</w:tc>`;
}

function row(cells, { header } = {}) {
  const props = header ? "<w:trPr><w:tblHeader/></w:trPr>" : "";
  return `<w:tr>${props}${cells.join("")}</w:tr>`;
}

function productTable() {
  const head = { bold: true, color: "FFFFFF" };
  const grid = COLUMNS.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
  return [
    "<w:tbl>",
    `<w:tblPr><w:tblStyle w:val="ProposalTable"/><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="1" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>`,
    `<w:tblGrid>${grid}</w:tblGrid>`,
    row(
      [
        cell(COLUMNS[0], run("Product", head), { fill: BRAND }),
        cell(COLUMNS[1], run("Quantity", head), {
          fill: BRAND,
          align: "right"
        }),
        cell(COLUMNS[2], run("Unit price", head), {
          fill: BRAND,
          align: "right"
        }),
        cell(COLUMNS[3], run("Total", head), { fill: BRAND, align: "right" })
      ],
      { header: true }
    ),
    // The repeating row: {{#each}} opens in the first cell and {{/each}} closes in the last.
    row([
      cell(COLUMNS[0], [
        run("{{#each OpportunityLineItems}}"),
        run("{{Product2.Name}}", { bold: true })
      ]),
      cell(COLUMNS[1], run("{{number Quantity 0}}"), { align: "right" }),
      cell(COLUMNS[2], run("{{currency UnitPrice}}"), { align: "right" }),
      cell(COLUMNS[3], run("{{currency TotalPrice}}{{/each}}"), {
        align: "right"
      })
    ]),
    row([
      cell(COLUMNS[0] + COLUMNS[1] + COLUMNS[2], run("Total", { bold: true }), {
        span: 3,
        fill: "DEEAF6"
      }),
      cell(COLUMNS[3], run("{{currency Amount}}", { bold: true }), {
        fill: "DEEAF6",
        align: "right"
      })
    ]),
    "</w:tbl>"
  ].join("");
}

function documentXml() {
  const body = [
    para("Proposal", { style: "Title" }),
    para("{{Name}}", { style: "Subtitle" }),
    para('Prepared for {{Account.Name}} on {{date $Today "d MMMM yyyy"}}', {
      style: "Muted"
    }),
    para("Dear {{Account.Name}} team,"),
    para(
      "Thank you for the chance to put forward this proposal. It sets out the products and services we recommend for {{Name}}, with their prices. We would be glad to walk you through it."
    ),
    para("Products and prices", { style: "Heading1", keepNext: true }),
    // Shown when the opportunity has line items; otherwise the {{else}} paragraph is.
    para("{{#if OpportunityLineItems}}"),
    productTable(),
    para("{{else}}"),
    para("No products have been added to this opportunity yet."),
    para("{{/if}}"),
    para("Next steps", { style: "Heading1", keepNext: true }),
    para(
      'This proposal is valid until {{date (addDays $Today 30) "d MMMM yyyy"}}. Once you confirm the order we will agree a start date{{#if CloseDate}}, aiming to begin by {{date CloseDate "d MMMM yyyy"}}{{/if}}.'
    ),
    // Shown only when the opportunity has a description.
    para("{{#if Description}}"),
    para("About this proposal", { style: "Heading2", keepNext: true }),
    para("{{Description}}"),
    para("{{/if}}"),
    para("Kind regards,"),
    para([
      run("{{Owner.Name}}", { bold: true }),
      run("{{#if Owner.Email}} ({{Owner.Email}}){{/if}}")
    ]),
    para("{{$Org.Name}}", { style: "Muted" }),
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader1"/><w:footerReference w:type="default" r:id="rIdFooter1"/>' +
      '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>'
  ].join("");
  return `${DECLARATION}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${body}</w:body></w:document>`;
}

function logoRun() {
  const emu = 457200; // 12.7 mm
  return (
    "<w:r><w:drawing>" +
    `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu}" cy="${emu}"/>` +
    '<wp:docPr id="1" name="Logo" descr="Company logo"/>' +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="${PIC_NS}"><pic:pic>` +
    '<pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu}" cy="${emu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
  );
}

function headerXml() {
  const right = [{ val: "right", pos: TEXT_WIDTH }];
  const content = para(
    [
      logoRun(),
      run("  "),
      run("{{$Org.Name}}", { bold: true, color: BRAND, size: 24 }),
      tab,
      run("Proposal {{Name}}", { color: MUTED })
    ],
    { style: "Header", tabs: right }
  );
  return `${DECLARATION}<w:hdr xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="${WP_NS}" xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}">${content}</w:hdr>`;
}

function footerXml() {
  const right = [{ val: "right", pos: TEXT_WIDTH }];
  const muted = { color: MUTED };
  const content = para(
    [
      run("{{$Org.Name}}", muted),
      tab,
      run("Page ", muted),
      field("PAGE", "1", muted),
      run(" of ", muted),
      field("NUMPAGES", "1", muted)
    ],
    { style: "Footer", tabs: right }
  );
  return `${DECLARATION}<w:ftr xmlns:w="${W_NS}" xmlns:r="${R_NS}">${content}</w:ftr>`;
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
      rPr: `<w:b/><w:color w:val="${BRAND}"/><w:sz w:val="52"/><w:szCs w:val="52"/>`
    }) +
    style("Subtitle", "Subtitle", {
      basedOn: "Normal",
      next: "Normal",
      pPr: '<w:spacing w:after="40"/>',
      rPr: `<w:color w:val="${BRAND}"/><w:sz w:val="30"/><w:szCs w:val="30"/>`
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
      pPr: '<w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/>',
      rPr: `<w:b/><w:color w:val="${BRAND}"/><w:sz w:val="24"/><w:szCs w:val="24"/>`
    }) +
    style("Header", "header", {
      basedOn: "Normal",
      pPr: '<w:spacing w:after="0"/>'
    }) +
    style("Footer", "footer", {
      basedOn: "Normal",
      pPr: '<w:spacing w:after="0"/>',
      rPr: '<w:sz w:val="18"/><w:szCs w:val="18"/>'
    }) +
    '<w:style w:type="table" w:styleId="ProposalTable"><w:name w:val="Proposal Table"/>' +
    `<w:tblPr><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    '<w:pPr><w:spacing w:after="0"/></w:pPr>' +
    "</w:style>" +
    "</w:styles>"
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
    '<Default Extension="png" ContentType="image/png"/>' +
    override("/word/document.xml", "document.main") +
    override("/word/styles.xml", "styles") +
    override("/word/header1.xml", "header") +
    override("/word/footer1.xml", "footer") +
    "</Types>"
  );
}

/** The XML text parts of the sample, by part name (for checking tags). */
export function opportunityProposalParts() {
  return {
    "word/document.xml": documentXml(),
    "word/header1.xml": headerXml(),
    "word/footer1.xml": footerXml()
  };
}

/** samples/templates/opportunity-proposal.docx as a Buffer. */
export function buildOpportunityProposalDocx() {
  const text = (s) => Buffer.from(s, "utf8");
  const parts = opportunityProposalParts();
  return zipStore([
    ["[Content_Types].xml", text(contentTypesXml())],
    [
      "_rels/.rels",
      text(rels([["rId1", "officeDocument", "word/document.xml"]]))
    ],
    ["word/document.xml", text(parts["word/document.xml"])],
    [
      "word/_rels/document.xml.rels",
      text(
        rels([
          ["rIdStyles", "styles", "styles.xml"],
          ["rIdHeader1", "header", "header1.xml"],
          ["rIdFooter1", "footer", "footer1.xml"]
        ])
      )
    ],
    ["word/styles.xml", text(stylesXml())],
    ["word/header1.xml", text(parts["word/header1.xml"])],
    [
      "word/_rels/header1.xml.rels",
      text(rels([["rIdLogo", "image", "media/logo.png"]]))
    ],
    ["word/footer1.xml", text(parts["word/footer1.xml"])],
    ["word/media/logo.png", logoPng()]
  ]);
}
