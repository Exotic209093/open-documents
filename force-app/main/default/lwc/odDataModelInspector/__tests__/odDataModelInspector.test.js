import { createElement } from "lwc";
import OdDataModelInspector from "c/odDataModelInspector";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";

jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const FIELDS = [
  { apiName: "Quantity", label: "Quantity", type: "double" },
  { apiName: "Description", label: "Description", type: "textarea" },
  {
    apiName: "Product2Id",
    label: "Product",
    type: "reference",
    relationshipName: "Product2",
    referenceTo: "Product2"
  },
  {
    apiName: "Schedules",
    label: "Schedules (OpportunityLineItemSchedules)",
    type: "child",
    relationshipName: "OpportunityLineItemSchedules",
    referenceTo: "OpportunityLineItemSchedule",
    isChild: true
  }
];

const MODEL = {
  format: 1,
  root: "Opportunity",
  nodes: [
    {
      id: "n1",
      kind: "children",
      path: "OpportunityLineItems",
      alias: "Lines",
      limit: 50,
      sort: [{ field: "Quantity", dir: "desc" }],
      fields: ["Quantity"]
    },
    {
      id: "n2",
      kind: "rollup",
      alias: "Units",
      of: "n1",
      fn: "sum",
      field: "Quantity"
    }
  ]
};

async function mount(nodeId = "n1", readOnly = false) {
  const el = createElement("c-od-data-model-inspector", {
    is: OdDataModelInspector
  });
  el.definition = MODEL;
  el.nodeId = nodeId;
  el.readOnly = readOnly;
  document.body.appendChild(el);
  await flush();
  await flush();
  return el;
}

function events(el, name) {
  const out = [];
  el.addEventListener(name, (e) => out.push(e.detail));
  return out;
}

describe("c-od-data-model-inspector", () => {
  beforeEach(() => {
    describeFields.mockResolvedValue(FIELDS);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows a list node's settings", async () => {
    const el = await mount();
    const root = el.shadowRoot;
    expect(root.querySelector("h3").textContent).toBe("Lines");
    expect(root.textContent).toContain("List · OpportunityLineItems");
    expect(describeFields).toHaveBeenCalledWith({
      objectApiName: "Opportunity.OpportunityLineItems"
    });
    const filter = root.querySelector("c-od-data-model-filter");
    expect(filter.fields.map((f) => f.value)).toEqual([
      "Quantity",
      "Product2Id"
    ]);
    expect(filter.allowRef).toBe(false);
    expect(root.querySelectorAll(".od-pair")).toHaveLength(1);
    await expect(el).toBeAccessible();
  });

  it("sends edits as patches", async () => {
    const el = await mount();
    const changes = events(el, "nodechange");
    const alias = el.shadowRoot.querySelector(
      'lightning-input[data-key="alias"]'
    );
    alias.value = "";
    alias.dispatchEvent(new CustomEvent("change"));
    expect(changes[0]).toEqual({ id: "n1", patch: { alias: undefined } });

    const limit = el.shadowRoot.querySelector(
      'lightning-input[data-key="limit"]'
    );
    limit.value = "20";
    limit.dispatchEvent(new CustomEvent("change"));
    expect(changes[1].patch).toEqual({ limit: 20 });

    el.shadowRoot
      .querySelector('lightning-button-icon[title="Add sort"]')
      .click();
    expect(changes[2].patch.sort).toEqual([
      { field: "Quantity", dir: "desc" },
      { field: "Quantity", dir: "asc" }
    ]);

    el.shadowRoot
      .querySelector("c-od-data-model-filter")
      .dispatchEvent(new CustomEvent("change", { detail: { filter: null } }));
    expect(changes[3].patch).toEqual({ filter: undefined });
  });

  it("adds lookups, lists and values, and removes the node", async () => {
    const el = await mount();
    const adds = events(el, "addnode");
    const removes = events(el, "removenode");
    const byLabel = (label) =>
      [...el.shadowRoot.querySelectorAll("lightning-combobox")].find(
        (c) => c.label === label
      );
    const [lookup, list, value] = ["Lookup", "List", "Value"].map(byLabel);
    expect(lookup.options.map((o) => o.value)).toEqual(["Product2"]);
    lookup.dispatchEvent(
      new CustomEvent("change", { detail: { value: "Product2" } })
    );
    list.dispatchEvent(
      new CustomEvent("change", {
        detail: { value: "OpportunityLineItemSchedules" }
      })
    );
    value.dispatchEvent(
      new CustomEvent("change", { detail: { value: "computed" } })
    );
    expect(adds).toEqual([
      { parentId: "n1", node: { kind: "parent", path: "Product2" } },
      {
        parentId: "n1",
        node: {
          kind: "children",
          path: "OpportunityLineItemSchedules",
          limit: 50
        }
      },
      { parentId: "n1", node: { kind: "computed", alias: "Value", expr: "" } }
    ]);
    [...el.shadowRoot.querySelectorAll("lightning-button")]
      .find((b) => b.label === "Remove node")
      .click();
    expect(removes).toEqual([{ id: "n1" }]);
  });

  it("pins fields on the Fields tab", async () => {
    const el = await mount();
    const changes = events(el, "nodechange");
    el.shadowRoot.querySelector('[data-value="fields"]').click();
    await flush();
    const boxes = el.shadowRoot.querySelectorAll(".od-pins lightning-input");
    expect(boxes).toHaveLength(3);
    expect(boxes[0].checked).toBe(true);
    boxes[0].checked = false;
    boxes[0].dispatchEvent(new CustomEvent("change"));
    expect(changes[0].patch).toEqual({ fields: undefined });
  });

  it("shows a rollup's list and field", async () => {
    const el = await mount("n2");
    const pick = el.shadowRoot.querySelector(
      'lightning-combobox[data-key="of"]'
    );
    expect(pick.options).toEqual([{ label: "Lines", value: "n1" }]);
    const field = el.shadowRoot.querySelector(
      'lightning-combobox[data-key="field"]'
    );
    expect(field.options).toEqual([{ label: "Quantity", value: "Quantity" }]);
    expect(el.shadowRoot.textContent).not.toContain("Remove node?");
  });

  it("selects a node from the breadcrumbs", async () => {
    const el = await mount("n1");
    const selects = events(el, "select");
    el.shadowRoot.querySelector(".od-crumbs .od-link").click();
    expect(selects).toEqual([{ id: "" }]);
  });
});
