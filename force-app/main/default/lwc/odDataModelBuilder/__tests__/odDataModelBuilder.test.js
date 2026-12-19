import { createElement } from "lwc";
import OdDataModelBuilder from "c/odDataModelBuilder";
import getModel from "@salesforce/apex/ODDataModelController.getModel";
import { usageRows } from "c/odDataModelUsage";
import { modelState, objectTile, plural } from "c/odDataModelUtils";

import saveDraft from "@salesforce/apex/ODDataModelController.saveDraft";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";

jest.mock(
  "@salesforce/apex/ODDataModelController.getModel",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODDataModelController.saveDraft",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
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

const EDITABLE = {
  ...DETAIL,
  model: { ...DETAIL.model, canEdit: true },
  draft: {
    ...DETAIL.draft,
    definition: JSON.stringify({
      format: 1,
      root: "Opportunity",
      nodes: [
        {
          id: "n1",
          kind: "children",
          path: "OpportunityLineItems",
          alias: "Lines",
          limit: 50
        }
      ]
    })
  }
};

describe("c-od-data-model-builder editing", () => {
  beforeEach(() => {
    describeFields.mockResolvedValue([
      { apiName: "Quantity", label: "Quantity", type: "double" }
    ]);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  function inspector(el) {
    return el.shadowRoot.querySelector("c-od-data-model-inspector");
  }

  it("shows the outline and selects a node", async () => {
    const el = await mount(EDITABLE);
    const outline = el.shadowRoot.querySelector("c-od-data-model-outline");
    expect(outline.rows.map((r) => r.label)).toEqual(["Opportunity", "Lines"]);
    outline.dispatchEvent(new CustomEvent("select", { detail: { id: "n1" } }));
    await flush();
    expect(inspector(el).nodeId).toBe("n1");
    expect(
      el.shadowRoot.querySelector("c-od-data-model-outline").rows[1].selected
    ).toBe(true);
  });

  it("saves an edit with the stamp it loaded", async () => {
    saveDraft.mockResolvedValue({
      id: "v3",
      versionNumber: 3,
      stamp: "2026-12-19T10:05:00.000Z",
      issues: []
    });
    const el = await mount(EDITABLE);
    jest.useFakeTimers();
    inspector(el).dispatchEvent(
      new CustomEvent("nodechange", {
        detail: { id: "n1", patch: { limit: 20, alias: undefined } }
      })
    );
    await Promise.resolve();
    expect(el.shadowRoot.querySelector(".od-saved").textContent).toBe(
      "Unsaved changes"
    );
    jest.advanceTimersByTime(800);
    jest.useRealTimers();
    await flush();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    const args = saveDraft.mock.calls[0][0];
    expect(args.modelId).toBe("m1");
    expect(args.expectedStamp).toBe("2026-12-19T10:00:00.000Z");
    const saved = JSON.parse(args.definition);
    expect(saved.nodes[0].limit).toBe(20);
    expect(saved.nodes[0].alias).toBeUndefined();
    expect(el.shadowRoot.querySelector(".od-problems li")).toBeNull();
  });

  it("adds and removes nodes", async () => {
    saveDraft.mockResolvedValue({ stamp: "s2", versionNumber: 3, issues: [] });
    const el = await mount(EDITABLE);
    inspector(el).dispatchEvent(
      new CustomEvent("addnode", {
        detail: { parentId: "n1", node: { kind: "parent", path: "Product2" } }
      })
    );
    await flush();
    let rows = el.shadowRoot.querySelector("c-od-data-model-outline").rows;
    expect(rows.map((r) => r.label)).toEqual([
      "Opportunity",
      "Lines",
      "Product2"
    ]);
    expect(rows[2].selected).toBe(true);
    inspector(el).dispatchEvent(
      new CustomEvent("removenode", { detail: { id: rows[2].id } })
    );
    await flush();
    rows = el.shadowRoot.querySelector("c-od-data-model-outline").rows;
    expect(rows).toHaveLength(2);
    expect(rows[1].selected).toBe(true);
  });

  it("stops on a conflict and offers a reload", async () => {
    saveDraft.mockRejectedValue({
      body: { message: "DRAFT_CONFLICT: Someone else saved this model." }
    });
    const el = await mount(EDITABLE);
    jest.useFakeTimers();
    inspector(el).dispatchEvent(
      new CustomEvent("nodechange", {
        detail: { id: "n1", patch: { limit: 5 } }
      })
    );
    jest.advanceTimersByTime(800);
    jest.useRealTimers();
    await flush();
    const root = el.shadowRoot;
    expect(root.querySelector(".od-saved").textContent).toBe(
      "Changed elsewhere"
    );
    expect(root.querySelector(".od-banner").textContent).toBe(
      "Someone else saved this model."
    );
    getModel.mockClear();
    root.querySelector(".od-save lightning-button").click();
    await flush();
    expect(getModel).toHaveBeenCalled();
  });

  it("goes to a problem's node", async () => {
    const el = await mount(EDITABLE);
    const go = el.shadowRoot.querySelector(".od-problems lightning-button");
    expect(go.title).toBe("Go to Lines");
    go.click();
    await flush();
    expect(inspector(el).nodeId).toBe("n1");
    await expect(el).toBeAccessible();
  });

  it("is read-only without edit access", async () => {
    const el = await mount({ ...EDITABLE, model: DETAIL.model });
    expect(el.shadowRoot.querySelector(".od-note").textContent).toContain(
      "Only Open Documents admins can edit it."
    );
    expect(inspector(el).readOnly).toBe(true);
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
