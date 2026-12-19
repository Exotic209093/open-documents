import { createElement } from "lwc";
import OdDataModelBuilder from "c/odDataModelBuilder";
import getModel from "@salesforce/apex/ODDataModelController.getModel";
import { usageRows } from "c/odDataModelUsage";
import { modelState, objectTile, plural } from "c/odDataModelUtils";

jest.mock(
  "@salesforce/apex/ODDataModelController.getModel",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const DETAIL = {
  model: {
    id: "m1",
    name: "Quote data",
    rootObject: "Opportunity",
    activeVersionNumber: 2
  },
  draft: {
    id: "v3",
    versionNumber: 3,
    status: "Draft",
    isDraft: true,
    definition: '{"format":1,"root":"Opportunity","nodes":[]}',
    stamp: "2026-12-19T10:00:00.000Z"
  },
  versions: [],
  dependants: [
    { templateId: "t1", status: "Draft", modelVersionNumber: 2 },
    { templateId: "t1", status: "Published", modelVersionNumber: 1 }
  ],
  issues: [
    {
      nodeId: "n1",
      severity: "error",
      code: "UNKNOWN_RELATIONSHIP",
      message: "Opportunity has no relationship Nope."
    },
    {
      nodeId: null,
      severity: "warning",
      code: "NO_LIMIT",
      message: "No limit."
    }
  ]
};

async function mount(detail = DETAIL) {
  if (detail instanceof Error) {
    getModel.mockRejectedValue({ body: { message: detail.message } });
  } else {
    getModel.mockResolvedValue(detail);
  }
  const el = createElement("c-od-data-model-builder", {
    is: OdDataModelBuilder
  });
  el.modelId = "m1";
  document.body.appendChild(el);
  await flush();
  return el;
}

describe("c-od-data-model-builder", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows the header, definition and problems", async () => {
    const el = await mount();
    expect(getModel).toHaveBeenCalledWith({ modelId: "m1" });
    const root = el.shadowRoot;
    expect(root.querySelector(".od-name").textContent).toBe("Quote data");
    expect(root.querySelector(".od-state").textContent).toBe(
      "Live v2, draft changes"
    );
    expect(root.querySelector(".od-json").textContent).toContain(
      '"root": "Opportunity"'
    );
    const problems = root.querySelectorAll(".od-problems li");
    expect(problems).toHaveLength(2);
    expect(problems[0].textContent).toContain("Node n1");
    expect(problems[1].textContent).toContain("Model");
    expect(root.textContent).toContain("Used by 1 template");
    expect(root.textContent).toContain("Draft v3");
    await expect(el).toBeAccessible();
  });

  it("fires back", async () => {
    const el = await mount();
    const handler = jest.fn();
    el.addEventListener("back", handler);
    el.shadowRoot.querySelector(".od-back").click();
    expect(handler).toHaveBeenCalled();
  });

  it("shows a load error", async () => {
    const el = await mount(new Error("Data model not found"));
    expect(el.shadowRoot.querySelector('[role="alert"]').textContent).toBe(
      "Data model not found"
    );
    await expect(el).toBeAccessible();
  });
});

describe("data model helpers", () => {
  it("words the state chip", () => {
    expect(modelState({}).label).toBe("Not published");
    expect(modelState({ activeVersionNumber: 3 }).label).toBe("Live v3");
    expect(modelState({ activeVersionNumber: 3, hasDraft: true }).label).toBe(
      "Live v3, draft changes"
    );
  });

  it("picks object tiles and counts", () => {
    expect(objectTile("Account").className).toBe("od-tile od-tile_blue");
    expect(objectTile("Invoice__c").icon).toBe("utility:database");
    expect(plural(1, "node")).toBe("1 node");
    expect(plural(0, "problem", "No problems")).toBe("No problems");
  });

  it("groups usage rows by template", () => {
    expect(
      usageRows([
        {
          templateId: "t1",
          templateName: "Quote",
          status: "Draft",
          modelVersionNumber: 3
        },
        {
          templateId: "t1",
          templateName: "Quote",
          status: "Published",
          templateVersionNumber: 4,
          modelVersionNumber: 2
        }
      ])
    ).toEqual([
      {
        templateId: "t1",
        name: "Quote",
        parts: ["Draft uses v3", "Published v4 pinned to v2"],
        detail: "Draft uses v3 · Published v4 pinned to v2"
      }
    ]);
  });
});
