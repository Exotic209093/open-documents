import { createElement } from "lwc";
import OdStudioRightPanel, { PANELS, panelOf } from "c/odStudioRightPanel";

function mount(panel) {
  const el = createElement("c-od-studio-right-panel", {
    is: OdStudioRightPanel
  });
  if (panel) {
    el.panel = panel;
  }
  document.body.appendChild(el);
  return el;
}

describe("c-od-studio-right-panel", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("knows the three panels and falls back to Preview", () => {
    expect(PANELS.map((p) => p.value)).toEqual([
      "preview",
      "details",
      "history"
    ]);
    expect(panelOf("history")).toBe("history");
    expect(panelOf("settings")).toBe("preview");
    expect(panelOf(undefined)).toBe("preview");
  });

  it("shows the tabs and names the tab panel after the active tab", () => {
    const el = mount("details");
    const tabs = el.shadowRoot.querySelector("c-od-studio-tabs");
    expect(tabs.tabs).toEqual(PANELS);
    expect(tabs.value).toBe("details");
    const body = el.shadowRoot.querySelector('[role="tabpanel"]');
    expect(body.getAttribute("aria-label")).toBe("Details");
    expect(body.dataset.panel).toBe("details");
  });

  it("forwards tab choices as select and the hide button as hide", () => {
    const el = mount();
    const select = jest.fn();
    const hide = jest.fn();
    el.addEventListener("select", select);
    el.addEventListener("hide", hide);
    el.shadowRoot
      .querySelector("c-od-studio-tabs")
      .dispatchEvent(
        new CustomEvent("select", { detail: { value: "history" } })
      );
    expect(select.mock.calls[0][0].detail).toEqual({ panel: "history" });
    const button = el.shadowRoot.querySelector(".od-panel-hide");
    expect(button.title).toBe("Hide side panel");
    button.click();
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it("offers focus and preset widths in the layout menu", async () => {
    const el = mount();
    const menu = el.shadowRoot.querySelector(".od-panel-layout");
    const items = Array.from(menu.querySelectorAll("lightning-menu-item"));
    expect(items.map((i) => i.value)).toEqual([
      "focus",
      "narrow",
      "standard",
      "wide"
    ]);
    expect(items[0].label).toBe("Focus panel");
    const layout = jest.fn();
    el.addEventListener("layout", layout);
    menu.dispatchEvent(
      new CustomEvent("select", { detail: { value: "wide" } })
    );
    expect(layout.mock.calls[0][0].detail).toEqual({ value: "wide" });

    el.focused = true;
    await Promise.resolve();
    const first = menu.querySelector("lightning-menu-item");
    expect(first.value).toBe("split");
    expect(first.label).toBe("Back to split view");
  });
});
