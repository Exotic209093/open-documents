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
});
