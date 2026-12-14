// Host classification for scripts/bench/bench-network.mjs (docs/benchmarks.md, metric 7).
// Pure functions, no I/O, so they can be unit tested: node --test "scripts/bench/test/*.test.mjs"
//
// Every request host is put in one of three classes:
//   org         a host of the org itself: its My Domain label appears in the host
//               (<org>.my.salesforce.com, <org>.lightning.force.com, <org>--c.vf.force.com, ...)
//   salesforce  shared Salesforce infrastructure that is not the org (static.lightning.force.com,
//               *.sfdcstatic.com, ...). Salesforce-owned, but reported separately
//   other       anything else. Metric 7 passes only if nothing is sent here
//
// Hosts are reported as patterns so a result never names the org: the My Domain label becomes
// "<org>" and a numbered instance label (cs42, na123, um5) becomes "<instance>".

// Registrable domains owned by Salesforce. Source: Salesforce Help, "Allow the Required Domains".
export const SALESFORCE_DOMAINS = Object.freeze([
  "salesforce.com",
  "force.com",
  "salesforce-sites.com",
  "salesforce-setup.com",
  "salesforce-experience.com",
  "salesforce-communities.com",
  "sfdcstatic.com",
  "visualforce.com",
  "documentforce.com",
  "salesforceliveagent.com",
  "lightning.com",
  "cloudforce.com",
  "database.com",
  "site.com"
]);

const endsWithDomain = (host, domain) =>
  host === domain || host.endsWith(`.${domain}`);

export function isSalesforceHost(host) {
  const h = String(host).toLowerCase();
  return SALESFORCE_DOMAINS.some((d) => endsWithDomain(h, d));
}

/**
 * The My Domain label of the org, from the host of its Lightning page, e.g.
 * "acme-dev-ed" from "acme-dev-ed.develop.lightning.force.com". Returns null for anything that is
 * not a Salesforce host, because the label is what identifies the org's own hosts.
 */
export function orgLabelOf(lightningHost) {
  const h = String(lightningHost ?? "").toLowerCase();
  if (!isSalesforceHost(h)) return null;
  const first = h.split(".")[0];
  // Visualforce and content hosts append "--c", "--<ns>"; the label is the part before.
  const label = first.split("--")[0];
  return label && label !== "static" && label !== "login" && label !== "test"
    ? label
    : null;
}

/** "org" | "salesforce" | "other" for a hostname. */
export function classifyHost(host, orgLabel) {
  const h = String(host).toLowerCase();
  if (!isSalesforceHost(h)) return "other";
  if (orgLabel) {
    const first = h.split(".")[0];
    if (first === orgLabel || first.startsWith(`${orgLabel}--`)) return "org";
  }
  return "salesforce";
}

/**
 * Hostname as a pattern that does not identify the org. Non-Salesforce hosts are kept as they are,
 * because they are the finding (they name a third party, not the org).
 */
export function hostPattern(host, orgLabel) {
  const h = String(host).toLowerCase();
  if (!isSalesforceHost(h)) return h;
  const labels = h.split(".");
  if (orgLabel && labels[0] === orgLabel) {
    labels[0] = "<org>";
  } else if (orgLabel && labels[0].startsWith(`${orgLabel}--`)) {
    labels[0] = `<org>${labels[0].slice(orgLabel.length)}`;
  } else if (/^[a-z]{2,4}\d+[a-z]?$/.test(labels[0])) {
    labels[0] = "<instance>";
  }
  return labels.join(".");
}

/**
 * True when the text contains any of the markers, raw or URL-encoded. Used to look for record data
 * (record Id, Name, line item names) in the URL and body of every request that leaves the org's
 * own hosts. Markers shorter than 4 characters are ignored, since they would match by chance.
 */
export function containsMarker(text, markers) {
  if (!text) return false;
  const hay = String(text);
  let decoded = hay;
  try {
    decoded = decodeURIComponent(hay.replace(/\+/g, " "));
  } catch {
    // keep the raw text when it is not valid percent-encoding
  }
  return markers.some(
    (m) =>
      typeof m === "string" &&
      m.length >= 4 &&
      (hay.includes(m) || decoded.includes(m))
  );
}

/**
 * Callouts the transaction made, read from an Apex debug log: the sum of every
 * "Number of callouts: N out of M" line in the CUMULATIVE_LIMIT_USAGE block (one per namespace).
 * The block is written at APEX_PROFILING level INFO, which `sf apex run` uses. Returns null when the
 * log has no such line, so a missing block never reads as "0 callouts".
 */
export function calloutsFromLog(log) {
  const counts = [
    ...String(log ?? "").matchAll(/Number of callouts: (\d+) out of \d+/g)
  ].map((m) => Number(m[1]));
  return counts.length ? counts.reduce((a, b) => a + b, 0) : null;
}

/**
 * Aggregates captured requests ({ host, cls, phase, sentBytes, receivedBytes, recordData })
 * into per-host rows and a verdict. Pass: no bytes to an "other" host and no record data outside
 * the org's own hosts.
 */
export function summariseCapture(requests, orgLabel) {
  const rows = new Map();
  for (const r of requests) {
    const pattern = hostPattern(r.host, orgLabel);
    const key = `${r.phase}|${pattern}`;
    const row = rows.get(key) ?? {
      phase: r.phase,
      host: pattern,
      class: r.cls,
      requests: 0,
      sentBytes: 0,
      receivedBytes: 0,
      recordDataRequests: 0
    };
    row.requests += 1;
    row.sentBytes += r.sentBytes || 0;
    row.receivedBytes += r.receivedBytes || 0;
    if (r.recordData) row.recordDataRequests += 1;
    rows.set(key, row);
  }
  const hosts = [...rows.values()].sort(
    (a, b) =>
      a.phase.localeCompare(b.phase) ||
      a.class.localeCompare(b.class) ||
      a.host.localeCompare(b.host)
  );
  const sum = (filter, field) =>
    hosts.filter(filter).reduce((n, row) => n + row[field], 0);
  const totals = {};
  for (const phase of [...new Set(hosts.map((h) => h.phase))]) {
    totals[phase] = {};
    for (const cls of ["org", "salesforce", "other"]) {
      const inClass = (h) => h.phase === phase && h.class === cls;
      totals[phase][cls] = {
        requests: sum(inClass, "requests"),
        sentBytes: sum(inClass, "sentBytes"),
        receivedBytes: sum(inClass, "receivedBytes"),
        recordDataRequests: sum(inClass, "recordDataRequests")
      };
    }
  }
  const otherRequests = sum((h) => h.class === "other", "requests");
  const otherSentBytes = sum((h) => h.class === "other", "sentBytes");
  const recordDataOutsideOrg = sum(
    (h) => h.class !== "org",
    "recordDataRequests"
  );
  return {
    hosts,
    totals,
    pass: otherRequests === 0 && recordDataOutsideOrg === 0,
    otherRequests,
    otherSentBytes,
    recordDataOutsideOrg
  };
}
