// Bind a draft to a snapshot. Publishing the template copies the binding with
// the rest of its state. Editing the model never mutates that snapshot.
const studioModel = (() => {
  const dm = dataModels,
    baseFields = { ...fields };
  window.addEventListener("storage", (event) => {
    if (event.key !== "od-reference-models-v1") return;
    dm.models.splice(0, dm.models.length, ...loadData("models-v1", dm.models));
    sync();
    if (!testing() && !preview() && !s.word && leftTab === "Fields") tree();
  });
  let snapshot, model;
  function sync() {
    model = dm.find(s.binding?.id);
    snapshot = model?.versions.find((x) => x.v === s.binding.v);
    for (const k of Object.keys(fields))
      if (!Object.hasOwn(baseFields, k)) delete fields[k];
    if (!snapshot) return;
    for (const n of snapshot.nodes) {
      const path = dm.tagPath(snapshot.nodes, n);
      const names = ["rollup", "computed"].includes(n.kind)
        ? [path]
        : n.fields.map((f) => [path, f].filter(Boolean).join("."));
      for (const name of names)
        if (!Object.hasOwn(fields, name))
          fields[name] = {
            name: name.split(".").at(-1),
            ic: "braces",
            group: n.alias
          };
    }
  }
  const bound = () => !!snapshot;
  const href = () =>
    `datamodel.html?c__modelId=${encodeURIComponent(model.id)}`;
  const openLink = () =>
    `<a href="${href()}" target="_blank" rel="noopener">Open model ${icon("external-link", 14)}</a>`;
  const selected = () => (bound() ? model.id + "." + snapshot.v : "");
  function binding() {
    const choices = dm.models
      .filter((m) => m.object === s.root)
      .flatMap((m) =>
        m.versions.map((v) => [m.id + "." + v.v, m.name + " v" + v.v])
      );
    return `<div class="binding">${label("Data model", select("modelVersion", [["", "None"], ...choices], selected()))}<small id="compatibility">${bound() ? "Using " + esc(model.name) + " v" + snapshot.v + ". " : ""}Publishing pins this version. Later model releases leave published templates unchanged.</small>${bound() ? openLink() : ""}<a href="datamodels.html?new=1&template=${key}" target="_blank" rel="noopener">Create a model from this template</a></div>`;
  }
  function checkVersion() {
    const [id, v] = value("modelVersion").split(".");
    const target = dm.find(id)?.versions.find((x) => x.v === +v);
    const missing =
      snapshot?.nodes.filter(
        (n) =>
          s.html.includes(n.alias + ".") &&
          !target?.nodes.some((t) => t.alias === n.alias)
      ) || [];
    $("#compatibility").textContent = !target
      ? "Remove the binding from this draft."
      : missing.length
        ? "Check these paths before republishing · " +
          missing.map((n) => n.alias).join(", ")
        : "Compatible with the sample tags. Only this draft will change.";
  }
  function apply() {
    const [id, v] = value("modelVersion").split(".");
    s.binding = id ? { id, v: +v } : null;
  }
  function panel(q) {
    if (!bound()) return "";
    const rows = snapshot.nodes;
    function branch(n) {
      const path = dm.tagPath(rows, n);
      const scalar = ["rollup", "computed"].includes(n.kind);
      const pinned = scalar ? [path] : n.fields;
      const tag = (f) => (scalar ? path : [path, f].filter(Boolean).join("."));
      const hit = (f) => !q || tag(f).toLowerCase().includes(q);
      const next = rows
        .filter((x) => x.parent === n.id)
        .map(branch)
        .join("");
      const buttons = pinned
        .filter(hit)
        .map((f) =>
          button(
            "modelField:" + tag(f),
            "braces",
            esc(f),
            "field",
            "Insert " + tag(f)
          )
        )
        .join("");
      if (q && !next && !buttons && !path.toLowerCase().includes(q)) return "";
      if (scalar) return buttons;
      const name = (n.kind === "query" ? "$Data." : "") + n.alias;
      const color = dm.many(n) ? "list" : "arrow-up";
      return `<details ${q || !n.id || n.alias === "HardwareLines" ? "open" : ""}><summary title="${esc(n.description || path)}">${icon(n.id ? color : "database", 15)} ${esc(name)}</summary><div class="nested">${dm.many(n) ? `<div class="row">${button("modelLoop:" + n.id, "", "Insert loop", "link")}${button("modelTable:" + n.id, "", "Insert table", "link")}</div>` : ""}${buttons}${next}</div></details>`;
    }
    return `<div class="modelFields"><div class="binding"><strong>${icon("database")} ${esc(model.name)} · v${snapshot.v}</strong>${model.versions[0].v > snapshot.v ? '<small class="warn">Version ' + model.versions[0].v + " available</small>" : ""}${button("switchModel", "arrows-right-left", "Switch model version", "outline")}${openLink()}</div><b>From the model</b>${branch(rows[0]) || "<p>No matching model fields</p>"}${snapshot.strict ? "" : "<b>All fields</b>"}</div>`;
  }
  function insert(path) {
    const area = $(".editor textarea");
    const stack = [];
    if (mode === "HTML")
      for (const match of area.value
        .slice(0, area.selectionStart)
        .matchAll(/{{(#each\s+([\w.$]+)|\/each)}}/g)) {
        if (match[2]) stack.push(match[2]);
        else stack.pop();
      }
    const prefix = stack.join(".") + ".";
    if (stack.length)
      path = path.startsWith(prefix)
        ? path.slice(prefix.length)
        : "../".repeat(stack.length) + path;
    insertField(path);
  }
  const lists = () => snapshot?.nodes.filter(dm.many) || [];
  function repeat(id, table, replace = false) {
    const n = lists().find((x) => x.id === +id);
    const path = dm.tagPath(snapshot.nodes, n);
    const cols = (n.fields.length ? n.fields : ["Name"])
      .slice(0, 4)
      .map((f) => [f, f]);
    const html = table
      ? lineTable(cols, "", 0, true, false, path)
      : `{{#each ${path}}}<p>{{${cols[0][0]}}}</p>{{/each}}`;
    if (replace) update(html, "repeat", "repeat");
    else if (mode === "HTML") insertField("", html);
    else add(table ? "repeat" : "text", html);
  }
  function source() {
    return lists().map((n) => [
      "modelSource:" + n.id,
      "list",
      dm.tagPath(snapshot.nodes, n) + (n.limit ? " · max " + n.limit : "")
    ]);
  }
  function sourceName(b) {
    const path = tableInfo(b).source;
    return path === "OpportunityLineItems"
      ? "Opportunity Line Items"
      : esc(path);
  }
  function repeatNode(b) {
    const source = tableInfo(b).source;
    return lists().find((x) => dm.tagPath(snapshot.nodes, x) === source);
  }
  function columnChoices(b) {
    const node = repeatNode(b);
    if (node?.fields.length) return node.fields.map((f) => [f, f]);
    if (groups[2]) return groups[2][3].map(([v, n]) => [v, n]);
    return tableInfo(b).cols;
  }
  function repeatInfo(b) {
    const n = repeatNode(b);
    if (!n) return "";
    return (
      '<div class="binding"><small>' +
      esc(n.filters.map((f) => f.join(" ")).join(" · ") || "All rows") +
      " · " +
      (n.limit ? "Max " + n.limit : "No limit") +
      "</small>" +
      openLink() +
      "</div>"
    );
  }
  function budget() {
    if (!snapshot || testing() || readOnly) return "";
    return button(
      "modelBudget",
      "database",
      "Data · " + dm.queries(snapshot.nodes) + " queries",
      "link"
    );
  }
  function showBudget() {
    modal(
      "Data budget",
      `<p>${esc(model.name)} v${snapshot.v} · ${dm.queries(snapshot.nodes)} queries / 85</p><p>Estimated for the full model. Generation loads only fields used by this template.</p><div class="binding">${openLink()}</div>`
    );
  }
  return {
    columnChoices,
    repeatInfo,
    sync,
    bound,
    binding,
    apply,
    checkVersion,
    panel,
    insert,
    repeat,
    source,
    sourceName,
    budget,
    showBudget,
    strict: () => snapshot?.strict
  };
})();
