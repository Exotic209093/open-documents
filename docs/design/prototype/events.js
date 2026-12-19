function run(action, anchor) {
  const [a, v] = action.split(":");
  if (popup.contains(anchor)) popup.hidden = true;
  if (anchor?.closest(".commands")) close(false);
  const b = block();
  if (!available(action)) return;
  if (a.startsWith("test")) return studioTests.act(a, v);
  switch (a) {
    case "focus":
      focused = !focused;
      document.body.classList.toggle("focused", focused);
      if (focused)
        document.documentElement.requestFullscreen?.().catch(() => {});
      else if (document.fullscreenElement) document.exitFullscreen();
      topNav();
      $("[data-do=focus]").focus();
      break;
    case "people":
    case "dismiss":
      banner = a === "people" ? !banner : false;
      if (readOnly) banner = true;
      topNav();
      $("[data-do=people]").focus();
      break;
    case "lock":
    case "unlock":
      readOnly = a === "lock";
      problemOpen = false;
      if (readOnly && !preview()) previousMode = mode;
      mode = readOnly ? "Preview" : previousMode;
      render();
      $("[data-do=" + (readOnly ? "unlock" : "people") + "]").focus();
      break;
    case "shared":
      modal(
        "Shared preview record",
        "<p>Everyone starts with this record. Personal changes only affect your own preview.</p>" +
          label(
            "Everyone previews on",
            select(
              "shared",
              records.map((r, i) => [i, r["Account.Name"]]),
              doc.shared ?? 0
            )
          ),
        button("setShared", "", "Save for everyone", "primary")
      );
      break;
    case "setShared":
      doc.shared = record = Number(value("shared"));
      persist();
      close(false);
      render();
      $("[data-do=shared]").focus();
      break;
    case "wordTag":
      if (preview() || testing()) {
        mode = "Visual";
        render();
      }
      {
        const tag = $$(".wordTag", desk)[v];
        tag?.scrollIntoView({ block: "center" });
        tag?.focus();
      }
      break;
    case "left":
    case "right": {
      let n = +(a === "right");
      panels[n] = !panels[n];
      toolbar();
      resources();
      fit();
      $('[data-do="' + a + '"]')?.focus();
      break;
    }
    case "leftTab":
      leftTab = v === "Data" ? "Fields" : v;
      resources();
      $('[data-do="' + action + '"]')?.focus();
      break;
    case "rightTab":
      if (v === "CSS") return run("mode:CSS");
      if (preview() || testing()) mode = "Visual";
      rightTab = v;
      panels[1] = true;
      if (v === "Properties" && part === "page") {
        selected = Math.max(
          0,
          parse().findIndex((b) => b.page === activePage)
        );
        part = block()?.kind || "page";
      }
      render();
      $('[data-do="' + action + '"]')?.focus();
      break;
    case "complete":
      complete(+v);
      break;
    case "group":
      openGroups[v] = !openGroups[v];
      tree();
      $('[data-do="' + action + '"]')?.focus();
      break;
    case "field":
      insertField(v);
      break;
    case "add":
      if (mode === "HTML") insertField("", section(v));
      else add(v);
      break;
    case "jump":
      pick(v, null, true);
      break;
    case "pick":
      pick(v);
      break;
    case "page":
      goPage(v);
      break;
    case "mode":
      if (v === "Test" && focused) run("focus");
      if (v === "Preview" && !preview() && !testing()) previousMode = mode;
      if (v === "Test" && !preview() && !testing()) previousMode = mode;
      mode = v;
      rightTab = v === "CSS" ? "CSS" : "Properties";
      if (part === "field") part = block()?.kind || "page";
      render();
      if (testing()) studioTests.search();
      else if (code()) $(".editor textarea").focus();
      else (preview() ? $("[data-key=record]") : desk).focus();
      break;
    case "edit":
      run("mode:" + previousMode);
      break;
    case "theme":
      toggleTheme();
      topNav();
      $("[data-do=theme]").focus();
      break;
    case "close":
      close();
      break;
    case "undo":
    case "redo":
      undo(a === "redo");
      break;
    case "fmt":
      format(v);
      break;
    case "format":
      menu(anchor, [
        ["fmt:p", "pilcrow", "Paragraph"],
        ["fmt:h1", "h-1", "Heading 1"],
        ["fmt:h2", "h-2", "Heading 2"],
        ["fmt:h3", "h-3", "Heading 3"]
      ]);
      break;
    case "align":
      menu(
        anchor,
        ["Left", "Center", "Right"].map((t) => [
          "fmt:justify" + t,
          "align-" + t.toLowerCase(),
          "Align " + t.toLowerCase()
        ])
      );
      break;
    case "menu":
      menu(
        anchor,
        [
          ["gallery", "layout-grid", "Template gallery"],
          ["settings", "settings", "Template settings"],
          ["word", "file-type-docx", "Import Word"],
          ["history", "history", "Version history"],
          ["shortcuts", "keyboard", "Keyboard shortcuts"]
        ].filter(([action]) => available(action))
      );
      break;
    case "zoom":
      menu(
        anchor,
        [75, 90, 100, 110, 125, 150, 175].map((n) => [
          "scale:" + n,
          zoom === n / 100 ? "check" : "",
          n + "%" + (n === 100 ? " · Fit width" : "")
        ])
      );
      break;
    case "scale":
      zoom = +v / 100;
      toolbar();
      fit();
      break;
    case "insert":
      menu(anchor, [
        ["search", "braces", "Merge field"],
        ["helpers", "function", "Merge helpers"],
        ["add:text", "letter-t", "Paragraph"],
        ["add:table", "table", "Table"],
        ["add:repeat", "repeat", "Child list table"],
        ["add:condition", "git-branch", "Condition"],
        ["add:break", "page-break", "Page break"],
        ["add:header", "layout-navbar", "Running header"],
        ["add:footer", "layout-bottombar", "Running footer"],
        ["word", "file-type-docx", "Import Word"]
      ]);
      break;
    case "helpers":
      menu(anchor, [
        ["helper:0", "currency-dollar", "Currency · Amount"],
        ["helper:1", "calendar", "Date · Close Date"],
        ["helper:2", "letter-case", "Uppercase · Account Name"],
        ["add:condition", "git-branch", "If · Description"],
        ["add:repeat", "repeat", "Each · Opportunity Line Items"]
      ]);
      break;
    case "helper":
      insertField(
        "",
        [
          "{{currency Amount}}",
          '{{date CloseDate "yyyy-MM-dd"}}',
          "{{upper Account.Name}}"
        ][v]
      );
      break;
    case "options":
      selected = +v;
      part = block().kind;
      highlight();
      if (!right.contains(anchor)) inspector();
      menu(anchor, [
        ["duplicate", "copy", "Duplicate block"],
        ["move:-1", "arrow-up", "Move up"],
        ["move:1", "arrow-down", "Move down"],
        ["remove", "trash", "Delete block"]
      ]);
      break;
    case "duplicate":
      add(b.kind, b.html);
      break;
    case "move": {
      let list = parse(),
        to = selected + +v;
      if (!list[to]) return toast("Already at the edge of the document");
      mark();
      list.splice(to, 0, ...list.splice(selected, 1));
      s.html = list.map((t) => t.raw).join("\n\n");
      render();
      pick(to, null, true);
      break;
    }
    case "remove":
      update(null);
      break;
    case "removeField":
      changeField("");
      break;
    case "table":
      pick(selected, "table");
      break;
    case "source":
      menu(anchor, [
        ...studioModel.source(),
        ["showSource", "check", "Opportunity Line Items"],
        ["showSource", "list-search", "Browse child fields"]
      ]);
      break;
    case "showSource":
      panels[0] = true;
      leftTab = "Fields";
      search = "";
      openGroups[2] = true;
      resources();
      toolbar();
      $('[data-do="group:2"]')?.parentNode.scrollIntoView({ block: "center" });
      break;
    case "row":
      update(
        b.html.replace(
          "</tbody>",
          "<tr><td>Item</td><td>Details</td></tr></tbody>"
        )
      );
      break;
    case "column":
    case "addCol":
      columnEditor(v ?? -1);
      break;
    case "saveCol":
    case "removeCol": {
      let { cols } = tableInfo(b);
      if (currentColumn >= 0) cols.splice(currentColumn, 1);
      if (a === "saveCol")
        cols.splice(+value("colPos"), 0, [
          value("colField"),
          value("colTitle") || value("colField")
        ]);
      close(false);
      changeTable({ cols });
      break;
    }
    case "search":
      if (testing()) return studioTests.search();
      if (preview()) {
        mode = "Visual";
        render();
      }
      panels[0] = true;
      leftTab = "Fields";
      toolbar();
      resources();
      $("#search").focus();
      $("#search").select();
      break;
    case "palette":
      modal(
        "Command palette",
        '<input id="command" type="search" aria-label="Search commands" placeholder="Search commands…"><div class="commands"></div>'
      );
      filterCommands();
      break;
    case "shortcuts":
      modal(
        "Keyboard shortcuts",
        shortcuts
          .map(
            ([n, k]) =>
              '<div class="shortcut row between">' +
              n +
              "<kbd>" +
              k +
              "</kbd></div>"
          )
          .join("")
      );
      break;
    case "print":
      window.print();
      break;
    case "review":
      close(false);
      problemOpen = false;
      run("problems");
      break;
    case "problems":
      problemOpen = !problemOpen;
      status();
      if (problemOpen) $("#issues button").focus();
      else $("[data-do=problems]").focus();
      break;
    case "issue": {
      let issue = validation()[v];
      if (s.word) {
        const index = Array.from(s.html.matchAll(/{{(.*?)}}/g)).findIndex(
          (m) => m.index === issue.pos
        );
        return run("wordTag:" + index);
      }
      mode = "HTML";
      rightTab = "Properties";
      render();
      let t = $(".editor textarea");
      t.focus();
      t.setSelectionRange(issue.pos, issue.pos + issue.token.length);
      t.scrollTop = Math.max(
        0,
        (s.html.slice(0, issue.pos).split("\n").length - 4) * 23.8
      );
      break;
    }
    case "fix": {
      let i = validation()[v];
      mark();
      s.html = i.close
        ? s.html + "\n" + i.close
        : s.html.slice(0, i.pos) +
          "{{" +
          i.fix +
          "}}" +
          s.html.slice(i.pos + i.token.length);
      render();
      toast("Template updated");
      break;
    }
    case "history":
      timeline();
      break;
    case "view":
    case "compare":
      viewIndex = +v;
      diffTab = "HTML";
      compareTarget = "draft";
      showVersion(a === "compare");
      break;
    case "diff":
      diffTab = v;
      showVersion(dialog.dataset.compare === "true");
      break;
    case "restore":
      viewIndex = +v;
      modal(
        "Restore version " + doc.versions[viewIndex].n + "?",
        "<p>This replaces the current draft. Your live version stays available until you publish.</p>",
        button("confirmRestore", "restore", "Restore as draft", "primary")
      );
      break;
    case "confirmRestore":
      mark();
      s = doc.state = structuredClone(doc.versions[viewIndex].state);
      close(false);
      selected = 0;
      part = block()?.kind || "page";
      render();
      toast("Restored as draft");
      break;
    case "publish":
      if (doc.live) toast("This version is already live");
      else publish();
      break;
    case "confirmPublish":
      if (!$("#publishNote").reportValidity()) return;
      if (!s.active)
        s.active = $("[data-key=activateOnPublish]", dialog).checked;
      doc.edited = Date.now();
      doc.updated = 0;
      doc.versions.unshift({
        note: $("#publishNote").value.trim(),
        n: doc.n,
        state: structuredClone(s),
        date: new Date().toLocaleDateString("en-US", {
          year: "numeric",
          month: "short",
          day: "numeric"
        }),
        by: "You"
      });
      doc.live = true;
      historyBack = [];
      historyNext = [];
      persist();
      close(false);
      render();
      toast("Version " + doc.n + " published locally");
      break;
    case "gallery":
      if (saved === "Saving…") persist();
      location.href = "gallery.html";
      break;
    case "modelBudget":
      studioModel.showBudget();
      break;
    case "modelField":
      studioModel.insert(v);
      break;
    case "modelLoop":
    case "modelTable":
    case "modelSource":
      studioModel.repeat(v, a !== "modelLoop", a === "modelSource");
      break;
    case "switchModel":
      modal(
        "Switch model version",
        studioModel.binding(),
        button("bindModel", "", "Use in draft", "primary")
      );
      break;
    case "bindModel":
      mark();
      studioModel.apply();
      close(false);
      render();
      persist();
      ($('[data-do="switchModel"]') || $("#search")).focus();
      break;
    case "settings":
      modal(
        "Template settings",
        '<div class="form">' +
          label("Template name", txt("name", s.name, 'maxlength="55"')) +
          studioModel.binding() +
          label("File name pattern", txt("filename", s.filename)) +
          label(
            "Description",
            '<textarea data-key="description">' +
              esc(s.description || "") +
              "</textarea>"
          ) +
          label(
            "Email subject",
            txt("subject", s.subject || "Your quote for {{Account.Name}}")
          ) +
          label(
            "Email body",
            '<textarea data-key="body">' +
              esc(s.body || "Please find your quote attached.") +
              "</textarea>"
          ) +
          toggle("active", "Active", s.active) +
          "</div>",
        button("saveSettings", "", "Save settings", "primary")
      );
      break;
    case "saveSettings":
      mark();
      studioModel.apply();
      for (let k of ["name", "filename", "description", "subject", "body"])
        s[k] = value(k).trim() || (k === "name" ? s.name : "");
      s.active = $("[data-key=active]").checked;
      close(false);
      render();
      break;
    case "word":
      modal(
        s.word ? "Replace Word file" : "Import Word",
        '<p>Review the paragraphs and tags before replacing this draft. Use fictional data only.</p><input id="word" type="file" aria-label="Word document" accept=".docx"><p id="wordResult" role="status">Choose a .docx file up to 10 MB.</p>',
        button(
          "reviewWord",
          "",
          "Review import",
          "primary",
          "Review import",
          "disabled"
        )
      );
      break;
    case "reviewWord": {
      const draft = { ...s, html: imported };
      reviewImport(
        draft,
        $("#word").files[0].name,
        modal,
        () => run("word"),
        () => {
          mark();
          s.html = draft.html;
          if (!s.word) s.css = defaults.css;
          close(false);
          selected = 0;
          part = block()?.kind || "page";
          mode = "Visual";
          render();
          desk.focus();
          toast("Draft replaced");
        },
        true
      );
      break;
    }
  }
}
let imported = "";
document.addEventListener("input", (e) => {
  let t = e.target;
  if (t.id === "search") {
    search = t.value;
    tree();
  } else if (t.id === "command") filterCommands(t.value);
  else if (t.matches(".editor textarea")) {
    mark(true);
    s[mode.toLowerCase()] = t.value;
    lineNumbers();
    status();
  } else if (t.isContentEditable && desk.contains(t)) sync(t);
});
document.addEventListener("change", async (e) => {
  let t = e.target,
    k = t.dataset.key,
    v = t.type === "checkbox" ? t.checked : t.value;
  if (t.id === "word") {
    const result = $("#wordResult"),
      btn = $("[data-do=reviewWord]");
    btn.disabled = true;
    try {
      imported = await readWord(t.files[0]);
      result.textContent = parse(imported).length + " paragraphs ready.";
      btn.disabled = false;
    } catch (err) {
      result.textContent = err.message;
    }
    return;
  }
  if (!k) return;
  if (dialog.contains(t)) {
    if (k === "modelVersion") studioModel.checkVersion();
    if (k === "Original version" || k === "Compare with") {
      viewIndex = doc.versions.findIndex(
        (entry) => entry.n === Number(value("Original version"))
      );
      compareTarget = value("Compare with");
      showVersion(true);
      $('[data-key="' + k + '"]', dialog).focus();
    }
    if (k === "colField")
      $("[data-key=colTitle]").value = t.selectedOptions[0].text;
    return;
  }
  let b = block();
  if (k === "record") {
    record = +v;
    canvas();
    resources();
    return;
  }
  if (["head", "stripes", "sort", "limit"].includes(k)) {
    changeTable({
      [k]: k === "limit" ? Math.min(999, Math.max(0, Math.trunc(+v))) : v
    });
    return;
  }
  if (k === "condition" || k === "rule") {
    update(
      k === "rule"
        ? b.html.replace(/{{([#/])(if|unless)/g, "{{$1" + v)
        : b.html.replace(/({{#(?:if|unless) )[\w.$]+/, "$1" + v)
    );
    return;
  }
  if (k === "swap") return changeField(tag(v).slice(2, -2));
  if (k === "fieldFormat") {
    let key = fieldKey($$(".chip", desk)[chipIndex].dataset.tag);
    return changeField(
      (v ? v + " " : "") + key + (v === "date" ? ' "yyyy-MM-dd"' : "")
    );
  }
  if (k === "font" || k === "sizeText") {
    const target = currentText();
    if (target) {
      if (k === "font") target.style.fontFamily = v;
      else target.style.fontSize = Math.min(84, Math.max(9, +v)) + "px";
      sync(target);
    }
    return;
  }
  mark();
  if (k === "tableColor")
    s.css +=
      "\n.lines th { background-color: " +
      v +
      "; }\n.table th { background-color: " +
      v +
      "; }";
  else if (k === "cellPad") {
    s.cellPad = v;
    s.css +=
      "\ntable td { padding: " +
      v +
      "px; }\ntable th { padding: " +
      v +
      "px; }";
  } else s[k] = k === "margin" ? Math.min(40, Math.max(0, +v)) : v;
  render();
});
document.addEventListener("pointerdown", (e) => {
  if (!popup.hidden && !popup.contains(e.target)) popup.hidden = true;
});
document.addEventListener("click", (e) => {
  const t = e.target,
    btn = t.closest("[data-do]");
  if (btn) {
    run(btn.dataset.do, btn);
    return;
  }
  if (
    dialog.open ||
    s.word ||
    preview() ||
    testing() ||
    code() ||
    !desk.contains(t)
  )
    return;
  let el = t.closest(".block"),
    c = t.closest(".chip");
  if (el) {
    if (c) chipIndex = $$(".chip", desk).indexOf(c);
    if (!c && t.closest("[contenteditable=true]"))
      textTarget = t.closest("[contenteditable=true]");
    pick(
      el.dataset.id,
      c
        ? "field"
        : t.closest("table")
          ? "table"
          : t.closest("[contenteditable=true]")
            ? "text"
            : undefined
    );
  } else {
    part = "page";
    selected = -1;
    rightTab = "Page";
    inspector();
    highlight();
  }
});
document.addEventListener("paste", (e) => {
  if (e.target.isContentEditable) {
    e.preventDefault();
    document.execCommand(
      "insertText",
      false,
      e.clipboardData.getData("text/plain")
    );
  }
});
document.addEventListener("keydown", (e) => {
  let t = e.target,
    cmd = e.ctrlKey || e.metaKey,
    k = e.key.toLowerCase(),
    editing = t.matches("input,select,textarea") || t.isContentEditable;
  if (!popup.hidden && k === "escape") {
    e.preventDefault();
    close();
    return;
  }
  if (
    (!popup.hidden || t.closest(".commands") || t.id === "command") &&
    ["arrowup", "arrowdown"].includes(k)
  ) {
    let list = $$("button", popup.hidden ? $(".commands") : popup);
    e.preventDefault();
    let i = list.indexOf(t);
    list.forEach((b) => b.classList.remove("active"));
    list[
      (i + (k === "arrowdown" ? 1 : -1) + list.length) % list.length
    ]?.focus();
    return;
  }
  if (dialog.open) {
    if (t.id === "command" && k === "enter") {
      e.preventDefault();
      $(".commands button")?.click();
    }
    return;
  }
  if ((k === "enter" || k === " ") && !editing && t.matches(".chip,.block")) {
    e.preventDefault();
    t.click();
    return;
  }
  if (e.key === "F6") {
    let regions = [topbar, left, $("#main"), right, $("#status")].filter(
      (el) => el.getClientRects().length
    );
    e.preventDefault();
    regions[
      (regions.findIndex((el) => el.contains(t)) +
        (e.shiftKey ? -1 : 1) +
        regions.length) %
        regions.length
    ].focus();
    return;
  }
  if (k === "escape" && problemOpen) {
    run("problems");
    return;
  }
  if (k === "escape" && focused) {
    run("focus");
    return;
  }
  if (cmd && k === "s") {
    e.preventDefault();
    persist();
    toast(localOK ? "Draft saved locally" : "Saved in memory");
    return;
  }
  let action = cmd
    ? {
        k: "palette",
        enter: e.shiftKey ? "publish" : preview() ? "edit" : "mode:Preview",
        z: e.shiftKey ? "redo" : "undo",
        y: "redo"
      }[k]
    : !editing && { "?": "shortcuts", "/": "search" }[k];
  if (action) {
    e.preventDefault();
    run(action);
  }
});
let dragged = "";
function clearDrop() {
  $$(".drop,.over").forEach((el) => el.classList.remove("drop", "over"));
}
document.addEventListener("dragstart", (e) => {
  const el = e.target.closest("[draggable=true]");
  if (el) {
    dragged = el.dataset.do;
    e.dataTransfer.setData("text/plain", dragged);
    e.dataTransfer.effectAllowed = "copyMove";
  }
});
document.addEventListener("dragover", (e) => {
  if (!dragged) return;
  const col = dragged.startsWith("column:"),
    target = e.target.closest(col ? ".col" : ".block");
  if (target || (!col && desk.contains(e.target))) {
    e.preventDefault();
    e.dataTransfer.dropEffect = col ? "move" : "copy";
    clearDrop();
    target?.classList.add(col ? "over" : "drop");
  }
});
document.addEventListener("dragend", () => {
  clearDrop();
  dragged = "";
});
document.addEventListener("drop", (e) => {
  if (!dragged) {
    if (desk.contains(e.target)) e.preventDefault();
    return;
  }
  e.preventDefault();
  clearDrop();
  let [a, v] = dragged.split(":"),
    dest = e.target.closest(".col"),
    el = e.target.closest(".block");
  dragged = "";
  if (a === "column" && dest) {
    let { cols } = tableInfo(block());
    cols.splice(+dest.dataset.do.split(":")[1], 0, ...cols.splice(+v, 1));
    changeTable({ cols });
    return;
  }
  if (!desk.contains(e.target)) return;
  const text = e.target.closest("[contenteditable=true]");
  if (el) pick(el.dataset.id, text ? "text" : undefined);
  if (text) {
    textTarget = text;
    range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (range?.startContainer.parentElement?.closest(".chip")) range = null;
  } else if (!el && !code()) {
    let p = e.target.closest(".page");
    selected =
      parse()
        .filter(
          (b) => b.page === (+p?.dataset.p || activePage) && b.kind !== "break"
        )
        .at(-1)?.id ?? -1;
    part = "page";
  }
  run(a + ":" + v);
});
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && focused) run("focus");
});
window.addEventListener("pagehide", () => {
  if (saved === "Saving…") persist();
});
function available(action) {
  const [name, value] = action.split(":");
  if (testing() && ["add", "field", "rightTab", "undo", "redo"].includes(name))
    return false;
  if (readOnly)
    return [
      "unlock",
      "people",
      "focus",
      "gallery",
      "menu",
      "palette",
      "theme",
      "history",
      "view",
      "compare",
      "diff",
      "close",
      "page",
      "zoom",
      "scale",
      "print",
      "shortcuts",
      "problems"
    ].includes(name);
  if (s.word)
    return name === "mode"
      ? ["Visual", "Preview", "Test"].includes(value)
      : (testing() && name === "search") ||
          !["search", "add", "field", "rightTab", "fix"].includes(name);
  return true;
}
if (params.has("test")) mode = "Test";
render();

// Keep keyboard focus and the caret in source while suggesting merge paths.
let suggestions = [],
  suggested = 0,
  tagStart = -1;
function dismissTags() {
  suggestions = [];
  if (popup.classList.contains("suggestions")) {
    popup.hidden = true;
    popup.classList.remove("suggestions");
  }
}
function showTags(t) {
  dismissTags();
  const prior = t.value.slice(0, t.selectionStart);
  const match = prior.match(/{{([\w.$]*)$/);
  if (!match || mode !== "HTML") return;
  tagStart = match.index;
  suggested = 0;
  suggestions = Object.keys(fields)
    .filter((k) =>
      (k + " " + fields[k].name).toLowerCase().includes(match[1].toLowerCase())
    )
    .slice(0, 6);
  if (!suggestions.length) return;
  const rect = t.getBoundingClientRect(),
    lines = prior.split("\n");
  popup.classList.add("suggestions");
  popup.innerHTML = suggestions
    .map((k, i) =>
      button(
        "complete:" + i,
        fields[k].ic,
        esc(fields[k].name) + "<small>" + esc(k) + "</small>",
        i ? "" : "on",
        "Insert " + k,
        'tabindex="-1"'
      )
    )
    .join("");
  popup.hidden = false;
  let y = rect.top + 18 + lines.length * 23.8 - t.scrollTop;
  popup.style.top =
    Math.max(
      8,
      Math.min(
        y + 3,
        innerHeight - popup.offsetHeight - 10,
        y + popup.offsetHeight > rect.bottom
          ? y - popup.offsetHeight - 24
          : y + 3
      )
    ) + "px";
  popup.style.left =
    Math.min(
      rect.left + 16 + lines.at(-1).length * 7.7 - t.scrollLeft,
      innerWidth - popup.offsetWidth - 12
    ) + "px";
}
function complete(i) {
  const t = $(".editor textarea");
  if (!t || !suggestions[i]) return;
  t.setRangeText(tag(suggestions[i]), tagStart, t.selectionStart, "end");
  dismissTags();
  t.focus();
  t.dispatchEvent(new Event("input", { bubbles: true }));
}
document.addEventListener("input", (e) => {
  if (e.target.matches(".editor textarea")) showTags(e.target);
});
document.addEventListener("pointerdown", (e) => {
  if (!popup.contains(e.target)) dismissTags();
});
document.addEventListener(
  "keydown",
  (e) => {
    if (!suggestions.length || popup.hidden) return;
    if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return dismissTags();
      if (e.key === "Enter" || e.key === "Tab") return complete(suggested);
      suggested =
        (suggested + (e.key === "ArrowUp" ? -1 : 1) + suggestions.length) %
        suggestions.length;
      $$("button", popup).forEach((b, i) =>
        b.classList.toggle("on", i === suggested)
      );
    } else if (e.key.startsWith("Arrow") || e.ctrlKey || e.metaKey)
      dismissTags();
  },
  true
);
