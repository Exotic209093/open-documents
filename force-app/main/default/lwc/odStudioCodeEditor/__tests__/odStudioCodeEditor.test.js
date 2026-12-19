import { createElement } from "lwc";
import OdStudioCodeEditor, {
  lineColumnAt,
  offsetOf,
  tagQueryAt
} from "c/odStudioCodeEditor";
import { clearFieldCache } from "c/odStudioFields";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";

jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const OPPORTUNITY = [
  { apiName: "Id", label: "Opportunity ID", type: "id", path: "Id" },
  { apiName: "Name", label: "Name", type: "string", path: "Name" },
  { apiName: "Amount", label: "Amount", type: "currency", path: "Amount" },
  {
    apiName: "CloseDate",
    label: "Close Date",
    type: "date",
    path: "CloseDate"
  },
  {
    apiName: "OpportunityLineItems",
    label: "Opportunity Product",
    type: "child",
    relationshipName: "OpportunityLineItems",
    isChild: true
  }
];

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Mounts an editor and waits for it to settle; in Jest CodeMirror doesn't load, so it's the textarea. */
async function mount(value, props = {}) {
  const el = createElement("c-od-studio-code-editor", {
    is: OdStudioCodeEditor
  });
  el.value = value;
  Object.assign(el, props);
  document.body.appendChild(el);
  await flush();
  return el;
}

const area = (el) => el.shadowRoot.querySelector("textarea");
const key = (el, k, opts = {}) => {
  const event = new KeyboardEvent("keydown", {
    key: k,
    cancelable: true,
    bubbles: true,
    ...opts
  });
  area(el).dispatchEvent(event);
  return event;
};

const menu = (el) => el.shadowRoot.querySelector("c-od-studio-tag-menu");
const optionLabels = (el) =>
  [...menu(el).shadowRoot.querySelectorAll(".od-option-label")].map(
    (o) => o.textContent
  );

/** Types text at the caret a character at a time, firing input for each like a browser. */
async function type(el, text) {
  const ta = area(el);
  for (const ch of text) {
    const at = ta.selectionStart;
    ta.value = ta.value.slice(0, at) + ch + ta.value.slice(ta.selectionEnd);
    ta.setSelectionRange(at + 1, at + 1);
    ta.dispatchEvent(new CustomEvent("input"));
    // eslint-disable-next-line no-await-in-loop
    await flush();
  }
  await flush();
}

/** An editor for an Opportunity template with the caret at the end. */
async function mountOpportunity(value = "<p></p>", at = 3, props = {}) {
  const el = await mount(value, { rootObject: "Opportunity", ...props });
  await flush();
  area(el).setSelectionRange(at, at);
  return el;
}

describe("c-od-studio-code-editor", () => {
  beforeEach(() => {
    describeFields.mockResolvedValue(OPPORTUNITY);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    clearFieldCache();
    jest.clearAllMocks();
  });

  it("maps offsets to lines and columns and back", () => {
    const text = "ab\ncde\nf";
    expect(lineColumnAt(text, 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumnAt(text, 5)).toEqual({ line: 2, column: 3 });
    expect(offsetOf(text, 2, 3)).toBe(5);
    expect(offsetOf(text, 99, 99)).toBe(text.length);
  });

  it("shows the value and reports the caret position", async () => {
    const el = await mount("<p>\n  {{Name}}\n</p>");
    await flush();
    const caret = jest.fn();
    el.addEventListener("caret", caret);
    expect(area(el).value).toBe("<p>\n  {{Name}}\n</p>");
    area(el).setSelectionRange(8, 8);
    area(el).dispatchEvent(new CustomEvent("keyup"));
    await flush();
    expect(caret.mock.calls.at(-1)[0].detail).toEqual({ line: 2, column: 5 });
    // Unchanged positions are not reported again.
    area(el).dispatchEvent(new CustomEvent("keyup"));
    expect(caret).toHaveBeenCalledTimes(1);
  });

  it("indents with Tab and outdents with Shift+Tab", async () => {
    const el = await mount("<p></p>");
    await flush();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    area(el).setSelectionRange(3, 3);
    const tab = key(el, "Tab");
    expect(tab.defaultPrevented).toBe(true);
    expect(area(el).value).toBe("<p>  </p>");
    expect(handler.mock.calls[0][0].detail.value).toBe("<p>  </p>");

    area(el).value = "  a\n  b";
    area(el).setSelectionRange(0, 7);
    key(el, "Tab", { shiftKey: true });
    expect(area(el).value).toBe("a\nb");
  });

  it("lets keyboard users leave with Esc then Tab", async () => {
    const el = await mount("x");
    await flush();
    key(el, "Escape");
    const tab = key(el, "Tab");
    expect(tab.defaultPrevented).toBe(false);
    expect(area(el).value).toBe("x");
  });

  it("jumps to a line and column and reports the caret", async () => {
    const el = await mount("line one\nline two {{#each}}\nline three");
    await flush();
    const caret = jest.fn();
    el.addEventListener("caret", caret);
    el.jumpTo(2, 10);
    expect(area(el).selectionStart).toBe(offsetOf(area(el).value, 2, 10));
    expect(caret.mock.calls.at(-1)[0].detail).toEqual({ line: 2, column: 10 });
    expect(el.shadowRoot.querySelector(".od-errors")).toBeNull();
  });

  it("inserts text at the caret", async () => {
    const el = await mount("<p></p>");
    await flush();
    area(el).setSelectionRange(3, 3);
    area(el).dispatchEvent(new CustomEvent("click"));
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    el.insertText("{{Name}}");
    expect(area(el).value).toBe("<p>{{Name}}</p>");
    expect(handler).toHaveBeenCalled();
  });

  it("updates when the parent changes the value", async () => {
    const el = await mount("a");
    await flush();
    el.value = "b";
    expect(area(el).value).toBe("b");
  });

  it("finds the tag being typed at the caret", () => {
    expect(tagQueryAt("<p>{{am", 7)).toEqual({ start: 3, term: "am" });
    expect(tagQueryAt("{{", 2)).toEqual({ start: 0, term: "" });
    expect(tagQueryAt("{{Account.Na", 12)).toEqual({
      start: 0,
      term: "Account.Na"
    });
    expect(tagQueryAt("{{{Body", 7)).toBeNull();
    expect(tagQueryAt("{{Name}} x", 10)).toBeNull();
    expect(tagQueryAt("{{#each", 7)).toBeNull();
    expect(tagQueryAt("{{a b", 5)).toBeNull();
  });

  it("opens the field menu when {{ is typed in HTML", async () => {
    const el = await mountOpportunity();
    await type(el, "{");
    expect(menu(el)).toBeNull();
    await type(el, "{");
    expect(menu(el)).not.toBeNull();
    expect(describeFields).toHaveBeenCalledWith({
      objectApiName: "Opportunity"
    });
    // Child relationships are left out; system fields come last.
    expect(optionLabels(el)).toEqual([
      "Name",
      "Amount",
      "Close Date",
      "Opportunity ID"
    ]);
    const ta = area(el);
    expect(ta.getAttribute("aria-expanded")).toBe("true");
    expect(ta.getAttribute("aria-autocomplete")).toBe("list");
    expect(ta.getAttribute("aria-controls")).toBe(menu(el).listboxId);
    expect(ta.getAttribute("aria-activedescendant")).toBe(
      menu(el).activeItem().optionId
    );
    expect(el.shadowRoot.activeElement || ta).toBe(ta);
  });

  it("filters as the author types and inserts the tag for the type with Enter", async () => {
    const el = await mountOpportunity();
    const handler = jest.fn();
    el.addEventListener("edit", handler);
    await type(el, "{{am");
    expect(optionLabels(el)[0]).toBe("Amount");
    const enter = key(el, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    await flush();
    expect(area(el).value).toBe("<p>{{currency Amount}}</p>");
    expect(area(el).selectionStart).toBe("<p>{{currency Amount}}".length);
    expect(handler.mock.calls.at(-1)[0].detail.value).toBe(
      "<p>{{currency Amount}}</p>"
    );
    expect(menu(el)).toBeNull();
    expect(area(el).getAttribute("aria-expanded")).toBeNull();
    expect(area(el).getAttribute("aria-activedescendant")).toBeNull();
  });

  it("moves with the arrow keys and inserts with Tab", async () => {
    const el = await mountOpportunity();
    await type(el, "{{");
    key(el, "ArrowDown");
    key(el, "ArrowDown");
    await flush();
    expect(menu(el).activeItem().label).toBe("Close Date");
    expect(area(el).getAttribute("aria-activedescendant")).toBe(
      menu(el).activeItem().optionId
    );
    key(el, "ArrowUp");
    key(el, "ArrowUp");
    const tab = key(el, "Tab");
    expect(tab.defaultPrevented).toBe(true);
    await flush();
    expect(area(el).value).toBe("<p>{{Name}}</p>");
  });

  it("replaces the rest of a tag after the caret", async () => {
    const el = await mountOpportunity("<p>Due}}</p>", 3);
    await type(el, "{{clo");
    key(el, "Enter");
    await flush();
    expect(area(el).value).toBe("<p>{{date CloseDate}}</p>");
  });

  it("inserts the option the author clicks", async () => {
    const el = await mountOpportunity();
    await type(el, "{{");
    const options = menu(el).shadowRoot.querySelectorAll('[role="option"]');
    options[2].click();
    await flush();
    expect(area(el).value).toBe("<p>{{date CloseDate}}</p>");
    expect(menu(el)).toBeNull();
  });

  it("closes with Escape and keeps the typed text", async () => {
    const el = await mountOpportunity();
    await type(el, "{{am");
    const esc = key(el, "Escape");
    expect(esc.defaultPrevented).toBe(true);
    await flush();
    expect(menu(el)).toBeNull();
    expect(area(el).value).toBe("<p>{{am</p>");
    // Closed again: Tab indents, and Esc then Tab still leaves the editor.
    expect(key(el, "Tab").defaultPrevented).toBe(true);
    key(el, "Escape");
    expect(key(el, "Tab").defaultPrevented).toBe(false);
  });

  it("closes when the caret moves out of the tag or the editor loses focus", async () => {
    const el = await mountOpportunity();
    await type(el, "{{");
    area(el).setSelectionRange(0, 0);
    area(el).dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(menu(el)).toBeNull();

    area(el).setSelectionRange(5, 5);
    area(el).dispatchEvent(new CustomEvent("click"));
    await flush();
    // Moving back does not re-open it; only typing does.
    expect(menu(el)).toBeNull();
    await type(el, "N");
    expect(menu(el)).toBeNull();

    await type(el, " {{");
    expect(menu(el)).not.toBeNull();
    area(el).dispatchEvent(new CustomEvent("blur"));
    await flush();
    expect(menu(el)).toBeNull();
  });

  it("says when no field matches and when fields can't load", async () => {
    const el = await mountOpportunity();
    await type(el, "{{zzz");
    expect(
      menu(el).shadowRoot.querySelector(".od-tag-menu-note").textContent
    ).toBe("No matching fields");
    // Enter with nothing to choose closes the menu and types as usual.
    expect(key(el, "Enter").defaultPrevented).toBe(false);
    await flush();
    expect(menu(el)).toBeNull();

    clearFieldCache();
    describeFields.mockRejectedValue(new Error("boom"));
    const failing = await mountOpportunity("", 0, { rootObject: "Account" });
    await type(failing, "{{");
    expect(
      menu(failing).shadowRoot.querySelector(".od-tag-menu-note").textContent
    ).toBe("Fields couldn't load. Type {{ again to try again.");
  });

  it("finds and replaces in the textarea too, each replace one step", async () => {
    const el = await mount("a {{Name}} b {{Name}}");
    const details = [];
    el.addEventListener("edit", (e) => details.push(e.detail));
    area(el).setSelectionRange(4, 8);
    key(el, "f", { ctrlKey: true });
    await flush();
    const bar = el.shadowRoot.querySelector(".od-find");
    expect(bar.querySelector(".od-find-query").value).toBe("Name");
    expect(bar.querySelector(".od-find-count").textContent).toBe("1 of 2");
    expect([area(el).selectionStart, area(el).selectionEnd]).toEqual([4, 8]);
    bar.querySelector(".od-find-next").click();
    await flush();
    expect([area(el).selectionStart, area(el).selectionEnd]).toEqual([15, 19]);
    bar
      .querySelector(".od-find-replace")
      .dispatchEvent(new CustomEvent("change", { detail: { value: "Title" } }));
    bar.querySelector(".od-find-replace-all").click();
    await flush();
    expect(area(el).value).toBe("a {{Title}} b {{Title}}");
    expect(details).toEqual([{ value: "a {{Title}} b {{Title}}", step: true }]);
    bar.querySelector(".od-find-close").click();
    await flush();
    expect(el.shadowRoot.querySelector(".od-find")).toBeNull();
  });

  it("has no field menu in CSS, when read-only or without a root object", async () => {
    const css = await mountOpportunity("", 0, { language: "css" });
    await type(css, "{{");
    expect(menu(css)).toBeNull();
    expect(area(css).getAttribute("aria-expanded")).toBeNull();

    const locked = await mountOpportunity("", 0, { readOnly: true });
    await type(locked, "{{");
    expect(menu(locked)).toBeNull();

    const none = await mountOpportunity("", 0, { rootObject: null });
    await type(none, "{{");
    expect(menu(none)).toBeNull();
    expect(describeFields).not.toHaveBeenCalled();
  });
});
