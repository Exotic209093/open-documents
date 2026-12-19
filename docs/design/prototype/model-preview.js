function previewRecords() {
  const prefix = {
    Opportunity: "006",
    Account: "001",
    Contact: "003",
    Case: "500"
  }[model.object];
  return [
    "Juniper Labs",
    "Campus refit",
    "First floor",
    "Greenway Studio",
    "Annex renewal"
  ].map((name, i) => ({
    name,
    id: prefix + "00000000000" + [1, 5, 6, 2, 8][i] + "AAA",
    reason: [
      "Recently viewed",
      "Heaviest · many line items",
      "Missing account",
      "Deepest hierarchy",
      "Related task · Account"
    ][i]
  }));
}
function pickRecord() {
  show(
    "Preview record",
    `<input id="recordQuery" type="search" role="combobox" aria-controls="matches" aria-expanded="true" aria-autocomplete="list" placeholder="Search by name, Id or URL" aria-label="Search by name, Id or URL" autofocus><div role="listbox" id="matches"></div>`
  );
  const input = $("#recordQuery");
  let active;
  function results() {
    const q = input.value.toLowerCase().trim();
    const candidate =
      q.match(/\/lightning\/r\/(?:\w+\/)?([a-z0-9]{15,18})(?:\/|$)/)?.[1] || q;
    $("#matches").innerHTML =
      previewRecords()
        .map(({ name, id, reason }, i) =>
          matches(name, q) ||
          [id, id.slice(0, 15)].some((s) => s.toLowerCase() === candidate)
            ? `<div role="option" aria-selected="false" id="option${i}" data-do="run:${i}"><strong>${name}</strong><small>${id} · ${reason}</small></div>`
            : ""
        )
        .join("") || "<p>No matching records. Try Juniper Labs.</p>";
    active = -1;
    input.removeAttribute("aria-activedescendant");
  }
  input.oninput = results;
  input.onkeydown = (e) => {
    const matches = $$("#matches [role=option]");
    if (!matches.length) return;
    if (e.key === "Enter") matches[Math.max(0, active)].click();
    if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    active =
      (active + (e.key === "ArrowUp" ? -1 : 1) + matches.length) %
      matches.length;
    matches.forEach((m, i) => m.setAttribute("aria-selected", i === active));
    input.setAttribute("aria-activedescendant", matches[active].id);
  };
  results();
}
function rowCount(n, i = previewIndex) {
  if (!n.id) return 1;
  if (i === 2 && ancestry(n).some((x) => x.object === "Account" && x.id))
    return 0;
  if (n.kind === "recursive") return Math.min(n.depth, [3, 9, 1, 50, 4][i]);
  if (!dm.many(n)) return 1;
  const size =
    n.rel === "OpportunityLineItems"
      ? [6, 240, 2, 4, 5][i]
      : n.rows * (i === 1 ? 8 : 1);
  return Math.min(
    n.limit || 5000,
    Math.max(
      0,
      Math.round(
        size /
          (1 +
            Math.max(
              0,
              n.filters.length - (n.rel === "OpportunityLineItems" ? 1 : 0)
            ))
      )
    )
  );
}
function values(n, j = 0) {
  const record = previewRecords()[previewIndex];
  const names = ["Mara Chen", "Leo West", "Ana Park"];
  const example = {
    Name:
      n.id === 0
        ? record.name
        : n.object === "Account"
          ? [
              "Juniper Labs",
              "Northstar Works",
              "",
              "Greenway Studio",
              "Pine & Finch"
            ][previewIndex]
          : n.object === "Product2"
            ? "Atlas desk"
            : names[j % 3],
    Id: record.id,
    StageName: "Proposal",
    Amount: 16044,
    Quantity: 12 + j,
    UnitPrice: 445,
    TotalPrice: (12 + j) * 445,
    Email: "team@example.com",
    Phone: "555-0101",
    Role: "Buyer",
    "link.Role": "Buyer",
    Region__c: "CA",
    Body__c: "Payment due in 30 days.",
    BillingCity: "San Francisco",
    BillingState: "CA",
    Subject: "Confirm delivery",
    Status: "Open",
    "Product2.Family": "Hardware"
  };
  const data = Object.fromEntries(
    n.fields.map((f) => [f, example[f] ?? n.object + " " + (j + 1)])
  );
  if (n.kind === "recursive") data["@depth"] = j + 1;
  if (n.kind === "poly") data.typeOf = n.types[previewIndex % n.types.length];
  return data;
}
function mergeSample(n = nodes[0]) {
  if (n.kind === "rollup")
    return n.fn === "COUNT" ? rowCount(byId(n.of) || nodes[0]) : 87;
  if (n.kind === "computed") return 4011;
  if (!rowCount(n)) return dm.many(n) ? [] : null;
  const row = (j) => {
    const obj = values(n, j);
    for (const child of children(n)) {
      if (child.kind === "query")
        (obj.$Data ??= {})[child.alias] = mergeSample(child);
      else obj[child.alias] = mergeSample(child);
    }
    return obj;
  };
  // Bound nested sample output independently of the displayed estimates.
  return dm.many(n)
    ? Array.from(
        {
          length: Math.min(
            ancestry(n).filter(dm.many).length > 1 ? 1 : 3,
            rowCount(n)
          )
        },
        (_, j) => row(j)
      )
    : row(0);
}
function nodeTable(n) {
  const rows = rowCount(n);
  return `<section><strong>${previewRecords()[previewIndex].name} · ${rows} rows</strong>${rows > 25 ? "First 25 rows" : ""}<div class="scroll"><table class="dmTable"><thead><tr>${Object.keys(
    values(n)
  )
    .map((f) => "<th>" + esc(f) + "</th>")
    .join("")}</tr></thead><tbody>${Array.from(
    { length: Math.min(25, rows) },
    (_, i) =>
      "<tr>" +
      Object.values(values(n, i))
        .map((v) => "<td>" + esc(v) + "</td>")
        .join("") +
      "</tr>"
  ).join("")}</tbody></table></div></section>`;
}
function previewTree(n) {
  return `<details ${!n.id || n === selectedNode ? "open" : ""}><summary>${icon(glyph(n), 15)} ${esc(displayName(n))} (${rowCount(n)}) ${n.limit && rowCount(n) === n.limit ? "· At limit" : ""}</summary><div class="dmBranch">${button("showGraph:" + n.id, "sitemap", "Show in graph", "link")}${
    rowCount(n)
      ? Object.entries(values(n))
          .map(
            ([f, v]) =>
              `<div><small>${esc(f)}</small> · ${esc(["Amount", "UnitPrice", "TotalPrice"].includes(f) ? money(v) : v)}</div>`
          )
          .join("") + children(n).map(previewTree).join("")
      : "No matching rows"
  }</div></details>`;
}
function steps() {
  const groups = Object.groupBy(nodes, query);
  return Object.entries(groups).map(([q, group]) => ({
    q,
    group,
    count: Math.max(...group.map((n) => rowCount(n)))
  }));
}
function table(headings, rows) {
  return `<table class="dmTable"><thead><tr>${headings.map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>${rows.map((row) => "<tr>" + row.map((v) => "<td>" + v + "</td>").join("") + "</tr>").join("")}</tbody></table>`;
}
function drawPreview() {
  const pane = $("#drawer");
  pane.hidden = !drawer;
  if (!drawer) return;
  let content;
  if (drawer === "Tree") content = previewTree(nodes[0]);
  if (drawer === "JSON")
    content = `<small>Sample · first 3 rows per list and first nested row</small>${button("copyJSON", "copy", "Copy")}<pre>${esc(JSON.stringify(mergeSample(), null, 2))}</pre>`;
  if (drawer === "Queries")
    content = table(
      ["Step", "Example SOQL", "Nodes", "Rows", "Time"],
      steps().map(({ q, group, count }) => [
        q,
        esc(
          "SELECT " +
            (group[0].fields.join(", ") || "Id") +
            " FROM " +
            group[0].object
        ),
        esc(group.map(displayName).join(", ")),
        count,
        4 + count + " ms"
      ])
    );
  if (drawer === "Suggested")
    content = table(
      ["Record", "Queries", "Rows", "Heap", "Verdict"],
      previewRecords().map((r, i) => {
        const b = estimate(i);
        return [
          button("run:" + i, "", r.name, "link"),
          b.queries,
          b.rows,
          b.heap + " MB",
          b.mode
        ];
      })
    );
  pane.innerHTML = `<div class="sideHead">${tabs(["Tree", "JSON", "Queries", "Suggested"], drawer, "drawer")}${ib("closePreview", "x", "Close preview")}</div><div class="scroll dmData"><div class="row between"><b>${previewRecords()[previewIndex].name}</b>${button("stats", "device-floppy", "Save as stats", "link")}</div>${content}</div>`;
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("Clipboard unavailable");
  }
}
// Illustrative planner for five fixture profiles, never an org measurement.
let execution = "Automatic";
function estimate(index) {
  const rows = nodes.reduce(
    (sum, n) =>
      sum +
      (index == null
        ? Math.min(model.stats?.[n.id] ?? n.rows, n.limit || 5000)
        : rowCount(n, index)) *
        (dm.many(n) ? (index === 1 ? 11 : 6) : 1),
    0
  );
  const queries = dm.queries(nodes);
  const heap = +(rows * 0.00054 + 0.12).toFixed(2);
  const cpu = Math.round(150 + rows * 1.2 + queries * 25);
  const async = queries > 85 || heap > 2.4 || cpu > 8500 || rows > 40000;
  const mode =
    heap > 4.8 || queries > 185 || rows > 40000 || cpu > 51000
      ? "Too large"
      : execution === "Batch"
        ? "Batch"
        : async || execution === "Background"
          ? "Background"
          : "Now";
  return {
    rows,
    heap,
    cpu,
    queries,
    mode,
    batch: Math.max(
      1,
      Math.min(200, Math.floor(4.8 / heap), Math.floor(40000 / rows))
    )
  };
}
const verdict = (b) =>
  b.mode === "Batch"
    ? "Batch · " + b.batch + " records"
    : b.mode === "Now"
      ? "Now · Fits a click"
      : b.mode;
function drawBudget() {
  const b = estimate(ran ? previewIndex : null),
    sync = b.mode === "Now";
  const meters = [
    ["Queries", b.queries, sync ? 85 : 185, ""],
    ["Rows", b.rows, 40000, ""],
    ["Heap", b.heap, sync ? 2.4 : 4.8, " MB"],
    ["CPU", b.cpu, sync ? 8500 : 51000, " ms"]
  ];
  const count =
    nodes.filter(warning).length +
    Number(b.mode === "Too large" || b.heap > 2.4);
  $("footer").innerHTML =
    `<button data-do="budget" class="dmBudget">${meters.map(([name, n, max, unit]) => `<span class="row"><span>${name} <b>${n.toLocaleString("en-US")}</b> / ${max.toLocaleString("en-US")}${unit}</span><progress max="${max}" value="${n}" aria-label="${name}"></progress></span>`).join("")}<span class="${b.mode === "Too large" ? "danger" : "ok"}">${icon("bolt")} ${verdict(b)}</span></button>${button("budget", count ? "alert-triangle" : "circle-check", count + (count === 1 ? " warning" : " warnings"), count ? "warn" : "ok")}${ib("keys", "keyboard", "Keyboard shortcuts")}`;
}
function budgetPanel() {
  const b = estimate(ran ? previewIndex : null);
  const largest = nodes.toSorted((a, c) => rowCount(c) - rowCount(a))[0];
  const warnings = nodes.filter(warning);
  dialog.className = "large";
  show(
    "Execution budget",
    `<div class="row">${label("Execution", select("execution", ["Automatic", "Background", "Batch"], execution))}<strong>${verdict(b)}${b.mode === "Batch" ? "" : " · " + b.batch + " per batch"}</strong></div><p>${b.queries} queries · ${b.rows} rows · ${b.heap} MB heap · ${b.cpu} ms CPU. Allow about 85 queries now or 185 in the background.</p>
${b.mode === "Too large" || b.heap > 2.4 ? `<p class="warn">Largest branch · ${esc(largest.alias)}. Reduce its limit to lower heap use. ${button("showGraph:" + largest.id, "", "Go to node", "link")}</p>` : ""}
${warnings.map((n) => `<div class="row dmResult warn">${icon("alert-triangle")} ${esc(n.alias)} has no limit. Up to 5,000 rows per parent. ${button("showGraph:" + n.id, "", "Go to node", "link")}${button("fix:" + n.id, "", "Add limit 50", "outline")}</div>`).join("")}
${table(
  ["Step", "Nodes", "Likely", "Worst", "Heap", "Source"],
  steps().map(({ q, group, count }) => [
    q,
    esc(group.map(displayName).join(", ")),
    count,
    Math.max(...group.map((n) => (warning(n) ? 5000 : n.limit || rowCount(n)))),
    Math.ceil(count * 0.54) + " KB",
    model.stats ? "Stats" : group.some((n) => n.limit) ? "Limit" : "Default"
  ])
)}`
  );
  dialog.onchange = () => {
    execution = control("execution").value;
    drawBudget();
    budgetPanel();
    control("execution").focus();
  };
}
