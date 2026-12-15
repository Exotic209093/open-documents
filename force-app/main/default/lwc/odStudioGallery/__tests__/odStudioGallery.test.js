import { createElement } from "lwc";
import OdStudioGallery from "c/odStudioGallery";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";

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
    orientation: "Portrait"
  },
  {
    id: "a00000000000002AAA",
    name: "Welcome letter",
    rootObject: "Contact",
    active: false,
    locked: true,
    activeVersionNumber: null,
    pageSize: "Letter",
    orientation: "Landscape"
  },
  {
    id: "a00000000000003AAA",
    name: "Statement",
    rootObject: "Invoice__c",
    objectLabel: "Billing invoice",
    description: null,
    active: true,
    activeVersionNumber: 1
  }
];

function mount() {
  const el = createElement("c-od-studio-gallery", { is: OdStudioGallery });
  document.body.appendChild(el);
  return el;
}

const cards = (el) => [
  ...el.shadowRoot.querySelectorAll("c-od-studio-template-card")
];
const names = (el) => cards(el).map((card) => card.row.name);

function search(el, value) {
  const input = el.shadowRoot.querySelector(".od-search");
  input.value = value;
  input.dispatchEvent(new CustomEvent("change"));
}

describe("c-od-studio-gallery", () => {
  beforeEach(() => {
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
    expect(names(el)).toEqual(["Quote", "Welcome letter", "Statement"]);
  });

  it("shows each template as a card in a list", async () => {
    const el = mount();
    await flush();
    const list = el.shadowRoot.querySelector("ul.od-cards");
    expect(list.getAttribute("aria-label")).toBe("Templates");
    const items = list.querySelectorAll(":scope > li");
    expect(items).toHaveLength(3);
    expect(cards(el)[1].row).toEqual(ROWS[1]);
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
    cards(el)[1].shadowRoot.querySelector("a.od-open").click();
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

  describe("card menu", () => {
    async function mountWithToasts() {
      const el = mount();
      const toasts = [];
      el.addEventListener("lightning__showtoast", (e) => toasts.push(e.detail));
      await flush();
      return { el, toasts };
    }

    function act(el, index, action) {
      cards(el)[index].dispatchEvent(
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
      expect(cards(el)[0].row.active).toBe(false);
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
      expect(cards(el)[1].row.active).toBe(true);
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
      expect(cards(el)[1].row.active).toBe(false);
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
      cards(el)[0]
        .shadowRoot.querySelector("lightning-button-menu")
        .dispatchEvent(
          new CustomEvent("select", { detail: { value: "open" } })
        );
      expect(handler.mock.calls[0][0].detail).toEqual({ id: ROWS[0].id });
    });
  });

  it("does not load the rendering engine", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../odStudioGallery.js"),
      "utf8"
    );
    expect(source).not.toMatch(/c\/odDocify/);
  });
});
