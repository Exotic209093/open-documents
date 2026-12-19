// A small zip reader and writer for Word files (.docx), with Node's zlib and no dependencies.
// It reads stored and deflated entries, and writes changed entries deflated while copying
// every other entry's compressed bytes as they are. No zip64, encryption or multi-disk.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

export class ZipError extends Error {}

/**
 * The entries of a zip file, in directory order.
 * @param {Buffer} buffer
 * @returns {{name: string, method: number, crc: number, size: number, raw: Buffer}[]}
 *   `raw` is the entry's bytes as stored in the file (compressed when `method` is 8).
 */
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new ZipError("The file is not a zip package.");
  }
  // The end record is the last 22 bytes, or earlier when the file has a comment.
  let end = -1;
  for (
    let i = buffer.length - 22;
    i >= Math.max(0, buffer.length - 65557);
    i--
  ) {
    if (buffer.readUInt32LE(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError("The file is not a zip package.");
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) {
    throw new ZipError("Zip64 packages are not supported.");
  }
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL) {
      throw new ZipError("The zip directory is damaged.");
    }
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const compressed = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    if (flags & 1) throw new ZipError(`${name} is encrypted.`);
    if (method !== STORED && method !== DEFLATED) {
      throw new ZipError(
        `${name} uses a compression method that is not supported.`
      );
    }
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== LOCAL) {
      throw new ZipError(`${name} has a damaged header.`);
    }
    const start =
      local +
      30 +
      buffer.readUInt16LE(local + 26) +
      buffer.readUInt16LE(local + 28);
    if (start + compressed > buffer.length) {
      throw new ZipError(`${name} is cut off.`);
    }
    entries.push({
      name,
      method,
      crc,
      size,
      raw: buffer.subarray(start, start + compressed)
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** An entry's uncompressed bytes. */
export function entryData(entry) {
  const data =
    entry.method === DEFLATED ? inflateRawSync(entry.raw) : entry.raw;
  if (crc32(data) !== entry.crc) {
    throw new ZipError(`${entry.name} is damaged (checksum mismatch).`);
  }
  return data;
}

/** A new entry holding `data`, deflated. */
export function newEntry(name, data) {
  const bytes = Buffer.isBuffer(data)
    ? data
    : Buffer.from(String(data), "utf8");
  return {
    name,
    method: DEFLATED,
    crc: crc32(bytes),
    size: bytes.length,
    raw: deflateRawSync(bytes)
  };
}

/**
 * Writes entries (as readZip or newEntry return them) to a zip file, in the order given.
 * @returns {Buffer}
 */
export function writeZip(entries) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    // Version 2.0, UTF-8 names, no data descriptor; the date is 1 January 1980.
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(entry.method, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0x21, 12);
    header.writeUInt32LE(entry.crc, 14);
    header.writeUInt32LE(entry.raw.length, 18);
    header.writeUInt32LE(entry.size, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    parts.push(header, name, entry.raw);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    header.copy(central, 8, 6, 30);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += 30 + name.length + entry.raw.length;
  }
  const directorySize = directory.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
