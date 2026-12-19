const sectionTitle = (name, extra = "") =>
  `<div class="row between"><strong>${name}</strong>${extra}</div>`;
const fieldChoices = (n) => [
  ...new Set([...dm.columns(n.object), ...n.fields])
];
const addControl = (name, action) => ib(action, "plus", "Add " + name);
function drawInspector() {
  const n = selectedNode;
  const body =
    inspectorTab === "History"
      ? historyPanel()
      : inspectorTab === "Fields"
        ? fieldsPanel(n)
        : inspectorTab === "Data"
          ? nodeTable(n)
          : nodePanel(n);
  $("#inspect").innerHTML =
    `<div class="sideHead">${tabs(["Node", "Fields", "Data", "History"], inspectorTab, "inspector")}</div><div class="scroll">${
      inspectorTab === "History"
        ? ""
        : `<section><div class="row dmName"><span class="${tone(n)}">${icon(glyph(n), 20)}</span><strong>${esc(displayName(n))}</strong></div><small>${kindLabel[n.kind]} · ${esc(n.rel)}</small><div class="crumbs">${ancestry(
            n
          )
            .map((x) => button("jump:" + x.id, "", esc(x.alias), "link"))
            .join(" › ")}</div></section>`
    }${body}</div>`;
}
function fieldsPanel(n) {
  return `<section>${toggle("strict", "Strict model", model.strict)}<small>In strict mode authors can use only the fields pinned across this model.</small></section>
<section>${sectionTitle("Pinned for authors")}${fieldChoices(n)
    .map(
      (f) =>
        `<label class="row dmCheck"><input type="checkbox" data-pin="${esc(f)}" ${n.fields.includes(f) ? "checked" : ""}>${esc(f)}</label>`
    )
    .join(
      ""
    )}<small>${icon("lock")} Internal notes · No read access</small></section>`;
}
function specialControls(n) {
  switch (n.kind) {
    case "poly":
      return `<section>${sectionTitle("typeOf branches")}${(n.rel === "Who" ? ["Contact", "Lead"] : ["Opportunity", "Account", "Case"]).map((type) => toggle("type-" + type, type, n.types.includes(type))).join("")}<small>Each branch exposes the fields of its target object.</small>${n.types
        .map(
          (type) =>
            `<details><summary>${type}</summary>${dm
              .columns(type)
              .map((f) =>
                toggle(
                  "branch-" + type + "." + f,
                  f,
                  n.fields.includes(type + "." + f)
                )
              )
              .join("")}</details>`
        )
        .join("")}</section>`;
    case "recursive":
      return `<section>${label("Direction", select("direction", ["Up", "Down"], n.direction))}${label("Maximum depth · 1–100", txt("depth", n.depth, "type=number min=1 max=100 required"))}<small>Use {{@depth}} for the level of each row. Stop at a repeated record.</small></section>`;
    case "junction":
      return `<section>${label("Show rows as", select("via", ["Contact", "Opportunity"], n.via))}${toggle("distinct", "Distinct records", n.distinct)}<small>Use {{link.Role}} for the junction row.</small></section>`;
    case "query":
      return `<section>${label("Find records in", select("object", ["Terms__c", ...objectChoices], n.object))}${toggle("multiple", "Return a list", n.multiple)}<small>Available at $Data.${esc(n.alias)}</small></section>`;
    case "rollup": {
      const lists = nodes.filter(dm.many),
        source = byId(n.of) || lists[0];
      return `<section>${label(
        "Of list",
        select(
          "of",
          lists.map((x) => [x.id, displayName(x)]),
          n.of
        )
      )}${label("Function", select("fn", ["SUM", "COUNT", "AVG", "MIN", "MAX"], n.fn))}${n.fn === "COUNT" || !source ? "" : label("Field", select("field", fieldChoices(source), n.field))}<small>Uses loaded rows. Sharing can change the result.</small></section>`;
    }
    case "computed":
      return `<section>${label("Expression", txt("expression", n.expression))}<small>Example value · ${money(4011)}</small></section>`;
    default:
      return "";
  }
}
function nodePanel(n) {
  const hasRows = dm.many(n) || n.kind === "query";
  const fields = fieldChoices(n);
  const rootFields = [
    "$Root.Name",
    "$Root.Account.BillingState",
    ...nodes[0].fields.map((f) => "$Root." + f)
  ];
  const filters = n.filters
    .map(
      ([f, op, v], i) =>
        `<div class="dmPair">${select("filterField" + i, fields, f)}${select("operator" + i, ["=", "≠", ">", "<", "contains"], op)}${ib("removeFilter:" + i, "x", "Remove filter " + (i + 1))}</div><div class="row">${v.startsWith("$Root.") ? select("value" + i, rootFields, v) : txt("value" + i, v, `aria-label="Filter value ${i + 1}"`)}${button("ref:" + i, "", v.startsWith("$Root.") ? "Literal" : "From record", "link")}</div>`
    )
    .join("");
  const sorts = n.sort
    .map(
      ([f, dir], i) =>
        `<div class="dmPair">${select("sortField" + i, fields, f)}${select("direction" + i, ["Asc", "Desc"], dir)}${ib("removeSort:" + i, "x", "Remove sort " + (i + 1))}</div>`
    )
    .join("");
  return `<section>${label("Alias", txt("alias", n.alias, 'required maxlength="60" pattern="[A-Za-z][A-Za-z0-9_]*"'))}<small class="danger" role="alert" id="aliasError"></small>${label("Description", txt("description", n.description || "", 'placeholder="Help authors choose this node"'))}</section>
${specialControls(n)}
${
  hasRows
    ? `<section>${sectionTitle(n.kind === "query" ? "Match criteria" : "Filters", addControl("filter", "filter"))}${n.filters.length > 1 ? select("logic", ["AND", "OR"], n.logic) : ""}${filters || "<small>All records</small>"}</section>
<section>${sectionTitle("Sort", n.sort.length < 3 ? addControl("sort", "sort") : "")}${sorts || "<small>Default order</small>"}
${dm.many(n) ? label("Limit per parent · max 5,000", txt("limit", n.limit, 'type="number" min="1" max="5000" placeholder="No limit"')) : ""}
${warning(n) ? button("fix:" + n.id, "alert-triangle", "No limit · Add limit 50", "warn") : ""}
${toggle("required", "Required", n.required)}<small>Fail the document if the reader lacks access.</small></section>`
    : ""
}
${!["computed", "rollup"].includes(n.kind) ? `<section>${sectionTitle("Relationships")}<div class="row">${button("lookup:" + n.id, "plus", "Lookup", "outline")}${button("list:" + n.id, "plus", "List", "outline")}</div>${!n.id ? button("query", "search", "Add $Data by criteria", "outline") : ""}${dm.many(n) ? button("rollup", "math-function", "Add rollup", "outline") : ""}</section>` : ""}
<section>${sectionTitle("Budget for node", button("budget", "", query(n), "link"))}<small>~${n.rows} rows per parent · ${ran ? rowCount(n) + " in preview" : "Estimated"}</small>${n.id ? button("removeNode", "trash", "Remove node", "danger") : ""}</section>`;
}
function changeProperty(t) {
  const n = selectedNode,
    k = t.dataset.key,
    v =
      t.type === "checkbox"
        ? t.checked
        : t.type === "number" && t.value
          ? +t.value
          : t.value;
  if (!t.validity.valid) {
    t.reportValidity();
    return;
  }
  if (k === "alias" && aliasProblem(t)) return;
  const pair = k?.match(
    /^(filterField|operator|value|sortField|direction)(\d+)$/
  );
  if (pair) {
    const [, field, i] = pair;
    const index = {
      filterField: 0,
      operator: 1,
      value: 2,
      sortField: 0,
      direction: 1
    }[field];
    if (["sortField", "direction"].includes(field)) n.sort[i][index] = v;
    else n.filters[i][index] = v;
  } else if (k === "strict") model.strict = v;
  else if (t.dataset.pin || k.startsWith("branch-") || k.startsWith("type-")) {
    const prop = k?.startsWith("type-") ? "types" : "fields";
    const name = t.dataset.pin || k.split("-")[1];
    if (prop === "types" && !v && n.types.length === 1) {
      t.checked = true;
      toast("Keep at least one target type");
      return;
    }
    n[prop] = v ? [...n[prop], name] : n[prop].filter((x) => x !== name);
  } else {
    n[k] = k === "of" ? +v : v;
    if (k === "of") n.field = fieldChoices(byId(n.of))[0];
    if (k === "via" || k === "object") {
      n.object = v;
      n.fields = dm.columns(v).slice(0, 3);
      n.filters = [];
      n.sort = [];
    }
    if (k === "multiple") n.limit = v ? 50 : "";
  }
  saveModel();
  drawRail();
  drawGraph();
  drawBudget();
  drawPreview();
  if (t.tagName === "SELECT" || t.type === "checkbox") {
    refreshInspector(k, t.dataset.pin);
  } else {
    $(".dmName strong").textContent = displayName(n);
  }
}
function aliasProblem(t) {
  const clash =
    nodes.some(
      (x) =>
        x !== selectedNode &&
        x.parent === selectedNode.parent &&
        x.alias.toLowerCase() === t.value.toLowerCase()
    ) || dm.columns(byId(selectedNode.parent)?.object).includes(t.value);
  const problem = clash
    ? "This name is already in use."
    : !t.validity.valid
      ? "Start with a letter. Use letters, numbers and underscores."
      : "";
  $("#aliasError").textContent = problem;
  t.setAttribute("aria-invalid", !!problem);
  return problem;
}
function refreshInspector(k, pin) {
  const old = $("#inspect .scroll").scrollTop;
  drawInspector();
  $("#inspect .scroll").scrollTop = old;
  const el = pin
    ? $$("[data-pin]").find((e) => e.dataset.pin === pin)
    : k
      ? control(k)
      : null;
  const details = el?.closest("details");
  if (details) details.open = true;
  el?.focus();
}
function addNode(parent, spec) {
  if (
    nodes.length >= 100 ||
    (dm.path(nodes, parent).filter(dm.many).length >= 10 && dm.many(spec))
  ) {
    toast("Model limit reached · 100 nodes or 10 nested lists");
    return;
  }
  let alias = spec.alias || spec.rel,
    i = 2;
  while (children(parent).some((x) => x.alias === alias))
    alias = (spec.alias || spec.rel) + i++;
  const n = dm.node(
    Math.max(...nodes.map((x) => x.id)) + 1,
    parent.id,
    spec.kind,
    alias,
    spec.object,
    { ...spec, alias }
  );
  nodes.push(n);
  return n;
}
function addSpecial(kind) {
  const source = dm.many(selectedNode) ? selectedNode : nodes.find(dm.many);
  if (kind === "rollup" && !source)
    return toast("Add a list before creating a rollup");
  const spec = {
    query: {
      rel: "Terms",
      object: "Terms__c",
      filters: [["Region__c", "=", "$Root.Account.BillingState"]]
    },
    rollup: {
      rel: "Total",
      object: "Number",
      fn: "COUNT",
      of: source?.id,
      field: source?.fields[0] || "Id"
    },
    computed: { rel: "Value", object: "Currency", expression: "Amount * 0.25" }
  }[kind];
  const n = addNode(nodes[0], { kind, ...spec });
  if (n) commitNode(n);
}
function commitNode(n) {
  if (dialog.open) dialog.close();
  inspectorTab = "Node";
  focusPath = false;
  saveModel();
  choose(n);
  control("alias").focus();
}
function relationships(n, side) {
  const system = side === "lookup";
  show(
    "Add " + side + " on " + displayName(n),
    `<input type="search" autofocus id="relSearch" aria-label="Search relationships" placeholder="Search relationships">${system ? toggle("system", "Show system relationships", false) : ""}<div id="relOptions" class="dmForm"></div>`
  );
  function list() {
    const options = dm.relations(
      n.object,
      side,
      system && control("system").checked
    );
    if (n.object === "Account")
      options.unshift({
        kind: "recursive",
        rel: system ? "Parent" : "ChildAccounts",
        alias: system ? "Ancestors" : "Descendants",
        depth: 20,
        direction: system ? "Up" : "Down",
        object: "Account",
        rows: 5
      });
    if (n.object === "Opportunity" && !system)
      options.unshift({
        kind: "junction",
        rel: "OpportunityContactRoles",
        alias: "Buyers",
        object: "Contact",
        via: "Contact",
        distinct: true,
        limit: 20,
        rows: 3,
        fields: ["Name", "link.Role"]
      });
    const found = options.filter((r) =>
      matches(
        [r.rel, r.object, r.kind, r.alias].join(" "),
        $("#relSearch").value
      )
    );
    $("#relOptions").innerHTML =
      found
        .map((r, i) =>
          button(
            "pickRel:" + i,
            glyph(r),
            esc(r.alias || r.rel) +
              " · " +
              kindLabel[r.kind] +
              " · " +
              r.object,
            "outline"
          )
        )
        .join("") || "<p>No matching relationships in this sample.</p>";
    $("#relOptions").onclick = (e) => {
      const a = e.target.closest("button");
      if (!a) return;
      const next = addNode(n, found[+a.dataset.do.split(":")[1]]);
      if (next) commitNode(next);
    };
  }
  dialog.oninput = list;
  list();
}

function schemaSearch() {
  show(
    "Find field or relationship",
    `<input id="schemaSearch" type="search" autofocus aria-label="Find field or relationship" placeholder="Try Email, Parent or Product"><div id="schemaHits"></div>`
  );
  let max = 3;
  function results() {
    const queue = [[]],
      found = [],
      q = $("#schemaSearch").value;
    const seen = new Set();
    for (let i = 0; i < queue.length; i++) {
      const path = queue[i],
        object = path.at(-1)?.object || model.object;
      seen.add(object);
      const names = path.map((r) => r.rel);
      const tested = [...(path.length ? [""] : []), ...dm.columns(object)];
      for (const f of tested) {
        const label = [...names, f].filter(Boolean).join(".");
        if (
          matches(label + " " + object, q) &&
          found.filter((r) => r.path.length === path.length).length < 6
        )
          found.push({ label, f, path });
      }
      if (path.length < max)
        for (const side of ["lookup", "list"])
          for (const r of dm.relations(object, side)) queue.push([...path, r]);
    }
    $("#schemaHits").innerHTML =
      `<p role="status">Searched ${seen.size} sample objects · ${max} steps</p>` +
      found
        .map(
          ({ path, label }, i) =>
            `${found[i - 1]?.path.length === path.length ? "" : "<strong>" + (path.length ? path.length + " steps away" : "On " + model.object) + "</strong>"}<div class="row dmResult"><span>${esc(label)}</span>${ib("copyTag:" + i, "copy", "Copy tag " + label)}${ib("addPath:" + i, "plus", "Add to model " + label)}</div>`
        )
        .join("") +
      (found.length ? "" : "No matches. ") +
      (max === 3 ? button("deeper", "", "Search deeper", "link") : "");
    $("#schemaHits").onclick = (e) => {
      const [a, i] = e.target.closest("button")?.dataset.do.split(":") || [];
      if (a === "deeper") {
        max = 5;
        results();
        $("#schemaSearch").focus();
      }
      if (a === "copyTag") copyText("{{" + found[i].label + "}}");
      if (a === "addPath") {
        const { path, f } = found[i];
        let p = nodes[0];
        for (const spec of path) {
          p =
            children(p).find(
              (c) => c.rel === spec.rel && c.kind === spec.kind
            ) || addNode(p, spec);
          if (!p) return;
        }
        if (f && !p.fields.includes(f)) p.fields.push(f);
        commitNode(p);
      }
    };
  }
  dialog.oninput = results;
  results();
}
function historyPanel() {
  return (
    `<section>${sectionTitle("Model versions", button("compare", "file-diff", "Compare", "link"))}<small>Published templates stay pinned until an author switches version and republishes.</small></section>` +
    model.versions
      .map(
        (v) =>
          `<section><strong>v${v.v} · ${v.date}</strong>${esc(v.note)}<details><summary>Templates using this version (${dm.usage(model, v.v).length})</summary>${modelUsers(model, v.v)}</details><div class="row">${button("viewVersion:" + v.v, "eye", "View")}${button("restore:" + v.v, "restore", "Restore as draft")}</div></section>`
      )
      .join("") +
    (model.versions.length
      ? ""
      : "<section>No published versions yet.</section>")
  );
}
const version = (v) => model.versions.find((x) => x.v === +v) || model;
function diffNodes(a, b) {
  const changes = [];
  for (const x of a) {
    const y = b.find((n) => n.id === x.id);
    if (!y) changes.push(["Removed", x.alias, ""]);
    else {
      const props = Object.keys({ ...x, ...y }).filter(
        (k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])
      );
      if (props.length)
        changes.push([
          "Changed",
          x.alias,
          props
            .map(
              (k) =>
                k + " · " + JSON.stringify(x[k]) + " → " + JSON.stringify(y[k])
            )
            .join(", ")
        ]);
    }
  }
  for (const y of b)
    if (!a.some((x) => x.id === y.id)) changes.push(["Added", y.alias, ""]);
  return changes;
}
function compareModels() {
  const all = [
    ["draft", "Current draft"],
    ...model.versions.map((v) => [v.v, "Version " + v.v])
  ];
  show(
    "Compare versions",
    `<div class="row">${select("Original", all, all[1]?.[0])}${icon("arrow-right")}${select("Compare to", all, "draft")}</div><div id="changes"></div>`
  );
  function diff() {
    const a = version(control("Original").value),
      b = version(control("Compare to").value);
    const changes = diffNodes(a.nodes, b.nodes);
    $("#changes").innerHTML =
      changes
        .map(
          ([kind, name, props]) =>
            `<p><b class="${kind === "Added" ? "ok" : kind === "Removed" ? "danger" : "warn"}">${kind}</b> · ${esc(name)}<br><small>${esc(props)}</small></p>`
        )
        .join("") || "<p>No node changes.</p>";
  }
  dialog.onchange = diff;
  diff();
}
function reviewModel() {
  const v = (model.versions[0]?.v || 0) + 1;
  const changes = diffNodes(model.versions[0]?.nodes || [], nodes);
  const warnings = nodes.filter(warning);
  const users = dm.usage(model);
  show(
    "Publish " + model.name + " v" + v,
    `<p>${["Added", "Removed", "Changed"].map((k) => changes.filter((c) => c[0] === k).length + " " + k.toLowerCase()).join(" · ")}</p><p class="${warnings.length ? "warn" : "ok"}">${icon(warnings.length ? "alert-triangle" : "circle-check")} Validation · ${warnings.length} budget warning${warnings.length === 1 ? "" : "s"}</p><strong>Template compatibility</strong>${users.map((t) => `<div class="row between dmResult"><span>${esc(t.name)} · v${t.v} → v${v}</span>${t.i === 1 && !nodes.some((n) => n.alias === "Services") ? '<details class="warn"><summary>2 field warnings</summary>Services.Quantity<br>Services.UnitPrice</details>' : '<b class="ok">OK</b>'}</div>`).join("") || "<p>No published templates use this model yet.</p>"}<p>Published templates keep their pinned version until you switch versions in Studio and republish each template.</p>${label("Publish note", txt("note", "", "required autofocus maxlength=180"))}`,
    button("publishModel", "upload", "Publish", "primary")
  );
}
function publishModel() {
  if (!control("note").reportValidity() || !control("note").value.trim())
    return;
  const v = (model.versions[0]?.v || 0) + 1;
  model.versions.unshift({
    v,
    nodes: structuredClone(nodes),
    strict: model.strict,
    note: control("note").value.trim(),
    date: new Date().toLocaleDateString("en-US")
  });
  model.dirty = false;
  savedLocally = saveModels();
  dialog.close();
  inspectorTab = "History";
  modelHeader();
  drawBuilder();
  focusAction("inspector:History");
  toast("Published v" + v + " · Template pins unchanged");
}
