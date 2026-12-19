// Pure helpers for bench-browser.mjs, no I/O, so they can be unit tested:
// node --test "scripts/bench/test/*.test.mjs"

/**
 * The odGenerateDocument steps that run between the click on Generate and the rendered file in
 * the user's hands (docs/contracts.md, "Timing markup (benchmark contract)"): waiting for the
 * engine, the render, and preparing the file (local copy, base64) until it is on screen.
 */
export const CLICK_TO_READY_STEPS = ["engine", "render", "offer"];

/**
 * Splits one run's clickToReadyMs (the script's clock) at two moments the page records on the
 * same system clock (epoch ms): the click event, and the root's data-od-state turning "saving" or
 * "done". clickMs is Playwright's time to click (waiting until the button is stable and can take
 * the click, then dispatching it); noticeMs is Playwright's time to see the change; pageMs is
 * what is left, on the page's own clock: the click event to the file in hand, with no Playwright
 * time in it. Never below 0; null when the page did not record the moment.
 */
export function harnessTimes(startedMs, clickToReadyMs, { clickAt, readyAt }) {
  const gap = (from, to) =>
    Number.isFinite(from) && Number.isFinite(to)
      ? Math.max(0, Math.round(to - from))
      : null;
  return {
    clickMs: gap(startedMs, clickAt),
    noticeMs: gap(readyAt, startedMs + clickToReadyMs),
    pageMs: gap(clickAt, readyAt)
  };
}

/**
 * How much of one run's clickToReadyMs is explained by named parts: Playwright's clickMs and
 * noticeMs plus the component's engine, render and offer steps. What is left is time between the
 * component's steps.
 * @param {Record<string, {ms: number|null}>} steps the run's steps, keyed by data-step
 * @param {number} clickToReadyMs measured in the script, click call to file in hand
 * @param {{clickMs: number|null, noticeMs: number|null}} harness from harnessTimes
 * @param {boolean} [renderedAhead] the run used the file rendered before the click
 *   (data-rendered-ahead="true"): its render step ran before the click, so it is left out
 * @returns {{attributedMs: number|null, attributedShare: number|null}} the sum of the parts, and
 *   that sum as a share of clickToReadyMs (3 decimals); null when a part is missing
 */
export function attributeClickToReady(
  steps,
  clickToReadyMs,
  harness,
  renderedAhead = false
) {
  const values = [
    harness?.clickMs,
    harness?.noticeMs,
    ...CLICK_TO_READY_STEPS.filter(
      (key) => !(renderedAhead && key === "render")
    ).map((key) => steps?.[key]?.ms)
  ];
  if (!values.every((v) => Number.isFinite(v))) {
    return { attributedMs: null, attributedShare: null };
  }
  const attributedMs = values.reduce((sum, v) => sum + v, 0);
  const attributedShare =
    Number.isFinite(clickToReadyMs) && clickToReadyMs > 0
      ? Math.round((attributedMs / clickToReadyMs) * 1000) / 1000
      : null;
  return { attributedMs, attributedShare };
}
