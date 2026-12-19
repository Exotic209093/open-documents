import { createElement } from "lwc";
import OdStudioRail, { railTabOf, railTabs } from "c/odStudioRail";

const flush = () => Promise.resolve();

function mount(props = {}) {
  const el = createElement("c-od-studio-rail", { is: OdStudioRail });
  Object.assign(el, { open: true, tab: "fields", ...props });
  document.body.appendChild(el);
  return el;
}

const one = (el, sel) => el.shadowRoot.querySelector(sel);
const all = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

describe("railTabs", () => {
  it("lists Fields and Blocks, with Outline reserved between them", () => {
    expect(railTabs().map((t) => t.label)).toEqual(["Fields", "Blocks"]);
    expect(railTabs(true).map((t) => t.label)).toEqual([
      "Fields",
      "Outline",
      "Blocks"
    ]);
    expect(railTabOf("blocks")).toBe("blocks");
    expect(railTabOf("outline")).toBe("fields");
    expect(railTabOf("outline", true)).toBe("outline");
    expect(railTabOf("nope")).toBe("fields");
  });
});

describe("c-od-studio-rail", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("shows the tabs, a hide button and the active tab's panel when open", () => {
    const el = mount({ tab: "blocks" });
    const tabs = one(el, "c-od-studio-tabs");
    expect(tabs.tabs.map((t) => t.value)).toEqual(["fields", "blocks"]);
    expect(tabs.value).toBe("blocks");
    const body = one(el, '[role="tabpanel"]');
    expect(body.getAttribute("aria-label")).toBe("Blocks");
    expect(body.dataset.tab).toBe("blocks");
    expect(one(el, ".od-rail-hide").title).toBe("Hide resources");
    expect(one(el, ".od-strip")).toBeNull();
  });

  it("adds the Outline tab only when asked", () => {
    const el = mount({ outline: true });
    expect(one(el, "c-od-studio-tabs").tabs.map((t) => t.value)).toEqual([
      "fields",
      "outline",
      "blocks"
    ]);
  });

  it("switches tabs through select", () => {
    const el = mount();
    const onSelect = jest.fn();
    el.addEventListener("select", onSelect);
    one(el, "c-od-studio-tabs").dispatchEvent(
      new CustomEvent("select", { detail: { value: "blocks" } })
    );
    expect(onSelect.mock.calls[0][0].detail).toEqual({ tab: "blocks" });
  });

  it("hides, then returns focus to the strip button for the open tab", async () => {
    const el = mount({ tab: "blocks" });
    const onHide = jest.fn();
    el.addEventListener("hide", onHide);
    one(el, ".od-rail-hide").click();
    expect(onHide).toHaveBeenCalledTimes(1);
    el.open = false;
    await flush();
    const buttons = all(el, ".od-rail-button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Fields",
      "Blocks"
    ]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false"
    ]);
    expect(el.shadowRoot.activeElement).toBe(buttons[1]);
  });

  it("opens a tab from the strip and focuses the tabs", async () => {
    const el = mount({ open: false });
    const onSelect = jest.fn();
    el.addEventListener("select", onSelect);
    const blocks = one(el, '.od-rail-button[data-tab="blocks"]');
    expect(blocks.title).toBe("Show blocks");
    blocks.click();
    expect(onSelect.mock.calls[0][0].detail).toEqual({ tab: "blocks" });
    el.open = true;
    el.tab = "blocks";
    await flush();
    expect(el.shadowRoot.activeElement).toBe(one(el, "c-od-studio-tabs"));
  });

  it("returns focus to the tab on Escape inside the panel", () => {
    const el = mount();
    const tabs = one(el, "c-od-studio-tabs");
    const hide = one(el, ".od-rail-hide");
    const body = one(el, '[role="tabpanel"]');
    const escape = () => {
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true
      });
      return event;
    };
    hide.focus();
    body.dispatchEvent(escape());
    expect(el.shadowRoot.activeElement).toBe(tabs);
    // An Escape a child already handled (a menu closing) stays there.
    hide.focus();
    const handled = escape();
    handled.preventDefault();
    body.dispatchEvent(handled);
    expect(el.shadowRoot.activeElement).toBe(hide);
  });
});
