import {
  addNode,
  aliasProblem,
  ancestry,
  describePath,
  nextId,
  outlineRows,
  parseDefinition,
  problemCounts,
  removeNode,
  rowsPath,
  serialize
} from "c/odDataModelTree";

const model = () => ({
  format: 1,
  root: "Opportunity",
  nodes: [
    {
      id: "n1",
      kind: "parent",
      path: "Account",
      nodes: [{ id: "n2", kind: "children", path: "Contacts", alias: "People" }]
    },
    {
      id: "n3",
      kind: "junction",
      path: "OpportunityContactRoles",
      rowAs: "Contact",
      alias: "Buyers",
      nodes: [{ id: "n4", kind: "children", path: "Cases" }]
    },
    { id: "n5", kind: "query", alias: "Terms", object: "Terms__c" },
    { id: "n6", kind: "rollup", alias: "Units", of: "n2", fn: "count" }
  ]
});

describe("odDataModelTree", () => {
  it("parses and serializes definitions", () => {
    expect(parseDefinition("nope")).toBeNull();
    expect(parseDefinition("[]")).toBeNull();
    expect(parseDefinition('{"root":"Account"}').nodes).toEqual([]);
    expect(serialize({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  it("lists the outline rows, skipping collapsed nodes", () => {
    const problems = problemCounts([
      { nodeId: "n2", severity: "error" },
      { nodeId: "n2", severity: "warning" },
      { nodeId: null, severity: "warning" }
    ]);
    const rows = outlineRows(model(), new Set(), "n2", problems);
    expect(rows.map((r) => [r.label, r.level, r.kindLabel])).toEqual([
      ["Opportunity", 1, "Record"],
      ["Account", 2, "Lookup"],
      ["People", 3, "List"],
      ["Buyers", 2, "Junction list"],
      ["Cases", 3, "List"],
      ["Terms", 2, "Found by criteria"],
      ["Units", 2, "Rollup"]
    ]);
    const people = rows[2];
    expect(people.selected).toBe(true);
    expect(people.errors).toBe(1);
    expect(people.warnings).toBe(1);
    expect(people.detail).toBe("Contacts");
    expect(people.parentId).toBe("n1");
    expect(rows[1]).toMatchObject({
      pos: 1,
      size: 4,
      hasChildren: true,
      expanded: true
    });
    expect(rows[0].warnings).toBe(1);

    const collapsed = outlineRows(model(), new Set(["n1"]), "", problems);
    expect(collapsed.map((r) => r.label)).not.toContain("People");
    expect(collapsed[1].expanded).toBe(false);
    expect(outlineRows(model(), new Set([""]), "", problems)).toHaveLength(1);
  });

  it("adds and removes nodes with fresh ids", () => {
    const d = model();
    expect(nextId(d)).toBe("n7");
    const id = addNode(d, "n1", { kind: "parent", path: "Owner" });
    expect(id).toBe("n7");
    expect(ancestry(d, id).map((n) => n.id)).toEqual(["n1", "n7"]);
    expect(addNode(d, "", { kind: "computed", alias: "Tax" })).toBe("n8");
    expect(() => addNode(d, "missing", {})).toThrow();
    expect(removeNode(d, "n7")).toBe("n1");
    expect(removeNode(d, "n8")).toBe("");
    expect(removeNode(d, "missing")).toBe("");
    expect(d.nodes).toHaveLength(4);
  });

  it("finds the object each node describes", () => {
    const d = model();
    expect(describePath(d, "")).toBe("Opportunity");
    expect(describePath(d, "n2")).toBe("Opportunity.Account.Contacts");
    // A junction's nodes are on the record each row shows; its filter on the junction rows.
    expect(describePath(d, "n3")).toBe(
      "Opportunity.OpportunityContactRoles.Contact"
    );
    expect(rowsPath(d, "n3")).toBe("Opportunity.OpportunityContactRoles");
    expect(describePath(d, "n4")).toBe(
      "Opportunity.OpportunityContactRoles.Contact.Cases"
    );
    expect(describePath(d, "n5")).toBe("Terms__c");
    expect(describePath(d, "n6")).toBeNull();
  });

  it("checks aliases", () => {
    const d = model();
    expect(aliasProblem(d, "n1", "", "parent")).toBe("");
    expect(aliasProblem(d, "n6", "", "rollup")).toBe(
      "This kind of node needs an alias."
    );
    expect(aliasProblem(d, "n1", "1st", "parent")).toContain(
      "Start with a letter"
    );
    expect(aliasProblem(d, "n1", "terms", "parent")).toBe(
      "Another node here already uses this name."
    );
    expect(aliasProblem(d, "n2", "Terms", "children")).toBe("");
  });
});
