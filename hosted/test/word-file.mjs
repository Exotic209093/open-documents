import { strToU8, zipSync } from "fflate";

const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const RELS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==",
  "base64"
);
const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const paragraph = (text) =>
  `<w:p><w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`;
const picture =
  '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="Logo"/>' +
  '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
  '<pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
  '<pic:blipFill><a:blip r:embed="rId6"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic>' +
  "</wp:inline></w:drawing></w:r></w:p>";
const cell = (text) => `<w:tc>${paragraph(text)}</w:tc>`;

/**
 * A small Word package: US Letter landscape, a footer with PAGE / NUMPAGES fields, a PNG picture,
 * the given text and an optional table of `rows` rows. `document: false` leaves out
 * word/document.xml, so the zip is not a Word document.
 */
export function wordFile(text, { document = true, rows = 0 } = {}) {
  const table = rows
    ? `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${Array.from(
        { length: rows },
        (_, i) =>
          `<w:tr>${cell(String(i + 1))}${cell(`Product ${i + 1}`)}${cell("2")}${cell("£90.00")}</w:tr>`
      ).join("")}</w:tbl>`
    : "";
  const files = {
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>'
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="word/document.xml"/></Relationships>`
    ),
    "word/_rels/document.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="${RELS}/footer" Target="footer1.xml"/><Relationship Id="rId6" Type="${RELS}/image" Target="media/image1.png"/></Relationships>`
    ),
    "word/media/image1.png": png,
    "word/footer1.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:ftr ${W}><w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r>` +
        '<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve"> of </w:t></w:r>' +
        '<w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>'
    )
  };
  if (document) {
    files["word/document.xml"] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W} ` +
        'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
        'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' +
        `${picture}${paragraph(text)}${table}` +
        '<w:sectPr><w:footerReference w:type="default" r:id="rId5"/><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>' +
        '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>'
    );
  }
  return zipSync(files);
}
