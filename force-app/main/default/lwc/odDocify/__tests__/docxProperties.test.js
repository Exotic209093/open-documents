import { TextDecoder } from "util";
import { deflateRawSync, inflateRawSync } from "zlib";
import {
  MAX_PROPERTY_CHARS,
  coreXml,
  crc32,
  documentProperties,
  docxTimestamp,
  replaceZipEntries,
  utf8,
  withDocxProperties
} from "../docxProperties";

const encode = (text) => new Uint8Array(Buffer.from(text, "utf8"));
const decode = (bytes) => new TextDecoder().decode(bytes);

/** A zip with the given entries (name → text), deflated or stored, as a Word file has. */
function zip(entries, { deflate = true, comment = "" } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  Object.entries(entries).forEach(([name, text]) => {
    const raw = encode(text);
    const data = deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const nameBytes = encode(name);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.set(nameBytes, 30);
    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    central.set(nameBytes, 46);
    locals.push(local, Buffer.from(data));
    centrals.push(central);
    offset += local.length + data.length;
  });
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22 + comment.length);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length, 8);
  end.writeUInt16LE(centrals.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  end.write(comment, 22, "latin1");
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

/** Reads a zip's entries (name → text) through its central directory, checking every CRC. */
function unzip(bytes) {
  const buf = Buffer.from(bytes);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const local = buf.readUInt32LE(at + 42);
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    const start =
      local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    const raw = method === 8 ? inflateRawSync(data) : data;
    expect(crc32(raw)).toBe(crc);
    out[name] = decode(raw);
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}

const ENGINE_CORE =
  '<?xml version="1.0"?><cp:coreProperties><dcterms:created>1970</dcterms:created></cp:coreProperties>';

describe("docxProperties", () => {
  it("cleans the properties and keeps only a BCP 47 language", () => {
    expect(
      documentProperties({
        title: "  Quote\n Q-1\u0007 ",
        author: "Zoë",
        subject: "",
        lang: "en_GB",
        extra: "ignored"
      })
    ).toEqual({ title: "Quote Q-1", author: "Zoë", lang: "en-GB" });
    expect(documentProperties({ lang: "English (UK)" })).toEqual({});
    expect(documentProperties({ lang: "zh-Hant-TW" })).toEqual({
      lang: "zh-Hant-TW"
    });
    expect(documentProperties({ title: 7, author: null })).toEqual({});
    expect(documentProperties(undefined)).toEqual({});
    const long = documentProperties({
      title: "x".repeat(MAX_PROPERTY_CHARS - 1) + "😀"
    }).title;
    expect(long).toHaveLength(MAX_PROPERTY_CHARS - 1);
  });

  it("writes escaped core properties with W3CDTF dates", () => {
    const xml = coreXml(
      { title: 'A <b> & "c"', author: "Zoë", lang: "fr" },
      docxTimestamp(new Date(Date.UTC(2026, 11, 19, 10, 0, 0, 123)))
    );
    expect(xml).toContain(
      "<dc:title>A &lt;b&gt; &amp; &quot;c&quot;</dc:title>"
    );
    expect(xml).toContain("<dc:creator>Zoë</dc:creator>");
    expect(xml).toContain("<cp:lastModifiedBy>Zoë</cp:lastModifiedBy>");
    expect(xml).toContain("<dc:language>fr</dc:language>");
    expect(xml).not.toContain("dc:subject");
    expect(xml).toContain(
      '<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-19T10:00:00Z</dcterms:created>'
    );
  });

  it("encodes UTF-8 as Node does", () => {
    const text = "Aé€😀\u0000";
    expect(Array.from(utf8(text))).toEqual(Array.from(encode(text)));
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("replaces core.xml and copies the other entries byte for byte", () => {
    const original = zip(
      {
        "[Content_Types].xml": "<Types/>",
        "word/document.xml": "<w:document>Zoë</w:document>".repeat(20),
        "docProps/core.xml": ENGINE_CORE
      },
      { comment: "engine" }
    );
    const out = withDocxProperties(
      original,
      { title: "Quote Q-1", author: "Zoë" },
      "2026-12-19T10:00:00Z"
    );
    expect(out).not.toBe(original);
    const files = unzip(out);
    expect(Object.keys(files)).toEqual([
      "[Content_Types].xml",
      "word/document.xml",
      "docProps/core.xml"
    ]);
    expect(files["word/document.xml"]).toBe(
      "<w:document>Zoë</w:document>".repeat(20)
    );
    expect(files["docProps/core.xml"]).toContain(
      "<dc:title>Quote Q-1</dc:title>"
    );
    expect(files["docProps/core.xml"]).toContain("2026-12-19T10:00:00Z");
  });

  it("returns the file as it is when there is nothing to set or it can't be read", () => {
    const original = zip({ "docProps/core.xml": ENGINE_CORE });
    expect(withDocxProperties(original, {}, "2026-12-19T10:00:00Z")).toBe(
      original
    );
    const noCore = zip({ "word/document.xml": "<w:document/>" });
    expect(withDocxProperties(noCore, { title: "T" })).toBe(noCore);
    const notZip = new Uint8Array([1, 2, 3]);
    expect(withDocxProperties(notZip, { title: "T" })).toBe(notZip);
    expect(replaceZipEntries(new Uint8Array(30), {})).toBeNull();
  });
});
