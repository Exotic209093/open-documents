/**
 * Template Studio test mode helpers (docs/contracts.md, Template Studio test mode): reading record
 * Ids and URLs, keeping the chosen records in browser storage, and summing up test results.
 * No DOM and no Apex, so Jest tests them directly.
 */

/** Most records in one test set. */
export const MAX_TEST_RECORDS = 20;
/** Share of a limit at which a test warns (as ODStudioTestRun.NEAR). */
export const NEAR = 0.8;
/** PDFs up to this size are saved directly; larger ones go through the upload page. */
export const DIRECT_UPLOAD_BYTES = 3 * 1024 * 1024;

const ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const LIGHTNING_URL =
  /\/lightning\/r\/(?:[A-Za-z0-9_]+\/)?([a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?)(?:[/?#]|$)/;
const PARAM_URL =
  /[?&](?:id|recordId|c__recordId)=([a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?)(?:[&#]|$)/;
const CLASSIC_URL =
  /^https?:\/\/[^/\s]+\/([a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?)(?:[/?#]|$)/;

/**
 * The record Id in a pasted Id or record URL (Lightning, classic or with an id parameter), or
 * null when the text is neither. Apex decides whether it is a record of the template's object.
 * @param {string} text
 * @returns {string|null}
 */
export function recordIdFrom(text) {
  const t = String(text || "").trim();
  if (ID.test(t) && /\d/.test(t)) {
    return t;
  }
  if (!/^https?:\/\//i.test(t) && !t.startsWith("/")) {
    return null;
  }
  for (const pattern of [LIGHTNING_URL, PARAM_URL, CLASSIC_URL]) {
    const match = pattern.exec(t);
    if (match) {
      return match[1];
    }
  }
  return null;
}

/**
 * The Ids in pasted text that holds several Ids or URLs (separated by spaces, commas, semicolons
 * or lines), in order without repeats; [] when the text is a name to search for.
 * @param {string} text
 * @returns {string[]}
 */
export function recordIdsFrom(text) {
  const parts = String(text || "")
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (!parts.length) {
    return [];
  }
  const ids = parts.map(recordIdFrom);
  if (ids.some((id) => !id)) {
    return [];
  }
  return [...new Set(ids)];
}

/** The storage key of one user's test records for one template. */
export function testSetKey(userId, templateId) {
  return `od.studioTests.${userId}.${templateId}`;
}

function storages() {
  try {
    return { local: window.localStorage, session: window.sessionStorage };
  } catch {
    return {};
  }
}

/**
 * The saved test records for a key: `{ records: [{ id, name }], remember }`. Remembered sets are in
 * localStorage, the others in sessionStorage (this tab only). Empty when storage is unavailable.
 */
export function loadTestSet(key) {
  const { local, session } = storages();
  for (const [store, remember] of [
    [local, true],
    [session, false]
  ]) {
    try {
      const raw = store && store.getItem(key);
      const data = raw ? JSON.parse(raw) : null;
      if (data && Array.isArray(data.records)) {
        const records = data.records
          .filter((r) => r && typeof r.id === "string")
          .slice(0, MAX_TEST_RECORDS)
          .map((r) => ({ id: r.id, name: String(r.name || r.id) }));
        return { records, remember };
      }
    } catch {
      // Unreadable or blocked: try the other store.
    }
  }
  return { records: [], remember: false };
}

/**
 * Saves the test records, in localStorage when `remember`, else in sessionStorage, and clears the
 * other store. Returns false when storage is unavailable, so the set lasts only for the page.
 */
export function saveTestSet(key, records, remember) {
  const { local, session } = storages();
  try {
    const data = JSON.stringify({
      records: records.map((r) => ({ id: r.id, name: r.name }))
    });
    const [keep, drop] = remember ? [local, session] : [session, local];
    keep.setItem(key, data);
    drop.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** A block's heading: "If Description", "Each OpportunityLineItems", "Else if (eq A 1)". */
export function branchTitle(branch) {
  const label = String((branch && branch.label) || "").trim();
  const rest = label.replace(/^#?(?:else\s+if|if|unless|each)\s+/i, "");
  const prefix = {
    if: "If",
    elseif: "Else if",
    unless: "Unless",
    each: "Each"
  }[branch && branch.kind];
  return prefix ? `${prefix} ${rest}` : label;
}

function plural(n, word, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

/**
 * Branch coverage across finished runs. `runs` are `{ id, name, result }` where `result` is the
 * testDraft result. Only runs whose branches were measured count. Returns
 * `{ blocks, paths, covered, measured }`: per block its title, line, column, the records that took
 * each path (`shown`, `other`, with row counts for lists), the records that never reached it, and
 * `gap`, the sentence for a path no record took (empty when both were taken).
 */
export function coverageOf(runs) {
  const measured = (runs || []).filter(
    (r) => r.result && Array.isArray(r.result.hits) && r.result.output
  );
  const latest = measured.length
    ? measured[measured.length - 1]
    : (runs || []).find((r) => r.result && r.result.branches);
  const source = latest ? latest.result.branches : null;
  const branches = Array.isArray(source) ? source : [];
  let covered = 0;
  const blocks = branches.map((b) => {
    const shown = [];
    const other = [];
    const unreached = [];
    for (const run of measured) {
      const hit = run.result.hits.find((h) => h.id === b.id);
      if (!hit || (!hit.shown && !hit.other)) {
        unreached.push({ id: run.id, name: run.name });
        continue;
      }
      if (hit.shown) {
        shown.push({ id: run.id, name: run.name, count: hit.shown });
      }
      if (hit.other) {
        other.push({ id: run.id, name: run.name, count: hit.other });
      }
    }
    const list = b.kind === "each";
    covered += (shown.length ? 1 : 0) + (other.length ? 1 : 0);
    let gap = "";
    if (measured.length && !shown.length && !other.length) {
      gap = "No test record reaches this block.";
    } else if (measured.length && !shown.length) {
      gap = list
        ? "No test record has rows in this list."
        : "No test record shows this block.";
    } else if (measured.length && !other.length) {
      gap = list
        ? "The empty list hasn’t been tested."
        : b.kind === "unless"
          ? "No test record hides this block."
          : "No test record takes the else path.";
    }
    return {
      id: b.id,
      kind: b.kind,
      list,
      title: branchTitle(b),
      line: b.line,
      column: b.column,
      shownLabel: list ? "1+ rows" : "Shown",
      otherLabel: list ? "No rows" : "Not shown",
      shown: shown.map((r) => ({
        ...r,
        label: list ? `${r.name} (${plural(r.count, "row")})` : r.name
      })),
      other,
      unreached,
      gap
    };
  });
  return {
    blocks,
    paths: branches.length * 2,
    covered,
    measured: measured.length
  };
}

/** Names of limits the health came close to, for warnings. */
const LIMIT_NAMES = {
  queries: "SOQL queries",
  rows: "query rows",
  heap: "heap",
  cpu: "CPU time"
};

/**
 * A finished run's state and the reasons for it: "failed" (merge or render failed), "warn"
 * (merge or render warnings, a limit nearly reached, too large for a click) or "ok".
 * @param {{ result?: object, renderError?: string, pdf?: object, renderWarnings?: string[] }} run
 */
export function stateOf(run) {
  const result = (run && run.result) || {};
  if (run && run.error) {
    return { state: "failed", reasons: [run.error] };
  }
  if (result.error) {
    return { state: "failed", reasons: [`Merge failed: ${result.error}`] };
  }
  if (run && run.renderError) {
    return { state: "failed", reasons: [`Render failed: ${run.renderError}`] };
  }
  const reasons = [];
  const warnings = [
    ...((result.output && result.output.warnings) || []),
    ...((run && run.renderWarnings) || [])
  ];
  if (warnings.length) {
    reasons.push(plural(warnings.length, "warning"));
  }
  const health = result.health || {};
  const near = (health.near || []).map((n) => LIMIT_NAMES[n] || n);
  if (run && run.pdf && run.pdf.bytes >= NEAR * DIRECT_UPLOAD_BYTES) {
    near.push("upload size");
  }
  if (near.length) {
    reasons.push(`Near limit: ${near.join(", ")}`);
  }
  if (health.verdict === "TOO_LARGE") {
    reasons.push("Too large to generate, even in the background");
  } else if (health.verdict === "ASYNC") {
    reasons.push("A click would generate it in the background");
  }
  return { state: reasons.length ? "warn" : "ok", reasons };
}

/**
 * Totals of finished runs: counts per state, and render plus merge time, pages and file size.
 */
export function summarize(runs) {
  const done = (runs || []).filter((r) => r.done);
  const count = (state) => done.filter((r) => r.state === state).length;
  let ms = 0;
  let pages = 0;
  let bytes = 0;
  for (const r of done) {
    const health = (r.result && r.result.health) || {};
    ms += (health.mergeMs || 0) + (health.queryMs || 0);
    if (r.pdf) {
      ms += r.pdf.ms || 0;
      pages += r.pdf.pageCount || 0;
      bytes += r.pdf.bytes || 0;
    }
  }
  return {
    total: done.length,
    ok: count("ok"),
    warn: count("warn"),
    failed: count("failed"),
    ms: Math.round(ms),
    pages,
    bytes
  };
}

function bar(key, label, used, limit, unit, nearAt) {
  const value = Number(used) || 0;
  const max = Number(limit) || 0;
  const near = max > 0 && value >= nearAt;
  const pct = max > 0 ? Math.min(100, (100 * value) / max) : 0;
  return {
    key,
    label,
    text: `${format(value, unit)} / ${format(max, unit)}`,
    near,
    className: near ? "od-limit od-limit_near" : "od-limit",
    style: `width: ${pct.toFixed(1)}%`,
    pct: Math.round(pct)
  };
}

function format(value, unit) {
  if (unit === "MB") {
    return `${(value / 1048576).toFixed(value >= 10485760 ? 0 : 2)} MB`;
  }
  if (unit === "ms") {
    return `${Math.round(value).toLocaleString("en-US")} ms`;
  }
  return Math.round(value).toLocaleString("en-US");
}

/**
 * Limit bars for one run: SOQL queries, query rows, heap and CPU time (measured in Apex, against
 * the synchronous limits), and the PDF's size against the direct upload size. A bar is `near` at
 * the share ODStudioTestRun warns at.
 */
export function limitRows(result, pdf) {
  const h = (result && result.health) || {};
  const near = new Set(h.near || []);
  const rows = [];
  if (h.queryLimit) {
    rows.push(
      bar(
        "queries",
        "SOQL queries",
        h.queries,
        h.queryLimit,
        "",
        near.has("queries") ? 0 : Infinity
      ),
      bar(
        "rows",
        "Query rows",
        h.rows,
        h.rowLimit,
        "",
        near.has("rows") ? 0 : Infinity
      ),
      bar(
        "heap",
        "Heap",
        h.heapBytes,
        h.heapLimit,
        "MB",
        near.has("heap") ? 0 : Infinity
      ),
      bar(
        "cpu",
        "CPU time",
        h.cpuMs,
        h.cpuLimit,
        "ms",
        near.has("cpu") ? 0 : Infinity
      )
    );
  }
  if (pdf && pdf.bytes) {
    rows.push(
      bar(
        "upload",
        "Direct upload",
        pdf.bytes,
        DIRECT_UPLOAD_BYTES,
        "MB",
        NEAR * DIRECT_UPLOAD_BYTES
      )
    );
  }
  return rows;
}

/** "1.2 MB", "171 KB" or "640 B". */
export function fileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1048576) {
    return `${(n / 1048576).toFixed(2)} MB`;
  }
  if (n >= 1024) {
    return `${Math.round(n / 1024)} KB`;
  }
  return `${n} B`;
}

/**
 * What the publish review says about the last test run, or null with no run: `failed` true when
 * any record failed, `stale` when the draft changed since.
 */
export function testRunNote(run, content) {
  if (!run || !run.total) {
    return null;
  }
  const stale =
    !!content && (run.bodyHtml !== content.bodyHtml || run.css !== content.css);
  const parts = [];
  if (run.failed) {
    parts.push(`${run.failed} of ${plural(run.total, "test record")} failed`);
  } else if (run.warn) {
    parts.push(
      `${run.warn} of ${plural(run.total, "test record")} had warnings`
    );
  } else {
    parts.push(
      run.total === 1
        ? "The test record passed"
        : `All ${run.total} test records passed`
    );
  }
  let text = `${parts.join("")} in the last test run`;
  text += stale ? ", before your latest changes." : ".";
  return { failed: run.failed > 0, warn: run.warn > 0, stale, text };
}
