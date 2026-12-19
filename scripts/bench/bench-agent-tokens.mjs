// Agent token budgets (docs/benchmarks.md, "Agent token budgets"): bytes and estimated tokens
// (bytes / 4) of what an agent reads to write and generate a template, the full way and the
// compact way. Uses the od CLI's sf session; the access token is never printed.
//
//   node scripts/bench/bench-agent-tokens.mjs --org <alias> --record <opportunity Id> [--json]
//
// It saves and publishes one template, "OD Bench Agent Quote", and generates it once for the
// record, so use a scratch org.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { getSession, request } from "../../cli/src/auth.mjs";
import { API } from "../../cli/src/authoring.mjs";

const { values } = parseArgs({
  options: {
    org: { type: "string" },
    record: { type: "string" },
    json: { type: "boolean", default: false }
  }
});
if (
  !values.org ||
  !/^006[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(values.record ?? "")
) {
  console.error(
    "Usage: node scripts/bench/bench-agent-tokens.mjs --org <alias> --record <opportunity Id>"
  );
  process.exit(2);
}

const TEMPLATE = "OD Bench Agent Quote";
// A short quote an agent would write: root fields, a lookup and a line item loop, one typo.
const HTML = `<h1>Quote {{Name}}</h1>
<p>For {{Account.Name}}, closing {{date CloseDate}}</p>
<table>
  <tr><th>Product</th><th>Qty</th><th>Total</th></tr>
  {{#each OpportunityLineItems}}
  <tr><td>{{Product2.Name}}</td><td>{{Quantity}}</td><td>{{currency TotalPrice}}</td></tr>
  {{/each}}
</table>
<p>Total {{currency Amount}} {{Ammount}}</p>`;
const CSS = "table { width: 100%; border-collapse: collapse; }";

const bytes = (text) => Buffer.byteLength(text, "utf8");
const tokens = (n) => Math.round(n / 4);
const local = (path) =>
  bytes(
    readFileSync(
      fileURLToPath(new URL(`../../${path}`, import.meta.url)),
      "utf8"
    )
  );

const session = await getSession(values.org);
const version = session.apiVersion || "68.0";

/** One call: request bytes sent and response bytes read. */
async function call(path, body, method) {
  let sent = 0;
  let received = 0;
  const fetchFn = async (url, init) => {
    sent = init.body ? bytes(init.body) : 0;
    const response = await fetch(url, init);
    received = bytes(await response.clone().text());
    return response;
  };
  const result = await request(session, path, { fetchFn, body, method });
  return { result, sent, received };
}

const rows = [];
function row(group, name, b, note = "") {
  rows.push({ group, name, bytes: b, tokens: tokens(b), note });
}

// sObject describe vs compact describe.
for (const [object, compactPath] of [
  ["Opportunity", "Opportunity"],
  ["Account", "Account"],
  ["OpportunityLineItem", "OpportunityLineItem"]
]) {
  const full = await call(
    `/services/data/v${version}/sobjects/${object}/describe`
  );
  const compact = await call(`${API}/describe/${compactPath}`);
  row("describe", `${object}: sObject describe`, full.received);
  row("describe", `${object}: compact describe`, compact.received);
}

// The design docs vs the agent guide.
row("docs", "docs/contracts.md", local("docs/contracts.md"));
row("docs", "docs/agent-guide.md", local("docs/agent-guide.md"));
row("docs", "llms.txt", local("llms.txt"));

// validate (the ValidationResult shape) vs lint (terse).
const lintBody = { html: HTML, css: CSS, rootObject: "Opportunity" };
const verbose = await call(`${API}/lint?verbose=1`, lintBody);
const terse = await call(`${API}/lint`, lintBody);
row("check", "validate (lint?verbose=1)", verbose.received);
row("check", "lint (terse)", terse.received);

// End to end: read, check, save, publish and generate one template.
const steps = [];
const step = (name, c) =>
  steps.push({ name, sent: c.sent, received: c.received });
step("describe Opportunity", await call(`${API}/describe/Opportunity`));
step(
  "describe Opportunity.OpportunityLineItems",
  await call(`${API}/describe/Opportunity.OpportunityLineItems`)
);
step("lint", terse);
const key = `${API}/templates/${encodeURIComponent(TEMPLATE)}`;
const existing = await call(key).catch(() => null);
const saved = await call(
  key,
  {
    html: HTML,
    css: CSS,
    ...(existing
      ? { expectedStamp: existing.result.stamp }
      : { rootObject: "Opportunity" })
  },
  "PUT"
);
step("save draft (PUT templates)", saved);
step(
  "publish",
  await call(`${key}/publish`, { expectedStamp: saved.result.stamp })
);
const generated = await call(`${API}/generate`, {
  templateName: TEMPLATE,
  recordId: values.record
});
step("generate", generated);

const compactTask =
  local("docs/agent-guide.md") +
  steps.reduce((sum, s) => sum + s.sent + s.received, 0);
const fullTask =
  local("docs/contracts.md") +
  rows.find((r) => r.name === "Opportunity: sObject describe").bytes +
  rows.find((r) => r.name === "OpportunityLineItem: sObject describe").bytes +
  verbose.sent +
  verbose.received +
  steps
    .filter((s) => !s.name.startsWith("describe") && s.name !== "lint")
    .reduce((sum, s) => sum + s.sent + s.received, 0);
row(
  "task",
  "create and generate: compact way",
  compactTask,
  `${steps.length} calls + agent-guide.md`
);
row(
  "task",
  "create and generate: full way",
  fullTask,
  "sObject describes, contracts.md, verbose validate"
);

const status = generated.result.status;
if (values.json) {
  console.log(JSON.stringify({ rows, steps, generation: status }, null, 2));
} else {
  console.log("| What | Bytes | Tokens (bytes / 4) | Note |");
  console.log("| --- | ---: | ---: | --- |");
  for (const r of rows)
    console.log(
      `| ${r.name} | ${r.bytes.toLocaleString("en-GB")} | ${r.tokens.toLocaleString("en-GB")} | ${r.note} |`
    );
  console.log("\nEnd-to-end calls (sent / received bytes):");
  for (const s of steps) console.log(`- ${s.name}: ${s.sent} / ${s.received}`);
  console.log(`Generation status: ${status}`);
}
