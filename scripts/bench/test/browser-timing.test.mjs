import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLICK_TO_READY_STEPS,
  attributeClickToReady,
  harnessTimes
} from "../browser-timing.mjs";

test("the click-to-ready steps are engine, render and offer", () => {
  assert.deepEqual(CLICK_TO_READY_STEPS, ["engine", "render", "offer"]);
});

test("harnessTimes splits the wall time at the page's click and ready moments", () => {
  // Script clicks at 1000 and sees the file at 1130; the page clicked at 1030.4, ready at 1102.
  assert.deepEqual(
    harnessTimes(1000, 130, { clickAt: 1030.4, readyAt: 1102 }),
    { clickMs: 30, noticeMs: 28, pageMs: 72 }
  );
  // Clocks a little apart never give negative times.
  assert.deepEqual(harnessTimes(1000, 50, { clickAt: 999.2, readyAt: 1051 }), {
    clickMs: 0,
    noticeMs: 0,
    pageMs: 52
  });
  assert.deepEqual(harnessTimes(1000, 50, { clickAt: null }), {
    clickMs: null,
    noticeMs: null,
    pageMs: null
  });
});

test("a render done before the click is not counted between the click and the file", () => {
  const steps = { engine: { ms: 12 }, render: { ms: 200 }, offer: { ms: 9 } };
  const harness = { clickMs: 20, noticeMs: 22 };
  assert.deepEqual(attributeClickToReady(steps, 64, harness, true), {
    attributedMs: 63,
    attributedShare: 0.984
  });
  assert.equal(attributeClickToReady(steps, 264, harness).attributedMs, 263);
});

test("sums the harness and the named steps and gives their share of clickToReadyMs", () => {
  const steps = {
    merge: { ms: 70 },
    engine: { ms: 12 },
    render: { ms: 9 },
    offer: { ms: 9 },
    save: { ms: 640 }
  };
  assert.deepEqual(
    attributeClickToReady(steps, 84, { clickMs: 31, noticeMs: 22 }),
    { attributedMs: 83, attributedShare: 0.988 }
  );
});

test("returns nulls when a part is missing or the wall time is unusable", () => {
  const harness = { clickMs: 1, noticeMs: 1 };
  const steps = { engine: { ms: 0 }, render: { ms: 5 }, offer: { ms: 0 } };
  assert.deepEqual(
    attributeClickToReady(
      { engine: { ms: 1 }, render: { ms: 2 } },
      10,
      harness
    ),
    { attributedMs: null, attributedShare: null }
  );
  assert.deepEqual(attributeClickToReady(undefined, 10, harness), {
    attributedMs: null,
    attributedShare: null
  });
  assert.deepEqual(
    attributeClickToReady(steps, 10, { clickMs: null, noticeMs: 1 }),
    { attributedMs: null, attributedShare: null }
  );
  assert.deepEqual(attributeClickToReady(steps, 0, harness), {
    attributedMs: 7,
    attributedShare: null
  });
});
