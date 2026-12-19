import { createElement } from "lwc";
import OdDataModelUsage from "c/odDataModelUsage";
import getModel from "@salesforce/apex/ODDataModelController.getModel";

jest.mock(
  "@salesforce/apex/ODDataModelController.getModel",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const DEPENDANTS = [
  {
    templateId: "t1",
    templateName: "Quote",
    templateVersionNumber: 4,
    status: "Draft",
    modelVersionNumber: 3
  },
  {
    templateId: "t1",
    templateName: "Quote",
    templateVersionNumber: 3,
    status: "Published",
    modelVersionNumber: 2
  }
];

async function mount() {
  const el = createElement("c-od-data-model-usage", { is: OdDataModelUsage });
  el.label = "Templates using Quote data";
  el.modelId = "m1";
  el.modelName = "Quote data";
  document.body.appendChild(el);
  await flush();
  return el;
}

describe("c-od-data-model-usage", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("lists each template once with its draft and published versions", async () => {
    getModel.mockResolvedValue({ dependants: DEPENDANTS });
    const el = await mount();
    expect(getModel).toHaveBeenCalledWith({ modelId: "m1" });
    const rows = el.shadowRoot.querySelectorAll(".od-usage li");
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector("a").textContent).toBe("Quote");
    expect(rows[0].querySelector("small").textContent).toBe(
      "Draft uses v3 · Published v3 pinned to v2"
    );
    await expect(el).toBeAccessible();
  });

  it("says when no template uses the model", async () => {
    getModel.mockResolvedValue({ dependants: [] });
    const el = await mount();
    expect(el.shadowRoot.textContent).toContain(
      "No template uses this data model."
    );
    await expect(el).toBeAccessible();
  });

  it("shows a load error", async () => {
    getModel.mockRejectedValue({ body: { message: "No access" } });
    const el = await mount();
    expect(el.shadowRoot.querySelector('[role="alert"]').textContent).toBe(
      "No access"
    );
    await expect(el).toBeAccessible();
  });
});
