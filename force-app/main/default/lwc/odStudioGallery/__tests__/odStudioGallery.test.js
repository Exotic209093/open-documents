import { createElement } from "lwc";
import OdStudioGallery, { galleryPrefsKey } from "c/odStudioGallery";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";

const fs = require("fs");
const path = require("path");

jest.mock(
  "@salesforce/apex/ODTemplateController.listTemplates",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.listObjects",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.createTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock("c/odStudioNewTemplate", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const ROWS = [
  {
    id: "a00000000000001AAA",
    name: "Quote",
    rootObject: "Opportunity",
    description: "Customer quote",
    active: true,
    activeVersionNumber: 3,
    pageSize: "A4",
    orientation: "Portrait",
    lastEdited: "2026-12-10T09:00:00.000Z"
  },
  {
    id: "a00000000000002AAA",
    name: "Welcome letter",
    rootObject: "Contact",
    active: false,
    locked: true,
    activeVersionNumber: null,
    pageSize: "Letter",
    orientation: "Landscape",
    lastEdited: "2026-12-14T09:00:00.000Z"
  },
  {
    id: "a00000000000003AAA",
    name: "Statement",
    rootObject: "Invoice__c",
    objectLabel: "Billing invoice",
    description: null,
    active: true,
    activeVersionNumber: 1,
    hasDraft: true,
    lastEdited: "2026-12-01T09:00:00.000Z"
  }
];

/** ROWS newest edit first, the default order. */
const BY_EDITED = ["Welcome letter", "Quote", "Statement"];

function mount() {
  const el = createElement("c-od-studio-gallery", { is: OdStudioGallery });
  document.body.appendChild(el);
  return el;
}

const cards = (el) => [
  ...el.shadowRoot.querySelectorAll("c-od-studio-template-card")
];
const names = (el) => cards(el).map((card) => card.row.name);

const combobox = (el, cls) => el.shadowRoot.querySelector(cls);

function choose(el, cls, value) {
  combobox(el, cls).dispatchEvent(
    new CustomEvent("change", { detail: { value } })
  );
}

const summary = (el) =>
  el.shadowRoot.querySelector(".od-summary").textContent.trim();

function search(el, value) {
  const input = el.shadowRoot.querySelector(".od-search");
  input.value = value;
  input.dispatchEvent(new CustomEvent("change"));
}

describe("c-od-studio-gallery", () => {
  beforeEach(() => {
    window.localStorage.clear();
    listTemplates.mockResolvedValue(ROWS);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows page-shaped stencils, not a spinner, while loading", async () => {
    let resolve;
    listTemplates.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const el = mount();
    await flush();
    const desk = el.shadowRoot.querySelector(".od-desk");
    expect(desk.getAttribute("aria-busy")).toBe("true");
    const stencils = el.shadowRoot.querySelector(".od-stencils");
    expect(stencils.getAttribute("aria-hidden")).toBe("true");
    expect(stencils.querySelectorAll(".od-stencil-sheet").length).toBe(8);
    expect(el.shadowRoot.querySelector("lightning-spinner")).toBeNull();
    expect(el.shadowRoot.querySelector("[role='status']").textContent).toBe(
      "Loading templates"
    );

    resolve(ROWS);
    await flush();
    expect(desk.getAttribute("aria-busy")).toBe("false");
    expect(el.shadowRoot.querySelector(".od-stencils")).toBeNull();
    expect(names(el)).toEqual(BY_EDITED);
  });

  it("shows each template as a card in a list", async () => {
    const el = mount();
    await flush();
    const list = el.shadowRoot.querySelector("ul.od-cards");
    expect(list.getAttribute("aria-label")).toBe("Templates");
    const items = list.querySelectorAll(":scope > li");
    expect(items).toHaveLength(3);
    expect(cards(el)[0].row).toEqual(ROWS[1]);
    expect(el.shadowRoot.querySelector(".od-summary").textContent.trim()).toBe(
      "3 templates"
    );
  });

  it("renders 200 templates", async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      ...ROWS[0],
      id: `a0000000000${String(i).padStart(4, "0")}AAA`,
      name: `Template ${i}`
    }));
    listTemplates.mockResolvedValue(many);
    const el = mount();
    await flush();
    expect(cards(el)).toHaveLength(200);
  });

  it.each([
    ["by name", "welcome", ["Welcome letter"]],
    ["by object API name", "opportunity", ["Quote"]],
    ["by object label", "billing", ["Statement"]],
    ["by description", "customer", ["Quote"]],
    ["ignoring case and spaces", "  STATE ", ["Statement"]]
  ])("filters %s", async (_, term, expected) => {
    const el = mount();
    await flush();
    search(el, term);
    await flush();
    expect(names(el)).toEqual(expected);
    expect(el.shadowRoot.querySelector(".od-summary").textContent.trim()).toBe(
      `${expected.length} of 3 templates match`
    );
  });

  it("says when nothing matches and clears the search", async () => {
    const el = mount();
    await flush();
    search(el, "zebra");
    await flush();
    expect(cards(el)).toHaveLength(0);
    const line = el.shadowRoot.querySelector(".od-no-matches");
    expect(line.textContent).toContain("No templates match “zebra”.");

    const input = el.shadowRoot.querySelector(".od-search");
    input.focus = jest.fn();
    line.querySelector(".od-clear").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(el.shadowRoot.querySelector(".od-no-matches")).toBeNull();
    expect(names(el)).toHaveLength(3);
    expect(input.value).toBe("");
    expect(input.focus).toHaveBeenCalled();
  });

  it("shows an empty state with New template", async () => {
    listTemplates.mockResolvedValue([]);
    OdStudioNewTemplate.open.mockResolvedValue(undefined);
    const el = mount();
    await flush();
    const empty = el.shadowRoot.querySelector(".od-empty");
    expect(empty.textContent).toContain("No templates yet");
    expect(el.shadowRoot.querySelector(".od-cards")).toBeNull();
    expect(el.shadowRoot.querySelector(".od-no-matches")).toBeNull();
    const button = empty.querySelector(".od-empty-new");
    expect(button.label).toBe("New template");
    button.dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(OdStudioNewTemplate.open).toHaveBeenCalledTimes(1);
  });

  it("shows the reason for an error and retries", async () => {
    listTemplates.mockRejectedValueOnce({ body: { message: "No access" } });
    const el = mount();
    await flush();
    const alert = el.shadowRoot.querySelector(".od-error [role='alert']");
    expect(alert.textContent).toContain("Templates could not be loaded");
    expect(alert.textContent).toContain("No access");
    expect(el.shadowRoot.querySelector(".od-empty")).toBeNull();

    el.shadowRoot
      .querySelector(".od-retry")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(listTemplates).toHaveBeenCalledTimes(2);
    expect(el.shadowRoot.querySelector(".od-error")).toBeNull();
    expect(names(el)).toHaveLength(3);
  });

  it("reloads on refresh()", async () => {
    const el = mount();
    await flush();
    listTemplates.mockResolvedValue([ROWS[0]]);
    await el.refresh();
    await flush();
    expect(names(el)).toEqual(["Quote"]);
  });

  it("fires open from a card", async () => {
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("open", handler);
    // The card's name and sheet are one link; Enter on it is a click.
    cards(el)[0].shadowRoot.querySelector("a.od-open").click();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({ id: ROWS[1].id });
  });

  it("creates a template in the dialog, reloads and opens it", async () => {
    OdStudioNewTemplate.open.mockResolvedValue("a00000000000009AAA");
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("open", handler);
    el.shadowRoot
      .querySelector(".od-new")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(OdStudioNewTemplate.open).toHaveBeenCalledWith(
      expect.objectContaining({ size: "small", label: "New template" })
    );
    expect(listTemplates).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual({
      id: "a00000000000009AAA"
    });
  });

  it("does nothing when the dialog is cancelled", async () => {
    OdStudioNewTemplate.open.mockResolvedValue(undefined);
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("open", handler);
    el.shadowRoot
      .querySelector(".od-new")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(listTemplates).toHaveBeenCalledTimes(1);
    expect(handler).not.toHaveBeenCalled();
  });

  it("names its controls for keyboard and screen reader users", async () => {
    const el = mount();
    await flush();
    const input = el.shadowRoot.querySelector(".od-search");
    expect(input.label).toBe("Search templates");
    expect(input.type).toBe("search");
    const heading = el.shadowRoot.querySelector("h2");
    expect(heading.textContent).toBe("Templates");
    const section = el.shadowRoot.querySelector("section");
    expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(
      el.shadowRoot.querySelector(".od-summary").getAttribute("aria-live")
    ).toBe("polite");
    // Each card is a single link, so Tab moves card to card.
    for (const card of cards(el)) {
      expect(card.shadowRoot.querySelectorAll("a[href]")).toHaveLength(1);
    }
  });

  it("sorts by last edited, newest first, by default and by name on request", async () => {
    const el = mount();
    await flush();
    expect(combobox(el, ".od-sort").value).toBe("edited");
    expect(combobox(el, ".od-sort").options.map((o) => o.label)).toEqual([
      "Last edited",
      "Name"
    ]);
    expect(names(el)).toEqual(BY_EDITED);

    choose(el, ".od-sort", "name");
    await flush();
    expect(names(el)).toEqual(["Quote", "Statement", "Welcome letter"]);
  });

  it("puts templates without an edit date last", async () => {
    listTemplates.mockResolvedValue([
      { ...ROWS[0], lastEdited: null },
      ROWS[2]
    ]);
    const el = mount();
    await flush();
    expect(names(el)).toEqual(["Statement", "Quote"]);
  });

  it("offers only the objects that have templates, by label", async () => {
    const el = mount();
    await flush();
    expect(combobox(el, ".od-filter-object").options).toEqual([
      { label: "All objects", value: "" },
      { label: "Billing invoice", value: "Invoice__c" },
      { label: "Contact", value: "Contact" },
      { label: "Opportunity", value: "Opportunity" }
    ]);
  });

  it("filters by object", async () => {
    const el = mount();
    await flush();
    choose(el, ".od-filter-object", "Contact");
    await flush();
    expect(names(el)).toEqual(["Welcome letter"]);
    expect(summary(el)).toBe("1 of 3 templates match");
  });

  it.each([
    ["", BY_EDITED],
    ["live", ["Quote", "Statement"]],
    ["draft", ["Statement"]],
    ["unpublished", ["Welcome letter"]],
    ["inactive", ["Welcome letter"]]
  ])("filters by status %p", async (status, expected) => {
    const el = mount();
    await flush();
    expect(
      combobox(el, ".od-filter-status").options.map((o) => o.label)
    ).toEqual(["All", "Live", "Draft changes", "Not published", "Inactive"]);
    choose(el, ".od-filter-status", status);
    await flush();
    expect(names(el)).toEqual(expected);
  });

  it("combines filters with search and clears the filters", async () => {
    const el = mount();
    await flush();
    expect(el.shadowRoot.querySelector(".od-clear-filters")).toBeNull();
    choose(el, ".od-filter-status", "live");
    choose(el, ".od-filter-object", "Opportunity");
    search(el, "quote");
    await flush();
    expect(names(el)).toEqual(["Quote"]);

    search(el, "statement");
    await flush();
    expect(cards(el)).toHaveLength(0);
    const line = el.shadowRoot.querySelector(".od-no-matches");
    expect(line.textContent).toContain(
      "No templates match “statement” with these filters."
    );
    expect(line.querySelector(".od-clear-filters-inline")).not.toBeNull();

    const object = combobox(el, ".od-filter-object");
    object.focus = jest.fn();
    el.shadowRoot
      .querySelector(".od-clear-filters")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(object.value).toBe("");
    expect(combobox(el, ".od-filter-status").value).toBe("");
    expect(object.focus).toHaveBeenCalled();
    expect(el.shadowRoot.querySelector(".od-clear-filters")).toBeNull();
    // The search stays.
    expect(names(el)).toEqual(["Statement"]);
    expect(summary(el)).toBe("1 of 3 templates match");
  });

  it("says when the filters alone match nothing", async () => {
    listTemplates.mockResolvedValue([ROWS[0]]);
    const el = mount();
    await flush();
    choose(el, ".od-filter-status", "inactive");
    await flush();
    const line = el.shadowRoot.querySelector(".od-no-matches");
    expect(line.textContent).toContain("No templates match these filters.");
    expect(line.querySelector(".od-clear")).toBeNull();
    line
      .querySelector(".od-clear-filters-inline")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(names(el)).toEqual(["Quote"]);
  });

  it("remembers the filters and sort for the user", async () => {
    let el = mount();
    await flush();
    choose(el, ".od-filter-object", "Opportunity");
    choose(el, ".od-filter-status", "live");
    choose(el, ".od-sort", "name");
    await flush();
    expect(JSON.parse(window.localStorage.getItem(galleryPrefsKey()))).toEqual({
      object: "Opportunity",
      status: "live",
      sort: "name"
    });
    document.body.removeChild(el);

    el = mount();
    await flush();
    expect(combobox(el, ".od-filter-object").value).toBe("Opportunity");
    expect(combobox(el, ".od-filter-status").value).toBe("live");
    expect(combobox(el, ".od-sort").value).toBe("name");
    expect(names(el)).toEqual(["Quote"]);
  });

  it("ignores a remembered object that no longer has templates and bad values", async () => {
    window.localStorage.setItem(
      galleryPrefsKey(),
      JSON.stringify({ object: "Case", status: "bogus", sort: "size" })
    );
    const el = mount();
    await flush();
    expect(combobox(el, ".od-filter-object").value).toBe("");
    expect(combobox(el, ".od-filter-status").value).toBe("");
    expect(combobox(el, ".od-sort").value).toBe("edited");
    expect(names(el)).toEqual(BY_EDITED);
    expect(el.shadowRoot.querySelector(".od-clear-filters")).toBeNull();
  });

  it("works when storage is unavailable", async () => {
    const getItem = jest
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const setItem = jest
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    try {
      const el = mount();
      await flush();
      expect(names(el)).toEqual(BY_EDITED);
      choose(el, ".od-sort", "name");
      await flush();
      expect(names(el)).toEqual(["Quote", "Statement", "Welcome letter"]);
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it("does not load the rendering engine", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../odStudioGallery.js"),
      "utf8"
    );
    expect(source).not.toMatch(/c\/odDocify/);
  });
});
