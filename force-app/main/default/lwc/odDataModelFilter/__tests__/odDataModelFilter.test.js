import { createElement } from "lwc";
import OdDataModelFilter, {
  operatorsFor,
  typedValue
} from "c/odDataModelFilter";

const FIELDS = [
  { value: "Quantity", label: "Quantity", type: "double" },
  { value: "Family", label: "Product Family", type: "picklist" },
  { value: "Active__c", label: "Active", type: "boolean" }
];

const flush = () => Promise.resolve();

function mount(filter, allowRef = false) {
  const el = createElement("c-od-data-model-filter", { is: OdDataModelFilter });
  el.filter = filter;
  el.fields = FIELDS;
  el.allowRef = allowRef;
  document.body.appendChild(el);
  const changes = [];
  el.addEventListener("change", (e) => changes.push(e.detail.filter));
  return { el, changes };
}

describe("c-od-data-model-filter", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("offers operators that suit the field and types values", () => {
    expect(operatorsFor("boolean")).toEqual(["eq", "ne"]);
    expect(operatorsFor("multipicklist")).toEqual(["isNull", "notNull"]);
    expect(operatorsFor("currency")).toContain("gt");
    expect(operatorsFor("currency")).not.toContain("like");
    expect(operatorsFor("string")).toContain("like");
    expect(typedValue("5", "double", "gt")).toBe(5);
    expect(typedValue("true", "boolean", "eq")).toBe(true);
    expect(typedValue("$Today", "date", "lt")).toBe("$Today");
    expect(typedValue("A, B,", "picklist", "in")).toEqual(["A", "B"]);
    expect(typedValue("x", "double", "eq")).toBe("x");
  });

  it("shows All records with no conditions and adds one", async () => {
    const { el, changes } = mount(null);
    await flush();
    expect(el.shadowRoot.querySelector(".od-empty").textContent).toBe(
      "All records"
    );
    el.shadowRoot
      .querySelector('lightning-button-icon[title="Add condition"]')
      .click();
    expect(changes[0]).toEqual({
      all: [{ field: "Quantity", op: "eq", value: "" }]
    });
    await expect(el).toBeAccessible();
  });

  it("edits conditions and nested groups", async () => {
    const filter = {
      all: [
        { field: "Quantity", op: "gt", value: 1 },
        { any: [{ field: "Family", op: "eq", value: "Hardware" }] }
      ]
    };
    const { el, changes } = mount(filter);
    await flush();
    const conditions = el.shadowRoot.querySelectorAll(".od-condition");
    expect(conditions).toHaveLength(2);
    const groups = el.shadowRoot.querySelectorAll(".od-logic");
    expect(groups).toHaveLength(2);

    const value = conditions[0].querySelector(".od-value");
    value.value = "3";
    value.dispatchEvent(new CustomEvent("change"));
    expect(changes[0].all[0]).toEqual({
      field: "Quantity",
      op: "gt",
      value: 3
    });

    const field = conditions[1].querySelector(".od-field");
    field.dispatchEvent(
      new CustomEvent("change", { detail: { value: "Active__c" } })
    );
    expect(changes[1].all[1].any[0]).toEqual({
      field: "Active__c",
      op: "eq",
      value: "Hardware"
    });

    groups[1].dispatchEvent(
      new CustomEvent("change", { detail: { value: "all" } })
    );
    expect(changes[2].all[1]).toEqual({
      all: [{ field: "Family", op: "eq", value: "Hardware" }]
    });

    const op = conditions[0].querySelector(".od-op");
    op.dispatchEvent(
      new CustomEvent("change", { detail: { value: "isNull" } })
    );
    expect(changes[3].all[0]).toEqual({ field: "Quantity", op: "isNull" });

    el.shadowRoot
      .querySelector('lightning-button-icon[title="Remove group"]')
      .click();
    expect(changes[4]).toEqual({
      all: [{ field: "Quantity", op: "gt", value: 1 }]
    });

    el.filter = changes[4];
    await flush();
    el.shadowRoot.querySelector(".od-condition .od-remove").click();
    expect(changes[5]).toBeNull();
  });

  it("compares with a field of the record when allowed", async () => {
    const { el, changes } = mount(
      { all: [{ field: "Family", op: "eq", value: "x" }] },
      true
    );
    await flush();
    const ref = el.shadowRoot.querySelector(".od-ref");
    ref.checked = true;
    ref.dispatchEvent(new CustomEvent("change"));
    expect(changes[0].all[0]).toEqual({ field: "Family", op: "eq", ref: "" });
  });
});
