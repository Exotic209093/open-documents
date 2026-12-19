// Document properties (title, author, subject, language): plain functions with no imports, no DOM
// and no Salesforce calls, so odDocify (in the browser) and the hosted service (copied there by
// hosted/scripts/copy-engine.mjs) set them the same way. The engine sets them in a PDF itself;
// for a Word file it writes only the dates, so withDocxProperties rewrites docProps/core.xml.

/** The longest property value kept, in characters; longer values are cut. */
export const MAX_PROPERTY_CHARS = 500;

// Characters XML 1.0 does not allow.
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
// A BCP 47 tag such as de, en-GB or zh-Hant-TW.
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;

function cleanText(value) {
  if (typeof value !== "string") {
    return "";
  }
  let text = value.replace(NOT_XML, "").replace(/\s+/g, " ").trim();
  if (text.length > MAX_PROPERTY_CHARS) {
    text = text.slice(0, MAX_PROPERTY_CHARS).replace(/[\uD800-\uDBFF]$/, "");
  }
  return text;
}

/**
 * The properties to write, from render options: { title, author, subject, lang }, each a
 * trimmed string on one line (at most MAX_PROPERTY_CHARS characters). Blank values, and a lang
 * that is not a BCP 47 tag, are left out. Empty object: nothing to write.
 */
export function documentProperties(opts) {
  const source = opts || {};
  const out = {};
  ["title", "author", "subject"].forEach((key) => {
    const text = cleanText(source[key]);
    if (text) {
      out[key] = text;
    }
  });
  const lang = cleanText(source.lang).replace(/_/g, "-");
  if (LANGUAGE_TAG.test(lang)) {
    out.lang = lang;
  }
  return out;
}

/** True when documentProperties(opts) has anything to write. */
export function hasDocumentProperties(props) {
  return Boolean(props && Object.keys(props).length);
}

function escapeXml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A W3CDTF timestamp to the second, as Word writes it: 2026-12-19T10:00:00Z. */
export function docxTimestamp(date) {
  return (date || new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * The docProps/core.xml for `props` (from documentProperties), created and modified at
 * `timestamp` (from docxTimestamp). The author is also the last person to modify the file.
 */
export function coreXml(props, timestamp) {
  const p = props || {};
  const el = (tag, value) => {
    return value ? `<${tag}>${escapeXml(value)}</${tag}>` : "";
  };
  const date = (tag) => {
    return timestamp
      ? `<${tag} xsi:type="dcterms:W3CDTF">${timestamp}</${tag}>`
      : "";
  };
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"' +
    ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"' +
    ' xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    el("dc:title", p.title) +
    el("dc:subject", p.subject) +
    el("dc:creator", p.author) +
    el("cp:lastModifiedBy", p.author) +
    el("dc:language", p.lang) +
    date("dcterms:created") +
    date("dcterms:modified") +
    "</cp:coreProperties>"
  );
}

let crcTable;

/** CRC-32 (ISO 3309), as zip entries carry it. */
export function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** UTF-8 bytes of `text` (no TextEncoder, which some test environments lack). */
export function utf8(text) {
  const out = [];
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    } else if (c < 0x10000) {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    } else {
      out.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 63),
        0x80 | ((c >> 6) & 63),
        0x80 | (c & 63)
      );
    }
  }
  return new Uint8Array(out);
}

function sameBytes(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Returns a copy of the zip `bytes` with the entries named in `replace` (name to bytes) stored
 * uncompressed with the new content; other entries are copied as they are, without extra fields,
 * comments or data descriptors. Returns null for anything it does not read: not a zip, ZIP64,
 * encrypted entries, or a name in `replace` that the zip lacks.
 */
export function replaceZipEntries(bytes, replace) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  let eocd = -1;
  for (let i = src.length - 22; i >= Math.max(0, src.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    return null;
  }
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  if (count === 0xffff || at === 0xffffffff) {
    return null;
  }
  const entries = [];
  const pending = Object.keys(replace).map((name) => ({
    name,
    bytes: utf8(name)
  }));
  let found = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > src.length || view.getUint32(at, true) !== 0x02014b50) {
      return null;
    }
    const flags = view.getUint16(at + 8, true);
    const nameLen = view.getUint16(at + 28, true);
    const nameBytes = src.subarray(at + 46, at + 46 + nameLen);
    const local = view.getUint32(at + 42, true);
    if (flags & 1 || local + 30 > src.length) {
      return null;
    }
    const entry = {
      nameBytes,
      flags: flags & ~0x0008,
      method: view.getUint16(at + 10, true),
      time: view.getUint16(at + 12, true),
      date: view.getUint16(at + 14, true),
      crc: view.getUint32(at + 16, true),
      size: view.getUint32(at + 20, true),
      rawSize: view.getUint32(at + 24, true),
      external: view.getUint32(at + 38, true)
    };
    const match = pending.find((r) => sameBytes(r.bytes, nameBytes));
    if (match) {
      const data = replace[match.name];
      found++;
      Object.assign(entry, {
        data,
        method: 0,
        crc: crc32(data),
        size: data.length,
        rawSize: data.length
      });
    } else {
      const start =
        local +
        30 +
        view.getUint16(local + 26, true) +
        view.getUint16(local + 28, true);
      if (start + entry.size > src.length) {
        return null;
      }
      entry.data = src.subarray(start, start + entry.size);
    }
    entries.push(entry);
    at +=
      46 +
      nameLen +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
  }
  if (found !== pending.length) {
    return null;
  }
  let localSize = 0;
  let centralSize = 0;
  entries.forEach((e) => {
    localSize += 30 + e.nameBytes.length + e.data.length;
    centralSize += 46 + e.nameBytes.length;
  });
  const out = new Uint8Array(localSize + centralSize + 22);
  const w = new DataView(out.buffer);
  let pos = 0;
  entries.forEach((e) => {
    e.offset = pos;
    w.setUint32(pos, 0x04034b50, true);
    w.setUint16(pos + 4, 20, true);
    w.setUint16(pos + 6, e.flags, true);
    w.setUint16(pos + 8, e.method, true);
    w.setUint16(pos + 10, e.time, true);
    w.setUint16(pos + 12, e.date, true);
    w.setUint32(pos + 14, e.crc, true);
    w.setUint32(pos + 18, e.size, true);
    w.setUint32(pos + 22, e.rawSize, true);
    w.setUint16(pos + 26, e.nameBytes.length, true);
    w.setUint16(pos + 28, 0, true);
    out.set(e.nameBytes, pos + 30);
    out.set(e.data, pos + 30 + e.nameBytes.length);
    pos += 30 + e.nameBytes.length + e.data.length;
  });
  const central = pos;
  entries.forEach((e) => {
    w.setUint32(pos, 0x02014b50, true);
    w.setUint16(pos + 4, 20, true);
    w.setUint16(pos + 6, 20, true);
    w.setUint16(pos + 8, e.flags, true);
    w.setUint16(pos + 10, e.method, true);
    w.setUint16(pos + 12, e.time, true);
    w.setUint16(pos + 14, e.date, true);
    w.setUint32(pos + 16, e.crc, true);
    w.setUint32(pos + 20, e.size, true);
    w.setUint32(pos + 24, e.rawSize, true);
    w.setUint16(pos + 28, e.nameBytes.length, true);
    w.setUint32(pos + 38, e.external, true);
    w.setUint32(pos + 42, e.offset, true);
    out.set(e.nameBytes, pos + 46);
    pos += 46 + e.nameBytes.length;
  });
  w.setUint32(pos, 0x06054b50, true);
  w.setUint16(pos + 8, entries.length, true);
  w.setUint16(pos + 10, entries.length, true);
  w.setUint32(pos + 12, pos - central, true);
  w.setUint32(pos + 16, central, true);
  return out;
}

/**
 * The Word file `docx` with its core properties set from `props` (from documentProperties) and
 * created and modified at `timestamp`. Returns `docx` unchanged when there is nothing to set or
 * the file has no docProps/core.xml to replace.
 */
export function withDocxProperties(docx, props, timestamp) {
  if (!hasDocumentProperties(props)) {
    return docx;
  }
  const patched = replaceZipEntries(docx, {
    "docProps/core.xml": utf8(coreXml(props, timestamp))
  });
  return patched || docx;
}
