import { readFileSync } from "node:fs";
import { initWasm, Resvg } from "@resvg/resvg-wasm";

/** Pixels per CSS pixel of a chart drawn to an image, as CHART_SCALE in odDocify. */
export const CHART_SCALE = 2;

let ready;

// resvg allows one initWasm per module instance, and each worker thread has its own.
function init() {
  ready ??= initWasm(
    readFileSync(
      new URL(import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm"))
    )
  );
  return ready;
}

/**
 * Returns draw(svg, width, fonts) → PNG bytes, width × CHART_SCALE pixels wide. Charts ask for
 * Helvetica, Arial or sans-serif, which is `family`, the first of `fonts` (TrueType buffers);
 * the others are fallbacks for characters it lacks.
 */
export async function chartDrawer(family) {
  await init();
  return function draw(svg, width, fonts) {
    const resvg = new Resvg(svg, {
      fitTo: { mode: "width", value: Math.round(width * CHART_SCALE) },
      font: {
        fontBuffers: fonts,
        defaultFontFamily: family,
        sansSerifFamily: family
      }
    });
    try {
      const image = resvg.render();
      try {
        return image.asPng();
      } finally {
        image.free();
      }
    } finally {
      resvg.free();
    }
  };
}
