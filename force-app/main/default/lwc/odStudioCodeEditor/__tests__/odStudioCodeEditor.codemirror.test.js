import { createElement } from "lwc";
import OdStudioCodeEditor from "c/odStudioCodeEditor";
import { loadScript } from "lightning/platformResourceLoader";

const fs = require("fs");
const path = require("path");

const BUNDLE = fs.readFileSync(
  path.resolve(__dirname, "../../../staticresources/odCodeMirror.resource"),
  "utf8"
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function create(value, props = {}) {
  const el = createElement("c-od-studio-code-editor", {
    is: OdStudioCodeEditor
  });
  el.value = value;
  Object.assign(el, props);
  const edits = [];
  const carets = [];
  el.addEventListener("edit", (e) => edits.push(e.detail.value));
  el.addEventListener("caret", (e) => carets.push(e.detail));
  return { el, edits, carets };
}

const mirror = (el) => el.shadowRoot.querySelector("c-od-studio-code-mirror");
const viewOf = (el) =>
  window.ODCodeMirror.EditorView.findFromDOM(
    mirror(el).shadowRoot.querySelector(".cm-editor")
  );

describe("c-od-studio-code-editor with CodeMirror", () => {
  beforeAll(() => {
    const rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
    Range.prototype.getClientRects = () => [];
    Range.prototype.getBoundingClientRect = () => rect;
    document.execCommand = () => false;
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  // Runs first: until the bundle has loaded once, a failed load leaves the textarea.
  it("falls back to the textarea when the bundle can't load", async () => {
    loadScript.mockRejectedValueOnce(new Error("blocked"));
    const { el } = create("<p>Hi</p>");
    document.body.appendChild(el);
    await wait();
    expect(mirror(el)).toBeNull();
    expect(el.shadowRoot.querySelector("textarea").value).toBe("<p>Hi</p>");
  });

  it("shows CodeMirror once loaded and passes its events and calls on", async () => {
    loadScript.mockImplementation(() => {
      // eslint-disable-next-line no-new-func
      window.ODCodeMirror = new Function(`${BUNDLE};return ODCodeMirror;`)();
      return Promise.resolve();
    });
    const { el, edits, carets } = create("line one\nline two", {
      label: "Template HTML",
      rootObject: "Opportunity"
    });
    document.body.appendChild(el);
    // Before the bundle loads: a placeholder, and a jump waits for the editor.
    expect(el.shadowRoot.querySelector(".od-code_loading")).not.toBeNull();
    el.jumpTo(2, 3);
    await wait();
    await wait();

    const cm = mirror(el);
    expect(cm).not.toBeNull();
    expect(el.shadowRoot.querySelector("textarea")).toBeNull();
    expect(el.shadowRoot.querySelector(".od-code_loading")).toBeNull();
    expect(cm.label).toBe("Template HTML");
    expect(cm.helpText).toBe(
      "Type {{ to insert a field. Tab indents. Press Esc, then Tab, to leave."
    );
    expect(viewOf(el).state.selection.main.head).toBe(11);
    expect(carets[carets.length - 1]).toEqual({ line: 2, column: 3 });

    el.insertText("X");
    expect(edits).toEqual(["line one\nliXne two"]);
    expect(el.value).toBe("line one\nliXne two");

    el.problems = [
      { severity: "error", text: "Bad", line: 1, column: 1, located: true }
    ];
    await wait();
    expect(cm.problems).toHaveLength(1);
    expect(cm.shadowRoot.querySelector(".cm-lintRange-error").textContent).toBe(
      "line"
    );

    // The Studio sets the text (undo): CodeMirror follows without an edit event.
    el.value = "line one";
    await wait();
    expect(viewOf(el).state.doc.toString()).toBe("line one");
    expect(edits).toHaveLength(1);
  });

  describe("find and replace (#91)", () => {
    const TEXT =
      "<p>{{Account.Name}}</p>\n<p>{{account.name}}</p>\n<b>{{Account.Name}}</b>";
    const bar = (el) => el.shadowRoot.querySelector(".od-find");
    const $bar = (el, selector) => bar(el).querySelector(selector);
    const change = (input, detail) =>
      input.dispatchEvent(new CustomEvent("change", { detail }));
    const keyIn = (target, key, opts = {}) => {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        composed: true,
        cancelable: true,
        ...opts
      });
      target.dispatchEvent(event);
      return event;
    };
    const live = (el) =>
      el.shadowRoot.querySelector(".od-find-live").textContent;

    async function open(text = TEXT, props = {}) {
      const made = create(text, props);
      const edits = [];
      made.el.addEventListener("edit", (e) => edits.push(e.detail));
      document.body.appendChild(made.el);
      await wait();
      await wait();
      return { ...made, details: edits };
    }

    it("opens with Ctrl+F on the selection, counts, and moves with Enter and Shift+Enter", async () => {
      const { el } = await open();
      mirror(el).selectRange(5, 17);
      const content = mirror(el).shadowRoot.querySelector(".cm-content");
      const opened = keyIn(content, "f", { ctrlKey: true });
      expect(opened.defaultPrevented).toBe(true);
      await wait();
      expect(bar(el)).not.toBeNull();
      expect(bar(el).getAttribute("role")).toBe("search");
      expect($bar(el, ".od-find-query").value).toBe("Account.Name");
      expect($bar(el, ".od-find-count").textContent).toBe("1 of 3");
      expect(live(el)).toBe("Match 1 of 3");
      expect(
        mirror(el).shadowRoot.querySelectorAll(".od-cm-match")
      ).toHaveLength(3);

      const query = $bar(el, ".od-find-query");
      keyIn(query, "Enter");
      await wait();
      expect(mirror(el).selectedRange).toEqual({ from: 29, to: 41 });
      expect($bar(el, ".od-find-count").textContent).toBe("2 of 3");
      keyIn(query, "Enter", { shiftKey: true });
      keyIn(query, "Enter", { shiftKey: true });
      await wait();
      expect($bar(el, ".od-find-count").textContent).toBe("3 of 3");

      change($bar(el, ".od-find-case"), { checked: true });
      await wait();
      expect($bar(el, ".od-find-count").textContent).toBe("2 of 2");
      change(query, { value: "nothing" });
      await wait();
      expect($bar(el, ".od-find-count").textContent).toBe("No matches");
      expect($bar(el, ".od-find-next").disabled).toBe(true);
      expect($bar(el, ".od-find-replace-all").disabled).toBe(true);
    });

    it("replaces one match, then all over tags, each as one undo step", async () => {
      const { el, details } = await open();
      el.openFind(true);
      await wait();
      change($bar(el, ".od-find-query"), { value: "{{Account.Name}}" });
      change($bar(el, ".od-find-case"), { checked: true });
      change($bar(el, ".od-find-replace"), { value: "{{Account.Nickname}}" });
      await wait();
      expect($bar(el, ".od-find-count").textContent).toBe("1 of 2");

      keyIn($bar(el, ".od-find-replace"), "Enter");
      await wait();
      expect(el.value).toBe(
        "<p>{{Account.Nickname}}</p>\n<p>{{account.name}}</p>\n<b>{{Account.Name}}</b>"
      );
      expect(details[details.length - 1].step).toBe(true);
      expect($bar(el, ".od-find-count").textContent).toBe("1 of 1");

      change($bar(el, ".od-find-case"), { checked: false });
      change($bar(el, ".od-find-query"), { value: "{{account.name}}" });
      await wait();
      $bar(el, ".od-find-replace-all").click();
      await wait();
      expect(el.value).toBe(
        "<p>{{Account.Nickname}}</p>\n<p>{{Account.Nickname}}</p>\n<b>{{Account.Nickname}}</b>"
      );
      expect(details).toHaveLength(2);
      expect(details[1]).toEqual({ value: el.value, step: true });
      expect(live(el)).toBe("Replaced 2 matches.");
      expect($bar(el, ".od-find-count").textContent).toBe("No matches");
    });

    it("closes with Esc, clears the marks and keeps the template's undo out of the bar", async () => {
      const { el } = await open();
      el.openFind();
      await wait();
      change($bar(el, ".od-find-query"), { value: "p>" });
      await wait();
      const query = $bar(el, ".od-find-query");
      // The Studio listens for Ctrl+Z above the editor; the bar keeps it to itself.
      const above = jest.fn();
      document.body.addEventListener("keydown", above);
      keyIn(query, "z", { ctrlKey: true });
      document.body.removeEventListener("keydown", above);
      expect(above).not.toHaveBeenCalled();
      const esc = keyIn(query, "Escape");
      expect(esc.defaultPrevented).toBe(true);
      await wait();
      expect(bar(el)).toBeNull();
      expect(live(el)).toBe("");
      expect(mirror(el).shadowRoot.querySelector(".od-cm-match")).toBeNull();
      expect(mirror(el).selectedRange).toEqual({ from: 1, to: 3 });
    });

    it("finds but doesn't replace in a read-only editor", async () => {
      const { el } = await open(TEXT, { readOnly: true });
      el.openFind(true);
      await wait();
      change($bar(el, ".od-find-query"), { value: "Name" });
      await wait();
      expect($bar(el, ".od-find-count").textContent).toBe("1 of 3");
      expect($bar(el, ".od-find-replace")).toBeNull();
      expect($bar(el, ".od-find-replace-all")).toBeNull();
    });
  });
});
