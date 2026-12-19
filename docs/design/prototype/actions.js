let newerDraft,
  saveTimer,
  textTarget,
  range,
  origin,
  previousMode = "Visual",
  currentColumn,
  viewIndex,
  diffTab = "HTML",
  compareTarget,
  typingAt = 0,
  localOK = true;
function persist() {
  clearTimeout(saveTimer);
  if (newerDraft) return status();
  try {
    if (!saveData("library", library)) throw Error();
    saved = "All changes saved";
  } catch {
    saved = "Saved in memory";
    localOK = false;
  }
  status();
}
function mark(typing = false) {
  doc.updated = 0;
  doc.edited = Date.now();
  if (!typing || Date.now() - typingAt > 650) {
    historyBack.push({
      s: structuredClone(s),
      live: doc.live,
      n: doc.n,
      selected
    });
    if (historyBack.length > 50) historyBack.shift();
  }
  typingAt = typing ? Date.now() : 0;
  historyNext = [];
  if (doc.live) {
    doc.live = false;
    doc.n++;
    topNav();
  }
  saved = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 500);
}
function undo(reverse) {
  const from = reverse ? historyNext : historyBack,
    to = reverse ? historyBack : historyNext;
  if (!from.length) return;
  to.push({ s: structuredClone(s), live: doc.live, n: doc.n, selected });
  let point = from.pop();
  doc.state = s = point.s;
  selected = point.selected;
  doc.live = point.live;
  doc.n = point.n;
  part = block()?.kind || "page";
  persist();
  render();
}
function pick(id, what, scroll = false) {
  if (code() || preview()) {
    mode = "Visual";
    render();
  }
  selected = +id;
  const b = block();
  if (!b) return;
  part = what || b.kind;
  rightTab = "Properties";
  activePage = b.page;
  highlight();
  inspector();
  status();
  if (scroll) {
    let target = $('.block[data-id="' + selected + '"]', desk);
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  }
}
function update(html, kind = block()?.kind, newPart = part) {
  let b = block();
  if (!b) return;
  mark();
  s.html =
    s.html.slice(0, b.offset) +
    (html == null ? "" : section(kind, html)) +
    s.html.slice(b.offset + b.raw.length);
  if (html == null) {
    selected = Math.max(0, selected - 1);
    newPart = block()?.kind || "page";
  }
  part = newPart;
  render();
}
function add(kind, html = samples[kind]) {
  let b = block(),
    at = b ? b.offset + b.raw.length : s.html.length;
  mark();
  let content = section(kind, html);
  if (kind === "break") content += "\n\n" + section("text");
  s.html = s.html.slice(0, at) + "\n\n" + content + "\n\n" + s.html.slice(at);
  mode = "Visual";
  selected = (b ? b.id + 1 : 0) + (kind === "break" ? 1 : 0);
  render();
  pick(selected, null, true);
  if (kind === "text") {
    const t = currentText();
    if (t) {
      t.focus();
      window.getSelection().selectAllChildren(t);
    }
  }
}
function changeTable(patch) {
  if (block()?.kind !== "repeat") return;
  let { cols, sort, limit, head, stripes, source } = {
    ...tableInfo(block()),
    ...patch
  };
  if (!cols.length) return toast("Keep at least one column");
  if (cols.length > 6) return toast("Up to six columns fit this quote");
  update(
    lineTable(cols, sort, limit, head, stripes, source),
    "repeat",
    part === "table" ? "table" : "repeat"
  );
}
function currentText() {
  const root = $('.block[data-id="' + selected + '"]', desk);
  if (textTarget && root?.contains(textTarget)) return textTarget;
  return root?.querySelector("[contenteditable=true]");
}
document.addEventListener("selectionchange", () => {
  let sel = getSelection(),
    node = sel.anchorNode,
    el = node?.nodeType === 1 ? node : node?.parentElement,
    t = el?.closest("[contenteditable=true]");
  if (t && desk.contains(t) && sel.rangeCount) {
    textTarget = t;
    range = sel.getRangeAt(0).cloneRange();
  }
});
function sync(el) {
  let b = parse()[+el.closest(".block").dataset.id],
    root = el.closest(".content").cloneNode(true);
  $$(".chip", root).forEach((c) =>
    c.replaceWith(document.createTextNode("{{" + c.dataset.tag + "}}"))
  );
  $$("[contenteditable]", root).forEach((t) =>
    t.removeAttribute("contenteditable")
  );
  let html = clean(root.innerHTML);
  if (b.kind === "condition")
    html =
      (b.html.match(/^{{#.*?}}/)?.[0] || "") +
      html +
      (b.html.match(/{{\/\w+}}$/)?.[0] || "");
  if (html !== b.html) {
    mark(true);
    s.html =
      s.html.slice(0, b.offset) +
      section(b.kind, html) +
      s.html.slice(b.offset + b.raw.length);
    toolbar();
    status();
  }
}
function format(op) {
  let t = currentText();
  if (!t) {
    toast("Select text on the page first");
    return;
  }
  t.focus();
  let sel = getSelection();
  if (range && t.contains(range.commonAncestorContainer)) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
  if (sel.isCollapsed) sel.selectAllChildren(t);
  if (op.startsWith("h") || op === "p") {
    let v = document.createElement(op);
    v.innerHTML = t.innerHTML;
    v.contentEditable = true;
    t.replaceWith(v);
    textTarget = t = v;
  } else document.execCommand(op, false, null);
  sync(t);
  inspector();
}
function insertField(k, raw) {
  let f = raw || tag(k);
  if (code()) {
    let t = $(".editor textarea");
    t.setRangeText(f, t.selectionStart, t.selectionEnd, "end");
    t.dispatchEvent(new Event("input", { bubbles: true }));
    t.focus();
    return;
  }
  if (block()?.kind === "repeat" && groups[2]?.[3].some((r) => r[0] === k)) {
    let { cols } = tableInfo(block());
    changeTable({ cols: [...cols, [k, fields[k].name]] });
    return;
  }
  let t = currentText();
  if (!t || (part !== "text" && part !== "field")) {
    add("text", "<p>" + f + "</p>");
    return;
  }
  let r =
    range && t.contains(range.commonAncestorContainer)
      ? range
      : document.createRange();
  if (r !== range) {
    r.selectNodeContents(t);
    r.collapse(false);
  }
  let temp = document.createElement("template");
  temp.innerHTML = chip(f.slice(2, -2));
  let c = temp.content.firstChild;
  r.deleteContents();
  r.insertNode(c);
  r.setStartAfter(c);
  r.collapse(true);
  range = r;
  sync(t);
  chipIndex = $$(".chip", desk).indexOf(c);
  pick(selected, "field");
}
function changeField(expr) {
  let c = $$(".chip", desk)[chipIndex],
    root = c?.closest(".block");
  if (!root) return;
  let idx = $$(".chip", root).indexOf(c),
    i = 0;
  let html = block().html.replace(/{{(?![#/])(.*?)}}/g, (v) =>
    i++ === idx ? (expr ? "{{" + expr + "}}" : "") : v
  );
  update(html, block().kind, expr ? "field" : block().kind);
}
function goPage(n) {
  if (code()) {
    mode = "Visual";
    render();
  }
  activePage = +n || 1;
  let p = $('[data-p="' + activePage + '"]', desk);
  if (p) desk.scrollTop = p.offsetTop;
  if (!preview() && !testing()) {
    part = "page";
    rightTab = "Page";
    selected = -1;
    inspector();
    highlight();
  }
  status();
}
desk.addEventListener("scroll", () => {
  const pages = $$(".page", desk);
  if (!pages.length) return;
  let n =
    pages.filter(
      (p) => p.offsetTop <= desk.scrollTop + desk.clientHeight * 0.45
    ).length || 1;
  if (activePage !== n) {
    activePage = n;
    status();
  }
  $$(".thumbs button").forEach((el, i) =>
    el.classList.toggle("on", i === n - 1)
  );
});
function saveFocus() {
  if (!dialog.open && popup.hidden) origin = document.activeElement;
}
function close(restore = true) {
  popup.hidden = true;
  if (dialog.open) dialog.close();
  if (restore && origin?.isConnected) origin.focus({ preventScroll: true });
}
function menu(anchor, items) {
  saveFocus();
  const box = anchor?.isConnected
    ? anchor.getBoundingClientRect()
    : {
        left: innerWidth / 2 - 110,
        top: innerHeight / 2,
        bottom: innerHeight / 2
      };
  popup.innerHTML = items.map(([a, i, t]) => button(a, i, esc(t))).join("");
  popup.hidden = false;
  popup.style.left =
    Math.max(8, Math.min(box.left, innerWidth - popup.offsetWidth - 10)) + "px";
  popup.style.top =
    Math.max(
      8,
      box.bottom + popup.offsetHeight + 10 > innerHeight
        ? box.top - popup.offsetHeight - 4
        : box.bottom + 5
    ) + "px";
  $("button", popup)?.focus({ preventScroll: true });
}
function modal(title, body, actions = "", large = false) {
  saveFocus();
  popup.hidden = true;
  dialog.className = large ? "large" : "";
  dialog.innerHTML =
    '<div class="row between"><h2 id="dialogTitle">' +
    esc(title) +
    "</h2>" +
    btnClose +
    '</div><div class="dialogBody">' +
    body +
    "</div>" +
    (actions
      ? '<div class="dialogFoot">' +
        button("close", "", "Cancel", "outline") +
        actions +
        "</div>"
      : "");
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  (
    $("input:not([type=checkbox]),select", dialog) || $("button", dialog)
  )?.focus();
}
const commands = [
  ["mode:Visual", "pencil", "Visual editor"],
  ["mode:HTML", "code", "Edit HTML"],
  ["mode:CSS", "braces", "Edit CSS"],
  ["mode:Preview", "eye", "Preview record"],
  ["mode:Test", "checkup-list", "Test template"],
  ["search", "search", "Search fields"],
  ["add:repeat", "repeat", "Insert repeating table"],
  ["add:condition", "git-branch", "Insert condition"],
  ["add:break", "page-break", "Insert page break"],
  ["problems", "alert-triangle", "Review problems"],
  ["focus", "maximize", "Toggle focus mode"],
  ["history", "history", "Version history"],
  ["simulateConflict", "cloud-off", "Simulate save conflict"],
  ["publish", "upload", "Publish template"],
  ["rightTab:Page", "file-text", "Page settings"],
  ["settings", "settings", "Template settings"],
  ["word", "file-type-docx", "Import Word"],
  ["gallery", "layout-grid", "Template gallery"],
  ["theme", "moon", "Switch theme"],
  ["shortcuts", "keyboard", "Keyboard shortcuts"]
];
const shortcuts = [
  ["Command palette", "Ctrl / ⌘ + K"],
  ["Search fields or test records", "/"],
  ["Next region", "F6"],
  ["Previous region", "Shift + F6"],
  ["Preview or edit", "Ctrl / ⌘ + Enter"],
  ["Review publication", "Ctrl / ⌘ + Shift + Enter"],
  ["Undo", "Ctrl / ⌘ + Z"],
  ["Redo", "Ctrl / ⌘ + Shift + Z"],
  ["Save draft", "Ctrl / ⌘ + S"],
  ["Close panel or menu", "Esc"],
  ["Keyboard shortcuts", "?"]
];
function filterCommands(q = "") {
  let results = commands.filter(
    (c) => available(c[0]) && c[2].toLowerCase().includes(q.toLowerCase())
  );
  $(".commands").innerHTML =
    results
      .map(([a, i, t], j) => button(a, i, t, j === 0 ? "active" : ""))
      .join("") || "<p>No matching commands.</p>";
}
function timeline() {
  const entries = [
    ...(doc.live ? [] : [{ n: doc.n, date: "Current draft", by: "You" }]),
    ...doc.versions
  ];
  modal(
    "Version history",
    entries
      .map(({ n, by, date, note }, i) => {
        let j = doc.live ? i : i - 1;
        return (
          '<div class="version row"><div class="grow"><strong>Version ' +
          n +
          "</strong> " +
          (j === 0
            ? '<span class="badge live">Live</span>'
            : j === -1
              ? '<span class="badge">Draft</span>'
              : "") +
          "<small>" +
          esc(by) +
          " · " +
          esc(date) +
          "</small>" +
          (note ? "<p>" + esc(note) + "</p>" : "") +
          "</div>" +
          button("view:" + j, "eye", "View") +
          (j >= 0
            ? button("compare:" + j, "file-diff", "Compare") +
              button("restore:" + j, "restore", "Restore as draft", "outline")
            : "") +
          "</div>"
        );
      })
      .join(""),
    "",
    true
  );
}

// Match nearby unchanged lines so inserting a paragraph doesn't mark the rest of the page.
function alignLines(before, after) {
  const rows = [];
  let i = 0,
    j = 0;
  while (i < before.length || j < after.length) {
    if (before[i] === after[j]) rows.push([before[i++], after[j++]]);
    else {
      const added = after.slice(j, j + 40).indexOf(before[i]);
      const removed = before.slice(i, i + 40).indexOf(after[j]);
      if (
        i === before.length ||
        (added > 0 && (removed < 0 || added <= removed))
      )
        rows.push([null, after[j++]]);
      else if (j === after.length || removed > 0)
        rows.push([before[i++], null]);
      else rows.push([before[i++], after[j++]]);
    }
  }
  return rows;
}
function showVersion(compare, conflict = false) {
  const versions = [...doc.versions];
  if (!doc.live) versions.unshift({ n: doc.n, state: s });
  const choices = versions.map((v) => [
    v.n,
    "Version " +
      v.n +
      (v.n === doc.n && !doc.live
        ? " · Draft"
        : v === doc.versions[0]
          ? " · Live"
          : "")
  ]);
  const from = conflict ? { state: s } : doc.versions[viewIndex] || doc;
  const to = conflict
    ? { state: newerDraft }
    : versions.find((v) => v.n === Number(compareTarget)) ||
      versions.find((v) => v.n !== from.n) ||
      from;
  const lines = (v) => v.state[diffTab.toLowerCase()].split("\n");
  const rows = alignLines(lines(from), lines(to));
  const cell = (text, other, style) =>
    text === null
      ? "<div></div>"
      : text === other
        ? `<div>${esc(text) || " "}</div>`
        : `<div class="${style}">${style === "added" ? "+" : "−"} ${esc(text)}</div>`;
  const tools =
    (conflict ? "" : button("history", "chevron-left", "History") + sep) +
    (s.word
      ? "Word source"
      : ["HTML", "CSS"]
          .map((t) =>
            button("diff:" + t, "", t, diffTab === t ? "primary" : "outline")
          )
          .join(""));
  modal(
    compare ? "Compare versions" : "Version " + from.n,
    `<div class="row">${tools}</div>` +
      (compare
        ? `<div class="compareControls">${conflict ? "<strong>My draft</strong><strong>Sam’s newer draft</strong>" : select("Original version", choices, from.n) + select("Compare with", choices, to.n)}</div>
 ${rows.every(([l, r]) => l === r) ? "<p>No differences in this view.</p>" : ""}
 <div class="diff paired" tabindex="0" role="region" aria-label="Version changes">${rows.map(([l, r]) => cell(l, r, "removed") + cell(r, l, "added")).join("")}</div>`
        : `<div class="diff">${esc(lines(from).join("\n"))}</div>`),
    "",
    true
  );
  dialog.dataset.conflict = conflict;
  dialog.dataset.compare = compare;
  dialog.classList.toggle("comparing", compare);
  const changed = $(".paired .added, .paired .removed", dialog);
  if (changed) changed.scrollIntoView({ block: "center" });
}
function columnEditor(index) {
  currentColumn = +index;
  const { cols } = tableInfo(block()),
    choices = studioModel.columnChoices(block()),
    col = cols[currentColumn] || choices.at(-1) || ["Name", "Name"];
  modal(
    currentColumn < 0 ? "Add column" : "Edit column",
    '<div class="form">' +
      label("Header", txt("colTitle", col[1], 'maxlength="40"')) +
      label("Field", select("colField", choices, col[0])) +
      label(
        "Position",
        select(
          "colPos",
          Array.from(
            { length: cols.length + (currentColumn < 0 ? 1 : 0) },
            (_, i) => [i, i + 1]
          ),
          currentColumn < 0 ? cols.length : currentColumn
        )
      ) +
      "</div>",
    (currentColumn >= 0 && cols.length > 1
      ? button("removeCol", "trash", "Remove", "danger")
      : "") + button("saveCol", "", "Apply", "primary")
  );
}
function value(key) {
  return $('[data-key="' + key + '"]', dialog)?.value;
}
function publish() {
  let issues = validation(),
    errors = issues.some((i) => i.error);
  const live = doc.versions[0];
  const summary = live
    ? (s.word ? ["html"] : ["html", "css"])
        .map((field) => {
          const rows = alignLines(
            live.state[field].split("\n"),
            s[field].split("\n")
          );
          const changes = rows.filter(([l, r]) => l !== r);
          return `<p>${s.word ? "Source" : field.toUpperCase()} · ${changes.filter(([, r]) => r !== null).length} lines added, ${changes.filter(([l]) => l !== null).length} removed</p>`;
        })
        .join("")
    : "";
  modal(
    "Publish version " + doc.n + "?",
    title(esc(s.name), '<span class="badge">' + s.format + "</span>") +
      "<p>" +
      (doc.versions.length
        ? "This replaces version " +
          doc.versions[0].n +
          " for new documents. Previous versions stay in history."
        : "This becomes the first live version.") +
      "</p>" +
      summary +
      studioTests.publishReview() +
      (!s.active && !errors
        ? toggle("activateOnPublish", "Make available for generation", true)
        : "") +
      (issues.length
        ? issues
            .map(
              (i) =>
                `<div class="warn">${icon("alert-triangle")} ${esc(i.msg)}</div>`
            )
            .join("") +
          "<p>" +
          (errors
            ? "Resolve errors before publishing."
            : "Unknown fields will render blank.") +
          "</p>"
        : '<p class="ok">Validation passed.</p>') +
      (errors
        ? ""
        : label(
            "Publish note (required)",
            '<input id="publishNote" required pattern=".*\\S.*" maxlength="240" placeholder="What changed in this version?">'
          )) +
      "<small>This prototype publishes only in this browser.</small>",
    (issues.length ? button("review", "", "Review problems", "outline") : "") +
      (!errors
        ? button(
            "confirmPublish",
            "upload",
            "Publish version " + doc.n,
            "primary"
          )
        : "")
  );
}
