import { LightningElement, api } from "lwc";
import { loadFields, searchFields, tagFor } from "c/odStudioFields";
import {
  MAX_MATCHES,
  findMatches,
  lineColumnAt,
  loadCodeMirror,
  matchAtOrAfter,
  offsetOf,
  replaceMatches,
  tagQueryAt
} from "c/odStudioCodeMirror";

export { lineColumnAt, offsetOf, tagQueryAt };

export const INDENT = "  ";

/** Most fields the `{{` menu lists at once; typing narrows the rest. */
export const MENU_LIMIT = 50;

const NO_MATCHES = "No matching fields";
const LOAD_FAILED = "Fields couldn't load. Type {{ again to try again.";

/** Text styles the caret mirror copies from the textarea. */
const MIRROR_STYLES = [
  "boxSizing",
  "width",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "borderStyle",
  "fontFamily",
  "fontSize",
  "fontStyle",
  "fontWeight",
  "letterSpacing",
  "lineHeight",
  "tabSize",
  "textIndent",
  "textTransform",
  "whiteSpace",
  "wordSpacing"
];

/**
 * Code editor for template HTML or CSS. It shows CodeMirror 6 (odStudioCodeMirror, from the
 * odCodeMirror static resource) with line numbers, colours, `{{` field completion and
 * problem marks. When that can't load, it falls back to a monospace textarea with tab
 * handling, where typing `{{` in HTML with a root object opens a field menu at the caret.
 * Either way it fires `edit` with { value } and `caret` with { line, column } (1-based)
 * when the caret moves; the Studio's status bar shows the position and the problems.
 * A replace from the find bar (#91) adds `step: true` to `edit`, one undo step.
 */
export default class OdStudioCodeEditor extends LightningElement {
  @api label = "Code";
  @api language = "html";
  /** Shows the text without letting it be changed (a locked template). */
  @api readOnly = false;
  /** Object API name whose fields the `{{` menu offers (HTML only). */
  @api rootObject;
  /** The Studio's problems for this editor's source, marked in CodeMirror (not in the textarea). */
  @api problems = [];

  /** "loading", then "codemirror", or "textarea" when CodeMirror can't load. */
  engine = "loading";
  _pendingJump = null;

  line = 1;
  column = 1;

  menuOpen = false;
  menuLoading = false;
  menuTop = 0;
  menuLeft = 0;
  menuAnchorHeight = 0;
  menuEmptyMessage = NO_MATCHES;
  activeOptionId;
  _menu = { start: 0, term: "" };
  _fields = null;
  _fieldsObject = null;
  _fieldsSeq = 0;

  _value = "";
  _escapeTab = false;
  /** The textarea and caret mirror, kept from the first render (they are never re-created). */
  _area = null;
  _mirror = null;
  _lastSelection = { start: 0, end: 0 };

  // Find and replace (#91): the bar above the editor (Ctrl/Cmd+F).
  findOpen = false;
  findQuery = "";
  replaceText = "";
  matchCase = false;
  matchIndex = -1;
  matchCount = 0;
  /** What the last Replace all did, until the query changes. */
  findStatus = "";
  _matches = [];
  /** Which bar field to focus after the next render: "find" or "replace". */
  _focusFind = null;

  @api
  get value() {
    return this._value;
  }
  set value(v) {
    this._value = v || "";
    const area = this.area;
    if (area && area.value !== this._value) {
      area.value = this._value;
    }
  }

  /** Inserts text at the last caret position, replacing any selection. */
  @api
  insertText(text) {
    const cm = this.codeMirror;
    if (cm) {
      cm.insertText(text);
      return;
    }
    const area = this.area;
    if (!area || !text || this.readOnly) {
      return;
    }
    const { start, end } = this._lastSelection;
    this.replaceRange(start, end, text, start + text.length);
    area.focus();
  }

  /** Moves the caret to a 1-based line and column and scrolls it into view. */
  @api
  jumpTo(line, column) {
    const cm = this.codeMirror;
    if (cm) {
      cm.jumpTo(line, column);
      return;
    }
    const area = this.area;
    if (!area) {
      this._pendingJump = { line, column };
      return;
    }
    const offset = offsetOf(area.value, line, column);
    area.focus();
    area.setSelectionRange(offset, offset);
    const lineHeight =
      parseFloat(window.getComputedStyle(area).lineHeight) || 18;
    area.scrollTop = Math.max(0, (Number(line) - 3) * lineHeight);
    this.updateCaret();
  }

  get area() {
    return this._area;
  }

  /** The open `{{` menu element, or null. */
  get menu() {
    return this.menuOpen
      ? this.template.querySelector("c-od-studio-tag-menu")
      : null;
  }

  connectedCallback() {
    loadCodeMirror(this).then((cm) => {
      this.engine = cm ? "codemirror" : "textarea";
    });
  }

  get isCodeMirror() {
    return this.engine === "codemirror";
  }

  /** The CodeMirror editor, once shown. */
  get codeMirror() {
    return (this.refs && this.refs.cm) || null;
  }

  get isTextarea() {
    return this.engine === "textarea";
  }

  renderedCallback() {
    const ref = this.refs ? this.refs.area : null;
    if (ref && ref !== this._area) {
      this._area = ref;
      this._mirror = this.refs.mirror;
      this._area.value = this._value;
    }
    const cm = this.codeMirror;
    if (this._pendingJump && (cm || this._area)) {
      const { line, column } = this._pendingJump;
      this._pendingJump = null;
      this.jumpTo(line, column);
    }
    if (this._focusFind && this.findOpen) {
      const input = this.template.querySelector(
        this._focusFind === "replace" ? ".od-find-replace" : ".od-find-query"
      );
      this._focusFind = null;
      if (input) {
        input.focus();
      }
    }
    this.applyMenuAria();
  }

  /** CodeMirror's edits: keep the text and pass the event on. */
  handleCodeMirrorEdit(event) {
    this._value = event.detail.value;
    this.fireEdit(!!event.detail.step);
  }

  /** Fires `edit`; a replace from the find bar is its own undo step. */
  fireEdit(step) {
    const detail = { value: this._value };
    if (step) {
      detail.step = true;
    }
    this.dispatchEvent(new CustomEvent("edit", { detail }));
    if (this.findOpen) {
      this.refreshMatches(this.selectionStart(), false);
    }
  }

  // ---------- find and replace (#91) ----------

  /** Opens the find bar, with a one-line selection as the query; `replace` focuses Replace. */
  @api
  openFind(replace = false) {
    const selected = this.selectedText();
    if (selected && !selected.includes("\n")) {
      this.findQuery = selected;
    }
    this.findStatus = "";
    this.findOpen = true;
    this._focusFind = replace && this.canReplace ? "replace" : "find";
    this.refreshMatches(this.selectionStart(), true);
  }

  /** Closes the find bar; the editor keeps the current match selected and gets focus. */
  @api
  closeFind() {
    this.findOpen = false;
    this.findStatus = "";
    this._matches = [];
    this.matchCount = 0;
    this.matchIndex = -1;
    const cm = this.codeMirror;
    if (cm) {
      cm.markMatches([]);
      cm.focus();
    } else if (this.area) {
      this.area.focus();
    }
  }

  selectedText() {
    const cm = this.codeMirror;
    if (cm) {
      const r = cm.selectedRange;
      return r ? this._value.slice(r.from, r.to) : "";
    }
    const area = this.area;
    return area ? area.value.slice(area.selectionStart, area.selectionEnd) : "";
  }

  selectionStart() {
    const cm = this.codeMirror;
    if (cm) {
      const r = cm.selectedRange;
      return r ? r.from : 0;
    }
    return this.area ? this.area.selectionStart : 0;
  }

  /** Finds the query again; the current match is the first at or after `from`. */
  refreshMatches(from, select) {
    this._matches = findMatches(this._value, this.findQuery, this.matchCase);
    this.matchCount = this._matches.length;
    this.matchIndex = matchAtOrAfter(this._matches, from);
    this.showMatch(select);
  }

  /** Marks the matches and, with `select`, selects the current one. */
  showMatch(select) {
    const cm = this.codeMirror;
    const match = this._matches[this.matchIndex];
    if (cm) {
      cm.markMatches(this._matches, this.matchIndex);
    }
    if (!match || !select) {
      return;
    }
    if (cm) {
      cm.selectRange(match.from, match.to);
    } else if (this.area) {
      const area = this.area;
      area.setSelectionRange(match.from, match.to);
      const lineHeight =
        parseFloat(window.getComputedStyle(area).lineHeight) || 18;
      const { line } = lineColumnAt(area.value, match.from);
      area.scrollTop = Math.max(0, (line - 3) * lineHeight);
      this.updateCaret();
    }
  }

  moveMatch(step) {
    const n = this._matches.length;
    if (!n) {
      return;
    }
    this.matchIndex = (this.matchIndex + step + n) % n;
    this.showMatch(true);
  }

  handleFindNext() {
    this.moveMatch(1);
  }

  handleFindPrevious() {
    this.moveMatch(-1);
  }

  handleFindQuery(event) {
    this.findQuery = event.detail.value || "";
    this.findStatus = "";
    this.refreshMatches(this.selectionStart(), true);
  }

  handleMatchCase(event) {
    this.matchCase = !!event.detail.checked;
    this.findStatus = "";
    this.refreshMatches(this.selectionStart(), true);
  }

  handleReplaceInput(event) {
    this.replaceText = event.detail.value || "";
  }

  /** Replaces the current match and moves to the next one. */
  handleReplace() {
    const match = this._matches[this.matchIndex];
    if (!match || !this.canReplace) {
      return;
    }
    const text = this.replaceText;
    const cm = this.codeMirror;
    if (cm) {
      cm.replaceRanges([match], text);
    } else if (this.area) {
      this.replaceKeepingUndo(match.from, match.to, text, true);
    }
    this.refreshMatches(match.from + text.length, true);
  }

  /** Replaces every match in one change (one undo step). */
  handleReplaceAll() {
    const matches = this._matches;
    if (!matches.length || !this.canReplace) {
      return;
    }
    const count = matches.length;
    const cm = this.codeMirror;
    if (cm) {
      cm.replaceRanges(matches, this.replaceText);
    } else if (this.area) {
      this.replaceKeepingUndo(
        0,
        this.area.value.length,
        replaceMatches(this.area.value, matches, this.replaceText),
        true
      );
    }
    this.refreshMatches(0, false);
    this.findStatus = `Replaced ${count.toLocaleString()} ${
      count === 1 ? "match" : "matches"
    }.`;
  }

  handleFindClose() {
    this.closeFind();
  }

  /** Ctrl/Cmd+F anywhere in the editor opens the bar (and selects its query again). */
  handleEditorKeydown(event) {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.altKey && (event.key === "f" || event.key === "F")) {
      event.preventDefault();
      event.stopPropagation();
      this.openFind(false);
    }
  }

  /** Keys in the bar: Enter finds (Shift+Enter backwards), Enter in Replace replaces, Esc closes. */
  handleFindKeydown(event) {
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.closeFind();
      return;
    }
    if (mod && /^[zy]$/i.test(event.key)) {
      // Undo in a bar field undoes that field, not the template (the Studio's undo).
      event.stopPropagation();
      return;
    }
    if (event.key !== "Enter" || mod || event.altKey) {
      return;
    }
    const target = event.target;
    const inReplace =
      target &&
      target.classList &&
      target.classList.contains("od-find-replace");
    const inFind =
      target && target.classList && target.classList.contains("od-find-query");
    if (inReplace) {
      event.preventDefault();
      this.handleReplace();
    } else if (inFind) {
      event.preventDefault();
      this.moveMatch(event.shiftKey ? -1 : 1);
    }
  }

  get canReplace() {
    return !this.readOnly;
  }

  get noMatches() {
    return this.matchCount === 0;
  }

  /** "3 of 12", "No matches", or nothing before a query. */
  get countText() {
    if (!this.findQuery) {
      return "";
    }
    if (!this.matchCount) {
      return "No matches";
    }
    const total =
      this.matchCount >= MAX_MATCHES
        ? `${MAX_MATCHES.toLocaleString()}+`
        : this.matchCount.toLocaleString();
    return `${(this.matchIndex + 1).toLocaleString()} of ${total}`;
  }

  /** What screen readers hear as the matches change. */
  get findAnnouncement() {
    if (!this.findOpen) {
      return "";
    }
    if (this.findStatus) {
      return this.findStatus;
    }
    return this.matchCount ? `Match ${this.countText}` : this.countText;
  }

  handleCodeMirrorCaret(event) {
    const pos = event.detail;
    this.line = pos.line;
    this.column = pos.column;
    this.dispatchEvent(new CustomEvent("caret", { detail: pos }));
  }

  /**
   * Points the textarea at the menu. Set here, not in the template: LWC scopes
   * id references written in a template, and these ids live in the menu.
   */
  applyMenuAria(menuElement) {
    const area = this.area;
    if (!area) {
      return;
    }
    const menu = this.menuOpen ? menuElement || this.menu : null;
    const values = {
      "aria-controls": menu ? menu.listboxId : undefined,
      "aria-activedescendant": menu ? this.activeOptionId : undefined
    };
    Object.entries(values).forEach(([name, value]) => {
      if (value) {
        area.setAttribute(name, value);
      } else {
        area.removeAttribute(name);
      }
    });
  }

  replaceRange(start, end, text, caret) {
    const area = this.area;
    const current = area.value;
    area.value = current.slice(0, start) + text + current.slice(end);
    area.setSelectionRange(caret, caret);
    this.emit();
  }

  emit(step = false) {
    this._value = this.area.value;
    this.updateCaret();
    this.fireEdit(step);
  }

  updateCaret() {
    const area = this.area;
    if (!area) {
      return;
    }
    this._lastSelection = {
      start: area.selectionStart,
      end: area.selectionEnd
    };
    const pos = lineColumnAt(area.value, area.selectionStart);
    if (pos.line !== this.line || pos.column !== this.column) {
      this.line = pos.line;
      this.column = pos.column;
      this.dispatchEvent(new CustomEvent("caret", { detail: pos }));
    }
  }

  handleInput() {
    this.emit();
    this.syncMenu(true);
  }

  handleCaret() {
    this.updateCaret();
    this.syncMenu(false);
  }

  handleBlur() {
    this.closeMenu();
  }

  handleKeydown(event) {
    if (this.menuOpen && this.handleMenuKey(event)) {
      return;
    }
    if (event.key === "Escape") {
      // Next Tab leaves the editor (keyboard users must not be trapped).
      this._escapeTab = true;
      return;
    }
    if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey) {
      this._escapeTab = false;
      return;
    }
    if (this._escapeTab) {
      this._escapeTab = false;
      return;
    }
    event.preventDefault();
    const area = this.area;
    const value = area.value;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    if (!event.shiftKey && start === end) {
      this.replaceRange(start, end, INDENT, start + INDENT.length);
      return;
    }
    // Indent or outdent every line touched by the selection.
    const blockEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
    const block = value.slice(lineStart, blockEnd);
    const lines = block.split("\n");
    let firstDelta = 0;
    const changed = lines.map((l, i) => {
      if (event.shiftKey) {
        const remove = l.startsWith(INDENT)
          ? INDENT.length
          : l.startsWith(" ")
            ? 1
            : 0;
        if (i === 0) {
          firstDelta = -remove;
        }
        return l.slice(remove);
      }
      if (i === 0) {
        firstDelta = INDENT.length;
      }
      return INDENT + l;
    });
    const replaced = changed.join("\n");
    area.value = value.slice(0, lineStart) + replaced + value.slice(blockEnd);
    const newStart = Math.max(lineStart, start + firstDelta);
    const newEnd = start === end ? newStart : lineStart + replaced.length;
    area.setSelectionRange(newStart, newEnd);
    this.emit();
  }

  /** Keys while the `{{` menu is open; returns true when the key was used. */
  handleMenuKey(event) {
    const menu = this.menu;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const item = menu
        ? menu.moveActive(event.key === "ArrowDown" ? 1 : -1)
        : null;
      if (item) {
        this.activeOptionId = item.optionId;
        this.applyMenuAria();
      }
      return true;
    }
    if (event.key === "Escape") {
      // Closes the menu only; a second Esc arms the Esc-then-Tab escape.
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu();
      return true;
    }
    if (
      (event.key === "Enter" || event.key === "Tab") &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const item = menu ? menu.activeItem() : null;
      if (item) {
        event.preventDefault();
        this.insertField(item);
        return true;
      }
      this.closeMenu();
    }
    return false;
  }

  handleMenuActive(event) {
    this.activeOptionId = event.detail.optionId;
    this.applyMenuAria(event.target);
  }

  handleMenuChoose(event) {
    this.insertField(event.detail.item);
  }

  get menuEnabled() {
    return this.language === "html" && !this.readOnly && !!this.rootObject;
  }

  /**
   * Opens, updates or closes the `{{` menu for the caret. Only typing opens it,
   * right after `{{`; moving the caret out of the tag closes it.
   */
  syncMenu(typed) {
    const area = this.area;
    const query =
      this.menuEnabled && area && area.selectionStart === area.selectionEnd
        ? tagQueryAt(area.value, area.selectionStart)
        : null;
    if (this.menuOpen && query && query.start === this._menu.start) {
      this._menu = query;
      this.placeMenu();
      return;
    }
    this.closeMenu();
    if (typed && query && query.term === "") {
      this._menu = query;
      this.menuOpen = true;
      this.placeMenu();
      this.loadMenuFields();
    }
  }

  closeMenu() {
    this.menuOpen = false;
    this.activeOptionId = undefined;
  }

  /** Loads the root object's fields once (again after a failure). */
  async loadMenuFields() {
    const objectName = this.rootObject;
    if (this._fieldsObject === objectName) {
      return;
    }
    const seq = ++this._fieldsSeq;
    this._fieldsObject = objectName;
    this._fields = null;
    this.menuLoading = true;
    this.menuEmptyMessage = NO_MATCHES;
    try {
      const fields = await loadFields(objectName);
      if (seq === this._fieldsSeq) {
        this._fields = fields;
      }
    } catch {
      if (seq === this._fieldsSeq) {
        this._fieldsObject = null;
        this._fields = [];
        this.menuEmptyMessage = LOAD_FAILED;
      }
    } finally {
      if (seq === this._fieldsSeq) {
        this.menuLoading = false;
      }
    }
  }

  /** Fields matching the typed text, as tag menu items (child lists are left out). */
  get menuItems() {
    const fields = (this._fields || []).filter(
      (f) => !f.isChild && f.type !== "child"
    );
    return searchFields(fields, this._menu.term)
      .slice(0, MENU_LIMIT)
      .map((f) => {
        const path = f.path || f.apiName;
        const label = f.label || path;
        return {
          id: path,
          label,
          hint: label === path ? undefined : path,
          type: f.type
        };
      });
  }

  /** Replaces the typed `{{…` (and the rest of the tag after the caret) with the field's tag. */
  insertField(item) {
    const area = this.area;
    if (!area || !item) {
      return;
    }
    const start = this._menu.start;
    const caret = area.selectionStart;
    const rest = /^[\w.]*(\}\})?/.exec(area.value.slice(caret))[0];
    this.closeMenu();
    this.replaceKeepingUndo(
      start,
      caret + rest.length,
      tagFor(item.id, item.type)
    );
  }

  /**
   * Replaces a range through the browser's editing commands so Ctrl+Z can undo
   * it; falls back to setting the value where they are not available.
   */
  replaceKeepingUndo(start, end, text, step = false) {
    const area = this.area;
    const before = area.value;
    const expected = before.slice(0, start) + text + before.slice(end);
    area.focus();
    area.setSelectionRange(start, end);
    let done = false;
    try {
      done =
        typeof document.execCommand === "function" &&
        document.execCommand("insertText", false, text) &&
        area.value === expected;
    } catch {
      done = false;
    }
    if (!done) {
      area.value = expected;
      area.setSelectionRange(start + text.length, start + text.length);
    }
    if (this._value !== area.value) {
      this.emit(step);
    } else {
      this.updateCaret();
    }
  }

  /** Puts the menu under the `{{` that opened it, measured with a hidden mirror of the textarea. */
  placeMenu() {
    const point = this.caretPoint(this._menu.start);
    if (point) {
      this.menuTop = point.top;
      this.menuLeft = point.left;
      this.menuAnchorHeight = point.lineHeight;
    }
  }

  /** Viewport coordinates of the bottom-left corner of the caret at `offset`. */
  caretPoint(offset) {
    const area = this.area;
    const mirror = this._mirror;
    if (!area || !mirror) {
      return null;
    }
    const style = window.getComputedStyle(area);
    MIRROR_STYLES.forEach((name) => {
      mirror.style[name] = style[name];
    });
    mirror.textContent = area.value.slice(0, offset);
    const marker = document.createElement("span");
    marker.textContent = "​";
    mirror.appendChild(marker);
    const fontSize = parseFloat(style.fontSize) || 13;
    let lineHeight = parseFloat(style.lineHeight);
    if (!lineHeight) {
      lineHeight = fontSize * 1.5;
    } else if (lineHeight < 4) {
      lineHeight *= fontSize; // a unitless multiplier
    }
    const rect = area.getBoundingClientRect();
    const point = {
      top:
        rect.top +
        (parseFloat(style.borderTopWidth) || 0) +
        marker.offsetTop -
        area.scrollTop +
        lineHeight,
      left:
        rect.left +
        (parseFloat(style.borderLeftWidth) || 0) +
        marker.offsetLeft -
        area.scrollLeft,
      lineHeight
    };
    mirror.textContent = "";
    return point;
  }

  get menuExpanded() {
    return this.menuOpen ? "true" : undefined;
  }

  get autocomplete() {
    return this.menuEnabled ? "list" : undefined;
  }

  get helpText() {
    const keys = "Tab indents. Press Esc, then Tab, to leave.";
    return this.menuEnabled ? `Type {{ to insert a field. ${keys}` : keys;
  }
}
