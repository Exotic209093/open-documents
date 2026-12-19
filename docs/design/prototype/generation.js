const localLog = loadData("log", []);
const accounts = records.map((r) => r["Account.Name"]);
const logEntries = [
  ...localLog,
  ...[
    ["Quote - Juniper Labs.pdf", 0, 0, "Today, 10:42", "Today"],
    ["Service agreement.docx", 2, 1, "Today, 09:20"],
    ["", 1, 0, "Today, 09:05"],
    ["Renewal - Juniper Labs.pdf", 5, 0, "Yesterday, 16:32", "Yesterday"],
    ["Order confirmation.pdf", 1, 2, "Yesterday, 15:08"],
    ["Quote - Greenway Studio.pdf", 0, 1, "Yesterday, 11:23"],
    ["", 0, 2, "Dec 17, 14:35"],
    ["Quote - Juniper Labs.docx", 0, 0, "Dec 16, 10:18", "Dec 16"]
  ].map(([file, id, customer, time, emailed]) => ({
    file,
    id,
    customer,
    time,
    emailed
  }))
];
function addEntry(id, customer, file, run) {
  const entry = {
    id,
    customer,
    file,
    run,
    time:
      "Today, " +
      new Date().toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit"
      })
  };
  localLog.unshift(entry);
  logEntries.unshift(entry);
  saveData("log", localLog);
  return entry;
}
const activeTemplates = () =>
  library.flatMap(({ state, versions }, id) =>
    state.active && state.root === "Opportunity" && versions.length
      ? [[id, state.name]]
      : []
  );
const liveState = (id) => library[id].versions[0]?.state || library[id].state;
const fileLink = (entry) =>
  button(
    "file:" + logEntries.indexOf(entry),
    entry.file.endsWith("pdf") ? "file-type-pdf" : "file-type-docx",
    esc(entry.file),
    "link fileName",
    entry.file
  );
function fileView(entry) {
  const state = liveState(entry.id);
  const oldRecord = record;
  record = entry.customer;
  show(
    entry.file,
    `<div class="row between"><strong>${accounts[record]}</strong><small>${entry.time}</small></div><div class="proof preview" tabindex="0" role="region" aria-label="Document preview">${Array.from({ length: parse(state.html).filter((b) => b.kind === "break").length + 1 }, (_, i) => paper(state, i + 1)).join("")}</div><small>Sample preview using the current template. Files stay in the prototype.</small>`
  );
  record = oldRecord;
}
const retryText =
  "The file couldn’t be saved. Check that you can add Files to this record, then try again.";
function failure(entry) {
  const retried = loadData("retries", []);
  const available = !retried.includes(entry.time) && entry.customer !== 2;
  const note = available
    ? "Retry runs the saved request once, including any email settings. It creates a new history entry and keeps the original failure. This example has no recipients."
    : "There’s no saved request left to retry. Generate a new document from the opportunity.";
  show(
    "Retry generation",
    `<strong>${esc(library[entry.id].state.name)} · ${accounts[entry.customer]}</strong><p>${retryText}</p><p>${note}</p>`,
    available
      ? button("retry", "refresh", "Retry generation", "primary")
      : link(
          "record.html?customer=" + entry.customer + "&template=" + entry.id,
          "Open opportunity",
          "external-link",
          "primary"
        )
  );
  if (available)
    $("[data-do=retry]").onclick = () => {
      addEntry(
        entry.id,
        entry.customer,
        library[entry.id].state.name + " - " + accounts[entry.customer] + ".pdf"
      );
      saveData("retries", [...retried, entry.time]);
      location.href = "history.html?retried=1";
    };
}
function historyTable(entries, compact = false) {
  const row = (entry) => `<tr>
 <td>${entry.file ? fileLink(entry) : button("failure:" + logEntries.indexOf(entry), "alert-circle", "Why it failed", "link danger")}<small>${esc(library[entry.id].state.name)}</small></td>
 ${compact ? "" : `<td>${link("record.html?customer=" + entry.customer, accounts[entry.customer])}</td>`}
 <td><span class="state ${entry.file ? "Active" : "Failed"}">${entry.file ? "Generated" : "Failed"}</span></td>
 <td>${entry.emailed ? `<span class="row">${icon("mail", 15)} Emailed</span><small>${entry.emailed}</small>` : "—"}</td>
 <td>${entry.time}</td></tr>`;
  return entries.length
    ? `<table class="log"><thead><tr><th>File and template</th>${compact ? "" : "<th>Account</th>"}<th>Status</th><th>Delivery</th><th>Generated</th></tr></thead><tbody>${entries.map(row).join("")}</tbody></table>`
    : '<p class="empty">No generated documents match this view.</p>';
}
function historyPage() {
  if (params.has("retried")) toast("Retry saved a new document");
  const run = params.get("run");
  main.innerHTML =
    heading(
      "Generation history",
      link("bulk.html", "Bulk generate", "stack", "outline")
    ) +
    `<section class="panel"><div class="row between">${run ? link("history.html", "All generations", "chevron-left") : "<h2>Generated documents</h2>"}<div class="row">${select("Filter", ["All statuses", "Generated", "Emailed", "Failed"], params.has("failed") ? "Failed" : "All statuses")}${ib("refresh", "refresh", "Refresh history")}</div></div><div id="log"></div></section>`;
  const filter = $("select");
  filter.onchange = () => {
    const entries = logEntries.filter(
      (e) =>
        (!run || e.run === run) &&
        [true, e.file, e.emailed, !e.file][filter.selectedIndex]
    );
    $("#log").innerHTML = historyTable(entries);
  };
  filter.onchange();
  $("[data-do=refresh]").onclick = () => location.reload();
}
function details(pairs) {
  return `<dl>${pairs.map(([term, value]) => `<dt>${term}</dt><dd>${esc(value)}</dd>`).join("")}</dl>`;
}
function recordPage() {
  record = records[+params.get("customer")] ? +params.get("customer") : 0;
  const r = records[record],
    choices = activeTemplates();
  const last = loadData("last", 0);
  let id =
    choices.find(([n]) => n === Number(params.get("template") ?? last))?.[0] ??
    choices[0]?.[0];
  let format = "PDF",
    timer,
    result;
  main.innerHTML = `<div class="row between context"><span class="row">${icon("grid-dots", 21)} <b>Sales</b> ${sep} Opportunities ${icon("chevron-right", 14)} ${r.Name}</span>
 <label class="row">Card state ${select("Card state", ["Last used", "Empty", "No templates · user", "No templates · admin", "Generating", "Done", "Error", "Email"])}</label></div>
 <section class="panel recordHead"><div class="row"><span class="object">${icon("trophy", 25)}</span><div><small>Opportunity</small><h1>${accounts[record]} · ${r.Name}</h1></div></div>
 <div class="facts">${[
   ["Account", accounts[record]],
   ["Amount", money(r.Amount)],
   ["Close date", r.CloseDate],
   ["Stage", r.StageName],
   ["Owner", r["Owner.Name"]]
 ]
   .map(([n, v]) => `<div><small>${n}</small><strong>${v}</strong></div>`)
   .join("")}</div></section>
 <div class="columns recordLayout"><div class="stack">
 <section class="panel"><h2>Opportunity details</h2>${details([
   ["Account name", accounts[record]],
   ["Opportunity name", r.Name],
   ["Stage", r.StageName],
   ["Probability", r.Probability],
   ["Description", r.Description]
 ])}</section>
 <section class="panel"><div class="row between"><h2>Products (${r.items.length})</h2>${link("bulk.html", "Bulk generate", "stack")}</div>
 <table class="log"><thead><tr><th>Product</th><th>Quantity</th><th>Total</th></tr></thead><tbody>${r.items.map((item) => `<tr><td>${item["Product2.Name"]}</td><td>${item.Quantity}</td><td>${money(item.TotalPrice)}</td></tr>`).join("")}</tbody></table></section>
 </div><aside class="panel" aria-labelledby="cardTitle"><div class="row"><span class="appMark">${logo}</span><h2 id="cardTitle">Generate document</h2></div><div id="generate"></div><div id="recent"></div></aside></div>`;
  const states = $(".context select"),
    area = $("#generate");
  const fileName = () =>
    fill(liveState(id).filename).replaceAll("&amp;", "&") +
    "." +
    (format === "PDF" ? "pdf" : "docx");
  function draw(stage, focus = false) {
    clearTimeout(timer);
    if (!choices.length && stage !== 3) stage = 2;
    states.selectedIndex = stage;
    const empty = stage === 1,
      none = stage === 2 || stage === 3;
    const state = none ? null : liveState(id);
    const picker = label(
      "Template",
      select(
        "Template",
        [["", "Choose a template"], ...choices],
        empty ? "" : id
      )
    );
    const formats = `<div role="group" aria-label="Format" class="row formats">${["PDF", "Word"].map((t) => button("format:" + t, t === "PDF" ? "file-type-pdf" : "file-type-docx", t, t === format ? "chosen" : "", "" + t, 'aria-pressed="' + (t === format) + '"')).join("")}</div>`;
    let body;
    if (none)
      body = `<h3>No templates for Opportunity</h3>${stage === 3 ? link("gallery.html?new=1", "Create a template for Opportunity", "plus", "primary") : "<p>Ask your Open Documents admin to publish a template for Opportunity.</p>"}`;
    else if (empty)
      body = picker + "<p>Select a template to preview this opportunity.</p>";
    else if (stage === 4)
      body = `<p role="status">Generating ${esc(fileName())}…</p><progress aria-label="Generating"></progress><p>Saving to Files on this opportunity.</p>`;
    else if (stage === 6)
      body = `<p class="danger" role="alert">${icon("alert-circle")} Generation failed</p><p>${retryText}</p>${button("generate", "refresh", "Try again", "primary") + button("reset", "", "Change template")}`;
    else if (stage === 7) {
      body = `<form class="form" id="email"><strong>${icon("mail")} Email document</strong>
      <small>From Mara Chen &lt;mara@example.org&gt;</small>
      ${label("To", '<input type="email" required multiple value="jo@example.org">')}
      <details><summary>Add Cc</summary>${label("Cc", '<input type="email" multiple>')}</details>
      ${label("Subject", `<input required value="${esc(fill(state.subject || "Your document from Crestline"))}">`)}
      ${label("Message", `<textarea required>${esc(fill(state.body || "Hi Jo,\n\nPlease find your document attached.\n\nMara"))}</textarea>`)}
      <div class="row">${icon("file")} ${esc(result?.file || fileName())}</div>
      <small>Prototype only. No email will be sent.</small>
      <div class="row">${button("cancelEmail", "", "Cancel", "outline")}<button class="primary grow" type="submit">${icon("mail")} Send email</button></div></form>`;
    } else if (stage === 5) {
      body = `<strong role="status" class="ok">${icon("circle-check")} ${result?.emailed ? "Email sent · demo" : "Saved to Files"}</strong>
     ${result ? fileLink(result) : button("open", "file", esc(fileName()), "link fileName", fileName())}
     <div class="row">${button("reset", "refresh", "Generate again", "outline") + button("email", "mail", "Email", "primary grow")}</div>`;
    } else {
      body =
        picker +
        formats +
        `<button class="proof preview" data-do="open" aria-label="Enlarge preview">${paper(state)}<span>${icon("maximize", 15)} Preview</span></button>
       <div class="row">${button("generate", "file-plus", "Generate " + format, "primary grow")}${button("email", "mail", "Email", "outline")}</div>`;
    }
    area.innerHTML = body;
    const recent = logEntries.filter((e) => e.customer === record).slice(0, 3);
    $("#recent").innerHTML =
      stage === 7
        ? ""
        : `<div class="row between"><strong>Recent documents</strong>${link("history.html", "View all")}</div>${recent.map((e) => (e.file ? fileLink(e) : button("failure:" + logEntries.indexOf(e), "alert-circle", "Why it failed", "link danger"))).join("")}`;
    if ($("#email"))
      $("#email").onsubmit = (e) => {
        e.preventDefault();
        saveData("last", id);
        result ??= addEntry(id, record, fileName());
        result.emailed = "Today";
        saveData("log", localLog);
        draw(5, true);
      };
    if (focus)
      (area.querySelector("input,select,button") || $("aside")).focus();
  }
  states.onchange = () => {
    result = null;
    draw(states.selectedIndex);
  };
  area.onchange = (e) => {
    if (e.target.tagName === "SELECT") {
      result = null;
      if (e.target.value !== "") id = +e.target.value;
      draw(e.target.value === "" ? 1 : 0, true);
    }
  };
  area.onclick = (e) => {
    const target = e.target.closest("[data-do]");
    if (!target) return;
    const [action, value] = target.dataset.do.split(":");
    if (action === "format") {
      format = value;
      draw(0);
      focusAction(target.dataset.do);
    }
    if (action === "open")
      fileView({ id, customer: record, file: fileName(), time: "Preview" });
    if (action === "email") draw(7, true);
    if (action === "cancelEmail") draw(result ? 5 : 0, true);
    if (action === "reset") {
      result = null;
      draw(0, true);
    }
    if (action === "generate") {
      saveData("last", id);
      draw(4);
      timer = setTimeout(() => {
        result = addEntry(id, record, fileName());
        draw(5, true);
      }, 1500);
    }
  };
  draw(0);
}

function bulkPage() {
  const choices = activeTemplates();
  if (!choices.length) {
    main.innerHTML =
      heading("Bulk generate") +
      "<p>Ask your admin to publish an Opportunity template.</p>";
    return;
  }
  let selected = accounts.map((_, i) => i),
    id = choices[0][0],
    output = 0;
  function list() {
    main.innerHTML =
      heading(
        "Opportunities",
        button("setup", "stack", "Generate documents", "primary")
      ) +
      `<section class="panel"><h2>Open opportunities</h2><table class="log"><thead><tr><th>Account</th><th>Opportunity</th><th>Amount</th></tr></thead><tbody>${records.map((r, i) => `<tr><td><label class="task"><input type="checkbox" value="${i}" checked>${accounts[i]}</label></td><td>${link("record.html?customer=" + i, r.Name)}</td><td>${money(r.Amount)}</td></tr>`).join("")}</tbody></table></section>`;
    $("[data-do=setup]").onclick = () => {
      selected = $$("input:checked").map((el) => +el.value);
      setup();
    };
  }
  function setup() {
    main.innerHTML =
      heading(
        "Bulk generate",
        button("list", "chevron-left", "Back to list", "outline")
      ) +
      `<section class="panel batch"><h2>${selected.length} opportunities selected</h2>${
        selected.length
          ? `<p>${selected.map((i) => accounts[i]).join(", ")}</p>
   <div class="form">${label("Template", select("Template", choices, id))}${label("Collect documents in", select("Output", ["One ZIP file", "One combined PDF", "ZIP and combined PDF", "Individual files only"]))}
   <p>Each PDF is also saved to Files on its opportunity.</p>${button("start", "stack", "Generate documents", "primary")}</div>`
          : "<p>Go back to the list and select at least one opportunity.</p>"
      }</section>`;
    $("[data-do=list]").onclick = list;
    if (selected.length)
      $("[data-do=start]").onclick = () => {
        id = +$("select").value;
        output = $("[data-key=Output]").selectedIndex;
        generate();
      };
  }
  function generate() {
    const run = String(Date.now()),
      entries = [];
    main.innerHTML =
      heading("Bulk generate") +
      `<section class="panel batch"><h2>Generating ${selected.length} document${selected.length === 1 ? "" : "s"}</h2><progress aria-label="Documents saved" max="${selected.length}" value="0"></progress><strong role="status" id="progress">Preparing documents…</strong><p>Each file will be saved to its opportunity. Keep this demo open until it finishes.</p></section>`;
    const timer = setInterval(() => {
      const customer = selected[entries.length];
      entries.push(
        addEntry(
          id,
          customer,
          library[id].state.name + " - " + accounts[customer] + ".pdf",
          run
        )
      );
      $("progress").value = entries.length;
      $("#progress").textContent =
        entries.length + " of " + selected.length + " saved";
      if (entries.length === selected.length) {
        clearInterval(timer);
        setTimeout(() => finished(entries, run), 500);
      }
    }, 1050);
  }
  function finished(entries, run) {
    const packages = [
      ["zip", "ZIP file"],
      ["pdf", "Combined PDF"]
    ].filter((_, i) => i === output || output === 2);
    main.innerHTML =
      heading("Bulk generate") +
      `<section class="panel batch"><h2 class="ok" role="status">${icon("circle-check", 22)} Saved ${entries.length} of ${selected.length} documents</h2>
   <p>Each file is available on its opportunity.</p><div class="row">${packages.map(([type, name]) => button("package:" + type, "download", name, "outline")).join("")}${link("history.html?run=" + run, "View in generation log", "history")}</div>
   <details open><summary>Generated files</summary>${entries.map((entry) => `<div class="row between">${link("record.html?customer=" + entry.customer, accounts[entry.customer])}${fileLink(entry)}</div>`).join("")}</details>
   <div class="row between">${button("again", "refresh", "Use another template")}${button("list", "chevron-left", "Back to list", "primary")}</div></section>`;
    $("[data-do=list]").onclick = list;
    $("[data-do=again]").onclick = setup;
    for (const [type, name] of packages) {
      $('[data-do="package:' + type + '"]').onclick = () =>
        show(
          name,
          `<p>Download preview · ${entries.length} documents in Opportunities.${type}. This demo shows the contents without creating a file.</p>${entries.map(fileLink).join("")}`
        );
    }
    focusAction("list");
  }
  setup();
}
