const screenName = document.body.dataset.screen;
const main = $("main"),
  dialog = $("dialog");
const pages = {
  index: "Home",
  gallery: "Template Studio",
  datamodels: "Data Models",
  record: "Record page",
  bulk: "Bulk generate",
  history: "History"
};
const link = (href, text, ic = "", cls = "") =>
  `<a href="${href}" class="${cls}">${ic ? icon(ic) : ""}${text}</a>`;
const newButton = () => button("new", "plus", "New template", "primary");
const heading = (title, actions = "", sub = "") =>
  `<div class="row between heading"><div><h1>${title}</h1>${sub}</div><div class="row">${actions}</div></div>`;
function header() {
  $("header").innerHTML =
    link("index.html", logo + "<b>Open Documents</b>", "", "wordmark") +
    sep +
    `<nav aria-label="Open Documents">${Object.entries(pages)
      .map(
        ([id, title]) =>
          `<a href="${id}.html" ${id === screenName ? 'aria-current="page"' : ""}>${title}</a>`
      )
      .join("")}</nav><span class="grow"></span>` +
    ib(
      "theme",
      document.body.classList.contains("dark") ? "sun" : "moon",
      "Switch theme"
    ) +
    sep +
    '<span class="avatar" title="Mara Chen">MC</span>';
}
function show(title, body, actions = "") {
  dialog.innerHTML = `<div class="row between"><h2 id="dialogTitle">${esc(title)}</h2>${ib("close", "x", "Close")}</div>
    <div class="dialogBody">${body}</div>${actions ? `<div class="dialogFoot">${button("close", "", "Cancel", "outline")}${actions}</div>` : ""}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  ($("[autofocus]", dialog) || $("button", dialog)).focus();
}
function focusAction(action) {
  $("[data-do='" + action + "']")?.focus();
}
function home() {
  const checklist = loadData("setup", [true, true, true, false, false]);
  const list = [
    "Assign the admin permission set",
    "Install sample templates",
    "Publish your first version",
    "Add Generate to record pages",
    "Generate a test document"
  ];
  const steps = checklist.filter(Boolean).length;
  const recent = sortedLibrary().slice(0, 3);
  main.innerHTML =
    heading(
      "Home",
      link("gallery.html", "All templates", "layout-grid", "outline") +
        newButton()
    ) +
    `<div class="columns">
    <div class="stack">
    <section class="panel"><div class="row between"><h2>Continue editing</h2>${link("gallery.html", "View all", "chevron-right")}</div>
    <div class="recent">${recent.map((item) => card(item, true)).join("")}</div></section>
    <section class="panel"><div class="row between"><h2>Recent generations</h2>${link("history.html", "View history", "history")}</div>${historyTable(logEntries.slice(0, 4), true)}</section>
    </div>
    <div class="stack">
      <section class="panel"><div class="row between"><h2>Activity</h2><small>Last 7 days</small></div>
      <div class="metrics">${[
        ["Generated", 128 + localLog.filter((x) => x.file).length],
        ["Failed", 2 + localLog.filter((x) => !x.file).length],
        ["Emailed", 37 + localLog.filter((x) => x.emailed).length]
      ]
        .map(
          ([name, n]) =>
            `<div><strong class="${name === "Failed" ? "danger" : ""}">${n}</strong>${name}</div>`
        )
        .join("")}</div>
      ${link("history.html?failed=1", "Review failures", "alert-circle")}</section>
      <section class="panel"><div class="row between"><h2>Setup checklist</h2><strong>${steps} of 5</strong></div><progress value="${steps}" max="5" aria-label="Setup progress"></progress>
      ${list.map((t, i) => `<label class="task"><input type="checkbox" data-step="${i}" ${checklist[i] ? "checked" : ""}>${t}</label>`).join("")}
      <p class="hint">In Lightning App Builder, place Generate Document in the record sidebar. Save and activate the page.</p>
      ${link("record.html", "Try the record page", "external-link")}</section>
    </div>
  </div>`;
  $$("[data-step]").forEach(
    (el) =>
      (el.onchange = () => {
        checklist[el.dataset.step] = el.checked;
        saveData("setup", checklist);
        home();
        $("[data-step='" + el.dataset.step + "']").focus();
      })
  );
}
document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-do]");
  if (!target) return;
  const [action, id] = target.dataset.do.split(":");
  if (action === "theme") {
    toggleTheme();
    if (screenName === "datamodel") modelHeader();
    else header();
    focusAction("theme");
  } else if (action === "close") dialog.close();
  else if (action === "new") newTemplate();
  else if (action === "file") fileView(logEntries[id]);
  else if (action === "failure") failure(logEntries[id]);
});
document.addEventListener("keydown", (e) => {
  if (dialog.open || screenName === "datamodel") return;
  if (e.key === "F6") {
    e.preventDefault();
    (e.target.closest("header") ? main : $("header")).focus();
  }
});
header();
({
  index: home,
  gallery,
  datamodels: () => modelGallery(),
  datamodel: () => modelBuilder(),
  record: recordPage,
  history: historyPage,
  bulk: bulkPage
})[screenName]();
