// Reads which Apex methods a Lightning (Aura) request calls, for bench-browser.mjs --profile.
// Only class and method names are returned: the request body also holds the record data and the
// aura.token (a CSRF token), which must never be printed.

/**
 * Apex methods called by one /aura POST body ("message=<json>&aura.context=…").
 * @param {string|Buffer|null} body
 * @returns {string[]} "Class.method" per Apex action, in order; [] when the body has none
 */
export function apexActionsOf(body) {
  if (!body) return [];
  let message;
  try {
    message = new URLSearchParams(String(body)).get("message");
  } catch {
    return [];
  }
  if (!message) return [];
  let parsed;
  try {
    parsed = JSON.parse(message);
  } catch {
    return [];
  }
  return (Array.isArray(parsed && parsed.actions) ? parsed.actions : [])
    .map((a) => a && a.params)
    .filter((p) => p && p.classname && p.method)
    .map((p) => `${safeName(p.classname)}.${safeName(p.method)}`);
}

// Apex names are identifiers (with an optional namespace prefix); anything else is dropped.
function safeName(name) {
  return /^[A-Za-z][A-Za-z0-9_]*$/.test(String(name)) ? String(name) : "?";
}

/**
 * Times one finished request from Playwright's request.timing() (milliseconds relative to its
 * startTime; -1 when unknown).
 * @returns {{waitMs: number|null, downloadMs: number|null, totalMs: number|null}}
 *   waitMs: request sent to first response byte (upload, server work, network)
 */
export function requestTiming(timing) {
  const t = timing || {};
  const known = (x) => Number.isFinite(x) && x >= 0;
  return {
    waitMs:
      known(t.requestStart) && known(t.responseStart)
        ? Math.round(t.responseStart - t.requestStart)
        : null,
    downloadMs:
      known(t.responseStart) && known(t.responseEnd)
        ? Math.round(t.responseEnd - t.responseStart)
        : null,
    totalMs: known(t.responseEnd) ? Math.round(t.responseEnd) : null
  };
}
