import { createElement } from "lwc";
import OdStudioTemplateCard from "c/odStudioTemplateCard";

/** Height / width of the stage each sheet sits in (A4 portrait). */
const STAGE = 297 / 210;

const BASE = {
  id: "a00000000000001AAA",
  name: "Opportunity Quote",
  rootObject: "Opportunity",
  activeVersionNumber: 2,
  hasDraft: false,
  active: true,
  locked: false,
  pageSize: "A4",
  orientation: "Portrait"
};

function mount(row) {
  const el = createElement("c-od-studio-template-card", {
    is: OdStudioTemplateCard
  });
  el.row = row;
  document.body.appendChild(el);
  return el;
}

const states = (el) =>
  [...el.shadowRoot.querySelectorAll(".od-state")].map((li) => ({
    label: li.querySelector("span").textContent,
    icon: li.querySelector("lightning-icon").iconName
  }));

describe("c-od-studio-template-card", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.useRealTimers();
  });

  it("shows the name as a link, and the object", () => {
    const el = mount({ ...BASE, objectLabel: "Opportunity (custom label)" });
    const link = el.shadowRoot.querySelector("a.od-open");
    expect(link.querySelector(".od-name").textContent).toBe(
      "Opportunity Quote"
    );
    expect(el.shadowRoot.querySelector(".od-object").textContent).toBe(
      "Opportunity (custom label)"
    );
  });

  it("falls back to the API name when there is no object label", () => {
    const el = mount(BASE);
    expect(el.shadowRoot.querySelector(".od-object").textContent).toBe(
      "Opportunity"
    );
  });

  it.each([
    [{}, [["Live v2", "utility:success"]]],
    [{ hasDraft: true }, [["Live v2, draft changes", "utility:edit"]]],
    [
      { activeVersionNumber: null, hasDraft: true },
      [["Not published", "utility:dash"]]
    ],
    [
      { active: false },
      [
        ["Live v2", "utility:success"],
        ["Inactive", "utility:ban"]
      ]
    ],
    [
      { locked: true },
      [
        ["Live v2", "utility:success"],
        ["Locked", "utility:lock"]
      ]
    ],
    [
      { templateType: "Word", activeVersionNumber: null },
      [
        ["Word", "utility:file"],
        ["Not published", "utility:dash"]
      ]
    ],
    [{ templateType: "HTML" }, [["Live v2", "utility:success"]]]
  ])("shows state %j in words with an icon", (change, expected) => {
    const el = mount({ ...BASE, ...change });
    expect(states(el)).toEqual(
      expected.map(([label, icon]) => ({ label, icon }))
    );
  });

  it.each([
    ["A4", "Portrait", 297 / 210],
    ["A3", "Portrait", 420 / 297],
    ["Letter", "Portrait", 11 / 8.5],
    ["Legal", "Portrait", 14 / 8.5],
    ["A4", "Landscape", 210 / 297],
    ["A3", "Landscape", 297 / 420],
    ["Letter", "Landscape", 8.5 / 11],
    ["Legal", "Landscape", 8.5 / 14]
  ])(
    "gives a %s %s sheet the page's proportions",
    (pageSize, orientation, heightOverWidth) => {
      const el = mount({ ...BASE, pageSize, orientation });
      const sheet = el.shadowRoot.querySelector(".od-sheet");
      const width = parseFloat(sheet.style.width);
      const height = parseFloat(sheet.style.height);
      // The sheet fills the A4 portrait stage in one dimension.
      expect(Math.max(width, height)).toBe(100);
      expect(((height * STAGE) / width).toFixed(2)).toBe(
        heightOverWidth.toFixed(2)
      );
      const card = el.shadowRoot.querySelector(".od-card");
      expect(card.dataset.pageSize).toBe(pageSize);
      expect(card.dataset.orientation).toBe(orientation);
    }
  );

  it("treats an unknown page size as A4 portrait", () => {
    const el = mount({ ...BASE, pageSize: null, orientation: null });
    const sheet = el.shadowRoot.querySelector(".od-sheet");
    expect(sheet.style.width).toBe("100%");
    expect(sheet.style.height).toBe("100%");
  });

  it("draws a placeholder sheet with the name and three rules", () => {
    const el = mount(BASE);
    const placeholder = el.shadowRoot.querySelector(".od-placeholder");
    expect(placeholder.getAttribute("aria-hidden")).toBe("true");
    expect(placeholder.querySelector(".od-placeholder-name").textContent).toBe(
      "Opportunity Quote"
    );
    expect(placeholder.querySelectorAll(".od-rule")).toHaveLength(3);
    expect(el.shadowRoot.querySelector("img")).toBeNull();
  });

  it("shows a thumbnail as a decorative image over the placeholder", () => {
    const el = mount({ ...BASE, thumbnail: "data:image/png;base64,AAAA" });
    const sheet = el.shadowRoot.querySelector(".od-sheet");
    const img = sheet.querySelector("img.od-thumbnail");
    expect(img.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(img.getAttribute("alt")).toBe("");
    // Until it has loaded, the placeholder shows and the image is transparent.
    expect(sheet.querySelector(".od-placeholder")).not.toBeNull();
    expect(sheet.classList.contains("od-sheet_loaded")).toBe(false);
  });

  it("fades the thumbnail in once it has loaded", async () => {
    const el = mount({ ...BASE, thumbnail: "data:image/png;base64,AAAA" });
    const sheet = el.shadowRoot.querySelector(".od-sheet");
    const style = sheet.getAttribute("style");
    sheet.querySelector("img").dispatchEvent(new CustomEvent("load"));
    await Promise.resolve();
    expect(sheet.classList.contains("od-sheet_loaded")).toBe(true);
    // The sheet keeps its size: no layout change.
    expect(sheet.getAttribute("style")).toBe(style);
  });

  it("keeps the placeholder when the thumbnail fails to load", async () => {
    const el = mount({ ...BASE, thumbnail: "data:image/png;base64,AAAA" });
    el.shadowRoot.querySelector("img").dispatchEvent(new CustomEvent("error"));
    await Promise.resolve();
    expect(el.shadowRoot.querySelector("img")).toBeNull();
    const sheet = el.shadowRoot.querySelector(".od-sheet");
    expect(sheet.classList.contains("od-sheet_loaded")).toBe(false);
    expect(sheet.querySelector(".od-placeholder")).not.toBeNull();

    // A new thumbnail is tried again.
    el.row = { ...BASE, thumbnail: "data:image/png;base64,BBBB" };
    await Promise.resolve();
    expect(el.shadowRoot.querySelector("img").getAttribute("src")).toBe(
      "data:image/png;base64,BBBB"
    );
  });

  it("shows the last edit relative to now, with the full date as a title", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-15T12:00:00Z"));
    const el = mount({
      ...BASE,
      lastEdited: "2026-12-15T10:00:00.000Z",
      lastEditedByName: "Ana Ruiz"
    });
    const time = el.shadowRoot.querySelector(".od-edited time");
    expect(time.textContent).toBe("Edited 2 hours ago by Ana Ruiz");
    expect(time.getAttribute("datetime")).toBe("2026-12-15T10:00:00.000Z");
    expect(time.title).toMatch(/2026/);
  });

  it("leaves out the last edit when it is unknown", () => {
    const el = mount(BASE);
    expect(el.shadowRoot.querySelector(".od-edited")).toBeNull();
  });

  it("fires open from a click on the name", () => {
    const el = mount(BASE);
    const handler = jest.fn();
    el.addEventListener("open", handler);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    el.shadowRoot.querySelector(".od-name").dispatchEvent(click);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({ id: BASE.id });
    expect(click.defaultPrevented).toBe(true);
  });

  it("fires open from a click on the sheet", () => {
    const el = mount(BASE);
    const handler = jest.fn();
    el.addEventListener("open", handler);
    el.shadowRoot.querySelector(".od-sheet").click();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({ id: BASE.id });
  });

  it("is one link, named by the template, that opens it", () => {
    const el = mount(BASE);
    const handler = jest.fn();
    el.addEventListener("open", handler);
    const links = el.shadowRoot.querySelectorAll("a[href]");
    expect(links).toHaveLength(1);
    const link = links[0];
    // The placeholder is hidden from assistive technology, so the link's
    // accessible name is the template name alone.
    const visible = [...link.querySelectorAll("*")].filter(
      (node) =>
        !node.closest("[aria-hidden='true']") && node.children.length === 0
    );
    expect(visible.map((node) => node.textContent.trim()).join("")).toBe(
      "Opportunity Quote"
    );
    link.focus();
    expect(el.shadowRoot.activeElement).toBe(link);
    // Enter on a focused link is a click in the browser.
    link.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  describe("menu", () => {
    const menu = (el) => el.shadowRoot.querySelector("lightning-button-menu");
    const item = (el, cls) => el.shadowRoot.querySelector(`.${cls}`);
    const select = (el, value) =>
      menu(el).dispatchEvent(new CustomEvent("select", { detail: { value } }));

    it("is a button named for the template with the four actions", () => {
      const el = mount(BASE);
      expect(menu(el).alternativeText).toBe("Actions for Opportunity Quote");
      const items = [...el.shadowRoot.querySelectorAll("lightning-menu-item")];
      expect(items.map((i) => [i.label, i.value])).toEqual([
        ["Open", "open"],
        ["Duplicate", "duplicate"],
        ["Deactivate", "deactivate"],
        ["Open record", "record"]
      ]);
      expect(items.some((i) => i.disabled)).toBe(false);
      // The menu is outside the link, so the card is the link then the menu.
      expect(el.shadowRoot.querySelector("a.od-open").contains(menu(el))).toBe(
        false
      );
    });

    it("offers Activate for an inactive template", () => {
      const el = mount({ ...BASE, active: false });
      const activation = item(el, "od-menu-activation");
      expect(activation.label).toBe("Activate");
      expect(activation.value).toBe("activate");
    });

    it("fires open from Open", () => {
      const el = mount(BASE);
      const open = jest.fn();
      const action = jest.fn();
      el.addEventListener("open", open);
      el.addEventListener("action", action);
      select(el, "open");
      expect(open.mock.calls[0][0].detail).toEqual({ id: BASE.id });
      expect(action).not.toHaveBeenCalled();
    });

    it.each(["duplicate", "deactivate", "record"])(
      "fires action with %s",
      (value) => {
        const el = mount(BASE);
        const action = jest.fn();
        el.addEventListener("action", action);
        select(el, value);
        expect(action.mock.calls[0][0].detail).toEqual({
          id: BASE.id,
          action: value
        });
      }
    );

    it("disables Activate or Deactivate on a locked template the user cannot edit, saying why", () => {
      const el = mount({ ...BASE, locked: true, canEdit: false });
      const activation = item(el, "od-menu-activation");
      expect(activation.disabled).toBe(true);
      expect(activation.title).toContain("Manage Locked Templates");
      expect(item(el, "od-menu-duplicate").disabled).toBeFalsy();
      expect(item(el, "od-menu-record").disabled).toBeFalsy();
      const action = jest.fn();
      el.addEventListener("action", action);
      select(el, "deactivate");
      expect(action).not.toHaveBeenCalled();
    });

    it("keeps Activate or Deactivate on a locked template the user can edit", () => {
      const el = mount({ ...BASE, locked: true, canEdit: true });
      const activation = item(el, "od-menu-activation");
      expect(activation.disabled).toBe(false);
      expect(activation.title).toBeFalsy();
    });
  });

  it("renders without a row", () => {
    const el = mount(undefined);
    expect(el.shadowRoot.querySelector(".od-card")).not.toBeNull();
    expect(states(el)).toEqual([
      { label: "Not published", icon: "utility:dash" }
    ]);
  });
});
