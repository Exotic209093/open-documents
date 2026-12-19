import { LightningElement, api } from "lwc";
import { loadScript } from "lightning/platformResourceLoader";
import CODEMIRROR_URL from "@salesforce/resourceUrl/odCodeMirror";
import { loadFields, searchFields, tagFor } from "c/odStudioFields";
import {
  MAX_MATCHES,
  TAG_PATTERN,
  diagnosticsFor,
  findMatches,
  lineColumnAt,
  matchAtOrAfter,
  minimalChange,
  offsetOf,
  replaceMatches,
  tagClass,
  tagQueryAt
} from "./editorText";

export {
  MAX_MATCHES,
  TAG_PATTERN,
  diagnosticsFor,
  findMatches,
  lineColumnAt,
  matchAtOrAfter,
  minimalChange,
  offsetOf,
  replaceMatches,
  tagClass,
  tagQueryAt
};

export const INDENT = "  ";

/** Most fields the `{{` list shows at once; typing narrows the rest. */
export const MENU_LIMIT = 50;

/** Default key bindings the Studio uses itself (Ctrl/Cmd+Enter refreshes the preview). */
const STUDIO_KEYS = new Set(["Mod-Enter"]);

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph"]);

let loading = null;
let loaded = null;

/**
 * Loads the odCodeMirror static resource once per page.
 * @param {LightningElement} component the component that asks (loadScript needs one)
 * @returns {Promise<object|null>} the CodeMirror API, or null when it can't load
 */
export function loadCodeMirror(component) {
  if (loaded) {
    return Promise.resolve(loaded);
  }
  if (!loading) {
    loading = loadScript(component, CODEMIRROR_URL)
      .then(() => window.ODCodeMirror || null)
      .catch(() => null)
      .then((result) => {
        loaded = result;
        if (!result) {
          // A later editor tries again (a network failure may pass).
          loading = null;
        }
        return result;
      });
  }
  return loading;
}

/** The CodeMirror API once loaded, else null. */
export function codeMirrorApi() {
  return loaded;
}

/** Colours for syntax: every base tag is styled, so no default style shows through. */
function highlightStyle(cm) {
  const t = cm.tags;
  const v = (name) => `var(--od-cm-${name})`;
  return cm.HighlightStyle.define([
    { tag: t.comment, color: v("comment"), fontStyle: "italic" },
    { tag: t.name, color: v("ink") },
    { tag: [t.tagName, t.className, t.labelName], color: v("name") },
    { tag: [t.attributeName, t.propertyName], color: v("attribute") },
    { tag: t.literal, color: v("literal") },
    { tag: [t.attributeValue, t.string], color: v("literal") },
    { tag: [t.keyword, t.modifier], color: v("keyword") },
    { tag: [t.operator, t.punctuation], color: v("punctuation") },
    { tag: t.meta, color: v("comment") },
    { tag: t.content, color: v("ink") },
    { tag: t.heading, color: v("ink"), fontWeight: "bold" },
    { tag: t.link, color: v("name"), textDecoration: "underline" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.strong, fontWeight: "bold" },
    { tag: t.invalid, color: v("invalid") }
  ]);
}

/** Editor chrome from Studio colour roles, so it follows the org's theme and dark mode. */
function theme(cm) {
  return cm.EditorView.theme({
    "&": {
      height: "100%",
      color: "var(--od-ink)",
      backgroundColor: "var(--od-paper)",
      fontSize: "0.8125rem"
    },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      fontFamily: "var(--slds-g-font-family-monospace, monospace)",
      lineHeight: "1.5",
      overflow: "auto"
    },
    ".cm-content": { caretColor: "var(--od-ink)", padding: "0.25rem 0" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--od-ink)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      { backgroundColor: "var(--od-cm-selection)" },
    ".cm-gutters": {
      backgroundColor: "var(--od-desk)",
      color: "var(--od-ink-weak)",
      borderRight: "1px solid var(--od-line)"
    },
    ".cm-activeLineGutter": {
      backgroundColor: "var(--od-hover)",
      color: "var(--od-ink)"
    },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 0.5rem 0 0.75rem" },
    ".cm-matchingBracket": {
      backgroundColor: "var(--od-hover)",
      outline: "1px solid var(--od-border)"
    },
    ".cm-nonmatchingBracket": { color: "var(--od-cm-invalid)" },
    ".cm-specialChar": { color: "var(--od-cm-invalid)" },
    // Merge tags win over syntax colours: their marks are the inner spans.
    ".od-cm-tag, .od-cm-tag *": { color: "var(--od-cm-tag)" },
    ".od-cm-tag": {
      backgroundColor: "var(--od-cm-tag-wash)",
      borderRadius: "2px"
    },
    ".od-cm-tag_block, .od-cm-tag_block *": {
      color: "var(--od-cm-block)",
      fontWeight: "600"
    },
    ".od-cm-tag_comment, .od-cm-tag_comment *": {
      color: "var(--od-cm-comment)",
      fontStyle: "italic"
    },
    // Find and replace (#91): every match, and the current one stronger.
    ".od-cm-match": { backgroundColor: "var(--od-cm-match)" },
    ".od-cm-match_current": {
      backgroundColor: "var(--od-cm-match-current)",
      outline: "1px solid var(--od-cm-match-outline)"
    },
    ".cm-tooltip": {
      backgroundColor: "var(--od-paper)",
      color: "var(--od-ink)",
      border: "1px solid var(--od-border)",
      borderRadius: "var(--od-radius, 0.25rem)",
      boxShadow: "var(--od-shadow-page)"
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul": {
      fontFamily: "inherit",
      maxHeight: "16rem",
      minWidth: "16rem"
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
      padding: "0.25rem 0.5rem",
      lineHeight: "1.4"
    },
    ".cm-tooltip-autocomplete ul li[aria-selected]": {
      backgroundColor: "var(--od-action)",
      color: "var(--od-on-tag)"
    },
    ".cm-completionDetail": {
      marginLeft: "0.75rem",
      fontStyle: "normal",
      opacity: "0.8"
    },
    ".cm-diagnostic": { padding: "0.25rem 0.5rem" },
    ".cm-diagnostic-error": { borderLeftColor: "var(--od-error-text)" },
    ".cm-diagnostic-warning": { borderLeftColor: "var(--od-warning-text)" },
    ".cm-diagnostic-info": { borderLeftColor: "var(--od-action)" },
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--od-error-text)",
      textUnderlineOffset: "3px"
    },
    ".cm-lintRange-warning": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--od-warning-text)",
      textUnderlineOffset: "3px"
    },
    ".cm-lintRange-info": {
      backgroundImage: "none",
      textDecoration: "underline dotted var(--od-action)",
      textUnderlineOffset: "3px"
    }
  });
}

/** Marks every `{{…}}` tag; a high precedence makes the marks the inner spans. */
function tagMarks(cm) {
  const decorator = new cm.MatchDecorator({
    regexp: new RegExp(TAG_PATTERN.source, "g"),
    decoration: (match) => cm.Decoration.mark({ class: tagClass(match[0]) })
  });
  return cm.Prec.highest(
    cm.ViewPlugin.define(
      (view) => ({
        decorations: decorator.createDeco(view),
        update(update) {
          this.decorations = decorator.updateDeco(update, this.decorations);
        }
      }),
      { decorations: (plugin) => plugin.decorations }
    )
  );
}

/** Find and replace marks: one effect and field per loaded API. */
const matchStates = new WeakMap();
function matchState(cm) {
  if (!matchStates.has(cm)) {
    const setMatches = cm.StateEffect.define();
    const field = cm.StateField.define({
      create: () => cm.Decoration.none,
      update(marks, tr) {
        let next = marks.map(tr.changes);
        tr.effects.forEach((e) => {
          if (e.is(setMatches)) {
            next = e.value;
          }
        });
        return next;
      },
      provide: (f) => cm.EditorView.decorations.from(f)
    });
    matchStates.set(cm, { setMatches, field });
  }
  return matchStates.get(cm);
}

/** One `Annotation` type per loaded API, marking text the Studio set (not typed). */
const externalTypes = new WeakMap();
function externalType(cm) {
  if (!externalTypes.has(cm)) {
    externalTypes.set(cm, cm.Annotation.define());
  }
  return externalTypes.get(cm);
}

/**
 * CodeMirror 6 editor for template HTML or CSS (#426, C1). It runs in native shadow, as the
 * spike requires (docs/architecture.md, Code editor: CodeMirror 6); odStudioCodeEditor
 * wraps it and falls back to a textarea when the bundle can't load.
 *
 * Fires `edit` with { value } when the author changes the text and `caret` with
 * { line, column } (1-based) when the caret moves. Setting `value` never fires `edit`.
 * There is no CodeMirror history: Ctrl/Cmd+Z and Ctrl+Y reach the Studio, whose undo
 * covers every editor (#478).
 */
export default class OdStudioCodeMirror extends LightningElement {
  static shadowSupportMode = "native";

  @api label = "Code";
  @api language = "html";
  /** The visible help text, given again to assistive technology. */
  @api helpText = "";
  /** Object API name whose fields the `{{` list offers (HTML only). */
  @api rootObject;

  _value = "";
  _readOnly = false;
  _problems = [];
  _view = null;
  _cm = null;
  /** The editor's text as last seen, so setting the same value costs nothing. */
  _docText = "";
  _escapeTab = false;
  _pendingJump = null;
  _caret = { line: 1, column: 1 };
  _fields = null;
  _connected = false;

  @api
  get value() {
    return this._value;
  }
  set value(v) {
    this._value = v || "";
    this.syncDoc();
  }

  /** Shows the text without letting it be changed (a locked template, a past version). */
  @api
  get readOnly() {
    return this._readOnly;
  }
  set readOnly(v) {
    this._readOnly = !!v;
    if (this._view) {
      this._view.dispatch({
        effects: this._readOnlyConf.reconfigure(
          this._cm.EditorState.readOnly.of(this._readOnly)
        )
      });
    }
  }

  /** Problems for this editor's source (odStudioProblems problemList items), shown as marks. */
  @api
  get problems() {
    return this._problems;
  }
  set problems(v) {
    this._problems = Array.isArray(v) ? v : [];
    this.syncDiagnostics();
  }

  /** Inserts text at the caret, replacing any selection. */
  @api
  insertText(text) {
    const view = this._view;
    if (!view || !text || this._readOnly) {
      return;
    }
    view.dispatch(view.state.replaceSelection(text), {
      scrollIntoView: true,
      userEvent: "input"
    });
    view.focus();
  }

  /** Moves the caret to a 1-based line and column and scrolls it into view. */
  @api
  jumpTo(line, column) {
    const view = this._view;
    if (!view) {
      this._pendingJump = { line, column };
      return;
    }
    const at = offsetOf(this._docText, line, column);
    view.dispatch({
      selection: { anchor: at },
      effects: this._cm.EditorView.scrollIntoView(at, { y: "center" })
    });
    view.focus();
  }

  @api
  focus() {
    if (this._view) {
      this._view.focus();
    }
  }

  /** The selection as `{ from, to }` offsets, or null before the editor shows. */
  @api
  get selectedRange() {
    if (!this._view) {
      return null;
    }
    const { from, to } = this._view.state.selection.main;
    return { from, to };
  }

  /** Selects a range and scrolls it into view, leaving focus where it is (find). */
  @api
  selectRange(from, to) {
    const view = this._view;
    if (!view) {
      return;
    }
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: this._cm.EditorView.scrollIntoView(from, { y: "center" })
    });
  }

  /**
   * Replaces ranges with one text in one change (replace and Replace all). Fires `edit`
   * with `step: true`, so the Studio's undo takes it back in one step. The selection
   * goes to the end of the first replacement.
   */
  @api
  replaceRanges(ranges, insert) {
    const view = this._view;
    if (!view || this._readOnly || !ranges || !ranges.length) {
      return;
    }
    const text = String(insert || "");
    view.dispatch({
      changes: ranges.map((r) => ({ from: r.from, to: r.to, insert: text })),
      selection: { anchor: ranges[0].from + text.length },
      userEvent: "input.replace"
    });
  }

  /** Marks find matches (`{ from, to }`), the one at `current` stronger; [] clears them. */
  @api
  markMatches(ranges, current = -1) {
    const view = this._view;
    if (!view) {
      return;
    }
    const cm = this._cm;
    const marks = (ranges || [])
      .filter((r) => r.to > r.from)
      .map((r, i) =>
        cm.Decoration.mark({
          class:
            i === current ? "od-cm-match od-cm-match_current" : "od-cm-match"
        }).range(r.from, r.to)
      );
    view.dispatch({
      effects: matchState(cm).setMatches.of(cm.Decoration.set(marks, true))
    });
  }

  connectedCallback() {
    this._connected = true;
  }

  renderedCallback() {
    if (this._view || !this._connected) {
      return;
    }
    const cm = codeMirrorApi();
    if (cm) {
      this.mount(cm);
    } else {
      loadCodeMirror(this).then((result) => {
        if (result && this._connected && !this._view) {
          this.mount(result);
        }
      });
    }
  }

  disconnectedCallback() {
    this._connected = false;
    if (this._view) {
      this._view.destroy();
      this._view = null;
    }
  }

  mount(cm) {
    const host = this.refs.host;
    if (!host) {
      return;
    }
    this._cm = cm;
    this._readOnlyConf = new cm.Compartment();
    this._docText = this._value;
    this._view = new cm.EditorView({
      state: cm.EditorState.create({
        doc: this._value,
        extensions: this.extensions(cm)
      }),
      parent: host,
      root: this.template
    });
    this.syncDiagnostics();
    if (this._pendingJump) {
      const { line, column } = this._pendingJump;
      this._pendingJump = null;
      this.jumpTo(line, column);
    }
  }

  extensions(cm) {
    const help = this.refs.help;
    const attributes = {
      "aria-label": this.label,
      spellcheck: "false",
      autocorrect: "off",
      autocapitalize: "off"
    };
    if (help && help.id) {
      attributes["aria-describedby"] = help.id;
    }
    const indentTab = (view) => {
      if (view.state.readOnly) {
        return false;
      }
      if (view.state.selection.ranges.some((r) => !r.empty)) {
        return cm.indentMore(view);
      }
      view.dispatch(view.state.replaceSelection(INDENT), {
        scrollIntoView: true,
        userEvent: "input"
      });
      return true;
    };
    const outdentTab = (view) => !view.state.readOnly && cm.indentLess(view);
    return [
      // Esc always arms the Esc-then-Tab escape, before any other Esc binding runs.
      cm.Prec.highest(
        cm.EditorView.domEventHandlers({
          keydown: (event, view) => this.handleKeydown(event, view)
        })
      ),
      cm.EditorState.lineSeparator.of("\n"),
      cm.EditorState.tabSize.of(2),
      cm.indentUnit.of(INDENT),
      this._readOnlyConf.of(cm.EditorState.readOnly.of(this._readOnly)),
      cm.lineNumbers(),
      cm.highlightActiveLineGutter(),
      cm.highlightSpecialChars(),
      cm.bracketMatching(),
      this.language === "css" ? cm.css() : cm.html({ autoCloseTags: false }),
      cm.syntaxHighlighting(highlightStyle(cm)),
      tagMarks(cm),
      matchState(cm).field,
      cm.autocompletion({
        override: [(context) => this.complete(context)],
        icons: false,
        closeOnBlur: true,
        maxRenderedOptions: MENU_LIMIT
      }),
      cm.lintGutter(),
      cm.Prec.high(cm.keymap.of([{ key: "Tab", run: cm.acceptCompletion }])),
      cm.keymap.of([
        { key: "Tab", run: indentTab, shift: outdentTab },
        ...cm.defaultKeymap.filter((b) => !STUDIO_KEYS.has(b.key))
      ]),
      cm.EditorView.contentAttributes.of(attributes),
      cm.EditorView.updateListener.of((update) => this.handleUpdate(update)),
      theme(cm)
    ];
  }

  /**
   * Esc then Tab leaves the editor, as in today's editor: Esc arms the next Tab with no
   * time limit (whatever else Esc did), and any other key disarms it. Arming switches on
   * CodeMirror's Tab focus mode, so that Tab reaches the browser, which moves focus.
   */
  handleKeydown(event, view) {
    if (event.key === "Escape") {
      this._escapeTab = true;
      view.setTabFocusMode(true);
      return false;
    }
    if (!this._escapeTab || MODIFIER_KEYS.has(event.key)) {
      return false;
    }
    this._escapeTab = false;
    if (event.key === "Tab") {
      // Off again once this Tab has gone through CodeMirror's handlers.
      Promise.resolve().then(() => view.setTabFocusMode(false));
    } else {
      view.setTabFocusMode(false);
    }
    return false;
  }

  handleUpdate(update) {
    if (update.docChanged) {
      this._docText = update.state.doc.toString();
      const external = externalType(this._cm);
      const typed = update.transactions.some(
        (tr) => tr.docChanged && !tr.annotation(external)
      );
      if (typed) {
        this._value = this._docText;
        const detail = { value: this._value };
        if (update.transactions.some((tr) => tr.isUserEvent("input.replace"))) {
          detail.step = true;
        }
        this.dispatchEvent(new CustomEvent("edit", { detail }));
      }
    }
    if (update.docChanged || update.selectionSet) {
      const head = update.state.selection.main.head;
      const line = update.state.doc.lineAt(head);
      const pos = { line: line.number, column: head - line.from + 1 };
      if (pos.line !== this._caret.line || pos.column !== this._caret.column) {
        this._caret = pos;
        this.dispatchEvent(new CustomEvent("caret", { detail: pos }));
      }
    }
  }

  /** Puts the Studio's text in the editor with the smallest change, so the caret stays put. */
  syncDoc() {
    const view = this._view;
    if (!view || this._value === this._docText) {
      return;
    }
    const change = minimalChange(this._docText, this._value);
    if (change) {
      view.dispatch({
        changes: change,
        annotations: externalType(this._cm).of(true)
      });
    }
    this.syncDiagnostics();
  }

  syncDiagnostics() {
    const view = this._view;
    if (!view) {
      return;
    }
    view.dispatch(
      this._cm.setDiagnostics(
        view.state,
        diagnosticsFor(this._problems, this._docText)
      )
    );
  }

  get completionEnabled() {
    return this.language === "html" && !this._readOnly && !!this.rootObject;
  }

  /** The root object's fields, loaded once per object (again after a failure). */
  fieldsFor(objectName) {
    if (!this._fields || this._fields.object !== objectName) {
      const promise = loadFields(objectName).catch((e) => {
        this._fields = null;
        throw e;
      });
      this._fields = { object: objectName, promise };
    }
    return this._fields.promise;
  }

  /**
   * The `{{` completion source: after an opening `{{` (not `{{{`), lists the root
   * object's fields that match what follows it, as odStudioFields searches them, and
   * inserts the field's tag over the typed text and the rest of the tag.
   */
  async complete(context) {
    if (!this.completionEnabled) {
      return null;
    }
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const query = tagQueryAt(before, before.length);
    if (!query) {
      return null;
    }
    let fields;
    try {
      fields = await this.fieldsFor(this.rootObject);
    } catch {
      return null;
    }
    if (context.aborted) {
      return null;
    }
    const rest = /^[\w.]*(\}\})?/.exec(
      line.text.slice(context.pos - line.from)
    )[0];
    const options = searchFields(
      (fields || []).filter((f) => !f.isChild && f.type !== "child"),
      query.term
    )
      .slice(0, MENU_LIMIT)
      .map((f) => {
        const path = f.path || f.apiName;
        const label = f.label || path;
        return {
          label: path,
          displayLabel: label,
          detail: label === path ? undefined : path,
          apply: tagFor(path, f.type),
          type: "variable"
        };
      });
    if (!options.length) {
      return null;
    }
    return {
      from: line.from + query.start,
      to: context.pos + rest.length,
      options,
      filter: false
    };
  }
}
