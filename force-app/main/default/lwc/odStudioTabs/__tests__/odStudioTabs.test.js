import { createElement } from "lwc";
import OdStudioTabs from "c/odStudioTabs";

const TABS = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta", title: "Second" },
  { value: "c", label: "Gamma" }
];

function mount(props = {}) {
  const el = createElement("c-od-studio-tabs", { is: OdStudioTabs });
  Object.assign(el, { tabs: TABS, value: "b", label: "Views", ...props });
  document.body.appendChild(el);
  return el;
}

const tabs = (el) => [...el.shadowRoot.querySelectorAll('[role="tab"]')];

describe("c-od-studio-tabs", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders a labelled tab list with one Tab stop on the selected tab", () => {
    const el = mount();
    const list = el.shadowRoot.querySelector('[role="tablist"]');
    expect(list.getAttribute("aria-label")).toBe("Views");
    const t = tabs(el);
    expect(t.map((b) => b.textContent.trim())).toEqual([
      "Alpha",
      "Beta",
      "Gamma"
    ]);
    expect(t.map((b) => b.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false"
    ]);
    expect(t.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    expect(t[1].title).toBe("Second");
  });

  it("selects the first tab when the value is unknown", () => {
    const el = mount({ value: "zzz" });
    expect(tabs(el)[0].getAttribute("aria-selected")).toBe("true");
  });

  it("fires select on click, but not for the selected tab", () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("select", handler);
    tabs(el)[1].click();
    expect(handler).not.toHaveBeenCalled();
    tabs(el)[2].click();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({ value: "c" });
  });

  it("moves with the arrow keys, Home and End, wrapping around", () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("select", handler);
    const key = (target, k) =>
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: k, cancelable: true })
      );
    const t = tabs(el);
    key(t[1], "ArrowRight");
    key(t[2], "ArrowRight");
    key(t[1], "ArrowLeft");
    key(t[1], "Home");
    key(t[1], "End");
    expect(handler.mock.calls.map((c) => c[0].detail.value)).toEqual([
      "c",
      "a",
      "a",
      "a",
      "c"
    ]);
    // Other keys are left alone.
    const tab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    t[1].dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it("focuses the selected tab", () => {
    const el = mount();
    el.focus();
    expect(el.shadowRoot.activeElement).toBe(tabs(el)[1]);
  });
});
