import { createElement } from "lwc";
import OdStudioTagMenu from "c/odStudioTagMenu";
import { placeMenu, GAP } from "../placement";

const ITEMS = [
  { id: "Name", label: "Account Name", hint: "Name", group: "Fields" },
  {
    id: "Contacts",
    label: "Contacts",
    hint: "List",
    icon: "utility:table",
    group: "Related lists"
  },
  {
    id: "Owner.Name",
    label: "Owner Name",
    hint: "Owner.Name",
    group: "Fields"
  },
  { id: "Industry", label: "Industry", group: "Fields" }
];

function mount(props = {}) {
  const el = createElement("c-od-studio-tag-menu", { is: OdStudioTagMenu });
  Object.assign(el, { items: ITEMS }, props);
  document.body.appendChild(el);
  return el;
}

const options = (el) => [...el.shadowRoot.querySelectorAll('[role="option"]')];
const selected = (el) =>
  options(el)
    .filter((o) => o.getAttribute("aria-selected") === "true")
    .map((o) => o.dataset.id);

describe("c-od-studio-tag-menu", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.restoreAllMocks();
  });

  it("groups options under headings in the order the groups first appear", () => {
    const el = mount();
    const groups = [...el.shadowRoot.querySelectorAll(".od-tag-menu-group")];
    expect(
      groups.map((g) => g.querySelector(".od-tag-menu-heading").textContent)
    ).toEqual(["Fields", "Related lists"]);
    expect(
      [...groups[0].querySelectorAll('[role="option"]')].map(
        (o) => o.dataset.id
      )
    ).toEqual(["Name", "Owner.Name", "Industry"]);
    for (const group of groups) {
      expect(group.getAttribute("role")).toBe("group");
      const heading = group.querySelector(".od-tag-menu-heading");
      expect(group.getAttribute("aria-labelledby")).toBe(heading.id);
    }
  });

  it("shows ungrouped options without a heading or group role", () => {
    const el = mount({ items: [{ id: "a", label: "A" }] });
    const group = el.shadowRoot.querySelector(".od-tag-menu-group");
    expect(group.getAttribute("role")).toBe("presentation");
    expect(group.hasAttribute("aria-labelledby")).toBe(false);
    expect(el.shadowRoot.querySelector(".od-tag-menu-heading")).toBeNull();
  });

  it("renders a labelled listbox of options that never take focus", () => {
    const el = mount({ label: "Fields" });
    const listbox = el.shadowRoot.querySelector('[role="listbox"]');
    expect(listbox.getAttribute("aria-label")).toBe("Fields");
    expect(el.listboxId).toBe(listbox.id);
    expect(el.shadowRoot.querySelectorAll("[tabindex]")).toHaveLength(0);
    const first = options(el)[0];
    expect(first.querySelector(".od-option-label").textContent).toBe(
      "Account Name"
    );
    expect(first.querySelector(".od-option-hint").textContent).toBe("Name");
    // Display order: Name, Owner.Name, Industry, then Contacts.
    expect(options(el)[2].querySelector(".od-option-hint")).toBeNull();
    expect(options(el)[0].querySelector("lightning-icon")).toBeNull();
    const icon = options(el)[3].querySelector("lightning-icon");
    expect(icon.iconName).toBe("utility:table");
  });

  it("keeps focus in the editor when an option is pressed", () => {
    const el = mount();
    const event = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true
    });
    options(el)[0].dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("makes the first option active when active-id is missing or unknown", async () => {
    const el = mount();
    expect(el.activeItem().id).toBe("Name");
    expect(selected(el)).toEqual(["Name"]);
    el.activeId = "Gone";
    await Promise.resolve();
    expect(el.activeItem().id).toBe("Name");
  });

  it("follows active-id from the parent", async () => {
    const el = mount({ activeId: "Industry" });
    expect(selected(el)).toEqual(["Industry"]);
    el.activeId = "Contacts";
    await Promise.resolve();
    expect(selected(el)).toEqual(["Contacts"]);
    expect(el.activeId).toBe("Contacts");
  });

  it("moves the active option in display order and wraps at both ends", async () => {
    const el = mount();
    expect(el.moveActive(1).id).toBe("Owner.Name");
    expect(el.moveActive(1).id).toBe("Industry");
    // Contacts comes last: its group appears after Fields.
    expect(el.moveActive(1).id).toBe("Contacts");
    expect(el.moveActive(1).id).toBe("Name");
    expect(el.moveActive(-1).id).toBe("Contacts");
    await Promise.resolve();
    expect(selected(el)).toEqual(["Contacts"]);
    expect(el.moveActive(-5).id).toBe("Industry");
  });

  it("gives options ids derived from the item id that survive a re-render", async () => {
    const el = mount({ items: [...ITEMS, { id: "Has space", label: "X" }] });
    const before = options(el).map((o) => o.id);
    expect(before[0]).toMatch(/^option-Name/);
    expect(before[1]).toMatch(/^option-Owner\.Name/);
    expect(before[4]).toMatch(/^option-Has_space/);
    expect(new Set(before).size).toBe(before.length);
    el.moveActive(1);
    await Promise.resolve();
    expect(options(el).map((o) => o.id)).toEqual(before);
    expect(el.activeItem().optionId).toBe(before[1]);
  });

  it("tells the parent which option id is active", async () => {
    const el = createElement("c-od-studio-tag-menu", { is: OdStudioTagMenu });
    el.items = ITEMS;
    const handler = jest.fn();
    el.addEventListener("activechange", handler);
    document.body.appendChild(el);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({
      id: "Name",
      optionId: options(el)[0].id
    });
    el.moveActive(1);
    await Promise.resolve();
    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler.mock.calls[1][0].detail.id).toBe("Owner.Name");
    expect(handler.mock.calls[1][0].detail.optionId).toBe(options(el)[1].id);
    el.items = [];
    await Promise.resolve();
    expect(handler.mock.calls[2][0].detail).toEqual({
      id: undefined,
      optionId: undefined
    });
  });

  it("fires choose with the clicked item", () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("choose", handler);
    options(el)[3].click();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({
      id: "Contacts",
      item: ITEMS[1]
    });
  });

  it("shows the empty message when there are no options", () => {
    const el = mount({ items: [], emptyMessage: "No fields match" });
    expect(el.shadowRoot.querySelector(".od-tag-menu-note").textContent).toBe(
      "No fields match"
    );
    expect(options(el)).toHaveLength(0);
    expect(el.activeItem()).toBeNull();
    expect(el.moveActive(1)).toBeNull();
  });

  it("shows loading instead of the options", () => {
    const el = mount({ loading: true });
    const note = el.shadowRoot.querySelector(".od-tag-menu-note");
    expect(note.textContent).toBe("Loading…");
    expect(note.getAttribute("role")).toBe("status");
    expect(
      el.shadowRoot.querySelector('[role="listbox"]').getAttribute("aria-busy")
    ).toBe("true");
    expect(options(el)).toHaveLength(0);
    expect(el.activeItem()).toBeNull();
  });

  it("opens below the caret when it fits", () => {
    const el = mount({ top: 100, left: 40, anchorHeight: 20 });
    const menu = el.shadowRoot.querySelector(".od-tag-menu");
    expect(menu.dataset.placement).toBe("below");
    expect(menu.style.top).toBe(`${100 + GAP}px`);
    expect(menu.style.left).toBe("40px");
  });

  it("flips above the caret line near the bottom edge", () => {
    jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ height: 200, width: 320 });
    const bottom = window.innerHeight - 10;
    const el = mount({ top: bottom, left: 40, anchorHeight: 20 });
    const menu = el.shadowRoot.querySelector(".od-tag-menu");
    expect(menu.dataset.placement).toBe("above");
    expect(menu.style.top).toBe(`${bottom - 20 - GAP - 200}px`);
  });

  it("moves with the caret when only top, left or anchor-height change", async () => {
    jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ height: 200, width: 320 });
    const el = mount({ top: 100, left: 40, anchorHeight: 20 });
    const menu = el.shadowRoot.querySelector(".od-tag-menu");
    el.top = 200;
    el.left = 80;
    await Promise.resolve();
    expect(menu.dataset.placement).toBe("below");
    expect(menu.style.top).toBe(`${200 + GAP}px`);
    expect(menu.style.left).toBe("80px");
    // Same items, caret near the bottom edge: the flip is re-evaluated.
    const bottom = window.innerHeight - 10;
    el.top = bottom;
    await Promise.resolve();
    expect(menu.dataset.placement).toBe("above");
    expect(menu.style.top).toBe(`${bottom - 20 - GAP - 200}px`);
    el.anchorHeight = 30;
    await Promise.resolve();
    expect(menu.style.top).toBe(`${bottom - 30 - GAP - 200}px`);
    expect(el.top).toBe(bottom);
    expect(el.left).toBe(80);
    expect(el.anchorHeight).toBe(30);
  });

  it("keeps the active option while the items are filtered", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("activechange", handler);
    el.moveActive(2);
    await Promise.resolve();
    expect(selected(el)).toEqual(["Industry"]);
    expect(handler).toHaveBeenCalledTimes(1);
    // A subset that still has the active item: it stays active, no event.
    el.items = [ITEMS[3], ITEMS[0]];
    await Promise.resolve();
    expect(selected(el)).toEqual(["Industry"]);
    expect(el.activeItem().id).toBe("Industry");
    expect(handler).toHaveBeenCalledTimes(1);
    // A subset without it: the first option becomes active and the parent is told.
    el.items = [ITEMS[2], ITEMS[1]];
    await Promise.resolve();
    expect(selected(el)).toEqual(["Owner.Name"]);
    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler.mock.calls[1][0].detail).toEqual({
      id: "Owner.Name",
      optionId: options(el)[0].id
    });
  });
});

describe("placeMenu", () => {
  const viewport = { viewportHeight: 600, viewportWidth: 800 };

  it("opens below the caret when there is room", () => {
    expect(
      placeMenu({
        top: 100,
        left: 50,
        anchorHeight: 20,
        menuHeight: 200,
        menuWidth: 320,
        ...viewport
      })
    ).toEqual({ top: 100 + GAP, left: 50, placement: "below" });
  });

  it("opens above the caret line when it does not fit below", () => {
    expect(
      placeMenu({
        top: 550,
        left: 50,
        anchorHeight: 20,
        menuHeight: 200,
        menuWidth: 320,
        ...viewport
      })
    ).toEqual({ top: 530 - GAP - 200, left: 50, placement: "above" });
  });

  it("stays below when there is even less room above", () => {
    expect(
      placeMenu({
        top: 60,
        left: 50,
        anchorHeight: 20,
        menuHeight: 580,
        menuWidth: 320,
        ...viewport
      }).placement
    ).toBe("below");
  });

  it("keeps the menu inside the right and left edges", () => {
    const base = { top: 100, menuHeight: 100, menuWidth: 320, ...viewport };
    expect(placeMenu({ ...base, left: 700 }).left).toBe(800 - 320 - GAP);
    expect(placeMenu({ ...base, left: -10 }).left).toBe(GAP);
  });
});
