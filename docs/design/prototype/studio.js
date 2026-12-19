const topbar = $("#top"),
  desk = $("#desk"),
  right = $("#right"),
  left = $("#left"),
  popup = $("#popup"),
  dialog = $("dialog");
const title = (text, extra = "") =>
  '<div class="row between"><strong>' + text + "</strong>" + extra + "</div>";
const preview = () => mode === "Preview",
  testing = () => mode === "Test",
  code = () => mode === "HTML" || mode === "CSS";
const block = () => parse()[selected],
  pageCount = () => 1 + parse().filter((b) => b.kind === "break").length;
const btnClose = ib("close", "x", "Close");
let readOnly = false,
  focused = false,
  banner = key === 0;
function topNav() {
  $("#presence").innerHTML = banner
    ? icon("users") +
      "Sam is editing this template." +
      (readOnly
        ? " You’re viewing a read-only preview."
        : button("lock", "lock", "Open read-only", "link") +
          ib("dismiss", "x", "Dismiss editing notice"))
    : "";
  document.title = s.name + " · Template Studio";
  topbar.innerHTML =
    '<div class="row identity">' +
    button(
      "gallery",
      "",
      logo + "<b>Template Studio</b>",
      "wordmark",
      "Template Studio · Template gallery"
    ) +
    sep +
    button(
      "menu",
      "",
      "<span>" + esc(s.name) + "</span>" + more,
      "filename",
      s.name + " · Template menu"
    ) +
    '<span class="badge ' +
    (doc.live ? "live" : "") +
    '">' +
    (doc.live ? "Live" : "Draft") +
    "</span></div>" +
    (readOnly
      ? '<strong class="row">' + icon("lock") + "Read-only</strong>"
      : '<div class="modes">' +
        (s.word
          ? button(
              "mode:Visual",
              "file-type-docx",
              "Tags",
              mode === "Visual" ? "on" : ""
            )
          : button(
              "mode:Visual",
              "pencil",
              "Visual",
              mode === "Visual" ? "on" : ""
            ) + button("mode:HTML", "code", "Code", code() ? "on" : "")) +
        button(
          "mode:Test",
          "checkup-list",
          "Test",
          testing() ? "on" : "",
          "Test template",
          'aria-pressed="' + testing() + '"'
        ) +
        "</div>") +
    '<div class="row actions">' +
    (key === 0
      ? button(
          "people",
          "",
          "<span>SR</span><span>JL</span>",
          "people",
          "SRJL · Sam and Jo are editing this template"
        )
      : "") +
    ib(
      "focus",
      focused ? "minimize" : "maximize",
      focused ? "Exit focus mode" : "Full-screen focus mode"
    ) +
    ib("palette", "command", "Command palette (Ctrl + K)") +
    ib(
      "theme",
      document.body.classList.contains("dark") ? "sun" : "moon",
      "Switch theme"
    ) +
    ib("history", "history", "Version history") +
    sep +
    (readOnly
      ? button("unlock", "pencil", "Resume editing", "outline")
      : button(
          preview() ? "edit" : "mode:Preview",
          preview() ? "pencil" : "eye",
          preview() ? (s.word ? "Tags" : "Edit") : "Preview",
          "outline"
        ) +
        button(
          "publish",
          "upload",
          doc.live ? "Published" : "Publish",
          "primary",
          doc.live ? "Published" : "Publish template",
          doc.live ? "disabled" : ""
        )) +
    "</div>";
}
function toolbar() {
  if (testing()) return studioTests.toolbar();
  let controls;
  if (preview())
    controls =
      '<span class="previewLabel">Preview record</span>' +
      select(
        "record",
        records.map((r, i) => [i, r["Account.Name"] + " · " + r.Name]),
        record
      ) +
      button(
        "shared",
        "users",
        "Everyone previews on: " +
          esc(records[doc.shared ?? 0]["Account.Name"]),
        "link",
        "",
        readOnly ? "disabled" : ""
      ) +
      ib("print", "printer", "Print or save as PDF");
  else if (s.word)
    controls =
      icon("lock") +
      "Read-only tags" +
      button("word", "file-upload", "Replace Word file", "outline");
  else if (code())
    controls =
      tabs(["HTML", "CSS"], mode, "mode") +
      sep +
      button("insert", "plus", "Insert" + more, "", "Insert");
  else
    controls =
      ib("undo", "arrow-back-up", "Undo (Ctrl + Z)") +
      ib("redo", "arrow-forward-up", "Redo (Ctrl + Shift + Z)") +
      sep +
      button("insert", "plus", "Insert" + more, "insert", "Insert") +
      sep +
      button("format", "", "Paragraph" + more, "paragraph", "Paragraph style") +
      ib("fmt:bold", "bold", "Bold") +
      ib("fmt:italic", "italic", "Italic") +
      ib("fmt:underline", "underline", "Underline") +
      sep +
      ib("align", "align-left", "Text alignment") +
      ib("fmt:insertUnorderedList", "list", "Bulleted list", "optional") +
      ib("add:table", "table", "Insert table", "optional");
  $("#toolbar").innerHTML =
    (panels[0] || preview()
      ? ""
      : ib("left", "layout-sidebar", "Show resources")) +
    controls +
    '<span class="grow"></span>' +
    (code()
      ? ""
      : button(
          "zoom",
          "",
          Math.round(zoom * 100) + "%" + more,
          "zoom",
          Math.round(zoom * 100) + "% · Zoom"
        )) +
    (panels[1] || preview()
      ? ""
      : ib("right", "layout-sidebar-right", "Show inspector"));
  for (let [a, arr] of [
    ["undo", historyBack],
    ["redo", historyNext]
  ]) {
    let b = $('[data-do="' + a + '"]');
    if (b) b.disabled = !arr.length;
  }
}
function resources() {
  left.hidden = !preview() && !panels[0];
  right.hidden = preview() || !panels[1];
  $("#work").classList.toggle("preview", preview());
  if (preview()) {
    left.innerHTML =
      '<div class="sideHead">Pages</div><div class="scroll thumbs"></div>';
    $$(".sheet", desk).forEach((sheet, i) => {
      let thumb = sheet.cloneNode(true);
      thumb.inert = true;
      $(".thumbs").insertAdjacentHTML(
        "beforeend",
        button(
          "page:" + (i + 1),
          "",
          '<span class="mini">' + thumb.outerHTML + "</span>" + (i + 1),
          i + 1 === activePage ? "on" : "",
          "Page " + (i + 1)
        )
      );
    });
    fit();
    return;
  }
  if (s.word) return wordPanels();
  left.innerHTML =
    '<div class="sideHead">' +
    tabs(
      [studioModel.bound() ? "Data" : "Fields", "Outline", "Blocks"],
      leftTab === "Fields" && studioModel.bound() ? "Data" : leftTab,
      "leftTab"
    ) +
    ib("left", "layout-sidebar", "Hide resources") +
    "</div>" +
    (leftTab === "Fields"
      ? '<div class="search">' +
        icon("search") +
        '<input type="search" id="search" aria-label="Search fields" placeholder="Search fields" value="' +
        esc(search) +
        '"><kbd>/</kbd></div>'
      : "") +
    '<div id="tree" class="scroll"></div>' +
    (leftTab === "Fields"
      ? '<div class="helper">' +
        button(
          "helpers",
          "braces",
          "Merge helpers" + icon("chevron-right", 15),
          "",
          "Merge helpers"
        ) +
        "</div>"
      : "");
  tree();
}
function tree() {
  const el = $("#tree");
  if (!el) return;
  if (leftTab === "Fields") {
    const q = search.trim().toLowerCase();
    el.innerHTML = studioModel.panel(q);
    if (studioModel.strict()) return;
    el.innerHTML +=
      groups
        .map(([name, ic, color, rows], i) => {
          let found = rows.filter((row) =>
            (row.join(" ") + " " + name).toLowerCase().includes(q)
          );
          if (!found.length) return "";
          let open = openGroups[i] || !!q;
          return (
            '<div class="group">' +
            button(
              "group:" + i,
              open ? "chevron-down" : "chevron-right",
              obj(ic, color) + name,
              "groupName",
              name,
              'aria-expanded="' + open + '"'
            ) +
            (open
              ? '<div class="branch">' +
                found
                  .map(([key, label, ic]) =>
                    button(
                      "field:" + key,
                      ic || "letter-case",
                      esc(label) +
                        '<span class="grip">' +
                        icon("grip-vertical", 15) +
                        "</span>",
                      "field",
                      "Insert " + label + " (" + key + ")",
                      'draggable="true"'
                    )
                  )
                  .join("") +
                (i === 2
                  ? button(
                      "add:repeat",
                      "table-plus",
                      "Insert child table",
                      "link"
                    )
                  : "") +
                "</div>"
              : "") +
            "</div>"
          );
        })
        .join("") || '<p class="muted inset">No matching fields.</p>';
  } else if (leftTab === "Outline") {
    let blocks = parse();
    el.innerHTML = Array.from(
      { length: pageCount() },
      (_, i) =>
        button("page:" + (i + 1), "file-text", "Page " + (i + 1), "groupName") +
        '<div class="branch">' +
        blocks
          .filter((b) => b.page === i + 1 && b.kind !== "break")
          .map((b) =>
            button(
              "jump:" + b.id,
              types[b.kind] || "align-left",
              esc(titles[b.kind]),
              "field " + (b.id === selected ? "on" : "")
            )
          )
          .join("") +
        "</div>"
    ).join("");
  } else
    el.innerHTML =
      '<div class="inset muted">Insert after selection</div>' +
      [
        "repeat",
        "condition",
        "table",
        "signature",
        "terms",
        "customer",
        "totals",
        "text",
        "break",
        "header",
        "footer"
      ]
        .map((k) =>
          button(
            "add:" + k,
            types[k] || "align-left",
            (k === "condition" ? "Conditional section" : titles[k]) +
              icon("plus", 15),
            "blockBtn",
            "Insert " + titles[k],
            'draggable="true"'
          )
        )
        .join("");
}
function frameLabel(b) {
  if (b.kind === "repeat")
    return button(
      "pick:" + b.id,
      "repeat",
      "Repeat <span>" + studioModel.sourceName(b) + "</span>",
      "frameTitle",
      "Repeat " + studioModel.sourceName(b)
    );
  if (b.kind === "condition") {
    const [, op, k] = b.html.match(/{{#(if|unless) ([\w.$]+)}}/) || [];
    return button(
      "pick:" + b.id,
      "git-branch",
      "If <span>" +
        esc(fields[k]?.name || k) +
        " is " +
        (op === "unless" ? "empty" : "set") +
        "</span>",
      "frameTitle",
      "If " +
        (fields[k]?.name || k) +
        " is " +
        (op === "unless" ? "empty" : "set") +
        " · Select condition"
    );
  }
  return "";
}
function drawBlock(b) {
  if (b.kind === "break") return "";
  if (s.word && !preview()) {
    const text = clean(b.html).replace(/{{(.*?)}}/g, (token, expression) => {
      const kind = expression.match(/^[#/](each|if|unless)/)?.[1];
      const unknown = !kind && !Object.hasOwn(fields, fieldKey(expression));
      return `<span class="chip wordTag ${kind === "each" ? "loop" : kind ? "conditional" : unknown ? "unknown" : ""}" tabindex="-1">${token}</span>`;
    });
    return `<div class="block ${b.kind}"><div class="content">${text}</div></div>`;
  }
  let html = preview()
    ? clean(fill(b.html))
    : clean(b.html.replace(/{{[#/].*?}}/g, "")).replace(
        /{{(.*?)}}/g,
        (_, exp) => chip(exp)
      );
  if (preview() && !html.trim()) return "";
  let frame = ["repeat", "condition"].includes(b.kind);
  let controls = preview()
    ? ""
    : frameLabel(b) +
      (frame
        ? ib("options:" + b.id, "dots", "Block actions", "blockMenu")
        : "");
  return (
    '<div class="block ' +
    b.kind +
    (frame && !preview() ? " frame" : "") +
    '" data-id="' +
    b.id +
    '" ' +
    (preview() ? "" : 'tabindex="0" aria-label="' + esc(titles[b.kind]) + '"') +
    ">" +
    controls +
    '<div class="content">' +
    html +
    "</div></div>"
  );
}
function sheet(content, number, count) {
  const sizes = {
    A4: [760, 1075],
    Letter: [760, 984],
    Legal: [760, 1252],
    A3: [850, 1202]
  }[s.size];
  if (s.orientation === "Landscape") sizes.reverse();
  return `<div class="sheet" style="--w:${sizes[0]}px;--h:${sizes[1]}px;--pad:${s.margin * 3.6}px"><div class="paper">${content}<div class="paperFooter"><span>Crestline &nbsp; / &nbsp; ${esc(s.name)}</span><span>${number} &nbsp; / &nbsp; ${count}</span></div></div></div>`;
}
function canvas() {
  $("#custom").textContent = safeCSS();
  let scroll = desk.scrollTop;
  desk.className = code() ? "coding" : "";
  if (code()) {
    desk.innerHTML =
      '<div class="editor"><pre aria-hidden="true"></pre><div class="sourceWrap"><div class="syntax" aria-hidden="true"></div><textarea spellcheck="false" aria-label="Template ' +
      mode +
      '" wrap="off"></textarea></div></div>';
    let area = $(".editor textarea");
    area.value = mode === "CSS" ? s.css : s.html;
    area.onscroll = () => {
      $(".editor pre").scrollTop = area.scrollTop;
      $(".syntax").scrollTop = area.scrollTop;
      $(".syntax").scrollLeft = area.scrollLeft;
    };
    lineNumbers();
    return;
  }
  let blocks = parse();
  desk.innerHTML = Array.from(
    { length: pageCount() },
    (_, i) =>
      '<div class="page" data-p="' +
      (i + 1) +
      '"><div class="paperMeta">' +
      button(
        "page:" + (i + 1),
        "file-text",
        "Page " + (i + 1),
        "",
        "Page " + (i + 1)
      ) +
      (preview()
        ? s.size + " · " + s.orientation
        : s.word
          ? "Source document"
          : button(
              "rightTab:Page",
              "",
              s.size + " · " + s.orientation,
              "",
              s.size + " · " + s.orientation + " · Page settings"
            )) +
      "</div>" +
      sheet(
        blocks
          .filter(
            (b) => b.page === i + 1 || ["header", "footer"].includes(b.kind)
          )
          .sort(
            (a, b) =>
              (({ header: -1, footer: 1 })[a.kind] || 0) -
              ({ header: -1, footer: 1 }[b.kind] || 0)
          )
          .map(drawBlock)
          .join(""),
        i + 1,
        pageCount()
      ) +
      "</div>"
  ).join("");
  $$(".page").forEach((p, i) => {
    for (let [cl, v] of [
      ["page", i + 1],
      ["pages", pageCount()]
    ])
      $$(".od-" + cl, p).forEach((t) => (t.textContent = v));
  });
  if (!preview() && !s.word) {
    $$(".content :is(p,h1,h2,h3,h4,td,th,li)", desk).forEach((t) => {
      if (!t.closest(".repeat")) t.contentEditable = "true";
    });
    highlight();
  }
  fit();
  desk.scrollTop = scroll;
}
function fit() {
  $$(".page", desk).forEach((p) => {
    let paper = $(".sheet", p),
      w = parseFloat(paper.style.getPropertyValue("--w")),
      z = Math.max(0.4, Math.min(1, (desk.clientWidth - 50) / w) * zoom);
    paper.style.zoom = z;
    paper.style.setProperty("--hit", Math.ceil(24.5 / z) + "px");
    p.style.width = w * z + "px";
    paper.classList.toggle("compact", z < 0.82);
  });
  $$(".mini .sheet").forEach(
    (t) => (t.style.zoom = 108 / parseFloat(t.style.getPropertyValue("--w")))
  );
}
new ResizeObserver(fit).observe(desk);
function highlight() {
  $$(".block", desk).forEach((el) => {
    el.classList.toggle("chosen", +el.dataset.id === selected);
    el.classList.toggle(
      "tablePick",
      +el.dataset.id === selected && part === "table"
    );
  });
  $$(".chip", desk).forEach((el, i) =>
    el.classList.toggle("selected", part === "field" && i === chipIndex)
  );
  if (leftTab === "Outline") tree();
}
function lineNumbers() {
  let area = $(".editor textarea");
  $(".editor pre").textContent = area.value
    .split("\n")
    .map((_, i) => i + 1)
    .join("\n");
  let token =
    mode === "CSS"
      ? /([.#][\w-]+|#[\da-f]{3,8}|[\w-]+\s*:)/gi
      : /({{.*?}}|<\/?[\w-]+|[\w-]+="[^"]*"|>)/g;
  let html = "",
    last = 0;
  for (let match of area.value.matchAll(token)) {
    const v = match[0],
      kind = v.startsWith("{{")
        ? "tag"
        : v.includes("=") || v.startsWith("#")
          ? "value"
          : "node";
    html +=
      esc(area.value.slice(last, match.index)) +
      '<span class="' +
      kind +
      '">' +
      esc(v) +
      "</span>";
    last = match.index + v.length;
  }
  $(".syntax").innerHTML = html + esc(area.value.slice(last)) + "\n";
  area.onscroll();
}
function inspector() {
  if (s.word) return;
  const old = $(".scroll", right)?.scrollTop || 0;
  right.innerHTML =
    '<div class="sideHead">' +
    tabs(["Properties", "Page", "CSS"], rightTab, "rightTab") +
    ib("right", "layout-sidebar-right", "Hide inspector") +
    '</div><div class="scroll"></div>';
  const pane = $(".scroll", right),
    b = block();
  const head = (i, title, c = "", extra = "") =>
    '<div class="inspectHead">' +
    obj(i, c) +
    "<b>" +
    title +
    '</b><span class="grow"></span>' +
    extra +
    "</div>";
  const sect = (title, body, extra = "") =>
    "<section>" +
    (title
      ? '<div class="row between"><strong>' +
        title +
        "</strong>" +
        extra +
        "</div>"
      : "") +
    body +
    "</section>";
  const data = (a, v) =>
    '<div class="row between muted">' + a + "<b>" + esc(v) + "</b></div>";
  const columns = b?.kind === "repeat" ? tableInfo(b) : null;
  let content = "";
  if (rightTab === "Page" || (!code() && (part === "page" || !b))) {
    content =
      head("file-text", "Page settings", "blue") +
      sect(
        "Layout",
        label(
          "Page size",
          select("size", ["A4", "Letter", "Legal", "A3"], s.size)
        ) +
          label(
            "Orientation",
            select("orientation", ["Portrait", "Landscape"], s.orientation)
          ) +
          label(
            "Margin (mm)",
            txt("margin", s.margin, 'type="number" min="0" max="40"')
          )
      ) +
      sect(
        "Document",
        data("Root object", s.root) +
          label("Output format", select("format", ["PDF", "DOCX"], s.format)) +
          label(
            "Preferred renderer",
            select(
              "renderer",
              ["Automatic", "Browser", "Native", "Hosted"],
              s.renderer
            )
          ) +
          button("settings", "settings", "Template settings", "outline wide")
      );
  } else if (code()) {
    content =
      head("code", mode + " source", "blue") +
      sect(
        "Document",
        data("Template", s.name) +
          data("Root object", s.root) +
          data("Format", s.format)
      ) +
      sect(
        "Actions",
        button("problems", "checkup-list", "Review problems", "outline wide") +
          button("mode:Preview", "eye", "Preview record", "outline wide")
      );
  } else if (part === "field") {
    let exp = $$(".chip", desk)[chipIndex]?.dataset.tag || "",
      k = fieldKey(exp);
    content =
      head("braces", "Merge field", "blue") +
      sect(
        "Source",
        label(
          "Field",
          select(
            "swap",
            Object.entries(fields)
              .map(([v, f]) => [v, f.name])
              .concat(!fields[k] ? [[k, k]] : []),
            k
          )
        ) +
          label(
            "Format",
            select(
              "fieldFormat",
              [
                ["", "Default"],
                ["currency", "Currency"],
                ["date", "Date (YYYY-MM-DD)"],
                ["upper", "Uppercase"],
                ["lower", "Lowercase"]
              ],
              exp.includes(" ") ? exp.split(" ")[0] : ""
            )
          ) +
          "<code>" +
          esc("{{" + exp + "}}") +
          "</code>"
      ) +
      sect(
        "Preview value",
        "<p>" +
          esc(
            fill(
              "{{" + exp + "}}",
              b.kind === "repeat" ? records[record].items[0] : records[record]
            ) || "No value"
          ) +
          "</p>"
      ) +
      button("removeField", "trash", "Remove field", "danger inset");
  } else if (part === "condition") {
    let [, op, k] = b.html.match(/{{#(if|unless) ([\w.$]+)}}/) || [];
    content =
      head(
        "git-branch",
        "Condition",
        "green",
        ib("options:" + selected, "dots", "Block actions")
      ) +
      sect(
        "Show this section when",
        label(
          "Field",
          select(
            "condition",
            groups[0][3].map(([v, n]) => [v, n]),
            k
          )
        ) +
          label(
            "Rule",
            select(
              "rule",
              [
                ["if", "Has a value"],
                ["unless", "Is empty"]
              ],
              op
            )
          ) +
          "<code>" +
          esc("{{#" + op + " " + k + "}}") +
          "</code>"
      ) +
      sect(
        "Record check",
        records
          .map((r) =>
            data(
              r["Account.Name"],
              Boolean(r[k]) === (op === "if") ? "Shown" : "Hidden"
            )
          )
          .join("")
      );
  } else if (part === "repeat" && columns) {
    content =
      head(
        "repeat",
        "Repeat block",
        "purple",
        ib("options:" + selected, "dots", "Block actions")
      ) +
      sect(
        "",
        label(
          "Data source",
          button(
            "source",
            "package",
            studioModel.sourceName(b) + more,
            "outline wide source",
            studioModel.sourceName(b) + " · Select data source"
          )
        ) +
          studioModel.repeatInfo(b) +
          label(
            "Sort by",
            select(
              "sort",
              [["", "Default order"], ...studioModel.columnChoices(b)],
              columns.sort
            )
          ) +
          label(
            "Row limit",
            txt(
              "limit",
              columns.limit || "",
              'type="number" min="1" max="999" placeholder="No limit"'
            )
          )
      ) +
      sect(
        "Columns <small>" + columns.cols.length + "</small>",
        '<div class="cols">' +
          columns.cols
            .map(([k, n], i) =>
              button(
                "column:" + i,
                "grip-vertical",
                icon(fields[k]?.ic || "letter-case", 16) +
                  esc(n) +
                  icon("chevron-right", 15),
                "col",
                n + " column",
                'draggable="true"'
              )
            )
            .join("") +
          "</div>" +
          button("addCol", "plus", "Add column", "link"),
        ib("table", "table", "Table properties")
      ) +
      sect(
        "Display",
        toggle("head", "Header row", columns.head) +
          toggle("stripes", "Alternating rows", columns.stripes) +
          button(
            "table",
            "adjustments-horizontal",
            "Table properties",
            "outline wide"
          )
      );
  } else if (part === "table") {
    content =
      head(
        "table",
        "Table",
        "blue",
        ib("options:" + selected, "dots", "Block actions")
      ) +
      sect(
        "Appearance",
        label(
          "Header color",
          txt(
            "tableColor",
            s.css.match(
              /\.lines th\s*\{\s*background-color:\s*(#[\da-f]{6})/i
            )?.[1] || "#193354",
            'type="color"'
          )
        ) +
          label(
            "Cell padding",
            select("cellPad", [8, 12, 16, 20], s.cellPad || 12)
          ) +
          (columns
            ? toggle("head", "Header row", columns.head) +
              toggle("stripes", "Alternating rows", columns.stripes) +
              button(
                "pick:" + selected,
                "repeat",
                "Edit repeat block",
                "outline wide"
              )
            : button("row", "plus", "Add row", "outline wide"))
      );
  } else {
    content =
      head(
        "letter-case",
        "Text",
        "blue",
        ib("options:" + selected, "dots", "Block actions")
      ) +
      sect(
        "Typography",
        label(
          "Font",
          select(
            "font",
            ["Arial", "Georgia", "Verdana", "Courier New"],
            currentText()?.style.fontFamily || "Arial"
          )
        ) +
          label(
            "Size (px)",
            txt(
              "sizeText",
              parseInt(currentText()?.style.fontSize) ||
                Math.round(
                  parseFloat(getComputedStyle(currentText() || desk).fontSize)
                ),
              'type="number" min="9" max="84"'
            )
          ) +
          '<div class="row">' +
          ["bold", "italic", "underline", "strikeThrough"]
            .map((a, i) =>
              ib(
                "fmt:" + a,
                ["bold", "italic", "underline", "strikethrough"][i],
                a,
                "outline"
              )
            )
            .join("") +
          "</div>"
      ) +
      sect(
        "Alignment",
        '<div class="row">' +
          ["Left", "Center", "Right"]
            .map((a) =>
              ib("fmt:justify" + a, "align-" + a.toLowerCase(), a, "outline")
            )
            .join("") +
          "</div>"
      ) +
      button("add:text", "plus", "Add paragraph", "link inset");
  }
  pane.innerHTML = content;
  pane.scrollTop = old;
}
function status() {
  let issues = validation(),
    err = issues.filter((i) => i.error).length,
    n = issues.length;
  $("#status").innerHTML =
    button(
      "problems",
      err ? "alert-circle" : n ? "alert-triangle" : "circle-check",
      n ? n + " problem" + (n === 1 ? "" : "s") : "No problems",
      err ? "danger" : n ? "warn" : "ok"
    ) +
    sep +
    '<span class="row save">' +
    icon("cloud-check", 16) +
    esc(saved) +
    '</span><span class="grow"></span>' +
    studioModel.budget() +
    (testing()
      ? studioTests.pageStatus()
      : button(
          "page:" + activePage,
          "",
          "Page " + activePage + " of " + pageCount()
        )) +
    sep +
    button("history", "history", "Version " + doc.n) +
    sep +
    button("shortcuts", "keyboard", "Shortcuts", "", "Keyboard shortcuts (?)");
  $("#issues").hidden = !problemOpen;
  if (problemOpen)
    $("#issues").innerHTML =
      title("Problems (" + n + ")", ib("problems", "x", "Close problems")) +
      (n
        ? issues
            .map(
              ({ pos, msg, error, fix, close }, i) =>
                '<div class="row problem">' +
                icon(error ? "alert-circle" : "alert-triangle") +
                esc(msg) +
                '<span class="grow"></span>' +
                (readOnly
                  ? ""
                  : button(
                      "issue:" + i,
                      "",
                      "Jump to line " + s.html.slice(0, pos).split("\n").length,
                      "link"
                    )) +
                (!s.word && !readOnly && (fix || close)
                  ? button(
                      "fix:" + i,
                      "",
                      fix ? "Use " + esc(fix) : "Close block",
                      "outline"
                    )
                  : "") +
                "</div>"
            )
            .join("")
        : "<p>No issues found in this template.</p>");
}
function render() {
  studioModel.sync();
  topNav();
  $("#work").classList.toggle("testing", testing());
  left.setAttribute(
    "aria-label",
    testing() ? "Test records and results" : "Template resources"
  );
  if (testing()) return studioTests.render();
  toolbar();
  canvas();
  resources();
  inspector();
  status();
}

function wordPanels() {
  const tags = $$(".wordTag", desk),
    issues = validation();
  left.innerHTML = `<div class="sideHead"><strong>Word tags (${tags.length})</strong></div><div class="scroll tagList">${tags.map((tag, i) => button("wordTag:" + i, tag.classList.contains("unknown") ? "alert-triangle" : "braces", esc(tag.textContent), tag.classList.contains("unknown") ? "warn" : "", "Go to " + tag.textContent)).join("") || "<p>No merge tags found.</p>"}</div>`;
  right.innerHTML = `<div class="sideHead"><strong>Problems (${issues.length})</strong></div><div class="scroll">${issues.map((issue, i) => `<section><strong class="warn">${icon("alert-triangle")} ${esc(issue.msg)}</strong>${button("issue:" + i, "", "Show in document", "link")}</section>`).join("") || '<section class="ok">All tags matched</section>'}<section><strong>Edit in Word</strong>Make changes in the original .docx, then replace the file to check its tags again. Published versions stay available.</section></div>`;
}
