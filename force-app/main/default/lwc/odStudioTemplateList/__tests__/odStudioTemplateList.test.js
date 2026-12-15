import { createElement } from "lwc";
import OdStudioTemplateList from "c/odStudioTemplateList";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";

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
    activeVersionNumber: 3
  },
  {
    id: "a00000000000002AAA",
    name: "Welcome letter",
    rootObject: "Contact",
    active: false,
    locked: true,
    activeVersionNumber: null
  }
];

function mount(selectedId) {
  const el = createElement("c-od-studio-template-list", {
    is: OdStudioTemplateList
  });
  el.selectedId = selectedId;
  document.body.appendChild(el);
  return el;
}

describe("c-od-studio-template-list", () => {
  beforeEach(() => {
    listTemplates.mockResolvedValue(ROWS);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("lists templates with object, live version and status", async () => {
    const el = mount(ROWS[0].id);
    await flush();
    const items = el.shadowRoot.querySelectorAll(".od-template");
    expect(items).toHaveLength(2);
    expect(items[0].classList.contains("slds-is-active")).toBe(true);
    expect(items[0].textContent).toContain("Opportunity · v3 live · Active");
    expect(items[1].textContent).toContain("Not published · Inactive · Locked");
    expect(items[0].textContent).not.toContain("Locked");
  });

  it("filters by search", async () => {
    const el = mount();
    await flush();
    const search = el.shadowRoot.querySelector(".od-template-search");
    search.value = "contact";
    search.dispatchEvent(new CustomEvent("change"));
    await flush();
    const items = el.shadowRoot.querySelectorAll(".od-template");
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Welcome letter");
  });

  it("fires select", async () => {
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("select", handler);
    el.shadowRoot.querySelectorAll(".od-template-button")[1].click();
    expect(handler.mock.calls[0][0].detail.id).toBe(ROWS[1].id);
  });

  it("creates a template in the dialog and selects it", async () => {
    OdStudioNewTemplate.open.mockResolvedValue("a00000000000009AAA");
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("select", handler);
    el.shadowRoot
      .querySelector(".od-new")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(OdStudioNewTemplate.open).toHaveBeenCalledWith(
      expect.objectContaining({ size: "small" })
    );
    expect(listTemplates).toHaveBeenCalledTimes(2);
    expect(handler.mock.calls[0][0].detail.id).toBe("a00000000000009AAA");
  });

  it("passes on the Word file a new template was started from", async () => {
    const file = { name: "Quote.docx", size: 1024 };
    OdStudioNewTemplate.open.mockResolvedValue({
      id: "a00000000000009AAA",
      file
    });
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("select", handler);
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
    el.addEventListener("select", handler);
    el.shadowRoot
      .querySelector(".od-new")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(handler).not.toHaveBeenCalled();
  });

  it("shows an empty state and errors", async () => {
    listTemplates.mockResolvedValueOnce([]);
    const el = mount();
    await flush();
    expect(el.shadowRoot.querySelector(".od-list-empty")).not.toBeNull();

    listTemplates.mockRejectedValueOnce({ body: { message: "No access" } });
    await el.refresh();
    await flush();
    expect(el.shadowRoot.querySelector(".od-list-error").textContent).toContain(
      "No access"
    );
  });
});
