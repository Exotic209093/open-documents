// Lay out the two halves independently. Inward branches sit below their
// parent so a Product lookup on a line never crosses the root column.
function graphLayout() {
  const boxes = [],
    edges = [];
  const visible = new Set(visibleNodes());
  const growsRight = (n) =>
    n.kind === "recursive" ? n.direction === "Down" : dm.many(n);
  function place(n, x, y) {
    const box = { n, x, y };
    boxes.push(box);
    return box;
  }
  function connect(a, b) {
    edges.push([a, b]);
  }
  function branch(n, x, top) {
    let next = top;
    const kids = children(n).filter((c) => visible.has(c));
    const placed = [];
    for (const child of kids) {
      const inward = x > 0 !== growsRight(child);
      if (inward) continue;
      const tree = branch(child, x + Math.sign(x), next);
      placed.push(tree.box);
      next = tree.bottom;
    }
    const height = Math.max(1, next - top);
    const box = place(n, x, top + (height - 1) / 2);
    for (const child of placed) connect(box, child);
    next = top + height;
    for (const child of kids) {
      if (x > 0 === growsRight(child)) continue;
      const tree = branch(child, x, next);
      connect(box, tree.box);
      next = tree.bottom;
    }
    return { box, bottom: next };
  }
  const middle = [],
    left = [],
    right = [];
  for (const child of children(nodes[0]).filter((c) => visible.has(c))) {
    if (["query", "rollup", "computed"].includes(child.kind))
      middle.push(child);
    else (growsRight(child) ? right : left).push(child);
  }
  const root = place(nodes[0], 0, 0);
  for (const [items, x] of [
    [left, -1],
    [right, 1]
  ]) {
    let top = 0;
    for (const child of items) {
      const tree = branch(child, x, top);
      connect(root, tree.box);
      top = tree.bottom;
    }
  }
  const span = Math.max(0, ...boxes.map((b) => b.y));
  root.y = span / 2;
  for (const box of boxes) box.y -= span / 2;
  // Keep the root in view and group derived data below it.
  let y = 1.15;
  for (const child of middle) {
    const box = place(child, 0, y++);
    connect(root, box);
    const descend = (p) => {
      for (const c of children(p.n).filter((x) => visible.has(x))) {
        const item = place(c, 0, y++);
        connect(p, item);
        descend(item);
      }
    };
    descend(box);
  }
  return { boxes, edges };
}
function hops(n) {
  let count = 0;
  while (children(n).length === 1 && children(n)[0].kind === "lookup") {
    count++;
    n = children(n)[0];
  }
  return count;
}
function graphCard(n) {
  const count = children(n).length,
    deep = !branchOpen(n) && hops(n);
  const attrs = treeAttrs(n, "surface");
  const title = displayName(n);
  const add = (side) =>
    `<span class="port ${side}" data-do="${side}:${n.id}" title="Add ${side} on ${esc(title)}">${icon("plus", 15)}</span>`;
  const tags = [
    n.filters.length &&
      `<span class="ok">${icon("filter", 13)} ${esc(n.filters[0][2].split(".").at(-1))}</span>`,
    n.sort.length &&
      `<span>${icon("sort-ascending", 14)} ${n.sort[0][1]}</span>`,
    n.limit && `<span>≤ ${n.limit}</span>`,
    warning(n) &&
      `<span class="warn">${icon("alert-triangle", 13)} No limit</span>`,
    n.kind === "recursive" && "↻ " + n.direction + " to " + n.depth,
    n.kind === "poly" && "typeOf · " + n.types.join(", "),
    n.kind === "junction" && "link",
    n.kind === "rollup" && n.fn + " · " + n.field,
    n.kind === "computed" && esc(n.expression)
  ]
    .filter(Boolean)
    .join("");
  return `<div ${attrs} class="dmCard ${n.kind} ${tone(n)}" data-step="${query(n)}" title="${esc(dm.tagPath(nodes, n) || model.object)}">
${!["computed", "rollup"].includes(n.kind) ? add("lookup") + add("list") : ""}
<div class="row"><span class="dmGlyph">${n.id ? icon(glyph(n), 17) : modelTile(model.object)}</span><strong>${esc(title)}</strong><span class="q" title="Highlight query ${query(n)}">${query(n)}</span></div>
<small>${kindLabel[n.kind]} · ${esc(n.kind === "poly" ? n.types.join(" / ") : n.object)}</small>
<div class="row marks">${tags}</div>
<div class="row between"><small>${ran ? rowCount(n) + (rowCount(n) === 1 ? " row" : " rows") : n.id === 0 ? "1 record" : dm.many(n) ? "~" + n.rows + " per parent" : "~1 row"}</small>${count ? `<span class="expand" data-do="toggle:${n.id}">${branchOpen(n) ? "Collapse" : deep > 2 ? "+" + deep + " hops" : count + " more"} ${icon(branchOpen(n) ? "chevron-up" : "chevron-down", 14)}</span>` : ""}</div></div>`;
}
function drawGraph() {
  const surface = $("#surface");
  surface.className =
    view === "Outline" ? "scroll fullOutline" : "scroll graph";
  surface.setAttribute("aria-activedescendant", "surface" + selectedNode.id);
  if (view === "Outline") {
    surface.innerHTML = outline("surface");
    return;
  }
  const { boxes, edges } = graphLayout();
  const gapX = 264,
    gapY = 149,
    w = 204,
    h = 124;
  const xMin = Math.min(-1, ...boxes.map((b) => b.x)),
    yMin = Math.min(-1, ...boxes.map((b) => b.y));
  const width = (Math.max(1, ...boxes.map((b) => b.x)) - xMin) * gapX + w + 58,
    height = (Math.max(1, ...boxes.map((b) => b.y)) - yMin) * gapY + h + 68;
  const x = (b) => (b.x - xMin) * gapX + w / 2 + 29,
    y = (b) => (b.y - yMin) * gapY + h / 2 + 34;
  const routes = edges
    .map(([a, b]) => {
      const side = Math.sign(b.x - a.x),
        start = x(a) + (side * w) / 2,
        end = x(b) - (side * w) / 2;
      const mid = (start + end) / 2;
      let d = `M${start} ${y(a)} C${mid} ${y(a)},${mid} ${y(b)},${end} ${y(b)}`;
      if (!side) {
        const offset = a.x === 0 ? -w / 2 - 20 : Math.sign(a.x) * (w / 2 + 20);
        d =
          y(b) - y(a) <= gapY * 1.2
            ? `M${x(a)} ${y(a) + h / 2} V${y(b) - h / 2}`
            : `M${x(a)} ${y(a)} H${x(a) + offset} V${y(b)} H${x(b)}`;
      }
      return `<path class="${tone(b.n)} ${b.n.kind}" d="${d}"/>`;
    })
    .join("");
  const cards = visibleNodes()
    .map((n) => boxes.find((b) => b.n === n))
    .map(
      (b) =>
        `<div role="none" class="slot" style="left:${x(b) - w / 2}px;top:${y(b) - h / 2}px">${graphCard(b.n)}</div>`
    )
    .join("");
  const map = boxes
    .map(
      (b) =>
        `<rect x="${x(b) - w / 2}" y="${y(b) - h / 2}" width="${w}" height="${h}" rx="15" class="${b.n === selectedNode ? "chosen" : ""}"/>`
    )
    .join("");
  surface.innerHTML = `<div role="none" class="plane" style="width:${width}px;height:${height}px;zoom:${zoomLevel}"><svg aria-hidden="true" class="routes" width="${width}" height="${height}">${routes}</svg>${cards}</div>`;
  $(".miniMap")?.remove();
  if (innerWidth >= 1440)
    surface.insertAdjacentHTML(
      "afterend",
      `<svg aria-hidden="true" class="miniMap" viewBox="0 0 ${width} ${height}">${map}</svg>`
    );
}
function graphEvents() {
  const surface = $("#surface");
  let pan;
  surface.onpointerdown = (e) => {
    if (view !== "Graph" || e.target.closest(".dmCard") || e.button) return;
    surface.setPointerCapture(e.pointerId);
    pan = [e.clientX + surface.scrollLeft, e.clientY + surface.scrollTop];
  };
  surface.onpointermove = (e) => {
    if (pan && surface.hasPointerCapture(e.pointerId))
      surface.scrollTo(pan[0] - e.clientX, pan[1] - e.clientY);
  };
  surface.onlostpointercapture = () => (pan = null);
  surface.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        changeZoom(e.deltaY < 0 ? 0.1 : -0.1);
      }
    },
    { passive: false }
  );
  surface.onmouseover = (e) => {
    const badge = e.target.closest(".q");
    if (badge)
      for (const el of $$(".dmCard"))
        el.classList.toggle("lit", el.dataset.step === badge.textContent);
  };
  surface.onmouseout = (e) => {
    if (e.target.closest(".q"))
      for (const el of $$(".lit")) el.classList.remove("lit");
  };
}
function changeZoom(amount) {
  const plane = $(".plane"),
    surface = $("#surface");
  zoomLevel =
    amount === "fit"
      ? Math.min(
          surface.clientWidth / plane.offsetWidth,
          surface.clientHeight / plane.offsetHeight,
          1
        )
      : amount === "reset"
        ? 1
        : Math.min(1.6, Math.max(0.35, zoomLevel + amount));
  drawBuilder();
  reveal();
}
