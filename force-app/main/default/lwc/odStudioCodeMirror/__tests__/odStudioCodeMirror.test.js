import { createElement } from "lwc";
import OdStudioCodeMirror, {
  MAX_MATCHES,
  TAG_PATTERN,
  diagnosticsFor,
  findMatches,
  lineColumnAt,
  matchAtOrAfter,
  replaceMatches,
  loadCodeMirror,
  minimalChange,
  offsetOf,
  tagClass,
  tagQueryAt
} from "c/odStudioCodeMirror";
import { loadScript } from "lightning/platformResourceLoader";
import { clearFieldCache } from "c/odStudioFields";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";

jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const fs = require("fs");
const path = require("path");

// The real bundle, as the org serves it from the odCodeMirror static resource.
const BUNDLE = fs.readFileSync(
  path.resolve(__dirname, "../../../staticresources/odCodeMirror.resource"),
  "utf8"
);

const OPPORTUNITY = [
  { apiName: "Id", label: "Opportunity ID", type: "id", path: "Id" },
  { apiName: "Name", label: "Name", type: "string", path: "Name" },
  { apiName: "Amount", label: "Amount", type: "currency", path: "Amount" },
  {
    apiName: "OpportunityLineItems",
    label: "Opportunity Product",
    type: "child",
    relationshipName: "OpportunityLineItems",
    isChild: true
  }
];

// eslint-disable-next-line @lwc/lwc/no-async-operation
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check()` is true, for up to `ms`; a busy test run can be slow to settle. */
async function waitUntil(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) {
    // eslint-disable-next-line no-await-in-loop
    await wait(20);
  }
}

/**
 * CodeMirror ignores Enter on the completion list for `interactionDelay` (75 ms) after the list
 * opens or its results change, so a test waits a little longer than that before accepting.
 */
const COMPLETION_SETTLE_MS = 120;

const cmApi = () => window.ODCodeMirror;
const editorDom = (el) => el.shadowRoot.querySelector(".cm-editor");
const viewOf = (el) => cmApi().EditorView.findFromDOM(editorDom(el));
const content = (el) => el.shadowRoot.querySelector(".cm-content");

async function mount(value, props = {}) {
  const el = createElement("c-od-studio-code-mirror", {
    is: OdStudioCodeMirror
  });
  el.value = value;
  Object.assign(el, props);
  const edits = [];
  const carets = [];
  el.addEventListener("edit", (e) => edits.push(e.detail.value));
  el.addEventListener("caret", (e) => carets.push(e.detail));
  document.body.appendChild(el);
  await wait();
  return { el, edits, carets };
}

/** Types text at the caret as the browser's input would. */
function type(el, text) {
  const view = viewOf(el);
  for (const ch of text) {
    view.dispatch(view.state.replaceSelection(ch), {
      userEvent: "input.type"
    });
  }
}

// Key codes as a browser sends them: CodeMirror reads keyCode for Tab and Esc.
const KEY_CODES = { Tab: 9, Enter: 13, Escape: 27, ArrowRight: 39, z: 90 };

function key(el, k, opts = {}) {
  const event = new KeyboardEvent("keydown", {
    key: k,
    keyCode: KEY_CODES[k] || 0,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...opts
  });
  content(el).dispatchEvent(event);
  return event;
}

function select(el, anchor, head = anchor) {
  viewOf(el).dispatch({ selection: { anchor, head } });
}

describe("odStudioCodeMirror text helpers", () => {
  it("maps offsets to lines and columns and back", () => {
    const text = "ab\ncde\n";
    expect(lineColumnAt(text, 4)).toEqual({ line: 2, column: 2 });
    expect(offsetOf(text, 2, 2)).toBe(4);
    expect(offsetOf(text, 9, 9)).toBe(text.length);
    expect(tagQueryAt("<p>{{Acc", 8)).toEqual({ start: 3, term: "Acc" });
    expect(tagQueryAt("<p>{{{Acc", 9)).toBeNull();
  });

  it("matches whole merge tags only, never across a half-typed one", () => {
    const text = "{{d for {{Contact.FirstName}} and {{{Body}}} {{#each Items}}";
    expect(text.match(new RegExp(TAG_PATTERN.source, "g"))).toEqual([
      "{{Contact.FirstName}}",
      "{{{Body}}}",
      "{{#each Items}}"
    ]);
    expect(tagClass("{{Name}}")).toBe("od-cm-tag");
    expect(tagClass("{{#if X}}")).toBe("od-cm-tag od-cm-tag_block");
    expect(tagClass("{{~/each}}")).toBe("od-cm-tag od-cm-tag_block");
    expect(tagClass("{{else}}")).toBe("od-cm-tag od-cm-tag_block");
    expect(tagClass("{{elsewhere}}")).toBe("od-cm-tag");
    expect(tagClass("{{!-- note --}}")).toBe("od-cm-tag od-cm-tag_comment");
  });

  it("finds the smallest change between two texts", () => {
    expect(minimalChange("abc", "abc")).toBeNull();
    expect(minimalChange("<p>a</p>", "<p>ab</p>")).toEqual({
      from: 4,
      to: 4,
      insert: "b"
    });
    expect(minimalChange("aaaa", "aa")).toEqual({ from: 2, to: 4, insert: "" });
    expect(minimalChange("", "x")).toEqual({ from: 0, to: 0, insert: "x" });
  });

  it("finds plain text, with or without case, and replaces every match", () => {
    const text = "{{Account.Name}} and {{account.name}} and {{Account.NameX}}";
    expect(findMatches(text, "")).toEqual([]);
    expect(findMatches(text, "Account.Name", true)).toEqual([
      { from: 2, to: 14 },
      { from: 44, to: 56 }
    ]);
    expect(findMatches(text, "account.name")).toHaveLength(3);
    expect(findMatches("aaaa", "aa")).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 }
    ]);
    expect(findMatches("x".repeat(MAX_MATCHES + 5), "x")).toHaveLength(
      MAX_MATCHES
    );
    expect(
      replaceMatches(
        text,
        findMatches(text, "{{Account.Name}}", true),
        "{{Account.Nickname}}"
      )
    ).toBe("{{Account.Nickname}} and {{account.name}} and {{Account.NameX}}");
    const all = findMatches(text, "Account.Name", true);
    expect(matchAtOrAfter(all, 0)).toBe(0);
    expect(matchAtOrAfter(all, 3)).toBe(1);
    expect(matchAtOrAfter(all, 50)).toBe(0);
    expect(matchAtOrAfter([], 0)).toBe(-1);
  });

  it("turns located problems into marks over the tag or word", () => {
    const text = "<p>{{Nme}}</p>\n<b>x</b>";
    expect(
      diagnosticsFor(
        [
          {
            severity: "warning",
            text: "Line 1, column 4: Unknown field Nme",
            line: 1,
            column: 4,
            located: true
          },
          {
            severity: "error",
            text: "Bad",
            line: 2,
            column: 4,
            located: true
          },
          { severity: "error", text: "Somewhere", located: false },
          // The validator points at the field inside the tag: the whole tag is marked.
          { severity: "info", text: "Note", line: 1, column: 7, located: true }
        ],
        text
      )
    ).toEqual([
      { from: 3, to: 10, severity: "warning", message: "Unknown field Nme" },
      { from: 18, to: 19, severity: "error", message: "Bad" },
      { from: 3, to: 10, severity: "info", message: "Note" }
    ]);
    expect(
      diagnosticsFor(
        [{ severity: "error", text: "X", line: 1, column: 9, located: true }],
        "{{a}} b {{{Body}}}"
      )
    ).toEqual([{ from: 8, to: 18, severity: "error", message: "X" }]);
    expect(
      diagnosticsFor(
        [{ severity: "error", text: "X", line: 1, column: 7, located: true }],
        "{{a}} bc"
      )
    ).toEqual([{ from: 6, to: 8, severity: "error", message: "X" }]);
  });
});

describe("c-od-studio-code-mirror", () => {
  beforeAll(() => {
    // jsdom has no layout: CodeMirror measures ranges and may call execCommand.
    const rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
    Range.prototype.getClientRects = () => [];
    Range.prototype.getBoundingClientRect = () => rect;
    document.execCommand = () => false;
    loadScript.mockImplementation(() => {
      if (!window.ODCodeMirror) {
        // eslint-disable-next-line no-new-func
        window.ODCodeMirror = new Function(`${BUNDLE};return ODCodeMirror;`)();
      }
      return Promise.resolve();
    });
  });

  beforeEach(() => {
    clearFieldCache();
    describeFields.mockResolvedValue(OPPORTUNITY);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("loads the bundle once and runs in a native shadow root", async () => {
    const api = await loadCodeMirror({});
    expect(api).toBe(window.ODCodeMirror);
    const { el } = await mount("<p>Hi</p>", {
      label: "Template HTML",
      helpText: "Tab indents."
    });
    expect(el.shadowRoot).toBeInstanceOf(ShadowRoot);
    expect(el.shadowRoot.synthetic).toBeUndefined();
    expect(editorDom(el)).not.toBeNull();
    const help = el.shadowRoot.querySelector(".od-cm-help");
    expect(content(el).getAttribute("aria-label")).toBe("Template HTML");
    expect(content(el).getAttribute("aria-describedby")).toBe(help.id);
    expect(help.textContent).toBe("Tab indents.");
    // Line numbers and the lint gutter.
    expect(el.shadowRoot.querySelector(".cm-lineNumbers")).not.toBeNull();
    expect(el.shadowRoot.querySelector(".cm-gutter-lint")).not.toBeNull();
  });

  it("keeps the text byte for byte, CRLF included", async () => {
    const text = "<p>a</p>\r\n<p>b</p>\n\t{{#each X}}\r\n{{/each}}";
    const { el } = await mount(text);
    expect(viewOf(el).state.doc.toString()).toBe(text);
  });

  it("fires edit and caret as the author types, and not when the value is set", async () => {
    const { el, edits, carets } = await mount("<p></p>");
    select(el, 3);
    type(el, "ab");
    expect(edits).toEqual(["<p>a</p>", "<p>ab</p>"]);
    expect(carets[carets.length - 1]).toEqual({ line: 1, column: 6 });
    expect(el.value).toBe("<p>ab</p>");

    // The Studio sets the text (an undo): no edit, and the caret keeps its place.
    el.value = "<h1>x</h1>\n<p>ab</p>";
    await wait();
    expect(edits).toHaveLength(2);
    expect(viewOf(el).state.doc.toString()).toBe("<h1>x</h1>\n<p>ab</p>");
    expect(viewOf(el).state.selection.main.head).toBe(16);
  });

  it("marks merge tags as inner spans, with block tags apart", async () => {
    const { el } = await mount(
      '<td class="{{Css}}">{{d for {{Contact.FirstName}}</td>{{#each Items}}'
    );
    const marks = [...el.shadowRoot.querySelectorAll(".od-cm-tag")];
    expect(marks.map((m) => m.textContent)).toEqual([
      "{{Css}}",
      "{{Contact.FirstName}}",
      "{{#each Items}}"
    ]);
    expect(marks[2].classList).toContain("od-cm-tag_block");
    // The tag mark sits inside any syntax span, so its colour wins.
    marks.forEach((m) => {
      expect(m.querySelector("span")).toBeNull();
    });
  });

  it("indents with Tab, outdents with Shift+Tab and has no undo of its own", async () => {
    const { el, edits } = await mount("<p></p>");
    select(el, 3);
    expect(key(el, "Tab").defaultPrevented).toBe(true);
    expect(viewOf(el).state.doc.toString()).toBe("<p>  </p>");

    el.value = "  a\n  b";
    await wait();
    select(el, 0, 7);
    key(el, "Tab", { shiftKey: true });
    expect(viewOf(el).state.doc.toString()).toBe("a\nb");
    expect(edits[edits.length - 1]).toBe("a\nb");

    // Ctrl+Z and Ctrl+Enter are left to the Studio (its undo, its preview refresh).
    const undo = key(el, "z", { ctrlKey: true });
    expect(undo.defaultPrevented).toBe(false);
    expect(viewOf(el).state.doc.toString()).toBe("a\nb");
    expect(key(el, "Enter", { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it("lets keyboard users leave with Esc then Tab, whatever Esc did first", async () => {
    const { el } = await mount("x");
    select(el, 0, 1);
    key(el, "Escape");
    const leave = key(el, "Tab");
    expect(leave.defaultPrevented).toBe(false);
    expect(viewOf(el).state.doc.toString()).toBe("x");

    // Another key in between disarms it.
    key(el, "Escape");
    key(el, "ArrowRight");
    expect(key(el, "Tab").defaultPrevented).toBe(true);
  });

  it("only inserts what the author types: no closing tags", async () => {
    const { el } = await mount("<b");
    const view = viewOf(el);
    select(el, 2);
    const handlers = view.state.facet(cmApi().EditorView.inputHandler);
    const handled = handlers.some((h) =>
      h(view, 2, 2, ">", () => view.state.update({}))
    );
    expect(handled).toBe(false);
  });

  it("marks the Studio's problems in the text and the gutter", async () => {
    const { el } = await mount("<p>{{Nme}}</p>");
    el.problems = [
      {
        severity: "warning",
        text: "Line 1, column 4: Unknown field Nme",
        line: 1,
        column: 4,
        located: true
      }
    ];
    await wait();
    const range = el.shadowRoot.querySelector(".cm-lintRange-warning");
    expect(range).not.toBeNull();
    expect(range.textContent).toBe("{{Nme}}");
    expect(
      el.shadowRoot.querySelector(".cm-lint-marker-warning")
    ).not.toBeNull();

    el.problems = [];
    await wait();
    expect(el.shadowRoot.querySelector(".cm-lintRange-warning")).toBeNull();
  });

  it("completes fields after {{ and inserts the tag for the type", async () => {
    const { el, edits } = await mount("<p></p>", {
      rootObject: "Opportunity"
    });
    select(el, 3);
    type(el, "{{am");
    const items = () =>
      el.shadowRoot.querySelectorAll(".cm-tooltip-autocomplete li");
    await waitUntil(() => items().length === 2);
    await wait(COMPLETION_SETTLE_MS);
    const options = [...items()];
    // "am" matches Amount and Name; the child list is left out.
    expect(options.map((o) => o.textContent)).toEqual(["Amount", "Name"]);
    expect(describeFields).toHaveBeenCalledTimes(1);
    key(el, "Enter");
    expect(viewOf(el).state.doc.toString()).toBe("<p>{{currency Amount}}</p>");
    expect(edits[edits.length - 1]).toBe("<p>{{currency Amount}}</p>");
  });

  it("offers no fields in CSS, when read-only or without a root object", async () => {
    const css = await mount("", { language: "css", rootObject: "Opportunity" });
    type(css.el, "{{");
    const locked = await mount("", {
      readOnly: true,
      rootObject: "Opportunity"
    });
    type(locked.el, "{{");
    const none = await mount("");
    type(none.el, "{{");
    await wait(250);
    [css, locked, none].forEach(({ el }) => {
      expect(
        el.shadowRoot.querySelector(".cm-tooltip-autocomplete")
      ).toBeNull();
    });
    expect(describeFields).not.toHaveBeenCalled();
    expect(viewOf(locked.el).state.readOnly).toBe(true);
    // A read-only editor leaves Tab to the browser.
    expect(key(locked.el, "Tab").defaultPrevented).toBe(false);
  });

  it("inserts text at the caret and jumps to a line and column", async () => {
    const { el, edits, carets } = await mount("line one\nline two\nline three");
    select(el, 4, 8);
    el.insertText("{{Name}}");
    expect(viewOf(el).state.doc.toString()).toBe(
      "line{{Name}}\nline two\nline three"
    );
    expect(edits).toHaveLength(1);

    el.jumpTo(3, 6);
    expect(viewOf(el).state.selection.main.head).toBe(
      offsetOf(viewOf(el).state.doc.toString(), 3, 6)
    );
    expect(carets[carets.length - 1]).toEqual({ line: 3, column: 6 });
  });

  it("selects, marks and replaces ranges for find and replace", async () => {
    const { el, edits } = await mount("<p>{{Name}}</p><p>{{Name}}</p>");
    const ranges = [
      { from: 5, to: 9 },
      { from: 20, to: 24 }
    ];
    el.markMatches(ranges, 1);
    await wait();
    const marks = [...el.shadowRoot.querySelectorAll(".od-cm-match")];
    expect(marks.map((m) => m.textContent)).toEqual(["Name", "Name"]);
    expect(marks[1].classList).toContain("od-cm-match_current");
    el.selectRange(20, 24);
    expect(el.selectedRange).toEqual({ from: 20, to: 24 });

    const seen = [];
    el.addEventListener("edit", (e) => seen.push(e.detail));
    el.replaceRanges(ranges, "Title");
    expect(viewOf(el).state.doc.toString()).toBe(
      "<p>{{Title}}</p><p>{{Title}}</p>"
    );
    expect(seen).toEqual([
      { value: "<p>{{Title}}</p><p>{{Title}}</p>", step: true }
    ]);
    expect(edits).toHaveLength(1);
    el.markMatches([]);
    await wait();
    expect(el.shadowRoot.querySelector(".od-cm-match")).toBeNull();
  });

  it("removes the editor when disconnected", async () => {
    const { el } = await mount("x");
    const view = viewOf(el);
    document.body.removeChild(el);
    expect(view.dom.isConnected).toBe(false);
    expect(() => view.dispatch({})).not.toThrow();
  });
});
