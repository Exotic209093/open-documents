const dm = dataModels;
const modelUrl = (m) => "datamodel.html?c__modelId=" + encodeURIComponent(m.id);
const saveModels = () => saveData("models-v1", dm.models);
const modelState = (m) =>
  m.versions.length
    ? `Live v${m.versions[0].v}${m.dirty ? ", draft changes" : ""}`
    : "Not published";
const modelTile = (o) =>
  obj(
    ...({
      Opportunity: ["trophy", "gold"],
      Account: ["building", "blue"],
      Contact: ["user", "purple"],
      Case: ["briefcase", "green"]
    }[o] || ["database", "blue"])
  );
const modelUsers = (m, v) =>
  dm
    .usage(m, v)
    .map((t) =>
      link(
        "studio.html?id=" + t.i,
        esc(t.name) + " · v" + t.v,
        "file-text",
        "dmLink"
      )
    )
    .join("") || "<p>No templates pinned to this version.</p>";
const control = (k) => $('[data-key="' + k + '"]');
const matches = (text, q) =>
  text.toLowerCase().includes(q.trim().toLowerCase());
const depth = (m) =>
  Math.max(...m.nodes.map((n) => dm.path(m.nodes, n).length - 1));
const objectChoices = ["Opportunity", "Account", "Contact", "Case"];

// Translate simple dotted tags and nested each blocks to editable sample nodes.
function fromTemplate({ root, html }) {
  const nodes = [dm.root(root)],
    stack = [nodes[0]];
  nodes[0].fields = [];
  for (const [, expr] of html.matchAll(/{{(.*?)}}/g)) {
    if (expr === "/each") {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (expr.startsWith("/") || expr === "else") continue;
    const [helper, arg] = expr.trim().split(/\s+/);
    const loop = helper === "#each",
      tokens = (arg || helper).replace(/^\(+/, "").split(".");
    if (!tokens.every((t) => /^[A-Za-z][A-Za-z0-9_]*$/.test(t))) continue;
    let p = stack.at(-1);
    const field = loop ? null : tokens.pop();
    for (const rel of tokens) {
      let child = nodes.find((x) => x.parent === p.id && x.alias === rel);
      if (!child) {
        const spec = ["lookup", "list"]
          .flatMap((k) => dm.relations(p.object, k))
          .find((r) => r.rel === rel);
        child = dm.node(
          nodes.length,
          p.id,
          spec?.kind || (loop ? "list" : "lookup"),
          rel,
          spec?.object || rel,
          { fields: [] }
        );
        nodes.push(child);
      }
      p = child;
    }
    if (loop) stack.push(p);
    else if (field && !p.fields.includes(field)) p.fields.push(field);
  }
  return nodes;
}
function modelGallery() {
  if (params.get("c__modelId"))
    return location.replace(modelUrl({ id: params.get("c__modelId") }));
  const newButton = button("createModel", "plus", "New model", "primary");
  main.innerHTML =
    heading(
      "Data models",
      newButton,
      "<p class='muted'>Define the records and fields your templates share.</p>"
    ) +
    `<div class="row filters"><div class="search">${icon("search")}<input type="search" id="query" placeholder="Search models" aria-label="Search models"></div>${select("Object", ["All objects", ...objectChoices])}${select("Status", ["All statuses", "Published", "Draft changes", "Not published"])}<span class="grow"></span>Sort by ${select("Sort", ["Last edited", "Name", "Most used"])}<small role="status" id="count"></small></div><div id="modelRows"></div>`;
  function results() {
    const items = dm.models.filter(
      (m) =>
        matches(
          [m.name, m.object, m.description].join(" "),
          $("#query").value
        ) &&
        (!control("Object").selectedIndex ||
          control("Object").value === m.object) &&
        [true, m.versions.length, m.dirty, !m.versions.length][
          control("Status").selectedIndex
        ]
    );
    if (control("Sort").selectedIndex === 1)
      items.sort((a, b) => a.name.localeCompare(b.name));
    if (control("Sort").selectedIndex === 2)
      items.sort((a, b) => dm.usage(b).length - dm.usage(a).length);
    $("#count").textContent =
      items.length + " model" + (items.length === 1 ? "" : "s");
    $("#modelRows").innerHTML =
      items
        .map((m) => {
          const count = dm.usage(m).length;
          return `<article class="panel modelRow"><a href="${modelUrl(m)}">${modelTile(m.object)}<span><b>${esc(m.name)}</b><small>${m.object}</small></span></a><span class="state ${m.versions.length ? "Live" : ""}">${modelState(m)}</span><span>${m.nodes.length} nodes<small>Depth ${depth(m)}</small></span><span>${dm.queries(m.nodes)} queries</span>${button("usage:" + m.id, "files", "Used by " + count + " template" + (count === 1 ? "" : "s"), "link")}<small>${m.edited}</small>${ib("options:" + m.id, "dots", m.name + " actions")}</article>`;
        })
        .join("") ||
      (dm.models.length
        ? "<p>No matching models. Try another name or filter.</p>"
        : `<section class="panel"><h2>No data models yet</h2><p>A data model describes the data your templates use, including lookups, lists, filters and records found by criteria.</p>${newButton} ${button("fromTags", "", "Create from a template", "outline")}</section>`);
  }
  main.oninput = results;
  results();
  function create(start = "Blank") {
    const template = library[params.get("template")]?.state;
    show(
      "New model",
      `<div class="dmForm">${label("Name", txt("modelName", template ? template.name + " data" : "", "required autofocus maxlength=55"))}${label("Root object", select("root", objectChoices, template?.root))}${label("Start from", select("start", ["Blank", "A template’s fields", "A sample"], start))}<div id="source"></div></div>`,
      button("make", "", "Create", "primary")
    );
    function source() {
      const choices = library.flatMap((t, i) =>
        t.state.root === control("root").value ? [[i, t.state.name]] : []
      );
      const tagged = control("start").selectedIndex === 1;
      $("#source").innerHTML = tagged
        ? choices.length
          ? label(
              "Template",
              select("template", choices, params.get("template"))
            )
          : "No templates for this object."
        : "";
      $('[data-do="make"]').disabled = tagged && !choices.length;
    }
    dialog.onchange = source;
    source();
  }
  document.addEventListener("click", (e) => {
    const [a, id] = e.target.closest("[data-do]")?.dataset.do.split(":") || [];
    const m = dm.find(id);
    if (a === "createModel" || a === "fromTags")
      create(a === "fromTags" ? "A template’s fields" : "Blank");
    if (a === "usage") show("Templates using " + m.name, modelUsers(m));
    if (a === "options") {
      const used =
        dm.usage(m).length || library.some((t) => t.state.binding?.id === m.id);
      show(
        m.name,
        `<div class="dmForm">${link(modelUrl(m), "Open", "external-link", "outline")}${button("duplicate:" + id, "copy", "Duplicate", "outline")}${button("export:" + id, "download", "Export", "outline")}${button("delete:" + id, "trash", "Delete", "danger", "Delete", used ? "disabled" : "")}${used ? "<small>Remove all template bindings before deleting this model.</small>" : ""}</div>`
      );
    }
    if (a === "delete")
      show(
        "Delete " + m.name + "?",
        "This removes its local drafts and versions.",
        button("remove:" + id, "trash", "Delete", "outline danger")
      );
    if (a === "remove") {
      dm.models.splice(dm.models.indexOf(m), 1);
      saveModels();
      dialog.close();
      results();
      main.focus();
    }
    if (a === "export") {
      const el = document.createElement("a");
      el.href = URL.createObjectURL(
        new Blob([JSON.stringify(m, null, 2)], { type: "application/json" })
      );
      el.download = "model.json";
      el.click();
      setTimeout(() => URL.revokeObjectURL(el.href), 500);
    }
    if (a === "make" || a === "duplicate") {
      if (
        !m &&
        (!control("modelName").reportValidity() ||
          !control("modelName").value.trim())
      )
        return;
      const object = m?.object || control("root").value;
      const nodes = m
        ? structuredClone(m.nodes)
        : control("start").selectedIndex === 1
          ? fromTemplate(library[control("template").value].state)
          : control("start").selectedIndex === 2
            ? dm.sample(object)
            : [dm.root(object)];
      const draft = {
        id: String(Date.now()),
        object,
        name: m ? m.name + " copy" : control("modelName").value.trim(),
        nodes,
        versions: [],
        dirty: true,
        edited: "Just now",
        description: m?.description || "",
        strict: m?.strict
      };
      dm.models.unshift(draft);
      if (saveModels()) location.href = modelUrl(draft);
      else {
        dm.models.shift();
        $("#source")?.replaceChildren("Enable local storage to create models.");
      }
    }
  });
  if (params.has("new"))
    create(params.has("template") ? "A template’s fields" : "Blank");
}

// Builder selection, expansion and preview state are shared by both trees.
let savedLocally = true,
  model,
  nodes,
  selectedNode,
  expanded,
  view = "Graph",
  rail = "Outline",
  inspectorTab = "Node",
  drawer = "",
  zoomLevel = 1,
  focusPath = false,
  previewIndex = 0,
  ran = false,
  railOpen = true;
const children = (n) => nodes.filter((x) => x.parent === n.id);
const byId = (id) => nodes.find((x) => x.id === Number(id));
const ancestry = (n) => dm.path(nodes, n);
const displayName = (n) => (n.kind === "query" ? "$Data." : "") + n.alias;
const kindLabel = {
  root: "Root",
  lookup: "Lookup",
  list: "List",
  poly: "Polymorphic",
  junction: "Junction",
  query: "Found by criteria",
  recursive: "Recursive",
  rollup: "Rollup",
  computed: "Computed"
};
const glyph = (n) =>
  ({
    root: "trophy",
    lookup: "arrow-up",
    list: "list",
    poly: "arrows-split",
    junction: "layers-linked",
    query: "search",
    recursive: "arrow-loop-right",
    rollup: "math-function",
    computed: "function"
  })[n.kind];
const tone = (n) =>
  dm.many(n)
    ? "violet"
    : n.kind === "lookup" || n.kind === "poly"
      ? "blue"
      : "";
const query = (n) => "Q" + dm.step(nodes, n);
const warning = (n) => dm.many(n) && !n.limit && n.kind !== "recursive";
const branchOpen = (n) =>
  expanded.has(n.id) &&
  (!focusPath || (n !== selectedNode && ancestry(selectedNode).includes(n)));
function visibleNodes(n = nodes[0]) {
  return [
    n,
    ...(branchOpen(n)
      ? children(n)
          .filter((x) => !focusPath || ancestry(selectedNode).includes(x))
          .flatMap(visibleNodes)
      : [])
  ];
}
function modelHeader() {
  $("header").innerHTML =
    `<a class="row dmBack" href="datamodels.html">${icon("chevron-left")} Data models</a>${sep}${modelTile(model.object)}${button("rename", "", `<span>${esc(model.name)}</span>${icon("chevron-down", 14)}`, "filename", model.name)}<small class="dmWide">${model.object}</small><span class="badge">${modelState(model)}</span><small class="saveModel dmWide">${icon(savedLocally ? "cloud-check" : "cloud-off", 15)} ${savedLocally ? "Saved locally" : "In memory"}</small><span class="grow"></span>${button("schema", "search", "Find relationship <kbd>Ctrl K</kbd>", "outline", "Find relationship Ctrl K · Search fields and relationships")}${button("recordPicker", "database", esc(previewRecords()[previewIndex].name) + more, "outline", "Preview record · " + previewRecords()[previewIndex].name)}${ib("theme", document.body.classList.contains("dark") ? "sun" : "moon", "Switch theme")}${button("review", "upload", "Publish…", "primary")}`;
}
function modelBuilder() {
  model = dm.find(params.get("c__modelId") || "quote");
  if (!model) return location.replace("datamodels.html");
  nodes = model.nodes;
  selectedNode =
    byId(params.get("node") || (model.id === "quote" ? "4" : "0")) || nodes[0];
  expanded = new Set([
    0,
    ...ancestry(selectedNode)
      .slice(0, -1)
      .map((n) => n.id)
  ]);
  railOpen = innerWidth >= 1260;
  zoomLevel =
    innerWidth < 1130
      ? 0.86
      : innerWidth >= 1260 && innerWidth < 1350
        ? 0.9
        : 1;
  main.innerHTML = `<aside id="resources" aria-label="Model resources" tabindex="-1"></aside><div id="workspace"><div class="sideHead"></div><div id="surface" tabindex="0" aria-label="Relationships" role="tree"></div><div id="drawer" hidden></div></div><aside id="inspect" tabindex="-1" aria-label="Node inspector"></aside>`;
  modelHeader();
  drawBuilder();
  reveal();
  installBuilderEvents();
}
function saveModel() {
  model.dirty = true;
  model.edited = "Just now";
  dm.models.splice(dm.models.indexOf(model), 1);
  dm.models.unshift(model);
  savedLocally = saveModels();
  if (!savedLocally) toast("Saved in memory only");
  // Keep the button under the pointer when a text field commits on blur.
  $("header .badge").textContent = modelState(model);
  if ($("header .filename span").textContent !== model.name || !savedLocally)
    modelHeader();
}
function drawBuilder() {
  drawRail();
  $("#workspace .sideHead").innerHTML =
    tabs(["Graph", "Outline"], view, "view") +
    `<div class="row">${view === "Graph" ? ib("out", "minus", "Zoom out") + button("resetZoom", "", Math.round(zoomLevel * 100) + "%", "", Math.round(zoomLevel * 100) + "% · Reset zoom") + ib("in", "plus", "Zoom in") + button("fit", "", "Fit") + button("focus", "focus-2", "Focus", focusPath ? "link" : "", "Focus selected path", 'aria-pressed="' + focusPath + '"') + sep : ""}${button("preview", "eye", "Preview data", drawer ? "link" : "", "Preview data (Ctrl+Enter)", 'aria-expanded="' + !!drawer + '"')}</div>`;
  drawGraph();
  drawInspector();
  drawPreview();
  drawBudget();
}
function choose(n, target = "surface") {
  if (!n) return;
  selectedNode = n;
  ancestry(n)
    .slice(0, -1)
    .forEach((x) => expanded.add(x.id));
  if (inspectorTab === "History") inspectorTab = "Node";
  drawBuilder();
  const tree = document.getElementById(target) || $("#surface");
  tree.focus({ preventScroll: true });
  reveal();
}
function reveal() {
  for (const el of $$("[role=tree]")) {
    const item = $("#" + el.getAttribute("aria-activedescendant"));
    item?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
function treeAttrs(n, scope) {
  const open = children(n).length ? `aria-expanded="${branchOpen(n)}"` : "";
  return `role="treeitem" id="${scope}${n.id}" data-node="${n.id}" aria-selected="${n === selectedNode}" aria-level="${ancestry(n).length}" ${open}`;
}
function outline(scope) {
  return visibleNodes()
    .map(
      (n) =>
        `<div ${treeAttrs(n, scope)} class="dmItem row" style="padding-left:${6 + 16 * (ancestry(n).length - 1)}px" title="${esc(dm.tagPath(nodes, n) || model.object)}"><span data-do="toggle:${n.id}">${children(n).length ? icon(branchOpen(n) ? "chevron-down" : "chevron-right", 15) : ""}</span><span class="${tone(n)}">${icon(glyph(n), 16)}</span><span>${esc(displayName(n))}</span>${warning(n) ? '<span class="warn">' + icon("alert-triangle", 15) + "</span>" : ""}${scope === "surface" ? `<small>${kindLabel[n.kind]} · ${esc(n.object)} · ${query(n)}</small>` : ""}</div>`
    )
    .join("");
}
function drawRail() {
  const tools = [
    ["Outline", "list-tree"],
    ["Search", "search"],
    ["Rollups", "math-function"]
  ];
  $("#resources").innerHTML =
    `<div class="dmTools">${tools.map(([name, ic]) => button("rail:" + name, ic, "", "icon " + (rail === name && railOpen ? "active" : ""), name, 'aria-pressed="' + (railOpen && rail === name) + '"')).join("")}</div>` +
    (railOpen
      ? `<div class="railPane"><div class="sideHead"><strong>${rail}</strong>${ib("hideRail", "layout-sidebar", "Hide resources")}</div>${
          rail === "Outline"
            ? `<div id="outline" class="scroll" tabindex="0" role="tree" aria-label="Outline" aria-activedescendant="outline${selectedNode.id}">${outline("outline")}</div><small class="dmTotal">${nodes.length} nodes · Depth ${depth(model)}</small>`
            : rail === "Rollups"
              ? `<div class="dmForm">${nodes
                  .filter((n) => ["rollup", "computed"].includes(n.kind))
                  .map((n) => button("jump:" + n.id, glyph(n), esc(n.alias)))
                  .join(
                    ""
                  )}${button("rollup", "plus", "Add rollup", "outline")}${button("computed", "plus", "Computed value", "outline")}</div>`
              : `<div class="dmForm"><input id="findNode" type="search" placeholder="Search nodes" aria-label="Search nodes">${button("schema", "search", "Search schema", "outline")}<div id="nodeHits">${nodes.map((n) => button("jump:" + n.id, glyph(n), esc(displayName(n)), "", dm.tagPath(nodes, n) || model.object)).join("")}</div></div>`
        }</div>`
      : "");
}

function installBuilderEvents() {
  graphEvents();
  dialog.addEventListener("close", () => {
    dialog.className = "";
    dialog.onchange = null;
    dialog.oninput = null;
  });
  $("#inspect").onchange = (e) => {
    if (e.target.matches("[data-key],[data-pin]")) changeProperty(e.target);
  };
  $("#inspect").oninput = (e) => {
    if (e.target.dataset.key === "alias") aliasProblem(e.target);
  };
  $("#resources").oninput = (e) => {
    for (const el of $$("#nodeHits button"))
      el.hidden = !matches(el.textContent + " " + el.title, e.target.value);
  };
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-do]");
    const item = e.target.closest("[data-node]");
    const [a, v] = target?.dataset.do.split(":") || [];
    const n = selectedNode;
    if (!a && item)
      return choose(byId(item.dataset.node), item.closest("[role=tree]").id);
    const focus = () => target && focusAction(target.dataset.do);
    function edit(action) {
      action();
      saveModel();
      drawBuilder();
      if (control("alias")) control("alias").focus();
    }
    switch (a) {
      case "rename":
        show(
          "Rename model",
          label(
            "Name",
            txt("name", model.name, "required maxlength=55 autofocus")
          ),
          button("renamed", "", "Save", "primary")
        );
        break;
      case "renamed":
        if (control("name").value.trim()) {
          model.name = control("name").value.trim();
          saveModel();
          dialog.close();
          focusAction("rename");
        }
        break;
      case "schema":
        schemaSearch();
        break;
      case "recordPicker":
        pickRecord();
        break;
      case "rail":
        railOpen = !railOpen || rail !== v;
        rail = v;
        drawRail();
        focus();
        $("#findNode")?.focus();
        break;
      case "hideRail":
        railOpen = false;
        drawRail();
        focusAction("rail:" + rail);
        break;
      case "jump":
        choose(byId(v));
        break;
      case "view":
        view = v;
        drawBuilder();
        focus();
        reveal();
        break;
      case "out":
      case "in":
      case "resetZoom":
      case "fit":
        changeZoom({ out: -0.1, in: 0.1, fit: "fit", resetZoom: "reset" }[a]);
        focus();
        break;
      case "focus":
        focusPath = !focusPath;
        drawBuilder();
        focus();
        reveal();
        break;
      case "toggle": {
        const branch = byId(v);
        if (!children(branch).length) return;
        if (branchOpen(branch)) {
          expanded.delete(branch.id);
          if (ancestry(n).includes(branch)) selectedNode = branch;
        } else {
          focusPath = false;
          expanded.add(branch.id);
          if (hops(branch) > 2) {
            let p = branch;
            while (children(p).length === 1) {
              expanded.add(p.id);
              p = children(p)[0];
            }
          }
        }
        choose(branch, item?.closest("[role=tree]").id);
        break;
      }
      case "inspector":
        inspectorTab = v;
        drawInspector();
        focus();
        break;
      case "lookup":
      case "list":
        relationships(byId(v), a);
        break;
      case "query":
      case "rollup":
      case "computed":
        addSpecial(a);
        break;
      case "filter":
        edit(() => n.filters.push([fieldChoices(n)[0], "=", ""]));
        control("filterField" + (n.filters.length - 1)).focus();
        break;
      case "sort":
        edit(() => n.sort.push([fieldChoices(n)[0], "Asc"]));
        control("sortField" + (n.sort.length - 1)).focus();
        break;
      case "ref":
        edit(
          () =>
            (n.filters[v][2] = n.filters[v][2].startsWith("$Root.")
              ? ""
              : "$Root.Name")
        );
        control("value" + v).focus();
        break;
      case "removeFilter":
      case "removeSort":
        edit(() => n[a === "removeSort" ? "sort" : "filters"].splice(+v, 1));
        break;
      case "removeNode":
        show(
          "Remove " + n.alias + "?",
          "This also removes its descendants and dependent rollups.",
          button("confirmedRemove", "", "Remove", "outline danger")
        );
        break;
      case "confirmedRemove": {
        const parent = byId(n.parent);
        const keep = nodes.filter((x) => !ancestry(x).includes(n));
        nodes = model.nodes = keep.filter(
          (x) => x.kind !== "rollup" || keep.some((y) => y.id === x.of)
        );
        commitNode(parent);
        break;
      }
      case "review":
        reviewModel();
        break;
      case "publishModel":
        publishModel();
        break;
      case "compare":
        compareModels();
        break;
      case "viewVersion":
        show(
          "Version " + v,
          "<pre>" + esc(JSON.stringify(version(v), null, 2)) + "</pre>"
        );
        break;
      case "restore":
        show(
          "Restore v" + v + " as draft?",
          "This replaces the current draft. Template pins stay unchanged.",
          button("confirmedRestore:" + v, "restore", "Restore", "primary")
        );
        break;
      case "confirmedRestore":
        nodes = model.nodes = structuredClone(version(v).nodes);
        model.strict = version(v).strict;
        expanded = new Set([0]);
        commitNode(nodes[0]);
        break;
      case "run":
        previewIndex = +v;
        dialog.close();
        modelHeader();
        drawer = "Tree";
        ran = true;
        drawBuilder();
        focusAction("drawer:Tree");
        break;
      case "preview":
      case "closePreview":
        drawer = drawer ? "" : "Tree";
        ran = true;
        drawBuilder();
        focusAction(drawer ? "drawer:Tree" : "preview");
        break;
      case "drawer":
        drawer = v;
        drawPreview();
        focus();
        break;
      case "copyJSON":
        copyText(JSON.stringify(mergeSample(), null, 2));
        break;
      case "stats":
        model.stats = Object.fromEntries(nodes.map((x) => [x.id, rowCount(x)]));
        saveModel();
        toast("Saved counts for this record");
        break;
      case "showGraph":
        dialog.close();
        drawer = "";
        view = "Graph";
        choose(byId(v));
        break;
      case "budget":
        budgetPanel();
        break;
      case "fix":
        byId(v).limit = 50;
        saveModel();
        drawBuilder();
        if (dialog.open) budgetPanel();
        else choose(byId(v));
        break;
      case "keys":
        show(
          "Keyboard shortcuts",
          "<p>F6 cycles regions. Shift+F6 goes back.</p><p>Up and Down move between visible nodes. Right expands or visits the first child. Left collapses or visits the parent. Home and End jump to the ends.</p><p>Type to find a node. Enter inspects it. Use [ for lookups and ] for lists. Hold Shift with arrows to pan.</p><p>Ctrl or Cmd with K searches relationships. Ctrl or Cmd with Enter toggles preview.</p>"
        );
        break;
    }
  });
  let typed = "",
    last = 0;
  document.addEventListener("keydown", (e) => {
    if (dialog.open) return;
    const t = e.target,
      key = e.key,
      cmd = e.ctrlKey || e.metaKey;
    if (key === "F6") {
      const regions = $$(
        "header,#resources,#surface,#inspect,#drawer,footer"
      ).filter((el) => !el.hidden);
      const pos = regions.findIndex((el) => el.contains(t));
      e.preventDefault();
      regions[
        (pos + (e.shiftKey ? -1 : 1) + regions.length) % regions.length
      ].focus();
      return;
    }
    if (cmd && (key === "Enter" || key.toLowerCase() === "k")) {
      e.preventDefault();
      if (key === "Enter") $('[data-do="preview"]').click();
      else schemaSearch();
      return;
    }
    if (key === "Escape" && focusPath) {
      focusPath = false;
      drawBuilder();
      choose(selectedNode);
      return;
    }
    if (key === "Escape" && drawer) {
      $('[data-do="closePreview"]').click();
      return;
    }
    if (!t.matches("[role=tree]") || cmd || e.altKey) return;
    const list = visibleNodes(),
      pos = list.indexOf(selectedNode),
      n = selectedNode;
    if (e.shiftKey && key.startsWith("Arrow")) {
      e.preventDefault();
      $("#surface").scrollBy(
        ...{
          ArrowLeft: [-65, 0],
          ArrowRight: [65, 0],
          ArrowUp: [0, -65],
          ArrowDown: [0, 65]
        }[key]
      );
      return;
    }
    if (key === "Tab" || key === "Escape") return;
    const go = (x) => choose(x, t.id);
    const toggle = () => {
      const open = branchOpen(n);
      focusPath = false;
      if (open) expanded.delete(n.id);
      else expanded.add(n.id);
      go(n);
    };
    e.preventDefault();
    switch (key) {
      case "ArrowUp":
        go(list[pos - 1]);
        break;
      case "ArrowDown":
        go(list[pos + 1]);
        break;
      case "Home":
        go(list[0]);
        break;
      case "End":
        go(list.at(-1));
        break;
      case "ArrowLeft":
        if (branchOpen(n) && children(n).length) toggle();
        else if (n.id) go(byId(n.parent));
        break;
      case "ArrowRight":
        if (children(n).length && !branchOpen(n)) toggle();
        else go(children(n)[0]);
        break;
      case "Enter":
        inspectorTab = "Node";
        drawInspector();
        control("alias").focus();
        break;
      case " ":
        if (children(n).length) toggle();
        break;
      case "[":
      case "]":
        if (!["rollup", "computed"].includes(n.kind))
          relationships(n, key === "[" ? "lookup" : "list");
        break;
      default:
        if (key.length !== 1) return;
        typed = (Date.now() - last < 650 ? typed : "") + key.toLowerCase();
        last = Date.now();
        go(
          [...list.slice(pos + 1), ...list.slice(0, pos + 1)].find((x) =>
            x.alias.toLowerCase().startsWith(typed)
          )
        );
    }
  });
}
