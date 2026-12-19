import { LightningElement, api } from "lwc";
import { MAX_DEPTH, loadFields, searchFields, tagFor } from "c/odStudioFields";
import {
  PAGE_BREAK_HTML,
  decorateChips,
  breakBlockLines,
  escapeHtml,
  fromVisual,
  isBlockElement,
  isSafeImageUrl,
  paragraphInWrapper,
  tableHtml,
  tagWarnings,
  toVisualFragment
} from "./visualHtml";

const BLOCK_COMMANDS = {
  h1: "<h1>",
  h2: "<h2>",
  h3: "<h3>",
  p: "<p>"
};

const INLINE_COMMANDS = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  ul: "insertUnorderedList",
  ol: "insertOrderedList",
  left: "justifyLeft",
  center: "justifyCenter",
  right: "justifyRight"
};

/** Most fields the `{{` menu lists at once; typing narrows the list. */
const MAX_MENU_ITEMS = 50;

const HEADER_HTML =
  '<div class="od-header"><p>{{$Org.Name}}</p></div><p><br></p>';
const FOOTER_HTML =
  '<div class="od-footer"><p>Page <span class="od-page"></span> of <span class="od-pages"></span></p></div><p><br></p>';

/**
 * Field warnings as a stable key, so a parent passing an equal new list changes nothing.
 * @param {object[]} list
 */
function warningsKey(list) {
  return (Array.isArray(list) ? list : [])
    .map((w) => `${w.line}:${w.column}:${w.message}`)
    .join("\n");
}

/**
 * WYSIWYG editor for template HTML. Merge tags show as non-editable chips with the field's
 * label (from the root object's fields) and the raw tag as their tooltip.
 * Fires `edit` with { value } (template HTML) on every edit. With a
 * `root-object`, typing `{{` opens a field menu at the caret.
 */
export default class OdStudioVisualEditor extends LightningElement {
  @api label = "Visual editor";
  /** Shows the document without letting it be changed (a locked template). */
  @api readOnly = false;
  showImageForm = false;
  imageUrl = "";
  imagePlaceholder = "https://…, /resource/… or {{Logo_Url__c}}";
  imageError;
  /** Elements and attributes the sanitiser dropped from the current content. */
  removedMarkup = 0;

  _value = "";
  _lastEmitted;
  _renderedValue;
  _savedRange;
  _rendered = false;
  _rootObject;
  /** Field labels by object path ("Opportunity.Account"): a Map of path to label, or null while loading. */
  _labels = new Map();
  _fieldWarnings = [];
  _warningsKey = "";
  /** Field warning text by raw tag. */
  _warningsByTag = new Map();
  _decorateQueued = false;

  /**
   * Root object API name: its field labels are shown on the chips once loaded, and its fields
   * are offered when the author types `{{`.
   */
  @api
  get rootObject() {
    return this._rootObject;
  }
  set rootObject(v) {
    if (v === this._rootObject) {
      return;
    }
    this._rootObject = v;
    this._labels = new Map();
    this.decorate();
  }

  /**
   * Located field warnings ({ message, line, column }) for the current value; the chips
   * they point into get a dotted underline and the message in their tooltip.
   */
  @api
  get fieldWarnings() {
    return this._fieldWarnings;
  }
  set fieldWarnings(v) {
    const key = warningsKey(v);
    this._fieldWarnings = Array.isArray(v) ? v : [];
    if (key !== this._warningsKey) {
      this._warningsKey = key;
      // Lines and columns refer to the value that was checked: map them to tags now.
      this._warningsByTag = tagWarnings(this._value, this._fieldWarnings);
      this.decorate();
    }
  }
  /** The browser handled Enter; the next input puts the new block on its own line. */
  _formatAfterEnter = false;

  /** The `{{` menu: open, where it is, and what it lists. */
  menuOpen = false;
  menuItems = [];
  menuLoading = false;
  menuEmptyMessage = "No matching fields";
  menuTop = 0;
  menuLeft = 0;
  menuAnchorHeight = 0;
  /** Ids in the menu's shadow tree that the surface points at (syncSurfaceAria). */
  menuListboxId;
  menuActiveOptionId;
  /** { node, offset } of the typed `{{` while the menu is open. */
  _menuAnchor;
  _menuQuery;
  _menuFields;
  _menuLoad = 0;

  @api
  get value() {
    return this._value;
  }
  set value(v) {
    this._value = v || "";
    if (this._value !== this._lastEmitted) {
      this.load();
    }
  }

  /**
   * Inserts a snippet at the caret (or at the end).
   * @param {{text: string, isHtml?: boolean}} snippet
   */
  @api
  insertSnippet(snippet) {
    if (!snippet || !snippet.text || this.readOnly) {
      return;
    }
    const html = snippet.isHtml ? snippet.text : escapeHtml(snippet.text);
    this.insertHtml(html);
  }

  renderedCallback() {
    this._rendered = true;
    if (this._renderedValue !== this._value) {
      this.load();
    }
  }

  get surfaceEditable() {
    return this.readOnly ? "false" : "true";
  }

  get toolbarClass() {
    return `od-toolbar slds-grid slds-wrap slds-gutters_xx-small slds-p-around_xx-small${this.readOnly ? " slds-hide" : ""}`;
  }

  get surface() {
    return this._rendered ? this.refs.surface : null;
  }

  get hasRemovedMarkup() {
    return this.removedMarkup > 0;
  }

  /**
   * The label of a merge path in a loop context ("" at the root), or null when it is not
   * known yet. Loads the field list of the object the path ends on, once per page.
   * @param {string} path e.g. "Amount", "Account.BillingCity"
   * @param {string} context child relationship path of the enclosing loops
   */
  labelFor(path, context) {
    const root = this._rootObject;
    const segments = String(path).split(".");
    if (!root || /^[$@.]/.test(path) || segments.length - 1 > MAX_DEPTH) {
      return null;
    }
    const objectPath = [root, context, ...segments.slice(0, -1)]
      .filter((p) => p)
      .join(".");
    if (!this._labels.has(objectPath)) {
      this.loadLabels(objectPath);
    }
    const labels = this._labels.get(objectPath);
    const label = labels && labels.get(path);
    if (!label || segments.length === 1) {
      return label || null;
    }
    return `${segments.slice(0, -1).join(".")}: ${label}`;
  }

  loadLabels(objectPath) {
    const labels = this._labels;
    labels.set(objectPath, null);
    loadFields(objectPath)
      .then((fields) => {
        const byPath = new Map();
        fields.forEach((f) => {
          if (f && !f.isChild && f.path && f.label) {
            byPath.set(f.path, f.label);
          }
        });
        labels.set(objectPath, byPath);
        this.queueDecorate(labels);
      })
      .catch(() => {
        // Without labels the chips keep showing their paths.
        labels.set(objectPath, new Map());
      });
  }

  /** Redecorates once after the field lists that load together have arrived. */
  queueDecorate(labels) {
    if (this._decorateQueued) {
      return;
    }
    this._decorateQueued = true;
    Promise.resolve().then(() => {
      this._decorateQueued = false;
      if (labels === this._labels) {
        this.decorate();
      }
    });
  }

  /** Updates the chips' labels, tooltips and warning marks. */
  decorate() {
    decorateChips(this.surface, {
      labelFor: (path, context) => this.labelFor(path, context),
      warnings: this._warningsByTag
    });
  }

  load() {
    const surface = this.surface;
    if (!surface) {
      return;
    }
    this.closeMenu();
    const report = { removed: 0 };
    const frag = toVisualFragment(this._value, surface.ownerDocument, report);
    this.removedMarkup = report.removed;
    while (surface.firstChild) {
      surface.removeChild(surface.firstChild);
    }
    surface.appendChild(frag);
    this.decorate();
    this._renderedValue = this._value;
    this._lastEmitted = this._value;
    this._savedRange = null;
  }

  emitChange() {
    // Chips may have moved into or out of a loop.
    this.decorate();
    const value = fromVisual(this.surface);
    this._value = value;
    this._renderedValue = value;
    this._lastEmitted = value;
    this.dispatchEvent(new CustomEvent("edit", { detail: { value } }));
  }

  // ---------- selection ----------

  saveSelection() {
    const sel = window.getSelection && window.getSelection();
    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      if (
        this.surface &&
        this.surface.contains(range.commonAncestorContainer)
      ) {
        this._savedRange = range.cloneRange();
      }
    }
  }

  restoreSelection() {
    const sel = window.getSelection && window.getSelection();
    if (sel && this._savedRange) {
      sel.removeAllRanges();
      sel.addRange(this._savedRange);
    }
  }

  insertHtml(html) {
    const surface = this.surface;
    if (!surface) {
      return;
    }
    let range =
      this._savedRange &&
      surface.contains(this._savedRange.commonAncestorContainer)
        ? this._savedRange
        : null;
    if (!range) {
      range = surface.ownerDocument.createRange();
      range.selectNodeContents(surface);
      range.collapse(false);
    }
    range.deleteContents();
    const report = { removed: 0 };
    const frag = toVisualFragment(html, surface.ownerDocument, report);
    this.removedMarkup += report.removed;
    const inserted = Array.from(frag.childNodes);
    const last = frag.lastChild;
    range.insertNode(frag);
    // Inserted blocks start on their own lines, so the Code tab stays readable.
    inserted.forEach((node) => breakBlockLines(surface, node));
    if (last) {
      const after = surface.ownerDocument.createRange();
      after.setStartAfter(last);
      after.collapse(true);
      this._savedRange = after;
      this.restoreSelection();
    }
    this.emitChange();
  }

  // ---------- events ----------

  handleInput(event) {
    if (this._formatAfterEnter) {
      this._formatAfterEnter = false;
      this.breakCaretBlockLines();
    }
    this.saveSelection();
    this.emitChange();
    if (this.menuOpen) {
      this.syncMenu();
    } else if (
      event &&
      event.inputType === "insertText" &&
      event.data === "{"
    ) {
      this.openMenuAfterBraces();
    }
  }

  /** Puts the block the browser just made with Enter on its own line. */
  breakCaretBlockLines() {
    const sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount) {
      return;
    }
    // Walk up by parentNode: synthetic shadow's contains() misses nodes the browser just made.
    let block = null;
    for (let n = sel.getRangeAt(0).startContainer; n; n = n.parentNode) {
      if (n === this.surface) {
        if (block) {
          breakBlockLines(this.surface, block);
        }
        return;
      }
      if (!block && isBlockElement(n)) {
        block = n;
      }
    }
  }

  /**
   * Enter inside a styled wrapper div (<div class="doc" style="...">) adds a paragraph inside
   * it; browsers would split the div and copy its class and style.
   */
  handleEnter(event) {
    if (
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing
    ) {
      return;
    }
    const sel = window.getSelection && window.getSelection();
    if (!sel || !sel.isCollapsed || !sel.rangeCount) {
      return;
    }
    const caret = paragraphInWrapper(this.surface, sel.getRangeAt(0));
    if (!caret) {
      this._formatAfterEnter = true;
      return;
    }
    event.preventDefault();
    sel.removeAllRanges();
    sel.addRange(caret);
    this.saveSelection();
    this.emitChange();
  }

  handleSelect() {
    this.saveSelection();
    if (this.menuOpen) {
      this.syncMenu();
    }
  }

  handleBlur() {
    this.saveSelection();
    this.closeMenu();
  }

  handleSurfaceKeydown(event) {
    // Only the input that follows the browser's own Enter is reformatted.
    this._formatAfterEnter = false;
    if (this.menuOpen && this.handleMenuKey(event)) {
      return;
    }
    if (event.key === "Enter") {
      this.handleEnter(event);
      return;
    }
    // Chips are atomic: Backspace/Delete next to one removes the whole tag.
    if (event.key !== "Backspace" && event.key !== "Delete") {
      return;
    }
    const sel = window.getSelection && window.getSelection();
    if (!sel || !sel.isCollapsed || !sel.rangeCount) {
      return;
    }
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    let sibling = null;
    if (node.nodeType === 3) {
      if (event.key === "Backspace" && range.startOffset === 0) {
        sibling = node.previousSibling;
      } else if (
        event.key === "Delete" &&
        range.startOffset === node.nodeValue.length
      ) {
        sibling = node.nextSibling;
      }
    } else {
      sibling =
        event.key === "Backspace"
          ? node.childNodes[range.startOffset - 1]
          : node.childNodes[range.startOffset];
    }
    if (
      sibling &&
      sibling.getAttribute &&
      sibling.getAttribute("data-od-tag")
    ) {
      event.preventDefault();
      sibling.parentNode.removeChild(sibling);
      this.emitChange();
    }
  }

  // ---------- `{{` field menu ----------

  /**
   * Points the surface at the open menu (combobox pattern). Set here rather
   * than bound in the template: LWC would scope a bound id reference to this
   * component, and the ids live in the menu's shadow tree.
   */
  syncSurfaceAria() {
    // Not this.refs: the menu reports its active option while this component
    // is still rendering, before refs are set.
    const surface = this.template.querySelector(".od-surface");
    if (!surface) {
      return;
    }
    const refs = {
      "aria-controls": this.menuOpen ? this.menuListboxId : null,
      "aria-activedescendant": this.menuOpen ? this.menuActiveOptionId : null
    };
    for (const [name, value] of Object.entries(refs)) {
      if (value) {
        surface.setAttribute(name, value);
      } else {
        surface.removeAttribute(name);
      }
    }
  }

  get menu() {
    return this.template.querySelector("c-od-studio-tag-menu");
  }

  /** The collapsed caret in the surface, or null. */
  caret() {
    const sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) {
      return null;
    }
    const range = sel.getRangeAt(0);
    return this.surface && this.surface.contains(range.startContainer)
      ? range
      : null;
  }

  /** Opens the menu when the brace just typed makes `{{` before the caret. */
  openMenuAfterBraces() {
    const range = this.caret();
    if (!this.rootObject || this.readOnly || !range) {
      return;
    }
    const node = range.startContainer;
    const offset = range.startOffset;
    if (
      node.nodeType !== 3 ||
      offset < 2 ||
      node.nodeValue.slice(offset - 2, offset) !== "{{"
    ) {
      return;
    }
    this._menuAnchor = { node, offset: offset - 2 };
    this._menuQuery = undefined;
    this.menuListboxId = undefined;
    this.menuActiveOptionId = undefined;
    this.menuOpen = true;
    this.placeMenu(range);
    this.loadMenuFields();
    this.syncMenu();
  }

  loadMenuFields() {
    const token = ++this._menuLoad;
    this._menuFields = null;
    this.menuLoading = true;
    this.menuEmptyMessage = "No matching fields";
    loadFields(this.rootObject)
      .then((fields) => {
        if (token !== this._menuLoad) {
          return;
        }
        this._menuFields = (fields || []).filter((field) => !field.isChild);
        this.menuLoading = false;
        this.filterMenu();
      })
      .catch(() => {
        if (token !== this._menuLoad) {
          return;
        }
        this._menuFields = [];
        this.menuLoading = false;
        this.menuEmptyMessage = "Fields could not be loaded.";
        this.filterMenu();
      });
  }

  /**
   * The text typed after `{{`, or null when the caret has left it (moved before
   * it, into another node, or past a brace), which closes the menu.
   */
  menuQuery() {
    const anchor = this._menuAnchor;
    const range = this.caret();
    if (!anchor || !range || range.startContainer !== anchor.node) {
      return null;
    }
    const text = anchor.node.nodeValue || "";
    const end = range.startOffset;
    if (
      !anchor.node.isConnected ||
      end < anchor.offset + 2 ||
      text.slice(anchor.offset, anchor.offset + 2) !== "{{"
    ) {
      return null;
    }
    const query = text.slice(anchor.offset + 2, end);
    return /[{}]/.test(query) ? null : query;
  }

  syncMenu() {
    const query = this.menuQuery();
    if (query === null) {
      this.closeMenu();
      return;
    }
    if (query !== this._menuQuery) {
      this._menuQuery = query;
      this.filterMenu();
    }
  }

  filterMenu() {
    if (!this._menuFields) {
      this.menuItems = [];
      return;
    }
    this.menuItems = searchFields(this._menuFields, this._menuQuery)
      .slice(0, MAX_MENU_ITEMS)
      .map((field) => ({
        id: field.path,
        label: field.label,
        hint: field.path,
        tag: tagFor(field.path, field.type)
      }));
  }

  placeMenu(range) {
    let rect =
      typeof range.getBoundingClientRect === "function"
        ? range.getBoundingClientRect()
        : null;
    if (!rect || (!rect.height && !rect.left && !rect.top)) {
      const parent = range.startContainer.parentElement;
      rect = parent ? parent.getBoundingClientRect() : null;
    }
    if (rect) {
      this.menuTop = rect.bottom;
      this.menuLeft = rect.left;
      this.menuAnchorHeight = rect.height;
    }
  }

  closeMenu() {
    if (!this.menuOpen) {
      return;
    }
    this.menuOpen = false;
    this.menuItems = [];
    this._menuAnchor = null;
    this._menuQuery = undefined;
    this._menuFields = null;
    this._menuLoad++;
    this.menuListboxId = undefined;
    this.menuActiveOptionId = undefined;
    this.syncSurfaceAria();
  }

  /** Handles a key while the menu is open; true when the key was used. */
  handleMenuKey(event) {
    const menu = this.menu;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu();
      return true;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (menu) {
        menu.moveActive(event.key === "ArrowDown" ? 1 : -1);
      }
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      if (this.menuLoading) {
        // Nothing to choose yet; keep the typed text as it is.
        event.preventDefault();
        return true;
      }
      const item = menu ? menu.activeItem() : null;
      if (!item) {
        this.closeMenu();
        return false;
      }
      event.preventDefault();
      this.chooseMenuItem(item);
      return true;
    }
    return false;
  }

  handleMenuChoose(event) {
    this.chooseMenuItem(event.detail.item);
  }

  handleMenuActiveChange(event) {
    const menu = this.menu;
    this.menuListboxId = menu ? menu.listboxId : undefined;
    this.menuActiveOptionId = event.detail.optionId;
    this.syncSurfaceAria();
  }

  /** Replaces the typed `{{…` with the item's tag, as a chip. */
  chooseMenuItem(item) {
    const anchor = this._menuAnchor;
    const range = this.caret();
    const tag = item && item.tag;
    this.closeMenu();
    if (!tag || !anchor || !range || range.startContainer !== anchor.node) {
      return;
    }
    const typed = this.surface.ownerDocument.createRange();
    typed.setStart(anchor.node, anchor.offset);
    typed.setEnd(range.startContainer, range.startOffset);
    this._savedRange = typed;
    this.insertSnippet({ text: tag });
  }

  handleToolbarMousedown(event) {
    // Keep the caret in the surface while using the toolbar.
    event.preventDefault();
  }

  handleCommand(event) {
    const cmd = event.currentTarget.dataset.cmd;
    this.restoreSelection();
    if (BLOCK_COMMANDS[cmd]) {
      this.exec("formatBlock", BLOCK_COMMANDS[cmd]);
    } else if (INLINE_COMMANDS[cmd]) {
      this.exec(INLINE_COMMANDS[cmd]);
    } else if (cmd === "table") {
      this.insertHtml(tableHtml(2, 3));
      return;
    } else if (cmd === "pagebreak") {
      this.insertHtml(PAGE_BREAK_HTML);
      return;
    } else if (cmd === "header") {
      this.insertHtml(HEADER_HTML);
      return;
    } else if (cmd === "footer") {
      this.insertHtml(FOOTER_HTML);
      return;
    } else if (cmd === "image") {
      this.showImageForm = !this.showImageForm;
      this.imageError = null;
      return;
    }
    this.saveSelection();
    this.emitChange();
  }

  exec(command, arg) {
    if (typeof document.execCommand === "function") {
      document.execCommand(command, false, arg);
    }
  }

  handleImageUrl(event) {
    this.imageUrl = event.detail.value;
  }

  handleInsertImage() {
    const url = (this.imageUrl || "").trim();
    if (!isSafeImageUrl(url)) {
      this.imageError =
        "Use an https:// address, a path starting with /, or a merge tag.";
      return;
    }
    this.insertHtml(
      `<img src="${escapeHtml(url)}" alt="" style="max-width: 100%">`
    );
    this.imageUrl = "";
    this.showImageForm = false;
    this.imageError = null;
  }

  handleCancelImage() {
    this.showImageForm = false;
    this.imageError = null;
  }
}
