import { createElement } from "lwc";
import OdDataModels from "c/odDataModels";
import OdDataModelNew from "c/odDataModelNew";
import { CurrentPageReference } from "lightning/navigation";
import listModels from "@salesforce/apex/ODDataModelController.listModels";
import getModel from "@salesforce/apex/ODDataModelController.getModel";

const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
  const {
    createTestWireAdapter
  } = require("@salesforce/wire-service-jest-util");
  const Navigate = Symbol("Navigate");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate](pageReference, replace) {
        mockNavigate(pageReference, replace);
      }
    };
  NavigationMixin.Navigate = Navigate;
  return {
    NavigationMixin,
    CurrentPageReference: createTestWireAdapter(jest.fn())
  };
});
jest.mock(
  "@salesforce/apex/ODDataModelController.listModels",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODDataModelController.getModel",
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
jest.mock("c/odDataModelNew", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));
jest.mock("c/odDataModelUsage", () => ({
  __esModule: true,
  default: { open: jest.fn() }
}));

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const at = (state) => ({
  type: "standard__navItemPage",
  attributes: { apiName: "OD_Data_Models" },
  state: state || {}
});

async function mount(state) {
  listModels.mockResolvedValue([
    {
      id: "m1",
      name: "Quote data",
      rootObject: "Opportunity",
      nodeCount: 1,
      templateCount: 0
    }
  ]);
  getModel.mockResolvedValue({
    model: { id: "m1", name: "Quote data", rootObject: "Opportunity" },
    draft: {
      id: "v1",
      versionNumber: 1,
      isDraft: true,
      definition: '{"format":1,"root":"Opportunity","nodes":[]}'
    },
    versions: [],
    dependants: [],
    issues: []
  });
  const el = createElement("c-od-data-models", { is: OdDataModels });
  document.body.appendChild(el);
  CurrentPageReference.emit(at(state));
  await flush();
  return el;
}

describe("c-od-data-models", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows the gallery without a model in the URL", async () => {
    const el = await mount();
    expect(
      el.shadowRoot.querySelector("c-od-data-model-gallery")
    ).not.toBeNull();
    expect(el.shadowRoot.querySelector("c-od-data-model-builder")).toBeNull();
    await expect(el).toBeAccessible();
  });

  it("opens the model in c__modelId and goes back to the gallery", async () => {
    const el = await mount({ c__modelId: "m1" });
    const builder = el.shadowRoot.querySelector("c-od-data-model-builder");
    expect(builder.modelId).toBe("m1");
    builder.dispatchEvent(new CustomEvent("back"));
    expect(mockNavigate).toHaveBeenCalledWith(
      {
        type: "standard__navItemPage",
        attributes: { apiName: "OD_Data_Models" }
      },
      undefined
    );
  });

  it("puts an opened model in the URL", async () => {
    const el = await mount();
    el.shadowRoot
      .querySelector("c-od-data-model-gallery")
      .dispatchEvent(new CustomEvent("open", { detail: { modelId: "m1" } }));
    expect(mockNavigate).toHaveBeenCalledWith(
      {
        type: "standard__navItemPage",
        attributes: { apiName: "OD_Data_Models" },
        state: { c__modelId: "m1" }
      },
      undefined
    );
  });

  it("opens New model from the gallery and then the new model", async () => {
    OdDataModelNew.open.mockResolvedValue({ modelId: "m9" });
    const el = await mount();
    el.shadowRoot
      .querySelector("c-od-data-model-gallery")
      .dispatchEvent(
        new CustomEvent("new", { detail: { fromTemplate: true } })
      );
    await flush();
    expect(OdDataModelNew.open).toHaveBeenCalledWith(
      expect.objectContaining({ startFrom: "template" })
    );
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ state: { c__modelId: "m9" } }),
      undefined
    );
  });

  it("opens New model from c__new with the template", async () => {
    OdDataModelNew.open.mockResolvedValue(undefined);
    await mount({ c__new: "1", c__template: "t1" });
    expect(OdDataModelNew.open).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: "t1", startFrom: "template" })
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("ignores page references of other pages", async () => {
    const el = await mount();
    CurrentPageReference.emit({
      type: "standard__recordPage",
      attributes: { recordId: "001" },
      state: { c__modelId: "m1" }
    });
    await flush();
    expect(el.shadowRoot.querySelector("c-od-data-model-builder")).toBeNull();
  });
});
