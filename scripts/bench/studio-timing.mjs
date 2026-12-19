// Pure helpers for bench-studio.mjs, no I/O, so they can be unit tested:
// node --test "scripts/bench/test/*.test.mjs"

/** Median of the finite values, rounded; null when there are none. */
export function median(xs) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** Nearest-rank percentile of the finite values; null when there are none. */
export function percentile(xs, p) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[
    Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))
  ];
}

/** n, min, median, p95 and max of the finite values. */
export function summarise(xs) {
  const s = xs.filter((x) => Number.isFinite(x));
  return {
    n: s.length,
    min: s.length ? Math.min(...s) : null,
    median: median(s),
    p95: percentile(s, 95),
    max: s.length ? Math.max(...s) : null
  };
}

/**
 * Reads a time the Studio shows (odUtils formatMs: "85 ms" or "1.2 s") as milliseconds.
 * Returns null for anything else.
 */
export function parseShownMs(text) {
  const m = /(\d+(?:\.\d+)?)\s*(ms|s)\b/.exec(String(text ?? ""));
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] === "s" ? 1000 : 1));
}

/**
 * Turns the status marks recorded in the page (performance.now() when the key was typed and when
 * .od-preview-panel first showed data-status "merging", then "rendering", then "ready") into one
 * sample. `merging` is null when the preview was redrawn from the last merge without calling Apex
 * (a CSS or page setting edit): the wait then ends at "rendering", the round trip is 0 and
 * `apexCalled` is false. Throws when a mark is missing or out of order.
 */
export function sampleFromMarks(marks) {
  const { t0, rendering, ready } = marks ?? {};
  const apexCalled = marks?.merging !== null && marks?.merging !== undefined;
  const merging = apexCalled ? marks.merging : rendering;
  const ordered = [t0, merging, rendering, ready];
  if (!ordered.every(Number.isFinite)) {
    throw new Error("preview status marks incomplete");
  }
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i] < ordered[i - 1])
      throw new Error("preview status marks out of order");
  }
  return {
    keystrokeToReadyMs: Math.round(ready - t0),
    waitBeforeCallMs: Math.round(merging - t0),
    serverRoundTripMs: Math.round(rendering - merging),
    drawMs: Math.round(ready - rendering),
    apexCalled
  };
}
