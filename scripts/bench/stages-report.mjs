// Parsing and summarising for run-stages.mjs (bench-stages.apex output). No org access here.

/** Stage order of bench-stages.apex, used for tables. */
export const STAGE_ORDER = [
  "loadVersion",
  "compile",
  "plan",
  "query",
  "merge",
  "contentHash",
  "prepareHtml",
  "toPdf",
  "fileInsert",
  "logInsert",
  "previewDraftWarm",
  "previewDraft"
];

/** Default sizes per operation: quote lines (merge, preview, reuse) or Contacts (bulk). */
export const DEFAULT_SIZES = {
  merge: [1, 25, 150, 1000],
  bulk: [20, 200, 1000],
  preview: [1, 25, 150, 1000],
  reuse: [1, 25, 150, 1000]
};

/**
 * An Apex string literal for `value` (backslashes and single quotes escaped, line breaks as \n),
 * to put the plan an OP = 'plan' run printed into the PLAN line.
 * @param {string} value
 */
export function apexString(value) {
  return `'${String(value)
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")}'`;
}

/**
 * The OD_STAGES object from `sf apex run` output, or null. Only USER_DEBUG lines count: the log
 * also echoes the script source, whose comments mention OD_STAGES.
 * @param {string} text stdout and stderr of sf apex run
 */
export function parseStagesLine(text) {
  const match = String(text ?? "").match(
    /\|USER_DEBUG\|[^\n]*?OD_STAGES (\{[^\n]*\})/
  );
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/** A short reason for a run without an OD_STAGES line. */
export function failureOf(text) {
  const t = String(text ?? "");
  if (/LimitException|Too many|limit exceeded/i.test(t))
    return "limit exceeded";
  return t.match(/(?:Error|Exception)[^\n]{0,200}/)?.[0] ?? "no output";
}

/** Median, rounded to a whole number for an even count. */
export function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/**
 * Medians over runs of one operation and size: each stage's cpuMs and wallMs (count from the
 * first run) and every top-level number.
 * @param {object[]} samples parsed OD_STAGES objects
 */
export function summarise(samples) {
  if (!samples.length) return null;
  const names = [];
  for (const s of samples) {
    for (const st of s.stages ?? []) {
      if (!names.includes(st.stage)) names.push(st.stage);
    }
  }
  const stages = {};
  for (const name of names) {
    const runs = samples
      .map((s) => (s.stages ?? []).find((st) => st.stage === name))
      .filter(Boolean);
    stages[name] = {
      cpuMs: median(runs.map((r) => r.cpuMs)),
      wallMs: median(runs.map((r) => r.wallMs)),
      count: runs[0].count
    };
  }
  const out = { stages };
  for (const [key, value] of Object.entries(samples[0])) {
    if (typeof value === "number" && key !== "size") {
      out[key] = median(samples.map((s) => s[key]).filter(Number.isFinite));
    }
  }
  return out;
}

/**
 * A Markdown table of median CPU / wall ms per stage, one row per operation and size.
 * @param {{op: string, size: number, runs: number, failure: string|null, median: object|null}[]} results
 */
export function toMarkdown(results) {
  const used = STAGE_ORDER.filter((name) =>
    results.some((r) => r.median?.stages?.[name])
  );
  const head = ["Operation", "Size", "Runs", ...used, "Total"];
  const rows = results.map((r) => {
    const cells = [r.op, String(r.size), String(r.runs)];
    for (const name of used) {
      const st = r.median?.stages?.[name];
      cells.push(
        st
          ? `${st.cpuMs} / ${st.wallMs}${st.count > 1 ? ` (${st.count})` : ""}`
          : ""
      );
    }
    cells.push(
      r.median
        ? `${r.median.totalCpuMs} / ${r.median.totalWallMs}`
        : (r.failure ?? "")
    );
    return cells;
  });
  const line = (cells) => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join(
    "\n"
  );
}
