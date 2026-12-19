// Render actual first pages from the same blocks and fictional records as Studio.
function paper(state, page = 1) {
  const row = { ...records[record] };
  if (state.root === "Account") row.Name = row["Account.Name"];
  if (state.root === "Contact") row.Name = "Jo Lin";
  const blocks = parse(state.html).filter(
    (b) => b.kind !== "break" && b.page === page
  );
  return `<div class="sheet"><div class="paper">${blocks.map((b) => `<div class="block ${b.kind}"><div class="content">${clean(fill(b.html, row))}</div></div>`).join("")}</div></div>`;
}
const sortedLibrary = () =>
  [...library].sort(
    (a, b) => a.updated - b.updated || (b.edited || 0) - (a.edited || 0)
  );
const editorUrl = (item) => "studio.html?id=" + library.indexOf(item);
function age(item) {
  const n = item.updated;
  return n === 0
    ? "Just now"
    : n < 60
      ? n + " min ago"
      : Math.floor(n / 60) + " hr ago";
}
function statusName(item) {
  return !item.versions.length
    ? "Not published"
    : !item.state.active
      ? "Inactive"
      : item.live
        ? "Live"
        : "Draft changes";
}
function card(item, compact = false) {
  const { state } = item,
    id = library.indexOf(item),
    status = statusName(item);
  return `<article class="template">
   <a href="${editorUrl(item)}" aria-label="Open ${esc(state.name)}">
   <div class="thumbnail preview" aria-hidden="true">${paper(state)}</div>
   <div class="caption"><strong>${esc(state.name)}</strong><small>${state.root} &nbsp;·&nbsp; ${age(item)}</small></div></a>
   <span class="state ${status.split(" ")[0]}">${status}</span>
   ${compact ? "" : ib("actions:" + id, "dots", "Actions for " + state.name)}
   ${state.word ? '<span class="type">' + icon("file-type-docx", 15) + " Word</span>" : ""}
   </article>`;
}
function saveLibrary() {
  if (saveData("library", library)) return true;
  show(
    "Storage unavailable",
    "Allow local storage in this browser to keep changes between pages."
  );
  return false;
}
function gallery() {
  const empty = params.has("empty");
  const filters = loadData("filters", []);
  main.innerHTML =
    heading(
      "Templates",
      link(
        empty ? "gallery.html" : "gallery.html?empty=1",
        empty ? "View library" : "Empty state",
        "eye",
        "subtle"
      ) + newButton()
    ) +
    (empty
      ? `<div class="panel empty">${icon("files", 42)}<h2>No templates yet</h2><p>Start with a ready-made quote, agreement or letter, then adapt it to your records.</p>${button("install", "download", "Install sample templates", "primary")}</div>`
      : `<div class="filters row"><div class="search">${icon("search")}<input type="search" aria-label="Search templates" placeholder="Search templates" id="query"></div>
 ${select("Object", ["All objects", ...new Set(library.map((item) => item.state.root))], filters[0])}${select("Status", ["All statuses", "Live", "Draft changes", "Not published", "Inactive"], filters[1])}
 <span class="grow" id="count" role="status"></span>${icon("arrows-sort")}${select("Sort", ["Recently edited", "Name A–Z", "Name Z–A"], filters[2])}</div>
 <div id="results"></div><div popover id="cardMenu"></div>`);
  function results() {
    const q = $("#query").value.trim().toLowerCase(),
      [object, status, sort] = $$("select", main).map((el) => el.value);
    saveData("filters", [object, status, sort]);
    const items = sortedLibrary().filter(
      (item) =>
        item.state.name.toLowerCase().includes(q) &&
        (object === "All objects" || object === item.state.root) &&
        (status === "All statuses" || status === statusName(item))
    );
    if (sort.startsWith("Name"))
      items.sort(
        (a, b) =>
          a.state.name.localeCompare(b.state.name) *
          (sort === "Name A–Z" ? 1 : -1)
      );
    $("#count").textContent =
      items.length + (items.length === 1 ? " template" : " templates");
    $("#results").innerHTML = items.length
      ? items.map((item) => card(item)).join("")
      : `<div class="empty panel"><h2>No matching templates</h2>${button("clear", "refresh", "Clear filters", "outline")}</div>`;
  }
  if (!empty) {
    results();
    $(".filters").oninput = results;
    $("#cardMenu").onkeydown = (e) => {
      if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      const choices = $$("a,button:enabled", e.currentTarget);
      choices[
        (choices.indexOf(e.target) +
          (e.key === "ArrowDown" ? 1 : -1) +
          choices.length) %
          choices.length
      ].focus();
    };
  }
  main.onclick = (e) => {
    const target = e.target.closest("[data-do]");
    if (!target) return;
    const [action, id] = target.dataset.do.split(":"),
      item = library[id],
      menu = $("#cardMenu");
    menu?.hidePopover();
    if (action === "clear") {
      saveData("filters", []);
      gallery();
      $("#query").focus();
    }
    if (action === "install") {
      for (const sample of examples)
        if (!library.some((i) => i.state.name === sample.state.name))
          library.push(structuredClone(sample));
      if (saveLibrary()) location.href = "gallery.html?installed=1";
    }
    if (action === "actions") {
      menu.innerHTML =
        link(editorUrl(item), "Open", "pencil") +
        button("duplicate:" + id, "copy", "Duplicate") +
        button(
          "activate:" + id,
          "circle-check",
          item.state.active ? "Deactivate" : "Activate",
          "",
          "",
          item.versions.length ? "" : "disabled"
        ) +
        link("gallery.html?record=" + id, "Open record", "external-link");
      if (!item.versions.length)
        menu.innerHTML += "<small>Publish before activating.</small>";
      menu.showPopover({ source: target });
      const rect = target.getBoundingClientRect();
      menu.style.left = rect.right - menu.offsetWidth + "px";
      menu.style.top =
        (rect.bottom + menu.offsetHeight + 8 > innerHeight
          ? rect.top - menu.offsetHeight - 5
          : rect.bottom + 5) + "px";
      $("a", menu).focus();
    }
    if (action === "duplicate") {
      show(
        "Duplicate template",
        `<p>${item.state.root} · ${item.state.word ? "Word" : "HTML"}</p>
      ${label("Template name", `<input id="copyName" required autofocus pattern=".*\\S.*" maxlength="64" value="Copy of ${esc(item.state.name)}">`)}
      <p>The copy starts as an unpublished draft with its own version history.</p>`,
        button("copyTemplate", "copy", "Create copy", "primary")
      );
      $("[data-do=copyTemplate]").onclick = () => {
        if (!$("#copyName").reportValidity()) return;
        const copy = base($("#copyName").value.trim(), item.state.html);
        copy.state = { ...item.state, name: copy.state.name, active: false };
        copy.updated = 0;
        createTemplate(copy);
      };
    }
    if (action === "activate") {
      item.state.active = !item.state.active;
      if (saveLibrary()) {
        results();
        toast(
          item.state.active ? "Template activated" : "Template deactivated"
        );
        if ($("[data-do='actions:" + id + "']")) focusAction("actions:" + id);
        else $("#query").focus();
      }
    }
  };
  if (params.has("new")) newTemplate();
  if (params.has("installed")) toast("Sample templates installed");
  const item = params.has("record") && library[Number(params.get("record"))];
  if (item)
    show(
      item.state.name,
      `<p>Document Template record</p><dl>${[
        ["Object", item.state.root],
        ["Type", item.state.word ? "Word" : "HTML"],
        ["Active", item.state.active ? "Yes" : "No"],
        ["Published version", item.versions[0]?.n ?? "None"],
        ["File name", item.state.filename]
      ]
        .map(([key, v]) => `<dt>${key}</dt><dd>${esc(v)}</dd>`)
        .join("")}</dl>`,
      link(editorUrl(item), "Open in Studio", "pencil", "primary")
    );
}
function newTemplate() {
  show(
    "New template",
    `<div class="choices">${[
      ["file-plus", "Start blank", "Create a design in Studio."],
      ["layout-grid", "From a sample", "Adapt a ready-made design."],
      ["file-type-docx", "From Word", "Use a .docx file or try an example."]
    ]
      .map(
        ([ic, name, desc], i) =>
          `<button data-choice="${i}">${icon(ic, 26)}<span><strong>${name}</strong><small>${desc}</small></span>${icon("chevron-right")}</button>`
      )
      .join("")}</div>`
  );
  $$("[data-choice]").forEach((b, i) => (b.onclick = () => configure(i)));
  $("[data-choice]").focus();
}
function configure(choice) {
  const sample = choice === 1,
    word = choice === 2;
  const roots = ["Opportunity", "Account", "Contact"];
  show(
    word ? "Start from Word" : sample ? "Start from a sample" : "Start blank",
    `<div class="form">
 ${
   sample
     ? label(
         "Sample",
         select(
           "Sample",
           examples.flatMap((item, i) =>
             item.state.word ? [] : [[i, item.state.name]]
           ),
           0
         )
       )
     : ""
 }
 ${word ? label("Word document (.docx, up to 10 MB)", '<input type="file" accept=".docx" id="upload">') + "<small>Leave empty to try the included project agreement. Use fictional data only.</small>" + label("Template type", select("Template type", ["Convert to editable HTML", "Keep as a Word template"])) : ""}
 ${label("Template name", `<input id="name" autofocus required pattern=".*\\S.*" maxlength="55" value="${word ? "Project agreement" : sample ? "Opportunity Quote copy" : ""}">`)}
 ${label("Object", select("Object", roots, roots[0], sample ? "disabled" : ""))}
 ${word ? "" : `<div class="split">${label("Page size", select("Page size", ["A4", "Letter", "Legal", "A3"]))}${label("Orientation", select("Orientation", ["Portrait", "Landscape"]))}</div>`}
 <span id="message" role="alert" class="danger"></span></div>`,
    button("back", "chevron-left", "Back") +
      button("next", "", word ? "Review import" : "Create template", "primary")
  );
  const field = (name) => $("[data-key='" + name + "']", dialog);
  if (sample)
    field("Sample").onchange = () => {
      const state = examples[field("Sample").value].state;
      $("#name").value = state.name + " copy";
      field("Object").value = state.root;
    };
  $("[data-do=back]").onclick = newTemplate;
  $("[data-do=next]").onclick = async (e) => {
    if (!$("#name").reportValidity()) return;
    const item = base(
      $("#name").value.trim(),
      sample ? examples[field("Sample").value].state.html : section("text")
    );
    item.state.root = field("Object").value;
    item.state.filename = item.state.name + "-{{Name}}";
    item.updated = 0;
    if (!word) {
      item.state.size = field("Page size").value;
      item.state.orientation = field("Orientation").value;
      return createTemplate(item);
    }
    const file = $("#upload").files[0],
      next = e.currentTarget;
    next.disabled = true;
    item.state.word = field("Template type").selectedIndex === 1;
    if (item.state.word) item.state.format = "Word";
    try {
      item.state.html = file
        ? await readWord(file)
        : section(
            "text",
            "<h1>Project agreement</h1>\n<p>Prepared for {{Account.Name}} by {{Owner.Name}}</p>\n<p>Project: {{Name}}</p>\n<p>Site lead: {{SiteLead}}</p>\n<p>Delivery: {{CloseDate}}</p>"
          );
      if (dialog.open && next.isConnected)
        reviewImport(
          item.state,
          file?.name || "Project agreement.docx",
          show,
          () => configure(2),
          () => createTemplate(item)
        );
    } catch (err) {
      if (next.isConnected) {
        $("#message").textContent = err.message;
        next.disabled = false;
      }
    }
  };
}
function createTemplate(item) {
  item.edited = Date.now();
  library.push(item);
  if (saveLibrary()) location.href = editorUrl(item);
}
