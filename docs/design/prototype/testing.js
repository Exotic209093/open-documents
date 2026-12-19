// Test data, overrides and rendered results stay outside the template and its versions.
const studioTests = (() => {
  const opportunity = s.root === "Opportunity";
  const prefix = { Opportunity: "006", Account: "001", Contact: "003" }[s.root];
  const fixtures = records.map((r) => ({ ...r }));
  function example(account, name, contact, overrides) {
    fixtures.push({
      ...records[0],
      "Account.Name": account,
      Name: opportunity ? name : s.root === "Account" ? account : contact,
      ...overrides
    });
  }
  example("Cedar Bay", "Showroom launch", "Luz Baker", {
    StageName: "Discovery",
    items: [],
    Amount: 0
  });
  const many = Array.from({ length: 9 }, (_, i) => ({
    ...records[0].items[i % 3],
    ProductCode: "CR-" + (810 + i)
  }));
  example("Northstar Works", "Campus refit", "Dev Parker", {
    items: many,
    Amount: many.reduce((sum, item) => sum + item.TotalPrice, 0)
  });
  example("Linden Office", "First floor", "Mina Ross", {
    "Account.BillingStreet": "",
    "Owner.Name": "",
    Description: ""
  });
  example("Meridian Design", "Design lab", "Ren Brown", {
    items: [
      {
        ...many[0],
        "Product2.Name":
          "Contour executive chair with adjustable lumbar support and extended headrest"
      },
      ...many.slice(1, 3)
    ],
    Description:
      "The west entrance is closed for construction. Please book the freight lift at least three working days before delivery and coordinate access with the on-site installation team."
  });
  example("Pine & Finch", "Annex renewal", "Ellis Hart", {
    "Owner.Name": "",
    hidden: "Owner.Name"
  });
  example("Arcwell", "Archive move", "Morgan Hill", { failed: true });
  fixtures.forEach(
    (r, i) => (r.Id = prefix + String(i + 1).padStart(12, "0") + "AAA")
  );

  const storageKey = "studio-tests-" + key + "-" + s.root;
  const sessionKey = "od-reference-" + storageKey;
  function session() {
    try {
      return JSON.parse(sessionStorage.getItem(sessionKey));
    } catch {
      return null;
    }
  }
  const remembered = loadData(storageKey, null);
  const savedSet = remembered ?? session();
  let remember = !!remembered,
    shared = doc.shared ?? 0;
  let ids = Array.isArray(savedSet?.ids)
    ? [...new Set(savedSet.ids)]
        .map((id) => fixtures.findIndex((r) => r.Id === id))
        .filter((i) => i >= 0)
    : [shared];
  let current = ids[0],
    revision,
    blocks,
    results = new Map(),
    overrides = new Map();
  function saveSet() {
    const data = { ids: ids.map((i) => fixtures[i].Id), shared };
    try {
      if (remember) {
        localStorage.setItem(sessionKey, JSON.stringify(data));
        sessionStorage.removeItem(sessionKey);
      } else {
        localStorage.removeItem(sessionKey);
        sessionStorage.setItem(sessionKey, JSON.stringify(data));
      }
    } catch {
      remember = false;
      toast(
        "Browser storage unavailable. This set lasts until you leave the page."
      );
    }
  }
  function prepare() {
    if (
      shared !== (doc.shared ?? 0) ||
      (revision === undefined && savedSet && savedSet.shared !== shared)
    ) {
      shared = doc.shared ?? 0;
      ids = [shared, ...ids.filter((i) => i !== shared)];
      current = shared;
      saveSet();
    }
    const next = JSON.stringify(s);
    if (next === revision) return;
    revision = next;
    results.clear();
    overrides.clear();
    blocks = parse().flatMap((b) =>
      [...b.html.matchAll(/{{#(each|if|unless) (.*?)}}/g)].map(
        ([, op, field], n) => ({
          id: b.id + "-" + n,
          block: b.id,
          repeat: op === "each",
          field,
          op,
          title:
            op === "each"
              ? "Line items repeat"
              : (op === "if" ? "If " : "Unless ") + field + " is set"
        })
      )
    );
  }
  const statusInfo = {
    ok: ["circle-check", "OK"],
    warn: ["alert-triangle", "Warnings"],
    danger: ["circle-x", "Failed"]
  };
  function badge(result) {
    const [ic, text] = statusInfo[result.state];
    return `<span class="row testBadge ${result.state}">${icon(ic, 15)}${text}</span>`;
  }
  const size = (kb) =>
    kb >= 1000 ? (kb / 1000).toFixed(2) + " MB" : kb + " KB";
  function measure(rows, count, failed) {
    // Illustrative synchronous Apex usage. The nine-row fixture models a large related query.
    const heavy = rows >= 9;
    const merge = heavy ? 8760 : 74 + rows * 11,
      render = failed ? 0 : 96 + count * 23 + rows * 8;
    const kb = failed ? 0 : heavy ? 2820 : count * 72 + rows * 9;
    const limits = [
      ["Heap", heavy ? 5.4 : 1.2, 6, "MB"],
      ["CPU time", merge, 10000, "ms"],
      ["Query rows", heavy ? 43150 : rows + 3, 50000, ""],
      ["Direct upload", kb / 1000, 3, "MB"]
    ];
    return { merge, render, kb, count: failed ? 0 : count, limits };
  }
  function evaluate(i, forces = new Map()) {
    const r = fixtures[i],
      hits = new Map(),
      reasons = new Set(),
      pages = [[]];
    const errors = validation().filter((x) => x.error);
    const failed = r.failed || errors.length > 0;
    let rows = 0;
    const add = (kind, html, issues) => {
      issues.forEach((msg) => reasons.add(msg));
      pages
        .at(-1)
        .push(
          `<div class="block ${kind} ${issues.size ? "flagged" : ""}"><div class="content">${html}</div>${[...issues].map((msg) => `<div class="testNote">${icon(failed ? "circle-x" : "alert-triangle")}${esc(msg)}</div>`).join("")}</div>`
        );
    };
    const source = parse();
    const failureBlock =
      source.find((x) => x.kind === "customer") ||
      source.find((x) => x.kind !== "break");
    if (failed && !failureBlock)
      add("text", "", new Set(["Merge failed · No content to merge."]));
    for (const b of source) {
      if (b.kind === "break") {
        pages.push([]);
        continue;
      }
      const issues = new Set();
      if (failed && b === failureBlock)
        issues.add(
          "Merge failed · " +
            (errors[0]?.msg || "The related account is unavailable.")
        );
      const branches = blocks.filter((x) => x.block === b.id);
      const repeats = branches.filter((x) => x.repeat),
        conditions = branches.filter((x) => !x.repeat);
      const html = clean(
        fill(b.html, r, r, {
          repeat(items) {
            const id = repeats.shift()?.id;
            const n = forces.get(id) ?? items.length;
            hits.set(id, n);
            rows += n;
            return forces.has(id)
              ? Array.from(
                  { length: n },
                  (_, j) => items[j % items.length] || many[j % many.length]
                )
              : items;
          },
          condition(pass) {
            const id = conditions.shift()?.id;
            const active = forces.get(id) ?? pass;
            hits.set(id, active);
            return active;
          },
          value(k, v) {
            if (k === r.hidden) issues.add("Field access hides " + k + ".");
            else if (v === "" && Object.hasOwn(fields, k))
              issues.add(k + " is empty.");
            if (k === "Product2.Name" && v.length > 42)
              issues.add("Product name overflows its cell.");
          }
        })
      );
      if (!html.trim() && !issues.size) continue;
      // The sample quote fits eight lines per sheet. Repeat the heading on continuations.
      const tpl = document.createElement("template");
      tpl.innerHTML = html;
      const lines = $$("tbody tr", tpl.content);
      if (lines.length > 8 && $$("tbody", tpl.content).length === 1) {
        const tbody = $("tbody", tpl.content);
        for (let j = 0; j < lines.length; j += 8) {
          if (j) pages.push([]);
          tbody.replaceChildren(...lines.slice(j, j + 8));
          add(b.kind, tpl.innerHTML, j ? new Set() : issues);
        }
      } else add(b.kind, html, issues);
    }
    const health = measure(rows, pages.length, failed);
    const near = health.limits
      .filter(([, value, max]) => value >= max * 0.8)
      .map(([name]) => name);
    if (near.length) reasons.add("Near limit · " + near.join(", ") + ".");
    const sheets = pages.map((parts, j) => {
      const content = parts.join("");
      const text = content.replace(/<[^>]+>/g, "").trim();
      const almostEmpty =
        text.length < 40 ||
        (j &&
          parts.length === 1 &&
          /<tbody>/.test(content) &&
          (content.match(/<td>/g) || []).length <= 4);
      let note = "";
      if (almostEmpty) {
        const msg = `Page ${j + 1} is ${text ? "nearly empty" : "blank"}.`;
        reasons.add(msg);
        note = `<div class="testNote">${icon("alert-triangle")}${msg}</div>`;
      }
      return sheet(content + note, j + 1, pages.length);
    });
    return {
      hits,
      sheets,
      health,
      reasons: [...reasons],
      state: failed ? "danger" : reasons.size ? "warn" : "ok"
    };
  }
  function testAll() {
    prepare();
    for (const i of ids) results.set(i, evaluate(i));
  }
  function summary() {
    const runs = ids.map((i) => results.get(i)).filter(Boolean);
    const counts = Object.keys(statusInfo).map(
      (k) => runs.filter((x) => x.state === k).length
    );
    const total = (prop) => runs.reduce((n, { health }) => n + health[prop], 0);
    return `<div class="testSummary"><strong>${counts[0]} OK · ${counts[1]} with warnings · ${counts[2]} failed</strong>
    <small>${(total("merge") + total("render")).toLocaleString("en-US")} ms total · ${total("count")} pages · ${size(total("kb"))}</small></div>`;
  }
  function publishReview() {
    // Published documents and this review always use real branches.
    testAll();
    return `<section class="testReview">${title("Test results", button("testReview", "checkup-list", "Review tests", "link"))}
      ${
        ids.length
          ? ids
              .map((i) => {
                const result = results.get(i);
                return `<div class="testReviewRow">${title(esc(fixtures[i].Name), badge(result))}<small>${esc(result.reasons.join(" "))}</small></div>`;
              })
              .join("")
          : "No test records selected."
      }
      ${ids.some((i) => results.get(i).state === "danger") ? '<p class="warn">Some tests failed. You can still publish this version.</p>' : ""}
      ${overrides.size ? "<small>Test overrides are excluded.</small>" : ""}</section>`;
  }

  const detail = (r) =>
    opportunity
      ? `${r["Account.Name"]} · ${money(r.Amount)} · ${r.StageName}`
      : `${r["Account.BillingCity"]} · ${r["Owner.Name"] || "Unassigned"}`;
  const lookup = () => $("#testSearch");
  const list = () => $("#testChoices");
  function hide() {
    list().hidden = true;
    lookup().setAttribute("aria-expanded", "false");
    lookup().removeAttribute("aria-activedescendant");
  }
  function suggest() {
    const q = lookup().value.trim().toLowerCase();
    const candidate =
      q.match(/\/lightning\/r\/(?:\w+\/)?([a-z0-9]{15,18})(?:\/|$)/)?.[1] || q;
    const choice = (i, reason = "") => {
      const r = fixtures[i];
      return `<div role="option" id="choice${i}" data-do="testAdd:${i}" aria-selected="false">
        <b>${esc(r.Name)}</b>${ids.includes(i) ? '<small class="ok"> · In set</small>' : ""}
        <small>${esc(detail(r))}</small>${reason ? `<span>${esc(reason)}</span>` : ""}</div>`;
    };
    let content = "";
    if (q) {
      content = fixtures
        .map((r, i) =>
          r.Name.toLowerCase().includes(q) ||
          [r.Id, r.Id.slice(0, 15)].some((id) => id.toLowerCase() === candidate)
            ? choice(i, r.Id)
            : ""
        )
        .join("");
    } else {
      const recent = [0, 1, 2, 8];
      const awkward = [];
      if (opportunity && blocks.some((b) => b.repeat))
        awkward.push([3, "No line items"], [4, "Most line items · 9"]);
      const empty = Object.keys(fields).filter(
        (k) => fixtures[5][k] === "" && s.html.includes(k)
      );
      if (empty.length)
        awkward.push([
          5,
          "Empty fields · " + empty.map((k) => fields[k].name).join(", ")
        ]);
      const longest = ["Product2.Name", "Description"].filter((k) =>
        s.html.includes(k)
      );
      if (longest.length)
        awkward.push([
          6,
          "Longest text · " + longest.map((k) => fields[k].name).join(", ")
        ]);
      if (s.html.includes("Owner.Name"))
        awkward.push([7, "Restricted owner field"]);
      content = `<b>Recently viewed</b>${recent.map((i) => choice(i)).join("")}${awkward.length ? "<b>Awkward records</b>" : ""}${awkward.map(([i, why]) => choice(i, why)).join("")}`;
    }
    list().innerHTML =
      content || `<p>No matching ${esc(s.root)}. Try a name or record Id.</p>`;
    list().hidden = false;
    lookup().setAttribute("aria-expanded", "true");
    lookup().removeAttribute("aria-activedescendant");
    list().scrollTop = 0;
  }
  function search() {
    lookup().focus();
    lookup().select();
    suggest();
  }
  function searchKeys(e) {
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape" && !list().hidden) {
      e.preventDefault();
      e.stopPropagation();
      return hide();
    }
    if (!["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) return;
    e.preventDefault();
    if (list().hidden) suggest();
    const choices = $$("[role=option]", list());
    if (!choices.length) return;
    const selected = choices.findIndex((el) => el.ariaSelected === "true");
    if (e.key === "Enter") return choices[Math.max(0, selected)].click();
    const index =
      e.key === "ArrowUp"
        ? selected <= 0
          ? choices.length - 1
          : selected - 1
        : (selected + 1) % choices.length;
    choices.forEach((el, i) => (el.ariaSelected = String(i === index)));
    lookup().setAttribute("aria-activedescendant", choices[index].id);
    choices[index].scrollIntoView({ block: "nearest" });
  }
  function resultRow(i) {
    const r = fixtures[i],
      result = results.get(i);
    return `<div class="testResult ${i === current ? "chosen" : ""}">
      <button type="button" data-do="testShow:${i}" aria-pressed="${i === current}">
      <span class="testThumb" aria-hidden="true" inert>${result.sheets[0]}</span>
      <span><strong>${esc(r.Name)}</strong>${badge(result)}
      <small>${esc(result.reasons.join(" ") || `${result.health.count} pages · ${size(result.health.kb)}`)}</small></span></button>
      ${ib("testRun:" + i, "refresh", "Re-run " + r.Name)}</div>`;
  }
  function recordsPanel() {
    left.innerHTML = `<div class="sideHead"><strong>Test records</strong>${button("testAll", "player-play", "Run tests", "primary", "Run tests", ids.length ? "" : "disabled")}</div>
      <div class="search">${icon("search")}<input type="search" autocomplete="off" role="combobox" id="testSearch" aria-label="Search ${esc(s.root)} by name, Id or Lightning URL" aria-controls="testChoices" aria-expanded="false" aria-autocomplete="list" placeholder="${esc(s.root)} name, Id or URL"><kbd>/</kbd></div>
      <div id="testChoices" role="listbox" aria-label="${esc(s.root)} records" hidden></div>
      <div class="scroll">
      <div class="testSet">${ids.map((i) => `<span class="testChip">${i === shared ? icon("users", 15) : ""}${esc(fixtures[i].Name)}${i === shared ? " · Shared" : ""}${ib("testRemove:" + i, "x", "Remove " + fixtures[i].Name)}</span>`).join("") || "<small>Choose a record to start testing.</small>"}</div>
      <label class="testRemember"><input type="checkbox" id="rememberTests" ${remember ? "checked" : ""}>Remember in this browser</label>
      ${ids.length ? summary() + ids.map(resultRow).join("") : ""}</div>`;
    $("#rememberTests").onchange = (e) => {
      remember = e.target.checked;
      saveSet();
      e.target.checked = remember;
    };
    lookup().oninput = suggest;
    lookup().onclick = suggest;
    lookup().onkeydown = searchKeys;
    lookup().onblur = hide;
    list().onmousedown = (e) => e.preventDefault();
    $$(".testThumb .sheet", left).forEach(
      (el) =>
        (el.style.zoom = 42 / parseFloat(el.style.getPropertyValue("--w")))
    );
  }
  function buckets(block) {
    const groups = [[], []];
    for (const i of ids) {
      const result = results.get(i);
      if (result.state === "danger" || !result.hits.has(block.id)) continue;
      groups[Number(!!result.hits.get(block.id))].push(i);
    }
    return groups;
  }
  function coverage(block) {
    const { id, repeat } = block,
      forced = overrides.get(id),
      groups = buckets(block);
    const group = (index, label) => {
      const members = groups[index];
      return `<details><summary>${label} · ${members.length}</summary>${members.map((i) => button("testShow:" + i, "", esc(fixtures[i].Name) + (repeat ? ` (${results.get(i).hits.get(id)} rows)` : ""), "link", fixtures[i].Name)).join("") || "No records"}</details>`;
    };
    const missing = groups.findIndex((g) => !g.length);
    const empty = block.op === "unless" ? missing === 1 : missing === 0;
    const gap = repeat
      ? empty
        ? "The empty list hasn’t been tested"
        : "No test record has line items"
      : "No test record " +
        (empty ? "has an empty " : "has a value for ") +
        block.field;
    const options = repeat
      ? [
          ["", "Use record rows"],
          ["0", "Treat as empty"],
          ["n", "Force row count"]
        ]
      : [
          ["", "Use record value"],
          ["true", "Force true"],
          ["false", "Force false"]
        ];
    return `<section class="testBranch">
      <strong class="row ${repeat ? "loop" : "conditional"}">${icon(repeat ? "repeat" : "git-branch")}${esc(block.title)}</strong>
      <div class="testGroups">${group(1, repeat ? "1+ rows" : "True")}${group(0, repeat ? "0 rows" : "False")}</div>
      ${missing < 0 ? "" : `<div class="testGap">${icon("alert-triangle", 15)} ${esc(gap)}. ${button("testFind:" + id, "search", "Find a record", "link", "Find a record for " + block.title)}</div>`}
      <div class="row"><select aria-label="Override ${esc(block.title)}" data-force="${id}">${options.map(([v, name]) => `<option value="${v}" ${(repeat && forced > 0 ? "n" : String(forced ?? "")) === v ? "selected" : ""}>${name}</option>`).join("")}</select>
      ${repeat && forced > 0 ? `<input aria-label="Forced row count" data-rows="${id}" type="number" min="1" max="100" value="${forced}">` : ""}</div></section>`;
  }
  const number = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  function health(result) {
    const { merge, render, count, kb, limits } = result.health;
    return `<section class="testHealth">${title("Health and limits", "<small>Simulated</small>")}
      <div class="row between"><span>Merge <b>${number(merge)} ms</b></span><span>Render <b>${render ? render + " ms" : "—"}</b></span></div>
      <div class="row between"><span>Pages <b>${count || "—"}</b></span><span>Size <b>${kb ? size(kb) : "—"}</b></span></div>
      ${limits
        .map(
          ([
            name,
            value,
            max,
            unit
          ]) => `<div class="testLimit ${value / max >= 0.8 ? "warn" : ""}">
        <div class="row between"><span>${value / max >= 0.8 ? icon("alert-triangle", 14) : ""} ${name}</span><b>${number(value)} / ${number(max)} ${unit}</b></div>
        <div><i style="width:${Math.min(100, (100 * value) / max)}%"></i></div></div>`
        )
        .join("")}</section>`;
  }
  function inspectorPanel(result) {
    const count = blocks.flatMap(buckets).filter((g) => g.length).length;
    right.innerHTML = `<div class="sideHead"><strong>Branch coverage</strong><small>${count} of ${blocks.length * 2} paths</small></div>
    <div class="scroll">${!ids.length ? "<section>Add a test record to check coverage.</section>" : blocks.map(coverage).join("") || "<section>No repeat or condition blocks in this draft.</section>"}${result ? health(result) : ""}</div>`;
    $$("[data-force],[data-rows]", right).forEach(
      (el) =>
        (el.onchange = () => {
          const id = el.dataset.force || el.dataset.rows,
            v = el.value;
          if (el.dataset.rows)
            overrides.set(id, Math.min(100, Math.max(1, Math.round(+v))));
          else if (!v) overrides.delete(id);
          else overrides.set(id, { 0: 0, n: 3, true: true, false: false }[v]);
          refresh(`[data-${el.dataset.rows ? "rows" : "force"}="${id}"]`);
          toast(
            overrides.size
              ? "Preview updated. Overrides apply only in Test."
              : "Preview uses record values."
          );
        })
    );
  }

  function toolbar() {
    const result = results.get(current);
    $("#toolbar").innerHTML = result
      ? `<strong class="testName">${esc(fixtures[current].Name)}</strong>
    <span class="grow"></span>${button("testDownload:pdf", "file-type-pdf", "PDF", "link", "Download test PDF")}
    ${button("testDownload:docx", "file-type-docx", "Word", "link", "Download test Word file")}
    ${button("testEmail", "mail", "Email me", "outline", "Email me a test attachment")}${sep}
    ${button("zoom", "", Math.round(zoom * 100) + "%" + more, "zoom", "Zoom")}`
      : "Test preview";
  }
  function draw() {
    const result =
      overrides.size && ids.length
        ? evaluate(current, overrides)
        : results.get(current);
    toolbar();
    inspectorPanel(result);
    desk.className = "";
    $("#custom").textContent = safeCSS();
    activePage = 1;
    const forced = blocks
      .filter((b) => overrides.has(b.id))
      .map(
        (b) => b.title + " → " + overrides.get(b.id) + (b.repeat ? " rows" : "")
      );
    desk.innerHTML = result
      ? (forced.length
          ? `<div class="testOverride">${icon("adjustments-horizontal")}<strong>Test only · ${esc(forced.join(" · "))}</strong>${button("testClear", "", "Reset", "outline")}</div>`
          : "") +
        result.sheets
          .map(
            (
              html,
              j
            ) => `<div class="page" data-p="${j + 1}"><div class="paperMeta">${button("page:" + (j + 1), "file-text", "Page " + (j + 1))}
    <span class="row">${result.state === "danger" ? "Failed merge · Diagnostic copy" : "DRAFT / TEST"}${sep}${esc(fixtures[current]["Account.Name"])}</span></div>${html}</div>`
          )
          .join("")
      : `<div class="testEmpty">${icon("checkup-list", 36)}<h2>Test this draft</h2>Search for a ${esc(s.root)} record to preview it here.
    ${button("testSearch", "search", "Find a record", "outline")}</div>`;
    $$(".page", desk).forEach((page, i) => {
      $$(".od-page", page).forEach((el) => (el.textContent = i + 1));
      $$(".od-pages", page).forEach(
        (el) => (el.textContent = result.sheets.length)
      );
    });
    fit();
    desk.scrollTop = 0;
    status();
  }
  function refresh(selector) {
    const l = $(".scroll", left)?.scrollTop || 0,
      r = $(".scroll", right)?.scrollTop || 0;
    recordsPanel();
    draw();
    $(".scroll", left).scrollTop = l;
    $(".scroll", right).scrollTop = r;
    if (selector) $(selector)?.focus();
  }
  function renderTests() {
    left.hidden = right.hidden = false;
    $("#work").classList.remove("preview");
    prepare();
    for (const i of ids) if (!results.has(i)) results.set(i, evaluate(i));
    refresh();
  }
  function addRecord(i) {
    if (!ids.includes(i)) {
      ids.push(i);
      if (i === shared) ids.unshift(ids.pop());
      saveSet();
    }
    current = i;
    results.set(i, evaluate(i));
    refresh("#testSearch");
    toast(fixtures[i].Name + " · " + statusInfo[results.get(i).state][1]);
  }
  function act(action, v) {
    const i = Number(v);
    switch (action) {
      case "testReview":
        close(false);
        run("mode:Test");
        hide();
        break;
      case "testSearch":
        search();
        break;
      case "testAdd":
        addRecord(i);
        break;
      case "testRemove":
        ids = ids.filter((id) => id !== i);
        if (current === i) current = ids[0];
        results.delete(i);
        if (!ids.length) overrides.clear();
        saveSet();
        refresh("#testSearch");
        toast(fixtures[i].Name + " removed from the test set.");
        break;
      case "testAll":
        testAll();
        refresh("[data-do=testAll]");
        toast("Tests complete. " + $(".testSummary strong").textContent);
        break;
      case "testRun":
        results.set(i, evaluate(i));
        toast(fixtures[i].Name + " · " + statusInfo[results.get(i).state][1]);
      // A single run also selects its result.
      case "testShow":
        current = i;
        refresh(`[data-do="${action}:${v}"]`);
        $(".flagged,.testNote", desk)?.scrollIntoView({ block: "nearest" });
        break;
      case "testFind": {
        const b = blocks.find((x) => x.id === v);
        const missing = buckets(b).findIndex((g) => !g.length);
        const found = fixtures.findIndex((r, j) => {
          if (r.failed || ids.includes(j)) return false;
          const result = evaluate(j);
          return (
            result.state !== "danger" &&
            result.hits.has(v) &&
            Number(!!result.hits.get(v)) === missing
          );
        });
        if (found >= 0) addRecord(found);
        else toast("No matching record found. Try a test override.");
        break;
      }
      case "testClear":
        overrides.clear();
        refresh("[data-do='mode:Test']");
        toast("Test overrides cleared.");
        break;
      case "testDownload":
        testFile(v, fixtures[current].Name);
        break;
      case "testEmail":
        modal(
          "Email me a test",
          `<p>To <strong>Mara Chen · mara@example.org</strong></p>
          <p>${esc(s.name)} · ${esc(fixtures[current].Name)}</p>` +
            label(
              "DRAFT / TEST attachment",
              select(
                "Attachment",
                [
                  ["pdf", "PDF"],
                  ["docx", "Word"]
                ],
                s.format === "Word" ? "docx" : "pdf"
              )
            ) +
            "<p>This simulation sends no email and saves nothing to the record or Files.</p>",
          button("testSend", "mail", "Send test to myself", "primary")
        );
        break;
      case "testSend": {
        const format = value("Attachment");
        const file = testFile(format, fixtures[current].Name, false);
        close();
        toast("Simulated email to mara@example.org with " + file.name);
        break;
      }
    }
  }
  return {
    act,
    search,
    toolbar,
    render: renderTests,
    publishReview,
    pageStatus: () =>
      ids.length
        ? button(
            "page:" + activePage,
            "",
            `Page ${activePage} of ${$$(".page", desk).length}`
          )
        : ""
  };
})();
