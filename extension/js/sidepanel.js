import {
  parseSalesforceUrl,
  safeFileName,
  uploadContentVersion,
  buildSnippets
} from "./lib/salesforce.js";
import {
  getSid,
  resolveRecordName,
  readBrandCandidates,
  injectRegionSelector
} from "./lib/session.js";
import { pickAccent, readableTextOn, NEUTRAL_ACCENT } from "./lib/colour.js";
import {
  PRESETS,
  formatBytes,
  displayToImage,
  clampRect,
  linkedSize,
  pageRectToImageRect
} from "./lib/geometry.js";
import {
  canvasFromSource,
  canvasToPngBytes,
  cropCanvas,
  finishCanvas,
  resizeCanvas
} from "./lib/imageops.js";
import {
  renderPlaceholder,
  renderQr,
  renderTextBanner,
  renderTypedSignature,
  SignaturePad
} from "./lib/make.js";
import {
  SIZE_PRESETS,
  generateImage,
  isHttpUrl,
  originPattern,
  validateProvider
} from "./lib/providers.js";
import {
  addHistory,
  clearHistory,
  getHistory,
  getProvider
} from "./lib/storage.js";

const $ = (id) => document.getElementById(id);
const UNDO_LIMIT = 10;

const state = {
  tab: null,
  ctx: null, // Salesforce context of the active tab, or null
  lastSf: null, // last Salesforce context seen, used when the active tab is another site
  recordNames: new Map(),
  accent: NEUTRAL_ACCENT,
  accentTouched: { banner: false, border: false },
  base: null,
  undo: [],
  crop: null,
  drag: null,
  pendingRegion: null,
  pad: null,
  lastSaved: null
};

if (new URLSearchParams(location.search).get("mode") === "popup")
  document.body.classList.add("popup");

/* ---------- helpers ---------- */

function setStatus(el, message, isError = false) {
  el.textContent = message || "";
  el.classList.toggle("error", Boolean(isError));
}

function errMessage(err) {
  return err && err.message ? err.message : String(err);
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
}

function effectiveCtx() {
  return state.ctx || state.lastSf;
}

function fillPresetSelect(select, withPlaceholder) {
  if (withPlaceholder) select.replaceChildren(select.firstElementChild);
  for (const p of SIZE_PRESETS) {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = p.label;
    select.appendChild(o);
  }
}

/* ---------- accent ---------- */

function applyAccent(hex) {
  state.accent = hex;
  document.documentElement.style.setProperty("--accent", hex);
  document.documentElement.style.setProperty(
    "--accent-ink",
    readableTextOn(hex)
  );
  if (!state.accentTouched.banner) $("banner-bg").value = hex;
  if (!state.accentTouched.border) $("fin-colour").value = hex;
}

/* ---------- context ---------- */

async function activeTab() {
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true
  });
  if (!tab || !(tab.url || "").startsWith(location.origin)) return tab || null;
  // This page is itself open in a tab (for example for testing). Use the page the user was on before.
  const others = (
    await chrome.tabs.query({ windowId: tab.windowId, active: false })
  ).filter((t) => !(t.url || "").startsWith(location.origin));
  others.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return others[0] || tab;
}

async function refreshContext() {
  const tab = await activeTab();
  const prevHost = state.ctx && state.ctx.myDomainHost;
  state.tab = tab;
  state.ctx = tab && tab.url ? parseSalesforceUrl(tab.url) : null;
  if (state.ctx) {
    state.lastSf = state.ctx;
    if (
      state.ctx.myDomainHost !== prevHost ||
      state.accent === NEUTRAL_ACCENT
    ) {
      readBrandCandidates(tab.id).then((c) => applyAccent(pickAccent(c)));
    }
  }
  renderContext();
  const ctx = state.ctx;
  if (ctx && ctx.recordId && !state.recordNames.has(ctx.recordId)) {
    state.recordNames.set(ctx.recordId, null);
    const name = await resolveRecordName(ctx).catch(() => null);
    state.recordNames.set(ctx.recordId, name);
    renderContext();
  }
}

function renderContext() {
  const ctx = effectiveCtx();
  const orgLine = $("org-line");
  const target = $("save-target");
  const forceRow = $("force-files-row");
  if (!ctx) {
    orgLine.textContent =
      "Open a Salesforce tab to save images to your org. You can still capture and download.";
    target.textContent = "Not connected";
    forceRow.hidden = true;
    return;
  }
  orgLine.textContent = `Org: ${ctx.myDomainHost}${state.ctx ? "" : " (last Salesforce tab)"}`;
  forceRow.hidden = !ctx.recordId;
  if (ctx.recordId && !$("force-files").checked) {
    const name = state.recordNames.get(ctx.recordId);
    const kind = ctx.objectApiName ? `${ctx.objectApiName} ` : "";
    target.textContent = name
      ? `${name}${ctx.objectApiName ? ` (${ctx.objectApiName})` : ""}`
      : `${kind}${ctx.recordId}`;
  } else {
    target.textContent = "My Files";
  }
}

/* ---------- tabs ---------- */

function initTabs() {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const select = (tab, focus) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
    if (focus) tab.focus();
    if (tab.id === "tab-history") renderHistory();
    if (tab.id === "tab-generate") renderGenerateState();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t, false));
    t.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      else if (e.key === "ArrowLeft")
        next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === "Home") next = tabs[0];
      else if (e.key === "End") next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        select(next, true);
      }
    });
  });
}

/* ---------- editor ---------- */

function showEditor() {
  $("editor").hidden = false;
}

function setImage(canvas, title) {
  state.base = canvas;
  state.undo = [];
  state.crop = null;
  state.lastSaved = null;
  // A new image starts without the previous image's border and corners.
  $("fin-border").value = 0;
  $("fin-radius").value = 0;
  $("result").hidden = true;
  setStatus($("save-status"), "");
  $("file-title").value = title;
  showEditor();
  syncEditor();
  $("editor").scrollIntoView({ block: "start" });
  $("editor-h").tabIndex = -1;
  $("editor-h").focus({ preventScroll: true });
}

function pushUndo() {
  state.undo.push(state.base);
  if (state.undo.length > UNDO_LIMIT) state.undo.shift();
}

function finishSettings() {
  return {
    borderWidth: Number($("fin-border").value) || 0,
    borderColour: $("fin-colour").value,
    radius: Number($("fin-radius").value) || 0
  };
}

function finishedCanvas() {
  return finishCanvas(state.base, finishSettings());
}

function syncEditor() {
  const base = state.base;
  if (!base) return;
  $("size-w").value = base.width;
  $("size-h").value = base.height;
  $("undo").disabled = state.undo.length === 0;
  $("image-info").textContent = `${base.width} × ${base.height} px`;
  renderPreview();
  renderCrop();
}

function renderPreview() {
  if (!state.base) return;
  const out = finishedCanvas();
  const p = $("preview");
  p.width = out.width;
  p.height = out.height;
  p.getContext("2d").drawImage(out, 0, 0);
  renderCropBox();
}

function renderCrop() {
  const c = state.crop;
  $("crop-x").value = c ? c.x : "";
  $("crop-y").value = c ? c.y : "";
  $("crop-w").value = c ? c.width : "";
  $("crop-h").value = c ? c.height : "";
  renderCropBox();
}

function renderCropBox() {
  const box = $("crop-box");
  const c = state.crop;
  const p = $("preview");
  if (!c || !state.base) {
    box.hidden = true;
    return;
  }
  const r = p.getBoundingClientRect();
  const sx = r.width / state.base.width;
  const sy = r.height / state.base.height;
  box.hidden = false;
  Object.assign(box.style, {
    left: `${c.x * sx}px`,
    top: `${c.y * sy}px`,
    width: `${c.width * sx}px`,
    height: `${c.height * sy}px`
  });
}

function initEditor() {
  fillPresetSelect($("size-preset"), true);

  // Drag to crop
  const stage = $("stage");
  const toImage = (e) => {
    const r = $("preview").getBoundingClientRect();
    return displayToImage(
      { x: e.clientX - r.left, y: e.clientY - r.top },
      r.width,
      r.height,
      state.base.width,
      state.base.height
    );
  };
  stage.addEventListener("pointerdown", (e) => {
    if (!state.base || e.button > 0) return;
    stage.setPointerCapture(e.pointerId);
    state.drag = toImage(e);
    e.preventDefault();
  });
  stage.addEventListener("pointermove", (e) => {
    if (!state.drag) return;
    const p = toImage(e);
    state.crop = clampRect(
      {
        x: Math.min(state.drag.x, p.x),
        y: Math.min(state.drag.y, p.y),
        width: Math.abs(p.x - state.drag.x),
        height: Math.abs(p.y - state.drag.y)
      },
      state.base.width,
      state.base.height
    );
    renderCrop();
  });
  const endDrag = () => {
    if (
      state.drag &&
      state.crop &&
      state.crop.width < 3 &&
      state.crop.height < 3
    )
      state.crop = null;
    state.drag = null;
    renderCrop();
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);
  window.addEventListener("resize", renderCropBox);

  for (const id of ["crop-x", "crop-y", "crop-w", "crop-h"]) {
    $(id).addEventListener("input", () => {
      if (!state.base) return;
      state.crop = clampRect(
        {
          x: Number($("crop-x").value) || 0,
          y: Number($("crop-y").value) || 0,
          width: Number($("crop-w").value) || 1,
          height: Number($("crop-h").value) || 1
        },
        state.base.width,
        state.base.height
      );
      renderCropBox();
    });
  }
  $("crop-apply").addEventListener("click", () => {
    if (!state.base || !state.crop) return;
    pushUndo();
    state.base = cropCanvas(state.base, state.crop);
    state.crop = null;
    syncEditor();
    renderCrop();
  });
  $("crop-reset").addEventListener("click", () => {
    state.crop = null;
    renderCrop();
  });

  // Resize
  const lock = () => $("size-lock").checked;
  $("size-w").addEventListener("input", () => {
    if (!state.base || !lock()) return;
    const s = linkedSize(
      state.base.width,
      state.base.height,
      "width",
      Number($("size-w").value) || 1
    );
    $("size-h").value = s.height;
  });
  $("size-h").addEventListener("input", () => {
    if (!state.base || !lock()) return;
    const s = linkedSize(
      state.base.width,
      state.base.height,
      "height",
      Number($("size-h").value) || 1
    );
    $("size-w").value = s.width;
  });
  $("size-preset").addEventListener("change", () => {
    const p = PRESETS[$("size-preset").value];
    if (!p) return;
    $("size-lock").checked = false;
    $("size-w").value = p.width;
    $("size-h").value = p.height;
    $("size-mode").value = "cover";
  });
  $("size-apply").addEventListener("click", () => {
    if (!state.base) return;
    pushUndo();
    state.base = resizeCanvas(
      state.base,
      Number($("size-w").value) || 1,
      Number($("size-h").value) || 1,
      $("size-mode").value
    );
    state.crop = null;
    syncEditor();
    renderCrop();
  });

  // Finish
  for (const id of ["fin-border", "fin-radius", "fin-colour"]) {
    $(id).addEventListener("input", () => {
      if (id === "fin-colour") state.accentTouched.border = true;
      renderPreview();
    });
  }

  $("undo").addEventListener("click", () => {
    const prev = state.undo.pop();
    if (!prev) return;
    state.base = prev;
    state.crop = null;
    syncEditor();
    renderCrop();
  });
  $("discard").addEventListener("click", () => {
    state.base = null;
    state.undo = [];
    state.crop = null;
    $("editor").hidden = true;
  });

  $("download").addEventListener("click", async () => {
    if (!state.base) return;
    const bytes = await canvasToPngBytes(finishedCanvas());
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = safeFileName($("file-title").value);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });

  $("save").addEventListener("click", saveToSalesforce);

  for (const btn of document.querySelectorAll("[data-copy]")) {
    btn.addEventListener("click", () => copyField(btn, $(btn.dataset.copy)));
  }
}

async function copyField(button, input) {
  try {
    await navigator.clipboard.writeText(input.value);
    const old = button.textContent;
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = old), 1500);
  } catch {
    input.focus();
    input.select();
    setStatus($("save-status"), "Press Ctrl+C to copy the selected text.");
  }
}

/* ---------- save ---------- */

async function saveToSalesforce() {
  const status = $("save-status");
  const btn = $("save");
  if (!state.base) return;
  const ctx = effectiveCtx();
  if (!ctx) {
    setStatus(
      status,
      "Open a Salesforce tab first, then try again. You can download the PNG meanwhile.",
      true
    );
    return;
  }
  btn.disabled = true;
  setStatus(status, "Saving…");
  try {
    const sid = await getSid(ctx.myDomainHost);
    if (!sid)
      throw new Error(
        `No Salesforce session found for ${ctx.myDomainHost}. Log in to the org in a tab, then try again.`
      );
    const out = finishedCanvas();
    const bytes = await canvasToPngBytes(out);
    const fileName = safeFileName($("file-title").value);
    const title = fileName.replace(/\.png$/i, "");
    const recordId =
      ctx.recordId && !$("force-files").checked ? ctx.recordId : null;
    const { id } = await uploadContentVersion({
      myDomainHost: ctx.myDomainHost,
      sid,
      title,
      fileName,
      bytes,
      recordId
    });
    const recordName = recordId
      ? state.recordNames.get(recordId) || null
      : null;
    await addHistory({
      id,
      title,
      fileName,
      host: ctx.myDomainHost,
      recordId,
      recordName,
      width: out.width,
      height: out.height,
      bytes: bytes.length
    });
    const snippets = buildSnippets(id, title);
    $("snip-img").value = snippets.img;
    $("snip-tag").value = snippets.tag;
    const open = $("open-file");
    open.href = `https://${ctx.host}/lightning/r/ContentVersion/${id}/view`;
    $("result").hidden = false;
    state.lastSaved = id;
    setStatus(
      status,
      `Saved ${fileName} (${formatBytes(bytes.length)}) ${recordId ? "to the record" : "to My Files"}.`
    );
    $("result").scrollIntoView({ block: "nearest" });
    renderHistory();
  } catch (err) {
    setStatus(status, errMessage(err), true);
  } finally {
    btn.disabled = false;
  }
}

/* ---------- capture ---------- */

async function captureTab() {
  const tab = state.tab || (await activeTab());
  if (!tab) throw new Error("No active tab to capture.");
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (err) {
    // Chrome allows a capture only for the tab the user opened the extension on (activeTab),
    // or when the optional "all sites" access has been granted.
    $("capture-allow").hidden = false;
    throw new Error(
      "Chrome only allows a capture of the tab you opened this panel from. Click the extension button while the page you want is showing, or allow capture on any tab below.",
      { cause: err }
    );
  }
}

function initCapture() {
  const status = $("capture-status");
  $("capture-allow").addEventListener("click", async () => {
    const granted = await chrome.permissions
      .request({ origins: ["<all_urls>"] })
      .catch(() => false);
    $("capture-allow").hidden = granted;
    setStatus(
      status,
      granted
        ? "Capture is allowed on any tab. Try again."
        : "Access was not granted.",
      !granted
    );
  });
  $("capture-visible").addEventListener("click", async () => {
    setStatus(status, "Capturing…");
    try {
      const canvas = await canvasFromSource(await captureTab());
      setStatus(status, "");
      setImage(canvas, `Screenshot ${stamp()}`);
    } catch (err) {
      setStatus(status, errMessage(err), true);
    }
  });

  $("capture-region").addEventListener("click", async () => {
    setStatus(status, "");
    const tab = state.tab || (await activeTab());
    if (!tab) return setStatus(status, "No active tab.", true);
    try {
      await injectRegionSelector(tab.id);
      state.pendingRegion = { tabId: tab.id };
      setStatus(
        status,
        "Drag on the page to choose an area. Press Esc there to cancel."
      );
    } catch (err) {
      setStatus(
        status,
        `Could not start the selector on this page (${errMessage(err)}). Browser pages and the Web Store cannot be selected.`,
        true
      );
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || typeof msg.type !== "string") return;
    const pending = state.pendingRegion;
    if (!pending || !sender.tab || sender.tab.id !== pending.tabId) return;
    if (msg.type === "od:region-cancelled") {
      state.pendingRegion = null;
      setStatus(status, "Selection cancelled.");
    } else if (msg.type === "od:region") {
      state.pendingRegion = null;
      handleRegion(msg).catch((err) =>
        setStatus(status, errMessage(err), true)
      );
    }
  });
}

async function handleRegion(msg) {
  const status = $("capture-status");
  setStatus(status, "Capturing…");
  const shot = await canvasFromSource(await captureTab());
  // Screenshot pixels per CSS pixel. Using the real image width absorbs zoom and rounding.
  const scale =
    msg.viewport && msg.viewport.width
      ? shot.width / msg.viewport.width
      : msg.dpr || 1;
  const rect = pageRectToImageRect(msg.rect, scale, shot.width, shot.height);
  setStatus(status, "");
  setImage(cropCanvas(shot, rect), `Region ${stamp()}`);
}

/* ---------- generate ---------- */

async function renderGenerateState() {
  const cfg = await getProvider();
  const problems = cfg ? validateProvider(cfg) : ["none"];
  $("generate-unconfigured").hidden = problems.length === 0;
  $("generate-form").hidden = problems.length > 0;
  if (!problems.length) {
    let host = "";
    try {
      host = new URL(cfg.url).host;
    } catch {
      host = cfg.url;
    }
    $("gen-provider-note").textContent =
      `Your prompt is sent to ${host} using your own key. Nothing else leaves the browser.`;
  }
}

function initGenerate() {
  const sel = $("gen-size");
  for (const p of SIZE_PRESETS) {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = p.label;
    sel.appendChild(o);
  }
  $("generate-open-options").addEventListener("click", () =>
    chrome.runtime.openOptionsPage()
  );

  $("generate-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = $("gen-status");
    const btn = $("gen-submit");
    const cfg = await getProvider();
    const problems = cfg
      ? validateProvider(cfg)
      : ["No provider is configured."];
    if (problems.length) return setStatus(status, problems.join(" "), true);
    const size =
      SIZE_PRESETS.find((p) => p.id === sel.value) || SIZE_PRESETS[0];
    const prompt = $("gen-prompt").value.trim();
    btn.disabled = true;
    setStatus(status, "Generating…");
    try {
      const pattern = originPattern(cfg.url);
      if (!(await chrome.permissions.contains({ origins: [pattern] }))) {
        const granted = await chrome.permissions.request({
          origins: [pattern]
        });
        if (!granted)
          throw new Error("Access to the image endpoint was not granted.");
      }
      const value = await generateImage(cfg, prompt, size);
      if (isHttpUrl(value)) {
        const imgPattern = originPattern(value);
        if (!(await chrome.permissions.contains({ origins: [imgPattern] }))) {
          const ok = await chrome.permissions
            .request({ origins: [imgPattern] })
            .catch(() => false);
          if (!ok)
            throw new Error(
              `The provider returned a link on ${new URL(value).host}. Allow access to it when asked, then generate again.`
            );
        }
      }
      let canvas = await canvasFromSource(value);
      if ($("gen-resize").checked)
        canvas = resizeCanvas(canvas, size.width, size.height, "cover");
      setStatus(status, "");
      setImage(canvas, prompt.slice(0, 40) || `Generated ${stamp()}`);
    } catch (err) {
      setStatus(status, errMessage(err), true);
    } finally {
      btn.disabled = false;
    }
  });
}

/* ---------- make ---------- */

function initMake() {
  fillPresetSelect($("banner-size"), false);
  fillPresetSelect($("ph-size"), false);
  $("banner-size").value = "banner";
  $("ph-size").value = "square";

  const groups = {
    signature: $("make-signature"),
    banner: $("make-banner"),
    qr: $("make-qr"),
    placeholder: $("make-placeholder")
  };
  $("make-kind").addEventListener("change", () => {
    for (const [k, el] of Object.entries(groups))
      el.hidden = k !== $("make-kind").value;
  });

  // Signature
  state.pad = new SignaturePad($("sig-canvas"), {
    colour: $("sig-colour").value
  });
  $("sig-colour").addEventListener("input", () =>
    state.pad.setColour($("sig-colour").value)
  );
  $("sig-undo").addEventListener("click", () => state.pad.undo());
  $("sig-clear").addEventListener("click", () => {
    state.pad.clear();
    $("sig-typed").value = "";
  });
  $("sig-use").addEventListener("click", () => {
    const status = $("sig-status");
    const typed = $("sig-typed").value.trim();
    const canvas = typed
      ? renderTypedSignature({ text: typed, colour: $("sig-colour").value })
      : state.pad.toCanvas();
    if (!canvas)
      return setStatus(status, "Draw or type a signature first.", true);
    setStatus(status, "");
    setImage(canvas, "Signature");
  });

  $("banner-bg").addEventListener(
    "input",
    () => (state.accentTouched.banner = true)
  );
  $("make-banner").addEventListener("submit", (e) => {
    e.preventDefault();
    const size = PRESETS[$("banner-size").value];
    const canvas = renderTextBanner({
      width: size.width,
      height: size.height,
      text: $("banner-text").value.trim() || " ",
      subtitle: $("banner-sub").value,
      background: $("banner-bg").value,
      align: $("banner-align").value
    });
    setImage(canvas, $("banner-text").value.trim().slice(0, 40) || "Banner");
  });

  $("make-qr").addEventListener("submit", (e) => {
    e.preventDefault();
    const status = $("qr-status");
    try {
      const { canvas } = renderQr({
        text: $("qr-text").value,
        ecLevel: $("qr-ec").value,
        size: Number($("qr-size").value) || 512,
        transparent: $("qr-transparent").checked
      });
      setStatus(status, "");
      setImage(canvas, "QR code");
    } catch (err) {
      setStatus(status, errMessage(err), true);
    }
  });

  $("make-placeholder").addEventListener("submit", (e) => {
    e.preventDefault();
    const size = PRESETS[$("ph-size").value];
    setImage(
      renderPlaceholder({
        width: size.width,
        height: size.height,
        label: $("ph-label").value.trim()
      }),
      "Product placeholder"
    );
  });
}

/* ---------- history ---------- */

async function renderHistory() {
  const list = await getHistory();
  const ul = $("history-list");
  ul.replaceChildren();
  $("history-empty").hidden = list.length > 0;
  $("history-clear").hidden = list.length === 0;
  for (const h of list) {
    const li = document.createElement("li");
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = h.fileName || h.title;
    const meta = document.createElement("div");
    meta.className = "meta";
    const when = new Date(h.savedAt);
    meta.textContent = [
      Number.isNaN(when.getTime()) ? "" : when.toLocaleString(),
      h.width && h.height ? `${h.width} × ${h.height}` : "",
      h.bytes ? formatBytes(h.bytes) : "",
      h.recordName
        ? `on ${h.recordName}`
        : h.recordId
          ? `on ${h.recordId}`
          : "My Files"
    ]
      .filter(Boolean)
      .join(" · ");
    const row = document.createElement("div");
    row.className = "row";
    const snippets = buildSnippets(h.id, h.title);
    for (const [label, text] of [
      ["Copy HTML", snippets.img],
      ["Copy merge tag", snippets.tag]
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(text);
          b.textContent = "Copied";
          setTimeout(() => (b.textContent = label), 1500);
        } catch {
          b.textContent = "Copy failed";
        }
      });
      row.appendChild(b);
    }
    if (h.host) {
      const a = document.createElement("a");
      a.href = `https://${h.host.replace(".my.salesforce.com", ".lightning.force.com")}/lightning/r/ContentVersion/${h.id}/view`;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "Open in Salesforce";
      row.appendChild(a);
    }
    li.append(name, meta, row);
    ul.appendChild(li);
  }
}

/* ---------- start ---------- */

function init() {
  initTabs();
  initEditor();
  initCapture();
  initGenerate();
  initMake();
  $("open-options").addEventListener("click", () =>
    chrome.runtime.openOptionsPage()
  );
  $("force-files").addEventListener("change", renderContext);
  $("history-clear").addEventListener("click", async () => {
    await clearHistory();
    renderHistory();
  });
  applyAccent(NEUTRAL_ACCENT);

  chrome.tabs.onActivated.addListener(() => refreshContext());
  chrome.tabs.onUpdated.addListener((_id, change, tab) => {
    if (tab.active && (change.url || change.status === "complete"))
      refreshContext();
  });
  chrome.windows.onFocusChanged.addListener(() => refreshContext());

  refreshContext();
  renderHistory();
  renderGenerateState();
}

init();
