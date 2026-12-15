import { test } from "node:test";
import assert from "node:assert/strict";
import {
  median,
  parseShownMs,
  percentile,
  sampleFromMarks,
  summarise
} from "../studio-timing.mjs";

test("median and nearest-rank p95 skip missing values", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 3);
  assert.equal(median([null, undefined, NaN]), null);
  assert.equal(percentile([5, 1, 4, 2, 3, 6, 7], 95), 7);
  assert.equal(percentile([10, 20], 50), 10);
  assert.equal(percentile([], 95), null);
});

test("summarise reports n, min, median, p95 and max", () => {
  assert.deepEqual(summarise([400, 100, null, 300, 200]), {
    n: 4,
    min: 100,
    median: 250,
    p95: 400,
    max: 400
  });
  assert.deepEqual(summarise([]), {
    n: 0,
    min: null,
    median: null,
    p95: null,
    max: null
  });
});

test("shown times are read in milliseconds and seconds", () => {
  assert.equal(parseShownMs("85 ms"), 85);
  assert.equal(parseShownMs("1.2 s"), 1200);
  assert.equal(parseShownMs("  3 s "), 3000);
  assert.equal(parseShownMs(""), null);
  assert.equal(parseShownMs(null), null);
  assert.equal(parseShownMs("soon"), null);
});

test("status marks split into wait, round trip and draw", () => {
  assert.deepEqual(
    sampleFromMarks({
      t0: 100,
      merging: 719.4,
      rendering: 1027,
      ready: 1112.6
    }),
    {
      keystrokeToReadyMs: 1013,
      waitBeforeCallMs: 619,
      serverRoundTripMs: 308,
      drawMs: 86,
      apexCalled: true
    }
  );
});

test("a redraw without Apex has no round trip", () => {
  assert.deepEqual(
    sampleFromMarks({ t0: 100, merging: null, rendering: 720, ready: 900 }),
    {
      keystrokeToReadyMs: 800,
      waitBeforeCallMs: 620,
      serverRoundTripMs: 0,
      drawMs: 180,
      apexCalled: false
    }
  );
});

test("incomplete or disordered marks are rejected", () => {
  assert.throws(
    () => sampleFromMarks({ t0: 0, merging: 600, rendering: null, ready: 900 }),
    /incomplete/
  );
  assert.throws(
    () => sampleFromMarks({ t0: 0, merging: 600, rendering: 500, ready: 900 }),
    /out of order/
  );
  assert.throws(() => sampleFromMarks(undefined), /incomplete/);
});
