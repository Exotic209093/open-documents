// Offline, text-only proofs of the merged pages. No engine, upload or email API.
function testFile(format, name, download = true) {
  const pages = $$(".paper", desk).map((page) =>
    page.innerText
      .split("\n")
      .map((line) => line.trim().replaceAll("\t", "    "))
      .filter(Boolean)
  );
  const pdf = format === "pdf";
  const file = new File(
    pdf ? testPdf(pages) : testWord(pages),
    name + " - DRAFT TEST." + format,
    {
      type: pdf
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    }
  );
  if (download) {
    const a = document.createElement("a");
    a.download = file.name;
    a.href = URL.createObjectURL(file);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return file;
}

// Standard PDF fonts keep the sample readable offline. Keep every offset in bytes.
function testPdf(pages) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  ];
  const kids = [];
  for (const page of pages) {
    const lines = page.flatMap(
      (line) => line.match(/.{1,74}(?:\s|$)|.{74}/gu) || []
    );
    do {
      const id = objects.length + 1;
      kids.push(id + " 0 R");
      const text = lines
        .splice(0, 42)
        .map((line) =>
          line
            .replace(/[‘’]/g, "'")
            .replace(/[“”]/g, '"')
            .replace(/[–—]/g, "-")
            .replace(/[^\x20-\x7e\xa0-\xff]/g, "?")
            .replace(/[\\()]/g, "\\$&")
            .replace(/[\xa0-\xff]/g, (c) => "\\" + c.charCodeAt(0).toString(8))
        )
        .map((line) => "(" + line + ") Tj T*")
        .join("\n");
      const stream = `BT /F1 56 Tf 0.91 g 0.8 0.6 -0.6 0.8 120 300 Tm (DRAFT / TEST) Tj ET
BT /F1 11 Tf 0.1 0.2 0.35 rg 46 780 Td 17 TL ${text} ET`;
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
      );
    } while (lines.length);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  let data = "%PDF-1.4\n",
    offsets = "0000000000 65535 f \n";
  objects.forEach((body, i) => {
    offsets += String(data.length).padStart(10, "0") + " 00000 n \n";
    data += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  return [
    data,
    `xref\n0 ${objects.length + 1}\n${offsets}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF\n`
  ];
}

function testWord(pages) {
  const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const rel =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const link = (type, target) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`;
  const body = pages
    .map((lines) =>
      lines
        .map(
          (line) =>
            `<w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:t xml:space="preserve">${esc(line)}</w:t></w:r></w:p>`
        )
        .join("")
    )
    .join('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  return testArchive({
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/header.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
      </Types>`,
    "_rels/.rels": link("officeDocument", "word/document.xml"),
    "word/_rels/document.xml.rels": link("header", "header.xml"),
    "word/header.xml": `<w:hdr xmlns:w="${w}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="607492"/><w:sz w:val="36"/></w:rPr><w:t>DRAFT / TEST</w:t></w:r></w:p></w:hdr>`,
    "word/document.xml": `<w:document xmlns:w="${w}" xmlns:r="${rel}"><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rId1"/></w:sectPr></w:body></w:document>`
  });
}

// A DOCX is a ZIP. Store the five small XML parts uncompressed.
function testArchive(parts) {
  const encoder = new TextEncoder(),
    files = [],
    directory = [];
  const u16 = (n) => [n, n >>> 8],
    u32 = (n) => [...u16(n), ...u16(n >>> 16)];
  let offset = 0,
    directorySize = 0;
  for (const [name, xml] of Object.entries(parts)) {
    const bytes = encoder.encode(xml),
      path = encoder.encode(name);
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const meta = [
      ...u16(20),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(33),
      ...u32(~crc),
      ...u32(bytes.length),
      ...u32(bytes.length),
      ...u16(path.length),
      ...u16(0)
    ];
    const header = new Uint8Array([...u32(0x04034b50), ...meta, ...path]);
    const entry = new Uint8Array([
      ...u32(0x02014b50),
      ...u16(20),
      ...meta,
      ...Array(10).fill(0),
      ...u32(offset),
      ...path
    ]);
    files.push(header, bytes);
    directory.push(entry);
    offset += header.length + bytes.length;
    directorySize += entry.length;
  }
  const end = new Uint8Array([
    ...u32(0x06054b50),
    ...u32(0),
    ...u16(directory.length),
    ...u16(directory.length),
    ...u32(directorySize),
    ...u32(offset),
    ...u16(0)
  ]);
  return [...files, ...directory, end];
}
