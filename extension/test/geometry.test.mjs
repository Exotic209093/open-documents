import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PRESETS,
  clampRect,
  pageRectToImageRect,
  displayToImage,
  resizeTarget,
  linkedSize,
  coverSource,
  clampRadius,
  opaqueBounds,
  dataUrlToBytes,
  formatBytes,
  MAX_SIDE
} from "../js/lib/geometry.js";
import {
  parseColour,
  toHex,
  luminance,
  readableTextOn,
  pickAccent,
  NEUTRAL_ACCENT
} from "../js/lib/colour.js";

test("presets", () => {
  assert.deepEqual(PRESETS.logo, { width: 512, height: 512 });
  assert.deepEqual(PRESETS.a4header, { width: 2480, height: 600 });
});

test("clampRect keeps the selection inside the image", () => {
  assert.deepEqual(
    clampRect({ x: -10, y: -10, width: 50, height: 50 }, 100, 100),
    { x: 0, y: 0, width: 50, height: 50 }
  );
  assert.deepEqual(
    clampRect({ x: 90, y: 90, width: 50, height: 50 }, 100, 100),
    { x: 90, y: 90, width: 10, height: 10 }
  );
  assert.deepEqual(
    clampRect({ x: 50, y: 50, width: -20, height: -20 }, 100, 100),
    { x: 30, y: 30, width: 20, height: 20 }
  );
  assert.deepEqual(clampRect({ x: 10, y: 10, width: 0, height: 0 }, 100, 100), {
    x: 10,
    y: 10,
    width: 1,
    height: 1
  });
  assert.deepEqual(
    clampRect({ x: 200, y: 200, width: 5, height: 5 }, 100, 100),
    { x: 99, y: 99, width: 1, height: 1 }
  );
});

test("pageRectToImageRect scales by device pixel ratio", () => {
  assert.deepEqual(
    pageRectToImageRect(
      { x: 10, y: 20, width: 100, height: 50 },
      2,
      2000,
      1000
    ),
    {
      x: 20,
      y: 40,
      width: 200,
      height: 100
    }
  );
  assert.deepEqual(
    pageRectToImageRect(
      { x: 900, y: 450, width: 200, height: 200 },
      1.5,
      1500,
      800
    ),
    {
      x: 1350,
      y: 675,
      width: 150,
      height: 125
    }
  );
});

test("displayToImage maps and clamps pointer positions", () => {
  assert.deepEqual(displayToImage({ x: 50, y: 25 }, 100, 50, 1000, 500), {
    x: 500,
    y: 250
  });
  assert.deepEqual(displayToImage({ x: -5, y: 999 }, 100, 50, 1000, 500), {
    x: 0,
    y: 500
  });
});

test("resizeTarget fit, cover and exact", () => {
  assert.deepEqual(resizeTarget(1000, 500, 500, 500, "fit"), {
    width: 500,
    height: 250,
    scale: 0.5
  });
  assert.deepEqual(resizeTarget(1000, 500, 500, 500, "cover"), {
    width: 1000,
    height: 500,
    scale: 1
  });
  assert.deepEqual(resizeTarget(1000, 500, 300, 300, "exact"), {
    width: 300,
    height: 300,
    scale: 1
  });
  assert.equal(resizeTarget(10, 10, 99999, 99999, "exact").width, MAX_SIDE);
});

test("linkedSize keeps aspect ratio", () => {
  assert.deepEqual(linkedSize(1600, 400, "width", 800), {
    width: 800,
    height: 200
  });
  assert.deepEqual(linkedSize(1600, 400, "height", 100), {
    width: 400,
    height: 100
  });
  assert.deepEqual(linkedSize(3, 1, "width", 0), { width: 1, height: 1 });
});

test("coverSource centre-crops", () => {
  assert.deepEqual(coverSource(1000, 1000, 400, 200), {
    x: 0,
    y: 250,
    width: 1000,
    height: 500
  });
  assert.deepEqual(coverSource(1000, 500, 200, 200), {
    x: 250,
    y: 0,
    width: 500,
    height: 500
  });
});

test("clampRadius", () => {
  assert.equal(clampRadius(500, 100, 40), 20);
  assert.equal(clampRadius(-5, 100, 40), 0);
  assert.equal(clampRadius(8.4, 100, 100), 8);
});

test("opaqueBounds finds the drawn area", () => {
  const w = 6;
  const h = 4;
  const data = new Uint8ClampedArray(w * h * 4);
  const px = (x, y) => (data[(y * w + x) * 4 + 3] = 255);
  px(2, 1);
  px(4, 2);
  assert.deepEqual(opaqueBounds(data, w, h), {
    x: 2,
    y: 1,
    width: 3,
    height: 2
  });
  assert.equal(opaqueBounds(new Uint8ClampedArray(w * h * 4), w, h), null);
});

test("dataUrlToBytes decodes base64 and plain data URLs", () => {
  const { mime, bytes } = dataUrlToBytes("data:image/png;base64,AAEC/w==");
  assert.equal(mime, "image/png");
  assert.deepEqual(Array.from(bytes), [0, 1, 2, 255]);
  assert.deepEqual(
    Array.from(dataUrlToBytes("data:text/plain,hi%20there").bytes),
    Array.from(new TextEncoder().encode("hi there"))
  );
  assert.throws(() => dataUrlToBytes("nope"));
});

test("formatBytes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.00 MB");
});

test("parseColour accepts hex and rgb forms", () => {
  assert.deepEqual(parseColour("#fff"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColour("#0176D3"), { r: 1, g: 118, b: 211, a: 1 });
  assert.deepEqual(parseColour("rgb(1, 118, 211)"), {
    r: 1,
    g: 118,
    b: 211,
    a: 1
  });
  assert.deepEqual(parseColour("rgba(1 118 211 / 50%)"), {
    r: 1,
    g: 118,
    b: 211,
    a: 0.5
  });
  assert.equal(parseColour("rgba(0,0,0,0)").a, 0);
  assert.equal(parseColour("red"), null);
  assert.equal(parseColour(""), null);
  assert.equal(parseColour(null), null);
  assert.equal(toHex({ r: 1, g: 118, b: 211 }), "#0176d3");
});

test("readableTextOn picks the more contrasting colour", () => {
  assert.equal(readableTextOn("#ffffff"), "#000000");
  assert.equal(readableTextOn("#000000"), "#ffffff");
  assert.equal(readableTextOn("#0176d3"), "#ffffff");
  assert.equal(readableTextOn("#ffd54f"), "#000000");
  assert.ok(luminance({ r: 255, g: 255, b: 255 }) > 0.99);
});

test("pickAccent skips unusable candidates and falls back to neutral", () => {
  assert.equal(
    pickAccent([
      "",
      "garbage",
      "rgba(0,0,0,0)",
      "#ffffff",
      "#000000",
      "rgb(1, 118, 211)",
      "#ff0000"
    ]),
    "#0176d3"
  );
  assert.equal(pickAccent([]), NEUTRAL_ACCENT);
  assert.equal(pickAccent(undefined), NEUTRAL_ACCENT);
  assert.equal(pickAccent(["#fafafa"]), NEUTRAL_ACCENT);
});
