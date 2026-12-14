import { createElement } from "lwc";
import OdStudioCodeEditor, {
  lineColumnAt,
  offsetOf
} from "c/odStudioCodeEditor";

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(value, errors) {
  const el = createElement("c-od-studio-code-editor", {
    is: OdStudioCodeEditor
  });
  el.value = value;
  if (errors) {
    el.errors = errors;
  }
  document.body.appendChild(el);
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

describe("c-od-studio-code-editor", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("maps offsets to lines and columns and back", () => {
    const text = "ab\ncde\nf";
    expect(lineColumnAt(text, 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumnAt(text, 5)).toEqual({ line: 2, column: 3 });
    expect(offsetOf(text, 2, 3)).toBe(5);
    expect(offsetOf(text, 99, 99)).toBe(text.length);
  });

  it("shows the value and the caret position", async () => {
    const el = mount("<p>\n  {{Name}}\n</p>");
    await flush();
    expect(area(el).value).toBe("<p>\n  {{Name}}\n</p>");
    area(el).setSelectionRange(8, 8);
    area(el).dispatchEvent(new CustomEvent("keyup"));
    await flush();
    expect(el.shadowRoot.querySelector(".od-position").textContent).toBe(
      "Ln 2, Col 5"
    );
  });

  it("indents with Tab and outdents with Shift+Tab", async () => {
    const el = mount("<p></p>");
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
    const el = mount("x");
    await flush();
    key(el, "Escape");
    const tab = key(el, "Tab");
    expect(tab.defaultPrevented).toBe(false);
    expect(area(el).value).toBe("x");
  });

  it("lists validation errors and jumps to them", async () => {
    const el = mount("line one\nline two {{#each}}\nline three", [
      { message: "Unclosed {{#each}}", line: 2, column: 10 }
    ]);
    await flush();
    const button = el.shadowRoot.querySelector(".od-error");
    expect(button.textContent).toContain(
      "Line 2, column 10: Unclosed {{#each}}"
    );
    button.click();
    await flush();
    expect(area(el).selectionStart).toBe(offsetOf(area(el).value, 2, 10));
    expect(el.shadowRoot.querySelector(".od-position").textContent).toBe(
      "Ln 2, Col 10"
    );
  });

  it("lists located warnings and jumps to them", async () => {
    const el = mount("p { margin: 0 }\n.a { display: flex }");
    el.warnings = [
      {
        message: "display: flex is ignored by the native renderer.",
        line: 2,
        column: 15,
        severity: "warning",
        count: 2
      },
      { message: "Not located", severity: "warning" },
      {
        message: "A note.",
        line: 1,
        column: 1,
        severity: "info",
        count: 1
      }
    ];
    await flush();
    expect(el.shadowRoot.querySelector(".od-errors")).toBeNull();
    const items = el.shadowRoot.querySelectorAll(".od-warning");
    expect(items).toHaveLength(2);
    expect(el.shadowRoot.querySelector(".od-warnings p").textContent).toBe(
      "2 native renderer warnings"
    );
    expect(items[0].textContent).toContain(
      "Line 2, column 15: display: flex is ignored by the native renderer. (2 places)"
    );
    expect(items[0].querySelector("lightning-icon").iconName).toBe(
      "utility:warning"
    );
    expect(items[1].querySelector("lightning-icon").iconName).toBe(
      "utility:info"
    );
    items[0].click();
    await flush();
    expect(area(el).selectionStart).toBe(offsetOf(area(el).value, 2, 15));
    el.warnings = null;
    await flush();
    expect(el.shadowRoot.querySelector(".od-warnings")).toBeNull();
  });

  it("inserts text at the caret", async () => {
    const el = mount("<p></p>");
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
    const el = mount("a");
    await flush();
    el.value = "b";
    expect(area(el).value).toBe("b");
  });
});
