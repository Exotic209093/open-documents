import { createElement } from "lwc";
import OdDataModelOutline from "c/odDataModelOutline";
import { outlineRows, problemCounts } from "c/odDataModelTree";

const MODEL = {
  root: "Opportunity",
  nodes: [
    {
      id: "n1",
      kind: "parent",
      path: "Account",
      nodes: [{ id: "n2", kind: "children", path: "Contacts" }]
    },
    { id: "n3", kind: "children", path: "OpportunityLineItems", alias: "Lines" }
  ]
};

const flush = () => Promise.resolve();

function mount(collapsed = new Set(), selected = "") {
  const el = createElement("c-od-data-model-outline", {
    is: OdDataModelOutline
  });
  el.rows = outlineRows(
    MODEL,
    collapsed,
    selected,
    problemCounts([{ nodeId: "n2", severity: "error" }])
  );
  document.body.appendChild(el);
  return el;
}

const items = (el) => [...el.shadowRoot.querySelectorAll('[role="treeitem"]')];
const key = (target, k) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));

describe("c-od-data-model-outline", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders an ARIA tree with one tab stop", async () => {
    const el = mount(new Set(), "n3");
    await flush();
    const rows = items(el);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.getAttribute("aria-level"))).toEqual([
      "1",
      "2",
      "3",
      "2"
    ]);
    expect(rows[1].getAttribute("aria-expanded")).toBe("true");
    expect(rows[2].getAttribute("aria-expanded")).toBeNull();
    expect(rows[3].getAttribute("aria-selected")).toBe("true");
    expect(rows.map((r) => r.getAttribute("tabindex"))).toEqual([
      "-1",
      "-1",
      "-1",
      "0"
    ]);
    expect(rows[2].textContent).toContain("1 error");
    await expect(el).toBeAccessible();
  });

  it("moves focus with the arrow keys, Home and End", async () => {
    const el = mount();
    await flush();
    key(items(el)[0], "ArrowDown");
    await flush();
    await flush();
    expect(el.shadowRoot.activeElement).toBe(items(el)[1]);
    key(items(el)[1], "End");
    await flush();
    await flush();
    expect(el.shadowRoot.activeElement.dataset.id).toBe("n3");
    key(items(el)[3], "Home");
    await flush();
    await flush();
    expect(el.shadowRoot.activeElement.dataset.id).toBe("");
    key(items(el)[2], "ArrowLeft");
    await flush();
    await flush();
    expect(el.shadowRoot.activeElement.dataset.id).toBe("n1");
  });

  it("expands, collapses and selects", async () => {
    const el = mount();
    await flush();
    const toggle = jest.fn();
    const select = jest.fn();
    el.addEventListener("toggle", toggle);
    el.addEventListener("select", select);
    key(items(el)[1], "ArrowLeft");
    expect(toggle.mock.calls[0][0].detail.id).toBe("n1");
    key(items(el)[3], "Enter");
    expect(select.mock.calls[0][0].detail.id).toBe("n3");
    items(el)[2].click();
    expect(select.mock.calls[1][0].detail.id).toBe("n2");

    el.rows = outlineRows(MODEL, new Set(["n1"]), "", new Map());
    await flush();
    key(items(el)[1], "ArrowRight");
    expect(toggle.mock.calls[1][0].detail.id).toBe("n1");
  });

  it("jumps to a node by typing its name", async () => {
    const el = mount();
    await flush();
    key(items(el)[0], "l");
    await flush();
    await flush();
    expect(el.shadowRoot.activeElement.dataset.id).toBe("n3");
  });
});
