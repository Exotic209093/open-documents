import { createElement } from "lwc";
import OdStudioGallery, { galleryPrefsKey } from "c/odStudioGallery";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import getImage from "@salesforce/apex/ODFileImageController.getImage";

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
jest.mock(
  "@salesforce/apex/ODTemplateController.saveSettings",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
  const Navigate = Symbol("Navigate");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate](pageReference, replace) {
        mockNavigate(pageReference, replace);
      }
    };
  NavigationMixin.Navigate = Navigate;
  return { NavigationMixin };
});
jest.mock(
  "@salesforce/apex/ODSampleInstaller.installSamples",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODFileImageController.getImage",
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

/** Stands in for IntersectionObserver; tests say which cells are in view. */
class FakeObserver {
  static instances = [];
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    FakeObserver.instances.push(this);
  }
  observe(target) {
    this.targets.add(target);
  }
  unobserve(target) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
}

/** Reports the cells for these version Ids as in view (or out of view). */
function scroll(versionIds, isIntersecting = true) {
  for (const observer of FakeObserver.instances) {
    const entries = [...observer.targets]
      .filter((target) => versionIds.includes(target.dataset.thumbnail))
      .map((target) => ({ target, isIntersecting }));
    if (entries.length) {
      observer.callback(entries);
    }
  }
}

let nextVersion = 0;
/** Version Ids unique to each test, as thumbnails are cached for the page. */
const versionIds = (count) =>
  Array.from(
    { length: count },
    () => `068${String(nextVersion++).padStart(12, "0")}AAA`
  );

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const PNG = { mimeType: "image/png", base64: "iVBORw0KGgo=" };
const thumbnailOf = (el, index) => cards(el)[index].row.thumbnail;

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

  it("installs the samples from the empty state and reloads", async () => {
    listTemplates.mockResolvedValueOnce([]).mockResolvedValueOnce(ROWS);
    let resolve;
    installSamples.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const el = mount();
    await flush();
    const toast = jest.fn();
    el.addEventListener("lightning__showtoast", toast);

    const empty = el.shadowRoot.querySelector(".od-empty");
    const install = empty.querySelector(".od-install");
    expect(install.label).toBe("Install sample templates");
    expect(install.variant).toBe("brand");
    expect(empty.querySelector(".od-empty-new").variant).not.toBe("brand");
    install.dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(installSamples).toHaveBeenCalledTimes(1);
    expect(install.disabled).toBe(true);
    expect(install.label).toBe("Installing samples");
    expect(empty.querySelector("[role='status']").textContent).toBe(
      "Installing sample templates"
    );

    resolve({ created: 5, createdNames: [], skipped: [] });
    await flush();
    await flush();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0].detail).toEqual({
      title: "Sample templates installed",
      message: "5 sample templates are ready in Template Studio.",
      variant: "success"
    });
    expect(listTemplates).toHaveBeenCalledTimes(2);
    expect(el.shadowRoot.querySelector(".od-empty")).toBeNull();
    expect(names(el)).toHaveLength(3);
  });

  it("shows why the samples could not be installed", async () => {
    listTemplates.mockResolvedValue([]);
    installSamples.mockRejectedValue({
      body: { message: "Insufficient access" }
    });
    const el = mount();
    await flush();
    const toast = jest.fn();
    el.addEventListener("lightning__showtoast", toast);
    const install = el.shadowRoot.querySelector(".od-install");
    install.dispatchEvent(new CustomEvent("click"));
    await flush();
    await flush();

    const alert = el.shadowRoot.querySelector(".od-install-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Samples could not be installed");
    expect(alert.textContent).toContain("Insufficient access");
    expect(toast).not.toHaveBeenCalled();
    expect(listTemplates).toHaveBeenCalledTimes(1);
    expect(install.disabled).toBe(false);
    expect(install.label).toBe("Install sample templates");

    installSamples.mockResolvedValue({ created: 0 });
    install.dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(el.shadowRoot.querySelector(".od-install-error")).toBeNull();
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

  it("focuses the search on focus()", async () => {
    const el = mount();
    await flush();
    const input = el.shadowRoot.querySelector(".od-search");
    const focus = jest.spyOn(input, "focus");
    el.focus();
    expect(focus).toHaveBeenCalledTimes(1);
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

  it("passes on the Word file a new template was started from", async () => {
    const file = { name: "Quote.docx", size: 2048 };
    OdStudioNewTemplate.open.mockResolvedValue({
      id: "a00000000000009AAA",
      file
    });
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("open", handler);
    el.shadowRoot
      .querySelector(".od-new")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(handler.mock.calls[0][0].detail).toEqual({
      id: "a00000000000009AAA",
      file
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

  describe("card menu", () => {
    async function mountWithToasts() {
      const el = mount();
      const toasts = [];
      el.addEventListener("lightning__showtoast", (e) => toasts.push(e.detail));
      await flush();
      return { el, toasts };
    }

    /** The card of ROWS[index]: the gallery sorts by last edit, not ROWS order. */
    function cardOf(el, index) {
      return cards(el).find((c) => c.row.id === ROWS[index].id);
    }

    function act(el, index, action) {
      cardOf(el, index).dispatchEvent(
        new CustomEvent("action", {
          detail: { id: ROWS[index].id, action }
        })
      );
    }

    it("duplicates in the New template dialog, then reloads and opens the copy", async () => {
      OdStudioNewTemplate.open.mockResolvedValue("a00000000000009AAA");
      const { el, toasts } = await mountWithToasts();
      const handler = jest.fn();
      el.addEventListener("open", handler);
      act(el, 2, "duplicate");
      await flush();
      expect(OdStudioNewTemplate.open).toHaveBeenCalledWith(
        expect.objectContaining({
          heading: "Duplicate template",
          source: {
            id: ROWS[2].id,
            name: "Statement",
            rootObject: "Invoice__c",
            objectLabel: "Billing invoice"
          }
        })
      );
      expect(toasts).toEqual([
        expect.objectContaining({
          title: "Template duplicated",
          variant: "success"
        })
      ]);
      expect(listTemplates).toHaveBeenCalledTimes(2);
      expect(handler.mock.calls[0][0].detail).toEqual({
        id: "a00000000000009AAA"
      });
    });

    it("does nothing when the duplicate dialog is cancelled", async () => {
      OdStudioNewTemplate.open.mockResolvedValue(undefined);
      const { el, toasts } = await mountWithToasts();
      const handler = jest.fn();
      el.addEventListener("open", handler);
      act(el, 0, "duplicate");
      await flush();
      expect(toasts).toEqual([]);
      expect(handler).not.toHaveBeenCalled();
      expect(listTemplates).toHaveBeenCalledTimes(1);
    });

    it("deactivates a template and updates its card", async () => {
      saveSettings.mockResolvedValue(undefined);
      const { el, toasts } = await mountWithToasts();
      act(el, 0, "deactivate");
      await flush();
      expect(saveSettings).toHaveBeenCalledWith({
        templateId: ROWS[0].id,
        settings: { Active__c: false }
      });
      expect(cardOf(el, 0).row.active).toBe(false);
      expect(toasts).toEqual([
        expect.objectContaining({
          title: "Template deactivated",
          variant: "success"
        })
      ]);
      expect(listTemplates).toHaveBeenCalledTimes(1);
    });

    it("activates a template", async () => {
      saveSettings.mockResolvedValue(undefined);
      const { el, toasts } = await mountWithToasts();
      act(el, 1, "activate");
      await flush();
      expect(saveSettings).toHaveBeenCalledWith({
        templateId: ROWS[1].id,
        settings: { Active__c: true }
      });
      expect(cardOf(el, 1).row.active).toBe(true);
      expect(toasts[0]).toEqual(
        expect.objectContaining({
          title: "Template activated",
          message: "Welcome letter is now active.",
          variant: "success"
        })
      );
    });

    it("shows why activation failed and leaves the card as it was", async () => {
      saveSettings.mockRejectedValue({
        body: {
          message:
            'Template "Welcome letter" is locked. Only users with the Manage Locked Templates permission can change it.'
        }
      });
      const { el, toasts } = await mountWithToasts();
      act(el, 1, "activate");
      await flush();
      expect(cardOf(el, 1).row.active).toBe(false);
      expect(toasts).toEqual([
        expect.objectContaining({
          title: "Template could not be activated",
          message: expect.stringContaining("is locked"),
          variant: "error"
        })
      ]);
    });

    it("opens the Document Template record", async () => {
      const { el } = await mountWithToasts();
      act(el, 0, "record");
      await flush();
      expect(mockNavigate).toHaveBeenCalledWith(
        {
          type: "standard__recordPage",
          attributes: { recordId: ROWS[0].id, actionName: "view" }
        },
        undefined
      );
    });

    it("opens a template from the menu's Open", async () => {
      const el = mount();
      await flush();
      const handler = jest.fn();
      el.addEventListener("open", handler);
      cardOf(el, 0)
        .shadowRoot.querySelector("lightning-button-menu")
        .dispatchEvent(
          new CustomEvent("select", { detail: { value: "open" } })
        );
      expect(handler.mock.calls[0][0].detail).toEqual({ id: ROWS[0].id });
    });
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

  describe("thumbnails", () => {
    const original = window.IntersectionObserver;

    beforeEach(() => {
      FakeObserver.instances = [];
      window.IntersectionObserver = FakeObserver;
    });

    afterEach(() => {
      window.IntersectionObserver = original;
    });

    function rowsWithThumbnails(count) {
      return versionIds(count).map((thumbnailVersionId, i) => ({
        ...ROWS[0],
        id: `a0000000000${String(i).padStart(4, "0")}AAA`,
        name: `Template ${i}`,
        thumbnailVersionId
      }));
    }

    it("requests images only for the cards in view, a few at a time", async () => {
      // Six cards in view and six below the fold. The count doesn't change what is
      // checked, and mounting real cards is the slow part: with 200 this test took
      // over 2 s alone and passed the 5 s timeout on a busy machine (#462).
      const rows = rowsWithThumbnails(12);
      listTemplates.mockResolvedValue(rows);
      const requests = [];
      getImage.mockImplementation(() => {
        const request = deferred();
        requests.push(request);
        return request.promise;
      });
      const el = mount();
      await flush();
      expect(cards(el)).toHaveLength(12);
      expect(getImage).not.toHaveBeenCalled();

      const onScreen = rows.slice(0, 6).map((r) => r.thumbnailVersionId);
      scroll(onScreen);
      expect(getImage).toHaveBeenCalledTimes(3);

      requests.forEach((r) => r.resolve(PNG));
      await flush();
      expect(getImage).toHaveBeenCalledTimes(6);
      requests.forEach((r) => r.resolve(PNG));
      await flush();
      expect(getImage.mock.calls.map(([args]) => args.fileId)).toEqual(
        onScreen
      );
      expect(thumbnailOf(el, 0)).toBe("data:image/png;base64,iVBORw0KGgo=");
      expect(thumbnailOf(el, 5)).toBe("data:image/png;base64,iVBORw0KGgo=");
      expect(thumbnailOf(el, 6)).toBeUndefined();
      expect(thumbnailOf(el, 11)).toBeUndefined();
    });

    it("skips cards that scroll out of view before their turn", async () => {
      const rows = rowsWithThumbnails(5);
      listTemplates.mockResolvedValue(rows);
      const requests = [];
      getImage.mockImplementation(() => {
        const request = deferred();
        requests.push(request);
        return request.promise;
      });
      const el = mount();
      await flush();
      const ids = rows.map((r) => r.thumbnailVersionId);
      scroll(ids);
      scroll(ids.slice(3), false);
      requests.forEach((r) => r.resolve(PNG));
      await flush();
      expect(getImage).toHaveBeenCalledTimes(3);
      expect(thumbnailOf(el, 3)).toBeUndefined();
    });

    it("reuses loaded thumbnails for the page", async () => {
      const rows = rowsWithThumbnails(2);
      listTemplates.mockResolvedValue(rows);
      getImage.mockResolvedValue(PNG);
      const first = mount();
      await flush();
      scroll(rows.map((r) => r.thumbnailVersionId));
      await flush();
      expect(getImage).toHaveBeenCalledTimes(2);
      document.body.removeChild(first);

      const second = mount();
      await flush();
      expect(thumbnailOf(second, 0)).toBe("data:image/png;base64,iVBORw0KGgo=");
      scroll(rows.map((r) => r.thumbnailVersionId));
      await second.refresh();
      await flush();
      expect(getImage).toHaveBeenCalledTimes(2);
    });

    it("keeps the placeholder when an image fails", async () => {
      const rows = rowsWithThumbnails(2);
      listTemplates.mockResolvedValue(rows);
      getImage
        .mockRejectedValueOnce({ body: { message: "No access" } })
        .mockResolvedValueOnce(PNG);
      const el = mount();
      await flush();
      scroll(rows.map((r) => r.thumbnailVersionId));
      await flush();
      expect(thumbnailOf(el, 0)).toBeUndefined();
      expect(
        cards(el)[0].shadowRoot.querySelector(".od-placeholder")
      ).not.toBeNull();
      expect(thumbnailOf(el, 1)).toBe("data:image/png;base64,iVBORw0KGgo=");

      // The failure is not retried while the page is open.
      scroll(rows.map((r) => r.thumbnailVersionId));
      await flush();
      expect(getImage).toHaveBeenCalledTimes(2);
    });

    it("does not watch cards without a thumbnail", async () => {
      const el = mount();
      await flush();
      expect(cards(el)).toHaveLength(3);
      expect(FakeObserver.instances).toHaveLength(0);
      expect(getImage).not.toHaveBeenCalled();
    });
  });

  it("keeps placeholders without IntersectionObserver", async () => {
    const original = window.IntersectionObserver;
    delete window.IntersectionObserver;
    listTemplates.mockResolvedValue([
      { ...ROWS[0], thumbnailVersionId: versionIds(1)[0] }
    ]);
    const el = mount();
    await flush();
    expect(cards(el)).toHaveLength(1);
    expect(getImage).not.toHaveBeenCalled();
    window.IntersectionObserver = original;
  });

  it("does not load the rendering engine", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../odStudioGallery.js"),
      "utf8"
    );
    expect(source).not.toMatch(/c\/odDocify/);
  });
});
