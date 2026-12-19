const groups = [
  [
    "Opportunity",
    "trophy",
    "gold",
    [
      ["Name", "Opportunity Name"],
      ["Amount", "Amount", "currency-dollar"],
      ["CloseDate", "Close Date", "calendar"],
      ["StageName", "Stage", "list"],
      ["Probability", "Probability", "hash"],
      ["Description", "Description", "align-left"],
      ["Owner.Name", "Owner Name", "user"]
    ]
  ],
  [
    "Account",
    "building",
    "blue",
    [
      ["Account.Name", "Account Name"],
      ["Account.BillingStreet", "Billing Street", "map-pin"],
      ["Account.BillingCity", "Billing City"],
      ["Account.BillingState", "Billing State"],
      ["Account.BillingPostalCode", "Billing Zip", "hash"],
      ["Account.Phone", "Phone", "phone"],
      ["Account.Website", "Website", "world"]
    ]
  ],
  [
    "Opportunity Line Items",
    "package",
    "purple",
    [
      ["Product2.Name", "Product Name"],
      ["Quantity", "Quantity", "hash"],
      ["UnitPrice", "Unit Price", "currency-dollar"],
      ["TotalPrice", "Total Price", "currency-dollar"],
      ["ProductCode", "Product Code"]
    ]
  ],
  [
    "Global fields",
    "world",
    "green",
    [
      ["$Today", "Today", "calendar"],
      ["$User.Name", "User Name", "user"],
      ["$User.Email", "User Email", "mail"],
      ["$Org.Name", "Company Name", "building"]
    ]
  ]
];
const fields = Object.fromEntries(
  groups.flatMap(([group, , , rows]) =>
    rows.map(([key, name, ic]) => [
      key,
      { name, group, ic: ic || "letter-case" }
    ])
  )
);
const money = (n) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const records = [
  [
    "Juniper Labs",
    "Workplace expansion",
    "257 Valencia Street",
    "San Francisco",
    "CA",
    "94103",
    "Jan 18, 2027",
    "Mara Chen",
    "Installation is included for both floors. Our team will confirm the access schedule five business days before delivery.",
    [
      ["Atlas standing desk", 12, 850],
      ["Contour task chair", 12, 445],
      ["Cable management kit", 12, 42]
    ]
  ],
  [
    "Greenway Studio",
    "Design suite",
    "48 Oak Street",
    "Portland",
    "OR",
    "97205",
    "Feb 12, 2027",
    "Luis Rivera",
    "",
    [
      ["Summit conference table", 1, 3460],
      ["Contour task chair", 8, 445]
    ]
  ],
  [
    "Fleetwood Health",
    "New clinic fit-out",
    "12 Addison Avenue",
    "Austin",
    "TX",
    "78701",
    "Mar 5, 2027",
    "Anika Patel",
    "Pricing includes on-site assembly. A 30% deposit is required to reserve your delivery slot.",
    [
      ["Atlas standing desk", 24, 850],
      ["Contour task chair", 30, 445],
      ["Oak storage unit", 10, 1590],
      ["Visitor bench", 6, 690]
    ]
  ]
].map(
  ([account, name, street, city, state, zip, date, owner, note, rows], i) => ({
    Name: name,
    "Account.Name": account,
    "Account.BillingStreet": street,
    "Account.BillingCity": city,
    "Account.BillingState": state,
    "Account.BillingPostalCode": zip,
    "Account.Phone": "(415) 555-014" + i,
    "Account.Website": "example.org",
    "Owner.Name": owner,
    CloseDate: date,
    Description: note,
    StageName: "Proposal",
    Probability: "75%",
    Amount: rows.reduce((a, [, q, p]) => a + q * p, 0),
    $Today: "Dec 19, 2026",
    "$User.Name": owner,
    "$User.Email": "sales@example.org",
    "$Org.Name": "Crestline",
    items: rows.map(([name, q, p], k) => ({
      "Product2.Name": name,
      Quantity: q,
      UnitPrice: p,
      TotalPrice: q * p,
      ProductCode: "CR-" + (481 + k)
    }))
  })
);
const initialCols = [
  ["Product2.Name", "Product"],
  ["Quantity", "Qty"],
  ["UnitPrice", "Unit price"],
  ["TotalPrice", "Total"]
];
const tag = (key) =>
  "{{" +
  (fields[key]?.ic === "currency-dollar" ? "currency " : "") +
  key +
  "}}";
function lineTable(
  cols = initialCols,
  sort = "",
  limit = 0,
  head = true,
  stripes = false,
  source = "OpportunityLineItems"
) {
  let expr = source;
  if (sort) expr = "(sortBy " + expr + ' "' + sort + '" "asc")';
  if (limit) expr = "(limit " + expr + " " + limit + ")";
  return (
    '<table class="lines' +
    (stripes ? " striped" : "") +
    '">\n' +
    (head
      ? "<thead><tr>" +
        cols.map(([, name]) => "<th>" + esc(name) + "</th>").join("") +
        "</tr></thead>\n"
      : "") +
    "<tbody>\n{{#each " +
    expr +
    "}}\n<tr>" +
    cols.map(([key]) => "<td>" + tag(key) + "</td>").join("") +
    "</tr>\n{{/each}}\n</tbody></table>"
  );
}
const samples = {
  masthead:
    '<div class="brand"><i></i>Crestline</div>\n<div class="subject"><h1>Sales Quote</h1><p>Q-2026-084</p></div>',
  customer:
    '<div><h4>Prepared for</h4>\n<p>{{Account.Name}}</p>\n<p>{{Account.BillingStreet}}</p>\n<p>{{Account.BillingCity}}, {{Account.BillingState}}</p></div>\n<div class="meta"><p>Quote date <span>{{date $Today "MMM d, yyyy"}}</span></p>\n<p>Valid until <span>{{date CloseDate "MMM d, yyyy"}}</span></p>\n<p>Prepared by <span>{{Owner.Name}}</span></p></div>',
  repeat: lineTable(),
  totals: "<p>Total <span>{{currency Amount}}</span></p>",
  condition:
    "{{#if Description}}\n<h3>Additional notes</h3>\n<p>{{Description}}</p>\n{{/if}}",
  terms:
    "<h3>Payment terms</h3>\n<p>Payment is due within 30 days of the invoice date. All prices are in USD and exclude applicable taxes.</p>",
  signature:
    '<h3>Acceptance</h3>\n<p>By signing below, you agree to the pricing and terms of this quote.</p>\n<div class="sign"><span>Authorized signature</span><span>Date</span></div>',
  contact:
    "<h3>Questions about this quote?</h3>\n<p>Contact {{Owner.Name}} at {{Owner.EmailAddress}}.</p>",
  text: "<p>Enter text here</p>",
  table:
    "<table><thead><tr><th>Item</th><th>Details</th></tr></thead><tbody><tr><td>Product</td><td>Description</td></tr></tbody></table>",
  break: '<div style="page-break-after: always"></div>',
  header: '<div class="od-header"><p>{{$Org.Name}}</p></div>',
  footer:
    '<div class="od-footer"><p>Page <span class="od-page"></span> of <span class="od-pages"></span></p></div>'
};
const titles = {
  masthead: "Quote header",
  customer: "Customer details",
  repeat: "Opportunity Line Items",
  totals: "Quote total",
  condition: "Additional notes",
  terms: "Payment terms",
  signature: "Acceptance",
  contact: "Contact details",
  text: "Text",
  table: "Table",
  break: "Page break",
  header: "Running header",
  footer: "Running footer"
};
const types = {
  repeat: "repeat",
  condition: "git-branch",
  table: "table",
  break: "page-break",
  masthead: "layout-navbar",
  signature: "signature",
  customer: "user",
  totals: "currency-dollar",
  header: "layout-navbar",
  footer: "layout-bottombar"
};
function section(kind, html = samples[kind]) {
  return kind === "break"
    ? samples.break
    : '<section class="' + kind + '">\n' + html + "\n</section>";
}
const original = [
  "masthead",
  "customer",
  "repeat",
  "totals",
  "condition",
  "terms",
  "break",
  "signature",
  "contact"
]
  .map((k) => section(k))
  .join("\n\n");
const defaults = {
  name: "Opportunity Quote",
  html: original,
  css: ".subject h1 { color: #142947; }\n.lines th { background-color: #193354; color: white; }\n.terms p { line-height: 1.6; }",
  size: "A4",
  orientation: "Portrait",
  margin: 16,
  format: "PDF",
  renderer: "Automatic",
  filename: "Quote-{{Account.Name}}",
  active: true,
  root: "Opportunity"
};
function base(name, html, n = 1) {
  const state = { ...defaults, name, html };
  const versions =
    n === 1
      ? []
      : [
          [
            "Dec 15, 2026",
            "Mara Chen",
            html
              .replace(section("condition"), "")
              .replaceAll("Owner.EmailAddress", "$User.Email")
          ],
          [
            "Dec 8, 2026",
            "Noah Bell",
            html
              .replace(section("condition"), "")
              .replace(section("terms"), "")
              .replaceAll("Owner.EmailAddress", "$User.Email")
          ],
          [
            "Nov 24, 2026",
            "Mara Chen",
            html.split(samples.break)[0].replace("Sales Quote", "Estimate")
          ]
        ].map(([date, by, html], i) => ({
          date,
          by,
          n: n - i - 1,
          state: {
            ...state,
            html,
            css: i ? ".lines th { background-color: #214773; }" : state.css
          }
        }));
  return { state, versions, n, live: false };
}
const examples = [
  base("Opportunity Quote", original, 12),
  base(
    "Order Confirmation",
    original
      .replace("Sales Quote", "Order confirmation")
      .replace("Owner.EmailAddress", "$User.Email"),
    6
  ),

  letter(
    "Service Agreement",
    "Opportunity",
    "Agreement",
    "#075f55",
    "Scope of work",
    "Crestline will deliver and install the furniture listed in the approved project plan for {{Account.Name}}.",
    "Delivery and acceptance",
    "The project lead will review all installed items before signing the handover form.",
    true
  ),
  letter(
    "Welcome Letter",
    "Contact",
    "Welcome to Crestline",
    "#7445ba",
    "Dear {{Name}},",
    "We’re delighted to be working with you. Your project team will be in touch this week to plan the first site visit.",
    "Your next steps",
    "Please send us a floor plan and the contact details of your facilities team."
  ),
  letter(
    "Project Brief",
    "Account",
    "Project brief",
    "#b04423",
    "01   Client overview",
    "{{Name}} is opening a new office this quarter. The space will support both individual work and team workshops.",
    "02   Installation",
    "Our team will complete the installation before the first day of occupancy."
  ),
  letter(
    "Renewal Notice",
    "Opportunity",
    "Contract renewal",
    "#2654ad",
    "{{Account.Name}}",
    "Your service agreement renews on {{date CloseDate}}. The new rate includes quarterly equipment checks and on-site adjustments.",
    "Annual service fee",
    "{{currency Amount}}"
  ),
  letter(
    "Delivery Note",
    "Account",
    "Delivery note",
    "#116176",
    "Ship to",
    "{{Name}} · Main receiving bay",
    "Instructions",
    "Please verify the items against the packing list before accepting this delivery."
  ),
  letter(
    "Proposal Cover",
    "Opportunity",
    "Workspace proposal",
    "#253b63",
    "Prepared for {{Account.Name}}",
    "{{Description}}",
    "Prepared by",
    "{{Owner.Name}} · Crestline Design"
  )
];
function letter(
  name,
  root,
  heading,
  color,
  first,
  intro,
  second,
  details,
  word = false
) {
  const html = [
    section(
      "text",
      `<p style="color:${color};font-weight:bold;font-size:22px">Crestline &nbsp; / &nbsp; ${root === "Contact" ? "Client care" : "Design services"}</p>`
    ),
    section(
      "text",
      `<h1 style="background-color:${color};color:white;line-height:2;text-align:center">${heading}</h1>`
    ),
    section("text", `<h3>${first}</h3><p style="line-height:1.8">${intro}</p>`),
    section(
      "text",
      `<h3>${second}</h3><p style="line-height:1.8">${details}</p>`
    ),
    section(
      "text",
      word
        ? "<p>Site lead: {{SiteLead}}</p>"
        : "<p>For assistance, contact {{$User.Name}} at {{$User.Email}}.</p>"
    ),
    section(
      "text",
      '<div class="sign"><span>Signature</span><span>Date</span></div>'
    )
  ].join("\n");
  const item = base(name, html, 4);
  for (const entry of [item, ...item.versions])
    Object.assign(entry.state, {
      root,
      word,
      filename: name + "-{{Name}}",
      format: word ? "Word" : "PDF"
    });
  item.versions[0].state.html = html.replace("{{SiteLead}}", "{{Owner.Name}}");
  return item;
}
examples.forEach((item, i) => {
  item.state.active = ![4, 6].includes(i);
  if (i === 1)
    for (const version of [item, ...item.versions])
      version.state.filename = "Confirmation-{{Account.Name}}";
  item.updated = [4, 32, 58, 140, 260, 520, 720, 850][i];
  if ([1, 3, 5, 6].includes(i)) {
    item.live = true;
    item.n--;
    item.state.html = item.versions[0].state.html;
  }
  item.versions.forEach((version, j) => {
    version.note =
      i === 0
        ? [
            "Updated pricing and added payment terms.",
            "Revised the line item table.",
            "First estimate for review."
          ][j]
        : [
            "Approved customer copy.",
            "Reviewed the layout.",
            "Initial version."
          ][j];
  });
});
// The first published template versions illustrate pins to different releases.
for (const [i, id, v] of [
  [0, "quote", 3],
  [1, "quote", 3],
  [3, "welcome", 1],
  [5, "renewal", 1],
  [7, "quote", 2]
]) {
  examples[i].state.binding = { id, v };
  examples[i].versions[0].state.binding = { id, v };
}
const library = loadData("library", structuredClone(examples));
const params = new URLSearchParams(location.search);
const key =
  document.getElementById("work") && library[+params.get("id")]
    ? +params.get("id")
    : 0;
const blockPattern =
  /<section class="(\w+)">([\s\S]*?)<\/section>|<div style="page-break-after: always"><\/div>/g;
// The editor uses a small fictional describe and record set per root.
if (library[key].state.root !== "Opportunity") {
  const root = library[key].state.root;
  groups.splice(0, 3, [
    root,
    root === "Contact" ? "user" : "building",
    "blue",
    [
      ["Name", root + " Name"],
      ["Owner.Name", "Owner Name", "user"],
      ["Description", "Description"]
    ]
  ]);
  for (const field of Object.keys(fields))
    if (!groups.some((group) => group[3].some((row) => row[0] === field)))
      delete fields[field];
  fields.Name.name = root + " Name";
  records.forEach(
    (r, i) =>
      (r.Name =
        root === "Account"
          ? r["Account.Name"]
          : ["Jo Lin", "Lea West", "Dan Evans"][i])
  );
}
let doc = library[key],
  s = doc.state,
  mode = "Visual",
  leftTab = "Fields",
  rightTab = "Properties",
  selected = Math.max(
    0,
    parse().findIndex((b) => b.kind === "repeat")
  ),
  part = parse()[selected]?.kind || "page",
  activePage = 1,
  zoom = 1,
  record = doc.shared ?? 0,
  panels = [true, true],
  openGroups = [true, true, false, false],
  problemOpen = false,
  search = "",
  historyBack = [],
  historyNext = [],
  saved = "All changes saved",
  chipIndex = -1;
function parse(source = s.html) {
  let list = [],
    at = 0,
    page = 1;
  function add(kind, html, raw, offset) {
    list.push({ kind, html: html.trim(), raw, offset, page, id: list.length });
    if (kind === "break") page++;
  }
  for (const m of source.matchAll(blockPattern)) {
    let gap = source.slice(at, m.index);
    if (gap.trim()) add("text", gap, gap, at);
    add(
      Object.hasOwn(samples, m[1]) ? m[1] : m[1] ? "text" : "break",
      m[2] || "",
      m[0],
      m.index
    );
    at = m.index + m[0].length;
  }
  if (source.slice(at).trim())
    add("text", source.slice(at), source.slice(at), at);
  return list;
}
function tableInfo(b) {
  let cols = [
    ...b.html.matchAll(/<td>\{\{(?:currency )?([\w.]+)\}\}<\/td>/g)
  ].map((m) => m[1]);
  let headers = [...b.html.matchAll(/<th>(.*?)<\/th>/g)].map((m) => m[1]);
  return {
    cols: cols.map((k, i) => [k, headers[i] || fields[k]?.name || k]),
    source:
      b.html.match(/{{#each (?:\(limit )?(?:\(sortBy )?([\w.$]+)/)?.[1] ||
      "OpportunityLineItems",
    sort: b.html.match(/sortBy [\w.$]+ "([^"]+)/)?.[1] || "",
    limit: +(b.html.match(/\(limit .*? (\d+)\)/)?.[1] || 0),
    head: headers.length > 0,
    stripes: b.html.includes("striped")
  };
}
function validation() {
  let issues = [],
    stack = [];
  for (const m of s.html.matchAll(/\{\{(.*?)\}\}/g)) {
    const [name, arg] = m[1].trim().split(/\s+/),
      pos = m.index;
    const issue = (msg, error = false, fix = "") =>
      issues.push({ msg, error, pos, fix, token: m[0] });
    if (name.startsWith("#"))
      stack.push({ name: name.slice(1), pos, token: m[0] });
    else if (name.startsWith("/")) {
      if (stack.at(-1)?.name === name.slice(1)) stack.pop();
      else issue("Unexpected closing tag " + name, true);
    } else if (name !== "else" && !name.startsWith("!")) {
      const key = arg || name;
      if (
        !Object.hasOwn(fields, key) &&
        !key.startsWith("(") &&
        !key.startsWith("@")
      )
        issue(
          "Unknown field “" + key + "”",
          false,
          key === "Owner.EmailAddress" ? "$User.Email" : ""
        );
    }
  }
  stack.forEach((b) =>
    issues.push({
      ...b,
      msg: "Unclosed " + b.name + " block",
      error: true,
      close: "{{/" + b.name + "}}"
    })
  );
  return issues;
}
function fieldKey(expression) {
  return expression.trim().split(/\s+/)[1] || expression.trim();
}
function chip(expression) {
  const key = fieldKey(expression),
    f = Object.hasOwn(fields, key) && fields[key];
  return (
    '<span role="button" tabindex="0" contenteditable="false" class="chip ' +
    (f ? "" : "unknown") +
    '" data-tag="' +
    esc(expression) +
    '" title="' +
    esc("{{" + expression + "}}") +
    '">' +
    icon(f ? "braces" : "alert-triangle", 15) +
    esc(f?.name || key) +
    "</span>"
  );
}
function fill(html, row = records[record], r = records[record], test) {
  return html
    .replace(
      /\{\{#each (.*?)\}\}([\s\S]*?)\{\{\/each\}\}/g,
      (_, expr, body) => {
        let items = r.items.slice(),
          sort = expr.match(/sortBy OpportunityLineItems "(.*?)"/)?.[1],
          limit = expr.match(/\(limit .*? (\d+)\)/)?.[1];
        if (sort)
          items.sort((a, b) =>
            String(a[sort]).localeCompare(String(b[sort]), "en", {
              numeric: true
            })
          );
        items = items.slice(0, +limit || items.length);
        if (test) items = test.repeat(items);
        return items.map((it) => fill(body, it, r, test)).join("");
      }
    )
    .replace(
      /\{\{#(if|unless) ([\w.$]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
      (_, op, k, body) => {
        const pass = Boolean(r[k]) === (op === "if");
        return (
          body.split("{{else}}")[
            (test ? test.condition(pass) : pass) ? 0 : 1
          ] || ""
        );
      }
    )
    .replace(/\{\{(.*?)\}\}/g, (_, exp) => {
      let k = fieldKey(exp),
        v = Object.hasOwn(row, k) ? row[k] : Object.hasOwn(r, k) ? r[k] : "";
      test?.value(k, v);
      if (exp.startsWith("currency ") && typeof v === "number") v = money(v);
      if (exp.startsWith("upper ")) v = String(v).toUpperCase();
      if (exp.startsWith("lower ")) v = String(v).toLowerCase();
      if (exp.startsWith("date ") && exp.includes("yyyy-MM-dd") && v)
        v = new Date(v + " 12:00 UTC").toISOString().slice(0, 10);
      return esc(v);
    });
}
// Whitelist a small document vocabulary before attaching any authored DOM.
function clean(html) {
  let tpl = document.createElement("template");
  tpl.innerHTML = html;
  for (let el of $$("*", tpl.content)) {
    if (
      !/^(DIV|SPAN|P|H[1-6]|B|I|U|STRONG|EM|TABLE|THEAD|TBODY|TFOOT|TR|TH|TD|BR|HR|OL|UL|LI|SMALL|S|BLOCKQUOTE|SECTION|FONT)$/.test(
        el.tagName
      )
    ) {
      el.remove();
      continue;
    }
    for (let a of [...el.attributes]) {
      if (a.name === "style") {
        let ok = [...el.style]
          .filter((p) =>
            /^(font(-size|-family|-weight|-style)?|text-align|color|text-decoration|background-color|line-height)$/.test(
              p
            )
          )
          .map((p) => p + ":" + el.style.getPropertyValue(p))
          .join(";");
        el.style.cssText = ok;
      } else if (a.name === "class")
        el.className = a.value
          .split(/\s+/)
          .filter((c) =>
            /^(brand|subject|meta|lines|striped|sign|od-(header|footer|page|pages))$/.test(
              c
            )
          )
          .join(" ");
      else el.removeAttribute(a.name);
    }
  }
  return tpl.innerHTML;
}
function safeCSS() {
  return [...s.css.matchAll(/([.a-zA-Z0-9 >_-]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => {
      let declarations = body
        .split(";")
        .filter(
          (d) =>
            /^\s*(color|font-(size|weight|family|style)|background(-color)?|line-height|text-align|padding|margin|border(-color)?|letter-spacing)\s*:\s*[-\w .#%,()]+$/i.test(
              d
            ) && !/(url|image|attr|var)\s*\(/i.test(d)
        );
      return ".paper " + selector.trim() + "{" + declarations.join(";") + "}";
    })
    .join("\n");
}
