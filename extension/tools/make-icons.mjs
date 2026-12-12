// Generates icons/icon{16,32,48,128}.png. Run: node extension/tools/make-icons.mjs
// Neutral blue-grey tile with a page and a picture glyph. No dependencies (node:zlib only).
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TILE = [0x5b, 0x6b, 0x7f];
const WHITE = [255, 255, 255];

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

// Shapes in unit coordinates (0..1).
function colourAt(u, v) {
  const r = 0.2;
  const inTile = (() => {
    const cx = Math.min(Math.max(u, r), 1 - r);
    const cy = Math.min(Math.max(v, r), 1 - r);
    return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
  })();
  if (!inTile) return null;
  // Page with a folded top-right corner.
  const px0 = 0.27,
    px1 = 0.73,
    py0 = 0.16,
    py1 = 0.84,
    fold = 0.16;
  const inBox = u >= px0 && u <= px1 && v >= py0 && v <= py1;
  const cutCorner =
    u > px1 - fold && v < py0 + fold && u - (px1 - fold) > v - py0;
  const inPage = inBox && !cutCorner;
  if (inPage) {
    // Picture glyph: sun and mountains in the tile colour.
    const sun = (u - 0.42) ** 2 + (v - 0.5) ** 2 <= 0.045 ** 2;
    const base = 0.74;
    const mount =
      v <= base &&
      v >= 0.52 &&
      (v >= 0.66 - Math.abs(u - 0.5) * 0.9 ||
        v >= 0.6 - Math.abs(u - 0.6) * 1.1) &&
      u >= 0.33 &&
      u <= 0.67;
    const bar = v >= 0.74 && v <= 0.77 && u >= 0.33 && u <= 0.67;
    if (sun || mount || bar) return TILE;
    return WHITE;
  }
  return TILE;
}

const SS = 4; // supersampling per axis
function render(size) {
  return png(size, (x, y) => {
    let r = 0,
      g = 0,
      b = 0,
      a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const c = colourAt(
          (x + (sx + 0.5) / SS) / size,
          (y + (sy + 0.5) / SS) / size
        );
        if (c) {
          r += c[0];
          g += c[1];
          b += c[2];
          a += 1;
        }
      }
    }
    if (!a) return [0, 0, 0, 0];
    return [
      Math.round(r / a),
      Math.round(g / a),
      Math.round(b / a),
      Math.round((a / (SS * SS)) * 255)
    ];
  });
}

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "icons");
mkdirSync(out, { recursive: true });
for (const size of [16, 32, 48, 128])
  writeFileSync(join(out, `icon${size}.png`), render(size));
console.log("icons written to", out);
