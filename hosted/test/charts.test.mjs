import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHART_SCALE, chartDrawer } from "../src/charts.mjs";
import { drawCharts, extractChrome, hasCharts } from "../src/html.mjs";
import { createRenderer } from "../src/renderer.mjs";
import { bar, line, pie } from "./chart-fixtures.mjs";

const page = (...charts) =>
  `<!doctype html><html><body><h1>Sales</h1>${charts.join("")}</body></html>`;
const font = readFileSync(new URL("../engine/DejaVuSans.ttf", import.meta.url));
const png = (bytes) => Buffer.from(bytes).subarray(1, 4).toString() === "PNG";
// PNG width and height from the IHDR chunk.
const pngSize = (bytes) => {
  const view = Buffer.from(bytes);
  return [view.readUInt32BE(16), view.readUInt32BE(20)];
};

test("replaces each chart with a same-size PNG image, alt text from its aria-label", () => {
  const sources = [];
  const result = drawCharts(page(bar, line, pie), (svg, width) => {
    sources.push([svg, width]);
    return Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
  });
  assert.equal(result.drawn, 3);
  assert.deepEqual(result.warnings, []);
  assert.equal(hasCharts(result.html), false);
  assert.equal(sources.length, 3);
  for (const [svg, width] of sources) {
    assert.equal(width, 480);
    // Standalone XML for the rasteriser: namespaced, and no HTML-only entity for the
    // no-break space in "1 200".
    assert.match(
      svg,
      /^<svg class="od-chart-svg" xmlns="http:\/\/www\.w3\.org\/2000\/svg"/
    );
    assert.ok(!svg.includes("&nbsp;"), svg);
    assert.ok(svg.includes("&#160;") || svg.includes(" "), svg);
    assert.ok(svg.includes("East &amp; West"), svg);
  }
  const images = [...result.html.matchAll(/<img [^>]*>/g)].map(([tag]) => tag);
  assert.equal(images.length, 3);
  assert.match(images[0], /class="od-chart-img"/);
  assert.match(images[0], /src="data:image\/png;base64,iVBORw=="/);
  assert.match(
    images[0],
    /alt="Bar chart: North 1&nbsp;200; South 850,5; East &amp; West 430"/
  );
  assert.match(images[0], /style="width:480px;height:240px"/);
  assert.match(images[2], /alt="Pie chart: /);
  // The fallback table stays, hidden, as in the browser.
  assert.equal(
    [
      ...result.html.matchAll(
        /<table class="od-chart-table" style="display:none">/g
      )
    ].length,
    3
  );
  // extractChrome then treats the drawn charts as ordinary data URI images.
  assert.equal(extractChrome(result.html).images.size, 1);
});

test("shows the table for a chart that can't be drawn, with a warning", () => {
  let calls = 0;
  const result = drawCharts(page(bar, line), () => {
    if (++calls === 2) throw new Error("bad SVG");
    return Uint8Array.of(1);
  });
  assert.equal(result.drawn, 1);
  assert.deepEqual(result.warnings, [
    "A chart could not be drawn, so it is shown as a table."
  ]);
  assert.equal(hasCharts(result.html), false);
  assert.equal([...result.html.matchAll(/<img /g)].length, 1);
  assert.equal(
    [...result.html.matchAll(/<table class="od-chart-table">/g)].length,
    1
  );

  const none = drawCharts(page(bar, line), () => {
    throw new Error("bad SVG");
  });
  assert.deepEqual(none.warnings, [
    "2 charts could not be drawn, so they are shown as tables."
  ]);
  const plain = page("<p>No charts</p>");
  assert.equal(drawCharts(plain, () => assert.fail("no chart")).html, plain);
});

test("draws bar, line and pie charts to PNG at twice their size", async () => {
  const draw = await chartDrawer("DejaVu Sans");
  for (const chart of [bar, line, pie]) {
    let bytes;
    drawCharts(page(chart), (svg, width) => {
      bytes = draw(svg, width, [font]);
      return bytes;
    });
    assert.ok(png(bytes));
    assert.deepEqual(pngSize(bytes), [480 * CHART_SCALE, 240 * CHART_SCALE]);
    // A drawn chart, not an empty canvas: well over the size of a blank 960 × 480 PNG.
    assert.ok(bytes.length > 4000, `${bytes.length} bytes`);
  }
});

test("renders a document with a bar, line and pie chart as images", async () => {
  const render = createRenderer(false);
  const html = page(bar, line, pie);
  const drawn = await render({ html, format: "pdf" });
  assert.deepEqual(drawn.warnings, []);
  assert.ok(drawn.pageCount >= 1);
  const pdf = Buffer.from(drawn.bytes).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-"));
  // Three charts, each an image (the engine adds an alpha mask image for each, too).
  assert.ok(pdf.match(/\/Subtype\s*\/Image/g)?.length >= 3);

  const docx = await render({ html, format: "docx" });
  assert.deepEqual(docx.warnings, []);
  assert.ok(docx.bytes.length > 0);
});
