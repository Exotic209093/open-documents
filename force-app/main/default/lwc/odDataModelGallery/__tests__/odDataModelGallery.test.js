import { createElement } from "lwc";
import OdDataModelGallery from "c/odDataModelGallery";
import OdDataModelUsage from "c/odDataModelUsage";
import LightningConfirm from "lightning/confirm";
import listModels from "@salesforce/apex/ODDataModelController.listModels";
import duplicateModel from "@salesforce/apex/ODDataModelController.duplicateModel";
import deleteModel from "@salesforce/apex/ODDataModelController.deleteModel";

jest.mock(
  "@salesforce/apex/ODDataModelController.listModels",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODDataModelController.duplicateModel",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODDataModelController.deleteModel",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock("c/odDataModelUsage", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const MODELS = [
  {
    id: "a01000000000001",
    name: "Quote data",
    rootObject: "Opportunity",
    description: "Products and buyers",
    activeVersionNumber: 3,
    hasDraft: true,
    nodeCount: 34,
    templateCount: 2,
    lastEdited: "2026-12-19T10:00:00.000Z",
    lastEditedByName: "Ana"
  },
  {
    id: "a01000000000002",
    name: "Account hierarchy",
    rootObject: "Account",
    activeVersionNumber: null,
    hasDraft: true,
    nodeCount: 1,
    templateCount: 0,
    lastEdited: "2026-12-19T11:00:00.000Z"
  },
  {
    id: "a01000000000003",
    name: "Case summary",
    rootObject: "Case",
    activeVersionNumber: 1,
    hasDraft: false,
    nodeCount: null,
    templateCount: 5,
    lastEdited: "2026-12-16T09:00:00.000Z"
  }
];

async function mount(models = MODELS, props = {}) {
  listModels.mockResolvedValue(models);
  const el = createElement("c-od-data-model-gallery", {
    is: OdDataModelGallery
  });
  Object.assign(el, props);
  document.body.appendChild(el);
  await flush();
  return el;
}

const rowNames = (el) =>
  [...el.shadowRoot.querySelectorAll(".od-row .od-name b")].map(
    (b) => b.textContent
  );
const combobox = (el, cls) => el.shadowRoot.querySelector(`.${cls}`);

async function choose(el, cls, value) {
  combobox(el, cls).dispatchEvent(
    new CustomEvent("change", { detail: { value } })
  );
  await flush();
}

describe("c-od-data-model-gallery", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("lists models by last edit with their state, nodes and usage", async () => {
    const el = await mount();
    expect(listModels).toHaveBeenCalledWith({ rootObject: null });
    expect(rowNames(el)).toEqual([
      "Account hierarchy",
      "Quote data",
      "Case summary"
    ]);
    const quote = el.shadowRoot.querySelectorAll(".od-row")[1];
    expect(quote.querySelector(".od-state").textContent).toBe(
      "Live v3, draft changes"
    );
    expect(quote.querySelector(".od-state_live")).not.toBeNull();
    expect(quote.querySelector(".od-nodes").textContent).toBe("34 nodes");
    expect(quote.querySelector(".od-usage lightning-button").label).toBe(
      "Used by 2 templates"
    );
    expect(quote.querySelector(".od-edited").textContent).toContain("by Ana");
    const hierarchy = el.shadowRoot.querySelectorAll(".od-row")[0];
    expect(hierarchy.querySelector(".od-state").textContent).toBe(
      "Not published"
    );
    expect(hierarchy.querySelector(".od-nodes").textContent).toBe("1 node");
    expect(hierarchy.querySelector(".od-usage small").textContent).toBe(
      "Not used by templates"
    );
    expect(
      el.shadowRoot.querySelectorAll(".od-row")[2].querySelector(".od-nodes")
        .textContent
    ).toBe("Nodes not counted");
    expect(el.shadowRoot.querySelector(".od-count").textContent).toBe(
      "3 models"
    );
    await expect(el).toBeAccessible();
  });

  it("searches, filters by object and status, sorts and clears", async () => {
    const el = await mount();
    const search = el.shadowRoot.querySelector(".od-search");
    search.value = "buyers";
    search.dispatchEvent(new CustomEvent("change"));
    await flush();
    expect(rowNames(el)).toEqual(["Quote data"]);
    expect(el.shadowRoot.querySelector(".od-count").textContent).toBe(
      "1 model of 3"
    );

    el.shadowRoot.querySelector(".od-clear-filters").click();
    await flush();
    expect(rowNames(el)).toHaveLength(3);

    await choose(el, "od-filter-object", "Case");
    expect(rowNames(el)).toEqual(["Case summary"]);
    await choose(el, "od-filter-object", "");

    await choose(el, "od-filter-status", "unpublished");
    expect(rowNames(el)).toEqual(["Account hierarchy"]);
    await choose(el, "od-filter-status", "draft");
    expect(rowNames(el)).toEqual(["Quote data"]);
    await choose(el, "od-filter-status", "live");
    expect(rowNames(el)).toEqual(["Quote data", "Case summary"]);
    await choose(el, "od-filter-status", "all");

    await choose(el, "od-sort", "name");
    expect(rowNames(el)).toEqual([
      "Account hierarchy",
      "Case summary",
      "Quote data"
    ]);
    await choose(el, "od-sort", "used");
    expect(rowNames(el)[0]).toBe("Case summary");

    const objects = combobox(el, "od-filter-object").options.map(
      (o) => o.value
    );
    expect(objects).toEqual(["", "Account", "Case", "Opportunity"]);
  });

  it("preselects the object from the URL", async () => {
    const el = await mount(MODELS, { objectApiName: "Account" });
    expect(rowNames(el)).toEqual(["Account hierarchy"]);
  });

  it("says when nothing matches", async () => {
    const el = await mount();
    const search = el.shadowRoot.querySelector(".od-search");
    search.value = "zzz";
    search.dispatchEvent(new CustomEvent("change"));
    await flush();
    expect(el.shadowRoot.querySelector(".od-message").textContent).toContain(
      "No matching models"
    );
    await expect(el).toBeAccessible();
  });

  it("shows the empty state with both ways to start", async () => {
    const el = await mount([]);
    const handler = jest.fn();
    el.addEventListener("new", handler);
    expect(el.shadowRoot.querySelector(".od-empty")).not.toBeNull();
    await expect(el).toBeAccessible();
    el.shadowRoot.querySelector(".od-from-template").click();
    expect(handler.mock.calls[0][0].detail).toEqual({ fromTemplate: true });
    el.shadowRoot.querySelector(".od-new").click();
    expect(handler.mock.calls[1][0].detail).toEqual({ fromTemplate: false });
  });

  it("shows a load error with a retry", async () => {
    listModels.mockRejectedValueOnce({ body: { message: "No access" } });
    const el = createElement("c-od-data-model-gallery", {
      is: OdDataModelGallery
    });
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot.querySelector('[role="alert"]').textContent).toContain(
      "No access"
    );
  });

  it("opens a model from its name or the menu", async () => {
    const el = await mount();
    const handler = jest.fn();
    el.addEventListener("open", handler);
    el.shadowRoot.querySelectorAll(".od-name")[1].click();
    expect(handler.mock.calls[0][0].detail).toEqual({
      modelId: "a01000000000001"
    });
    el.shadowRoot
      .querySelectorAll(".od-menu")[0]
      .dispatchEvent(new CustomEvent("select", { detail: { value: "open" } }));
    expect(handler.mock.calls[1][0].detail).toEqual({
      modelId: "a01000000000002"
    });
  });

  it("disables Delete for a model templates use", async () => {
    const el = await mount();
    const items = el.shadowRoot
      .querySelectorAll(".od-row")[1]
      .querySelectorAll("lightning-menu-item");
    const del = [...items].find((i) => i.value === "delete");
    expect(del.disabled).toBe(true);
    expect(del.label).toBe("Delete (used by templates)");
  });

  it("duplicates and deletes, then reloads", async () => {
    duplicateModel.mockResolvedValue("a01000000000009");
    deleteModel.mockResolvedValue();
    LightningConfirm.open = jest.fn().mockResolvedValue(true);
    const el = await mount();
    const menu = el.shadowRoot.querySelectorAll(".od-menu")[0];
    menu.dispatchEvent(
      new CustomEvent("select", { detail: { value: "duplicate" } })
    );
    await flush();
    expect(duplicateModel).toHaveBeenCalledWith({
      modelId: "a01000000000002",
      name: null
    });
    menu.dispatchEvent(
      new CustomEvent("select", { detail: { value: "delete" } })
    );
    await flush();
    expect(LightningConfirm.open).toHaveBeenCalled();
    expect(deleteModel).toHaveBeenCalledWith({ modelId: "a01000000000002" });
    expect(listModels).toHaveBeenCalledTimes(3);
  });

  it("keeps the model when Delete is cancelled", async () => {
    LightningConfirm.open = jest.fn().mockResolvedValue(false);
    const el = await mount();
    el.shadowRoot
      .querySelectorAll(".od-menu")[0]
      .dispatchEvent(
        new CustomEvent("select", { detail: { value: "delete" } })
      );
    await flush();
    expect(deleteModel).not.toHaveBeenCalled();
  });

  it("lists the templates that use a model", async () => {
    OdDataModelUsage.open.mockResolvedValue();
    const el = await mount();
    el.shadowRoot
      .querySelectorAll(".od-row")[1]
      .querySelector(".od-usage lightning-button")
      .click();
    expect(OdDataModelUsage.open).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "a01000000000001",
        label: "Templates using Quote data"
      })
    );
  });
});
