// Shared, fictional describe and immutable published snapshots for Studio and the builder.
const dataModels = (() => {
  const schema = {
    Opportunity: [
      "Name Amount StageName CloseDate Probability Description",
      "Account Owner Pricebook2",
      "OpportunityLineItems:OpportunityLineItem OpportunityContactRoles:OpportunityContactRole Tasks:Task Quotes:Quote"
    ],
    Account: [
      "Name BillingCity BillingState Phone Website Industry",
      "Parent:Account Owner",
      "Contacts:Contact Cases:Case Opportunities:Opportunity ChildAccounts:Account Tasks:Task"
    ],
    Contact: [
      "Name Email Phone Title Department",
      "Account ReportsTo:Contact Owner",
      "Cases:Case Tasks:Task"
    ],
    Case: [
      "CaseNumber Subject Status Priority",
      "Account Contact Owner",
      "CaseComments:CaseComment Tasks:Task"
    ],
    CaseComment: ["CommentBody CreatedDate", "CreatedBy:User", ""],
    User: ["Name Email Title Phone", "Manager:User", ""],
    OpportunityLineItem: [
      "Quantity UnitPrice TotalPrice SortOrder Product2.Family",
      "Product2 PricebookEntry Opportunity",
      "Schedules:OpportunityLineItemSchedule"
    ],
    Product2: [
      "Name Family ProductCode Description",
      "",
      "PricebookEntries:PricebookEntry"
    ],
    PricebookEntry: ["UnitPrice IsActive", "Product2 Pricebook2", ""],
    OpportunityContactRole: ["Role IsPrimary", "Contact Opportunity", ""],
    Task: ["Subject Status ActivityDate", "What Who Owner", ""],
    Quote: [
      "Name Status TotalPrice",
      "Opportunity Contact",
      "QuoteLineItems:QuoteLineItem"
    ],
    Terms__c: ["Name Region__c Body__c Active__c", "", ""]
  };
  const columns = (object) =>
    [
      ...(schema[object]?.[0] || "Name Description").split(" "),
      "Id",
      "CreatedDate"
    ].filter((x, i, a) => a.indexOf(x) === i);
  function relations(object, side, system = false) {
    const names = schema[object]?.[side === "lookup" ? 1 : 2] || "";
    return (
      names +
      (system && side === "lookup" ? " CreatedBy:User LastModifiedBy:User" : "")
    )
      .trim()
      .split(" ")
      .filter(Boolean)
      .map((pair) => {
        const [rel, target] = pair.split(":");
        return {
          rel,
          object: target || (rel === "Owner" ? "User" : rel),
          kind: ["What", "Who"].includes(rel) ? "poly" : side
        };
      });
  }
  function node(id, parent, kind, alias, object, extra = {}) {
    return {
      id,
      parent,
      kind,
      alias,
      object,
      rel: alias,
      fields: columns(object).slice(0, 3),
      filters: [],
      sort: [],
      limit: kind === "list" ? 50 : "",
      rows: kind === "list" ? 4 : 1,
      ...(kind === "poly" && {
        types:
          alias === "Who" ? ["Contact", "Lead"] : ["Account", "Opportunity"]
      }),
      ...extra
    };
  }
  const root = (object) => node(0, null, "root", object, object);
  const path = (nodes, n) =>
    n.parent == null
      ? [n]
      : [
          ...path(
            nodes,
            nodes.find((p) => p.id === n.parent)
          ),
          n
        ];
  const tagPath = (nodes, n) =>
    path(nodes, n)
      .slice(1)
      .map((x) => (x.kind === "query" ? "$Data." + x.alias : x.alias))
      .join(".");
  const many = (n) =>
    ["list", "junction", "recursive"].includes(n.kind) ||
    (n.kind === "query" && n.multiple);
  function quote() {
    const nodes = [root("Opportunity")];
    const add = (parent, kind, alias, object, extra) =>
      nodes.push(node(nodes.length, parent, kind, alias, object, extra));
    add(0, "lookup", "Account", "Account");
    add(0, "lookup", "Owner", "User");
    add(0, "lookup", "Pricebook", "Pricebook2", { rel: "Pricebook2" });
    add(0, "list", "HardwareLines", "OpportunityLineItem", {
      rel: "OpportunityLineItems",
      rows: 6,
      limit: 200,
      filters: [["Product2.Family", "=", "Hardware"]],
      sort: [["SortOrder", "Asc"]],
      description: "Hardware in quote order, excluding services."
    });
    add(0, "junction", "Buyers", "Contact", {
      rel: "OpportunityContactRoles",
      via: "Contact",
      distinct: true,
      rows: 3,
      limit: 20,
      fields: ["Name", "Email", "link.Role"]
    });
    add(0, "list", "Tasks", "Task", { rows: 8 });
    add(0, "query", "Terms", "Terms__c", {
      filters: [["Region__c", "=", "$Root.Account.BillingState"]]
    });
    add(1, "list", "Contacts", "Contact", { limit: "", rows: 13 });
    add(1, "lookup", "Owner", "User");
    add(1, "recursive", "Ancestors", "Account", {
      rel: "Parent",
      depth: 50,
      direction: "Up",
      rows: 5
    });
    add(4, "lookup", "Product", "Product2", { rel: "Product2" });
    add(4, "list", "Schedules", "OpportunityLineItemSchedule");
    add(6, "poly", "What", "What", { types: ["Opportunity", "Account"] });
    add(6, "poly", "Who", "Who", { types: ["Contact", "Lead"] });
    add(8, "list", "Cases", "Case");
    add(15, "list", "Comments", "CaseComment", { rel: "CaseComments" });
    add(0, "rollup", "Units", "Number", {
      of: 4,
      fn: "SUM",
      field: "Quantity"
    });
    add(1, "lookup", "Parent", "Account");
    for (let i = 19; i < 29; i++) add(i - 1, "lookup", "Parent", "Account");
    add(5, "lookup", "Account", "Account");
    add(6, "lookup", "Owner", "User");
    add(11, "list", "PricebookEntries", "PricebookEntry");
    add(31, "lookup", "Pricebook", "Pricebook2", { rel: "Pricebook2" });
    add(0, "computed", "Deposit", "Currency", { expression: "Amount * 0.25" });
    return nodes;
  }
  function sample(object) {
    if (object === "Opportunity") return quote();
    let nodes = [root(object)];
    if (object === "Account") {
      for (let i = 1; i <= 50; i++)
        nodes.push(node(i, i - 1, "lookup", "Parent", "Account"));
      nodes.push(
        node(51, 0, "recursive", "Subsidiaries", "Account", {
          rel: "ChildAccounts",
          direction: "Down",
          depth: 60,
          rows: 36
        })
      );
    } else
      for (const side of ["lookup", "list"])
        for (const r of relations(object, side))
          nodes.push(node(nodes.length, 0, r.kind, r.rel, r.object, r));
    return nodes;
  }
  function seed(id, name, object, description, live, edited) {
    const nodes = sample(object),
      versions = [];
    for (let v = live; v; v--) {
      const snapshot = structuredClone(nodes);
      if (id === "quote") {
        snapshot.splice(-1);
        snapshot.push(
          node(50, 0, "list", "Services", "OpportunityLineItem", {
            rel: "OpportunityLineItems"
          })
        );
        snapshot[4].limit = v * 25;
        if (v < 3) snapshot.splice(16, 1);
      }
      versions.push({
        v,
        nodes: snapshot,
        note: ["Initial release", "Separate services", "Include case comments"][
          v - 1
        ],
        date: "Dec " + v * 5 + ", 2026"
      });
    }
    return {
      id,
      name,
      object,
      description,
      nodes,
      versions,
      edited,
      dirty: !live || id === "quote"
    };
  }
  const models = loadData("models-v1", [
    seed(
      "quote",
      "Quote data",
      "Opportunity",
      "Products, buyers and account terms",
      3,
      "2 hours ago"
    ),
    seed(
      "accounts",
      "Account hierarchy",
      "Account",
      "Parent companies and subsidiaries",
      0,
      "Today"
    ),
    seed(
      "cases",
      "Case summary",
      "Case",
      "Support history and follow-up tasks",
      1,
      "3 days ago"
    ),
    seed(
      "welcome",
      "Contact details",
      "Contact",
      "Welcome packs and correspondence",
      1,
      "5 days ago"
    ),
    seed(
      "renewal",
      "Renewal data",
      "Opportunity",
      "Contract pricing and renewals",
      1,
      "Last week"
    )
  ]);
  const find = (id) => models.find((m) => m.id === id);
  const binding = (state) => state.binding;
  const usage = (m, v) =>
    library.flatMap((item, i) => {
      const pin = binding(item.versions[0]?.state || item.state);
      return pin?.id === m.id && (!v || pin.v === v)
        ? [{ i, name: item.state.name, v: pin.v }]
        : [];
    });
  const queries = (nodes) => new Set(nodes.map((n) => step(nodes, n))).size;
  function step(nodes, n) {
    if (n.kind === "root") return 1;
    const p = nodes.find((x) => x.id === n.parent);
    if (
      (n.kind === "lookup" && path(nodes, n).length % 5 !== 1) ||
      n.kind === "computed"
    )
      return step(nodes, p);
    if (n.kind === "rollup")
      return step(nodes, nodes.find((x) => x.id === n.of) || p);
    return (
      2 +
      nodes
        .slice(0, nodes.indexOf(n))
        .filter(
          (x) =>
            !["root", "computed", "rollup"].includes(x.kind) &&
            (x.kind !== "lookup" || path(nodes, x).length % 5 === 1)
        ).length
    );
  }
  return {
    models,
    find,
    usage,
    queries,
    step,
    columns,
    relations,
    root,
    node,
    path,
    tagPath,
    many,
    sample
  };
})();
