import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeQr, rsEncode } from "../js/lib/qr.js";

// ---- An independent, minimal decoder used only to check the encoder's output. ----

const EXP = [];
const LOG = [];
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function syndromesZero(codeword, ecLen) {
  for (let i = 0; i < ecLen; i++) {
    let s = 0;
    for (const c of codeword) s = mul(s, EXP[i]) ^ c;
    if (s !== 0) return false;
  }
  return true;
}

// Alignment pattern centres from the standard's formula (independent of the encoder's table).
function alignCenters(version) {
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2;
  const last = version * 4 + 10;
  const step = version === 32 ? 26 : Math.ceil((last - 6) / (n - 1) / 2) * 2;
  const out = [6];
  for (let pos = last - step * (n - 2); pos <= last; pos += step) out.push(pos);
  return out;
}

function functionMap(version, size) {
  const f = Array.from({ length: size }, () => new Array(size).fill(false));
  const box = (r0, c0, h, w) => {
    for (let r = r0; r < r0 + h; r++)
      for (let c = c0; c < c0 + w; c++)
        if (f[r]?.[c] !== undefined) f[r][c] = true;
  };
  box(0, 0, 9, 9);
  box(0, size - 8, 9, 8);
  box(size - 8, 0, 8, 9);
  for (let i = 0; i < size; i++) {
    f[6][i] = true;
    f[i][6] = true;
  }
  if (version >= 2) {
    const cs = alignCenters(version);
    for (const r of cs) {
      for (const c of cs) {
        const inFinder =
          (r < 9 && c < 9) ||
          (r < 9 && c > size - 10) ||
          (r > size - 10 && c < 9);
        if (!inFinder) box(r - 2, c - 2, 5, 5);
      }
    }
  }
  if (version >= 7) {
    box(0, size - 11, 6, 3);
    box(size - 11, 0, 3, 6);
  }
  return f;
}

function decode(qr, ecLevel, ecPerBlock, blocks) {
  const { modules, size, version, mask } = qr;
  const fmap = functionMap(version, size);
  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ][mask];
  const bits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let n = 0; n < size; n++) {
      const r = upward ? size - 1 - n : n;
      for (const c of [right, right - 1]) {
        if (fmap[r][c]) continue;
        bits.push(modules[r][c] !== maskFn(r, c) ? 1 : 0);
      }
    }
    upward = !upward;
  }
  const cws = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    cws.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  }
  // de-interleave
  const total = blocks.reduce((a, b) => a + b.count * (b.data + ecPerBlock), 0);
  const sizes = blocks.flatMap((b) => Array(b.count).fill(b.data));
  const maxData = Math.max(...sizes);
  const dataBlocks = sizes.map(() => []);
  const ecBlocks = sizes.map(() => []);
  let p = 0;
  for (let i = 0; i < maxData; i++)
    for (let b = 0; b < sizes.length; b++)
      if (i < sizes[b]) dataBlocks[b].push(cws[p++]);
  for (let i = 0; i < ecPerBlock; i++)
    for (let b = 0; b < sizes.length; b++) ecBlocks[b].push(cws[p++]);
  assert.equal(p, total, `codeword count for v${version}`);
  for (let b = 0; b < sizes.length; b++) {
    assert.ok(
      syndromesZero([...dataBlocks[b], ...ecBlocks[b]], ecPerBlock),
      `RS block ${b} valid (v${version})`
    );
  }
  const data = dataBlocks.flat();
  const bitStr = data.map((v) => v.toString(2).padStart(8, "0")).join("");
  assert.equal(bitStr.slice(0, 4), "0100", "byte mode");
  const countBits = version < 10 ? 8 : 16;
  const len = parseInt(bitStr.slice(4, 4 + countBits), 2);
  const out = [];
  for (let i = 0; i < len; i++)
    out.push(
      parseInt(bitStr.slice(4 + countBits + i * 8, 12 + countBits + i * 8), 2)
    );
  return new TextDecoder().decode(new Uint8Array(out));
}

function readFormat(modules, size) {
  // Copy around the top-left finder.
  const bits = [];
  for (let i = 0; i <= 5; i++) bits.push(modules[i][8]);
  bits.push(modules[7][8], modules[8][8], modules[8][7]);
  for (let i = 9; i < 15; i++) bits.push(modules[8][14 - i]);
  const raw = bits.reduce((acc, b, i) => acc | ((b ? 1 : 0) << i), 0) ^ 0x5412;
  // Second copy.
  const bits2 = [];
  for (let i = 0; i < 8; i++) bits2.push(modules[8][size - 1 - i]);
  for (let i = 8; i < 15; i++) bits2.push(modules[size - 15 + i][8]);
  const raw2 =
    bits2.reduce((acc, b, i) => acc | ((b ? 1 : 0) << i), 0) ^ 0x5412;
  return { raw, raw2 };
}

// ---- Tests ----

test("Reed-Solomon: known vector (ISO 18004 annex, 16 data codewords, 10 EC)", () => {
  const data = [32, 65, 205, 69, 41, 220, 46, 128, 236];
  // Known from the QR tutorial for HELLO WORLD 1-M data: 32,91,11,120,209,114,220,77,67,64,236,17,236,17,236,17
  const hello = [
    32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17
  ];
  assert.deepEqual(
    rsEncode(hello, 10),
    [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]
  );
  assert.equal(rsEncode(data, 4).length, 4);
});

test("version and size grow with payload", () => {
  assert.equal(encodeQr("A", { ecLevel: "L" }).version, 1);
  assert.equal(encodeQr("A", { ecLevel: "L" }).size, 21);
  assert.equal(encodeQr("x".repeat(17), { ecLevel: "L" }).version, 1);
  assert.equal(encodeQr("x".repeat(18), { ecLevel: "L" }).version, 2);
  assert.equal(encodeQr("x".repeat(17), { ecLevel: "M" }).version, 2);
  // 7 bit capacity table check: v40-L holds 2953 bytes
  assert.equal(encodeQr("x".repeat(2953), { ecLevel: "L" }).version, 40);
  assert.throws(() => encodeQr("x".repeat(2954), { ecLevel: "L" }), /too long/);
});

test("rejects empty text and unknown level", () => {
  assert.throws(() => encodeQr(""), /Enter text/);
  assert.throws(() => encodeQr("a", { ecLevel: "Z" }), /error correction/);
});

test("finder patterns and timing are in place", () => {
  const { modules, size } = encodeQr("https://example.com/");
  const finder = (r0, c0) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const dark =
          r === 0 ||
          r === 6 ||
          c === 0 ||
          c === 6 ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        assert.equal(
          modules[r0 + r][c0 + c],
          dark,
          `finder ${r0},${c0} at ${r},${c}`
        );
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) {
    assert.equal(modules[6][i], i % 2 === 0);
    assert.equal(modules[i][6], i % 2 === 0);
  }
  assert.equal(modules[size - 8][8], true, "dark module");
});

test("format information: both copies agree and decode to level + mask", () => {
  const levelBits = { L: 1, M: 0, Q: 3, H: 2 };
  for (const ecLevel of ["L", "M", "Q", "H"]) {
    for (let mask = 0; mask < 8; mask++) {
      const qr = encodeQr("format check", { ecLevel, mask });
      const { raw, raw2 } = readFormat(qr.modules, qr.size);
      assert.equal(raw, raw2, `${ecLevel}${mask} copies agree`);
      // top 5 data bits of the BCH word
      assert.equal(raw >> 10, (levelBits[ecLevel] << 3) | mask);
    }
  }
  // Known BCH words: L mask 0 = 111011111000100, M mask 0 = 101010000010010
  const l0 = readFormat(
    ...(() => {
      const q = encodeQr("a", { ecLevel: "L", mask: 0 });
      return [q.modules, q.size];
    })()
  );
  assert.equal(
    (l0.raw ^ 0x5412).toString(2).padStart(15, "0"),
    "111011111000100"
  );
  const m0 = readFormat(
    ...(() => {
      const q = encodeQr("a", { ecLevel: "M", mask: 0 });
      return [q.modules, q.size];
    })()
  );
  assert.equal(
    (m0.raw ^ 0x5412).toString(2).padStart(15, "0"),
    "101010000010010"
  );
});

test("version information (v7+) matches the standard BCH words", () => {
  const qr = encodeQr("x".repeat(150), { ecLevel: "L" });
  assert.equal(qr.version, 7);
  const { modules, size } = qr;
  let word = 0;
  for (let i = 0; i < 18; i++) {
    const a = Math.floor(i / 3);
    const b = (i % 3) + size - 11;
    assert.equal(modules[a][b], modules[b][a], "both copies agree");
    if (modules[a][b]) word |= 1 << i;
  }
  assert.equal(word, 0x07c94);
});

test("round trip: decode what we encode, RS syndromes zero", () => {
  const cases = [
    ["A", "L", 1],
    ["https://example.com/a/b?c=d", "M", 2],
    ["héllo wörld ✓", "Q", 1],
    ["x".repeat(100), "M", 7],
    ["y".repeat(195), "M", 10],
    ["z".repeat(530), "M", 15],
    ["w".repeat(1273), "L", 25],
    ["v".repeat(2953), "L", 40]
  ];
  for (const [text, ecLevel] of cases) {
    const qr = encodeQr(text, { ecLevel });
    const decoded = decodeAny(qr, ecLevel);
    assert.equal(decoded, text, `v${qr.version}-${ecLevel}`);
  }
});

// Total codewords per version (standard table), used to cross-check every EC table row.
const TOTAL_CODEWORDS = [
  26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733,
  815, 901, 991, 1085, 1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051,
  2185, 2323, 2465, 2611, 2761, 2876, 3034, 3196, 3362, 3532, 3706
];

function layoutCandidates(version, ecLevel) {
  // Every (block count, EC per block) split consistent with the standard's total and data codeword counts.
  // A wrong framing cannot pass the Reed-Solomon syndrome check, so only the real layout decodes.
  const dataCw = CAPACITY[version - 1][{ L: 0, M: 1, Q: 2, H: 3 }[ecLevel]];
  const ecTotal = TOTAL_CODEWORDS[version - 1] - dataCw;
  const out = [];
  for (let blocks = 1; blocks <= 81; blocks++) {
    if (ecTotal % blocks) continue;
    const ec = ecTotal / blocks;
    if (ec > 30) continue;
    const base = Math.floor(dataCw / blocks);
    const extra = dataCw - base * blocks;
    const layout = [];
    if (blocks - extra) layout.push({ count: blocks - extra, data: base });
    if (extra) layout.push({ count: extra, data: base + 1 });
    out.push([ec, layout]);
  }
  return out;
}

function decodeAny(qr, ecLevel) {
  let lastErr;
  for (const [ec, layout] of layoutCandidates(qr.version, ecLevel)) {
    try {
      return decode(qr, ecLevel, ec, layout);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// Data codewords per version for L, M, Q, H (ISO 18004 table 7).
const CAPACITY = [
  [19, 16, 13, 9],
  [34, 28, 22, 16],
  [55, 44, 34, 26],
  [80, 64, 48, 36],
  [108, 86, 62, 46],
  [136, 108, 76, 60],
  [156, 124, 88, 66],
  [194, 154, 110, 86],
  [232, 182, 132, 100],
  [274, 216, 154, 122],
  [324, 254, 180, 140],
  [370, 290, 206, 158],
  [428, 334, 244, 180],
  [461, 365, 261, 197],
  [523, 415, 295, 223],
  [589, 453, 325, 253],
  [647, 507, 367, 283],
  [721, 563, 397, 313],
  [795, 627, 445, 341],
  [861, 669, 485, 385],
  [932, 714, 512, 406],
  [1006, 782, 568, 442],
  [1094, 860, 614, 464],
  [1174, 914, 664, 514],
  [1276, 1000, 718, 538],
  [1370, 1062, 754, 596],
  [1468, 1128, 808, 628],
  [1531, 1193, 871, 661],
  [1631, 1267, 911, 701],
  [1735, 1373, 985, 745],
  [1843, 1455, 1033, 793],
  [1955, 1541, 1115, 845],
  [2071, 1631, 1171, 901],
  [2191, 1725, 1231, 961],
  [2306, 1812, 1286, 986],
  [2434, 1914, 1354, 1054],
  [2566, 1992, 1426, 1096],
  [2702, 2102, 1502, 1142],
  [2812, 2216, 1582, 1222],
  [2956, 2334, 1666, 1276]
];

test("capacity matches the standard for every version and level (byte mode)", () => {
  const levels = ["L", "M", "Q", "H"];
  for (let v = 1; v <= 40; v++) {
    for (let l = 0; l < 4; l++) {
      const countBits = v < 10 ? 8 : 16;
      const maxBytes = Math.floor((CAPACITY[v - 1][l] * 8 - 4 - countBits) / 8);
      const atLimit = encodeQr("a".repeat(maxBytes), { ecLevel: levels[l] });
      assert.equal(
        atLimit.version,
        v,
        `v${v}-${levels[l]} fits ${maxBytes} bytes`
      );
      if (v > 1 || l > 0) {
        // One byte over must move to a larger version or a different level fits it; just check the version is not smaller.
        if (v === 40) {
          assert.throws(
            () => encodeQr("a".repeat(maxBytes + 1), { ecLevel: levels[l] }),
            /too long/
          );
        } else {
          const over = encodeQr("a".repeat(maxBytes + 1), {
            ecLevel: levels[l]
          }).version;
          assert.ok(over > v, `v${v}-${levels[l]} one byte over moves up`);
        }
      }
    }
  }
});

test("EC layout adds up to the standard total codewords for every version and level", () => {
  // Decoding checks the layout of whatever version is chosen; here we force each version via payload size
  // and decode with the layout derived from independent standard totals.
  const levels = ["L", "M", "Q", "H"];
  for (let v = 1; v <= 40; v++) {
    for (let l = 0; l < 4; l++) {
      const countBits = v < 10 ? 8 : 16;
      const maxBytes = Math.floor((CAPACITY[v - 1][l] * 8 - 4 - countBits) / 8);
      const text = String.fromCharCode(
        ...Array.from({ length: maxBytes }, (_, i) => 97 + (i % 26))
      );
      const qr = encodeQr(text, { ecLevel: levels[l] });
      assert.equal(qr.version, v);
      assert.equal(decodeAny(qr, levels[l]), text, `v${v}-${levels[l]}`);
    }
  }
});

test("mask choice is deterministic and valid", () => {
  const a = encodeQr("https://opendocuments.example/x");
  const b = encodeQr("https://opendocuments.example/x");
  assert.equal(a.mask, b.mask);
  assert.deepEqual(a.modules, b.modules);
  assert.ok(a.mask >= 0 && a.mask <= 7);
});
