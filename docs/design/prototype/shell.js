const $ = (s, el = document) => el.querySelector(s),
  $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name, size = 17) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  (paths[name] || paths.file) +
  "</svg>";
const button = (action, ic, label = "", cls = "", tip = label, attrs = "") =>
  '<button type="button" class="' +
  cls +
  '" data-do="' +
  esc(action) +
  '" ' +
  (tip ? 'title="' + esc(tip) + '" aria-label="' + esc(tip) + '"' : "") +
  " " +
  attrs +
  ">" +
  (ic ? icon(ic) : "") +
  label +
  "</button>";
const ib = (a, i, t, c = "") => button(a, i, "", "icon " + c, t);
const sep = '<span class="divide"></span>',
  more = icon("chevron-down", 14);
const obj = (ic, color) =>
  '<span class="obj ' + color + '">' + icon(ic, 15) + "</span>";
const tabs = (options, active, action) =>
  '<div class="tabs">' +
  options
    .map((t) =>
      button(
        action + ":" + t,
        "",
        t,
        t === active ? "on" : "",
        t,
        'aria-pressed="' + (active === t) + '"'
      )
    )
    .join("") +
  "</div>";
const select = (key, choices, current, attrs = "") =>
  '<select aria-label="' +
  esc(key) +
  '" data-key="' +
  esc(key) +
  '" ' +
  attrs +
  ">" +
  choices
    .map((v) => {
      let [val, label] = Array.isArray(v) ? v : [v, v];
      return (
        '<option value="' +
        esc(val) +
        '" ' +
        (String(val) === String(current) ? "selected" : "") +
        ">" +
        esc(label) +
        "</option>"
      );
    })
    .join("") +
  "</select>";
const label = (title, control) =>
  '<label class="label">' + esc(title) + control + "</label>";
const txt = (key, val, attrs = "") =>
  '<input data-key="' + key + '" value="' + esc(val) + '" ' + attrs + ">";
const toggle = (key, title, on) =>
  '<label class="switch">' +
  title +
  '<input type="checkbox" role="switch" data-key="' +
  key +
  '" ' +
  (on ? "checked" : "") +
  "></label>";
const logo =
  '<svg width="32" height="34" viewBox="0 0 32 34" aria-hidden="true"><path fill="#0a50cb" d="M2 7 19 1l11 6v20L13 33 2 27z"/><path fill="#4d9aff" d="M2 7 19 1l11 6-17 6z"/><path fill="#176af5" d="M13 13 30 7v20l-17 6z"/><path fill="white" d="m7 11 6 3 12-4v3l-12 4-6-3zm0 6 6 3 12-4v3l-12 4-6-3zm0 6 6 3 7-2.4v3L13 29l-6-3z"/></svg>';

function loadData(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem("od-reference-" + name)) ?? fallback;
  } catch {
    return fallback;
  }
}
function saveData(name, data) {
  try {
    localStorage.setItem("od-reference-" + name, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
document.body.classList.toggle("dark", loadData("dark", false));
function toggleTheme() {
  saveData("dark", document.body.classList.toggle("dark"));
}
let toastTimer;
function toast(message) {
  $("#toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), 2600);
}
