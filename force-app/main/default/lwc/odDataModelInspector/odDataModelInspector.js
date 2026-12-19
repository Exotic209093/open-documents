import { LightningElement, api } from "lwc";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import { reduceError } from "c/odUtils";
import {
  KINDS,
  CONTAINERS,
  LIST_KINDS,
  aliasProblem,
  allNodes,
  ancestry,
  describePath,
  displayName,
  findNode,
  rowsPath
} from "c/odDataModelTree";

const SORT_DIRS = [
  { label: "Ascending", value: "asc" },
  { label: "Descending", value: "desc" }
];
const FUNCTIONS = ["count", "sum", "avg", "min", "max"].map((f) => ({
  label: f.toUpperCase(),
  value: f
}));
const NUMBER_TYPES = new Set([
  "double",
  "currency",
  "percent",
  "integer",
  "long"
]);
const ORDERED_TYPES = new Set([...NUMBER_TYPES, "date", "datetime", "time"]);

/**
 * The inspector for the selected node (design §7.4): the Node tab (alias, description, the
 * kind's own settings, filter, sort, limit, required, relationships to add) and the Fields tab
 * (fields pinned for template authors). Field lists come from ODTemplateController.describeFields.
 * Fires `nodechange` ({ id, patch }: properties to set, undefined to remove), `addnode`
 * ({ parentId, node }), `removenode` ({ id }) and `select` ({ id }).
 */
export default class OdDataModelInspector extends LightningElement {
  @api definition;
  @api readOnly = false;
  tab = "node";
  rowFields = [];
  childFields = [];
  describeError;
  _nodeId = "";
  _loadedFor;

  @api
  get nodeId() {
    return this._nodeId;
  }
  set nodeId(value) {
    this._nodeId = value || "";
  }

  renderedCallback() {
    const key = `${this.rowsTarget}|${this.childTarget}`;
    if (this.definition && key !== this._loadedFor) {
      this._loadedFor = key;
      this.loadFields();
    }
    if (this.isRollup && this.definition) {
      this.loadRollupFields();
    }
  }

  async loadFields() {
    this.describeError = undefined;
    const rows = this.rowsTarget;
    const kids = this.childTarget;
    try {
      const [a, b] = await Promise.all([
        rows ? describeFields({ objectApiName: rows }) : [],
        kids && kids !== rows ? describeFields({ objectApiName: kids }) : null
      ]);
      this.rowFields = a || [];
      this.childFields = b || this.rowFields;
    } catch (e) {
      this.rowFields = [];
      this.childFields = [];
      this.describeError = reduceError(e);
    }
  }

  get rowsTarget() {
    return this.definition ? rowsPath(this.definition, this._nodeId) : null;
  }

  get childTarget() {
    return this.definition ? describePath(this.definition, this._nodeId) : null;
  }

  // ------------------------------------------------------------------ the node

  get isRoot() {
    return this._nodeId === "";
  }

  get node() {
    if (!this.definition || this.isRoot) {
      return { kind: "root" };
    }
    const e = findNode(this.definition, this._nodeId);
    return e ? e.node : { kind: "root" };
  }

  get kind() {
    return this.node.kind;
  }

  get meta() {
    return KINDS[this.kind] || { glyph: "•", label: this.kind, role: "value" };
  }

  get title() {
    return this.isRoot ? (this.definition || {}).root : displayName(this.node);
  }

  get glyphClass() {
    return `od-glyph od-glyph_${this.meta.role}`;
  }

  get subtitle() {
    if (this.isRoot) {
      return "The record each document is for";
    }
    const n = this.node;
    return [this.meta.label, n.path || n.object].filter(Boolean).join(" · ");
  }

  get crumbs() {
    if (!this.definition) {
      return [];
    }
    const list = [{ id: "", label: this.definition.root }];
    for (const n of ancestry(this.definition, this._nodeId)) {
      list.push({ id: n.id, label: displayName(n) });
    }
    return list.map((c, i) => ({
      ...c,
      key: `crumb-${i}`,
      current: i === list.length - 1,
      notLast: i < list.length - 1
    }));
  }

  get isNodeTab() {
    return this.tab === "node";
  }

  get isFieldsTab() {
    return this.tab === "fields";
  }

  get tabs() {
    return [
      { value: "node", label: "Node" },
      { value: "fields", label: "Fields" }
    ].map((t) => ({
      ...t,
      selected: String(t.value === this.tab),
      tabIndex: t.value === this.tab ? "0" : "-1",
      className: `od-tab${t.value === this.tab ? " od-tab_on" : ""}`,
      id: `od-tab-${t.value}`
    }));
  }

  handleTab(e) {
    this.tab = e.currentTarget.dataset.value;
  }

  handleTabKey(e) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      this.tab = this.tab === "node" ? "fields" : "node";
      Promise.resolve().then(() => {
        const el = this.template.querySelector(`[data-value="${this.tab}"]`);
        if (el) {
          el.focus();
        }
      });
    }
  }

  // ------------------------------------------------------------------ settings

  get hasAlias() {
    return !this.isRoot;
  }

  get aliasError() {
    const n = this.node;
    return this.isRoot
      ? ""
      : aliasProblem(this.definition, n.id, n.alias || "", n.kind);
  }

  get hasRows() {
    return LIST_KINDS.has(this.kind) || this.kind === "recursive";
  }

  get filterLabel() {
    if (this.isQuery) {
      return "Match criteria";
    }
    return this.isRecursive ? "Stop at rows that don't match" : "Filter";
  }

  get depthHint() {
    return "Use {{@depth}} for the level of each row (1 for the direct parent or child).";
  }

  get linkHint() {
    return "Use {{link.Role}} for a field of the junction row.";
  }

  get hasSortAndLimit() {
    return LIST_KINDS.has(this.kind);
  }

  get isRecursive() {
    return this.kind === "recursive";
  }

  get isJunction() {
    return this.kind === "junction";
  }

  get isQuery() {
    return this.kind === "query";
  }

  get isRollup() {
    return this.kind === "rollup";
  }

  get isComputed() {
    return this.kind === "computed";
  }

  get isPoly() {
    return this.kind === "poly";
  }

  get canHoldNodes() {
    return this.isRoot || CONTAINERS.has(this.kind);
  }

  get canRemove() {
    return !this.isRoot && !this.readOnly;
  }

  get filterFields() {
    return this.rowFields
      .filter((f) => !f.isChild && f.type !== "textarea")
      .map((f) => ({ value: f.apiName, label: f.label, type: f.type }));
  }

  get sortRows() {
    const sort = Array.isArray(this.node.sort) ? this.node.sort : [];
    return sort.map((s, i) => ({
      key: `sort-${i}`,
      index: String(i),
      field: (s && s.field) || "",
      dir: (s && s.dir) || "asc",
      fieldLabel: `Sort field ${i + 1}`,
      dirLabel: `Sort direction ${i + 1}`,
      removeLabel: `Remove sort ${i + 1}`
    }));
  }

  get canAddSort() {
    return !this.readOnly && this.sortRows.length < 3;
  }

  get sortFieldOptions() {
    return this.filterFields.map((f) => ({ label: f.label, value: f.value }));
  }

  get sortDirs() {
    return SORT_DIRS;
  }

  get directionOptions() {
    return [
      { label: "Up (ancestors)", value: "up" },
      { label: "Down (descendants)", value: "down" }
    ];
  }

  get functionOptions() {
    return FUNCTIONS;
  }

  get typesText() {
    return Array.isArray(this.node.types) ? this.node.types.join(", ") : "";
  }

  get lookupOptions() {
    return this.rowFields
      .filter(
        (f) => f.relationshipName && !f.isChild && f.referenceTo !== "Name"
      )
      .map((f) => ({
        label: `${f.label} (${f.relationshipName})`,
        value: f.relationshipName
      }));
  }

  /** List nodes a rollup here can summarise: children nodes at or below the node holding it. */
  get listNodeOptions() {
    if (!this.definition) {
      return [];
    }
    const e = findNode(this.definition, this._nodeId);
    const holder = e && e.parent ? e.parent.nodes || [] : this.definition.nodes;
    const out = [];
    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (n.kind === "children") {
          out.push({ label: displayName(n), value: n.id });
          walk(n.nodes);
        }
      }
    };
    walk(holder);
    return out;
  }

  /** Fields of the rollup's list that suit its function. */
  get rollupFieldOptions() {
    return this.rollupFields
      .filter((f) => {
        const t = (f.type || "").toLowerCase();
        return this.node.fn === "sum" || this.node.fn === "avg"
          ? NUMBER_TYPES.has(t)
          : ORDERED_TYPES.has(t);
      })
      .map((f) => ({ label: f.label, value: f.apiName }));
  }

  rollupFields = [];
  _rollupFor;

  get needsRollupField() {
    return this.isRollup && this.node.fn && this.node.fn !== "count";
  }

  async loadRollupFields() {
    const of = this.node.of;
    const target = of ? rowsPath(this.definition, of) : null;
    if (target === this._rollupFor) {
      return;
    }
    this._rollupFor = target;
    try {
      this.rollupFields = target
        ? await describeFields({ objectApiName: target })
        : [];
    } catch {
      this.rollupFields = [];
    }
  }

  // ------------------------------------------------------------------ relationships to add

  get addLookupOptions() {
    return this.childFields
      .filter((f) => f.relationshipName && !f.isChild)
      .map((f) => ({
        label: `${f.label} (${f.relationshipName})${f.referenceTo === "Name" ? " · polymorphic" : ""}`,
        value: f.relationshipName
      }));
  }

  get addListOptions() {
    return this.childFields
      .filter((f) => f.isChild)
      .map((f) => ({ label: f.label, value: f.relationshipName }));
  }

  get addValueOptions() {
    const opts = [
      {
        label: "Rollup (count, sum, average, minimum, maximum)",
        value: "rollup"
      },
      { label: "Computed value", value: "computed" }
    ];
    if (this.isRoot) {
      opts.push({ label: "Records found by criteria ($Data)", value: "query" });
    }
    if (this.isRoot || this.kind === "parent" || this.kind === "children") {
      opts.push({ label: "Hierarchy (self relationship)", value: "recursive" });
    }
    return opts;
  }

  handleAddLookup(e) {
    const rel = e.detail.value;
    const f = this.childFields.find((x) => x.relationshipName === rel);
    const poly = f && f.referenceTo === "Name";
    this.fire("addnode", {
      parentId: this._nodeId,
      node: poly ? { kind: "poly", path: rel } : { kind: "parent", path: rel }
    });
    e.target.value = null;
  }

  handleAddList(e) {
    this.fire("addnode", {
      parentId: this._nodeId,
      node: { kind: "children", path: e.detail.value, limit: 50 }
    });
    e.target.value = null;
  }

  handleAddValue(e) {
    const kind = e.detail.value;
    const n = this.nextAlias(kind);
    const nodes = {
      rollup: {
        kind,
        alias: n,
        fn: "count",
        of: (this.listNodeOptions[0] || {}).value
      },
      computed: { kind, alias: n, expr: "" },
      query: {
        kind,
        alias: n,
        object: (this.definition || {}).root,
        single: true,
        filter: { all: [] },
        limit: 1
      },
      recursive: {
        kind,
        alias: n,
        direction: "up",
        path: "Parent",
        maxDepth: 10
      }
    };
    this.fire("addnode", { parentId: this._nodeId, node: nodes[kind] });
    e.target.value = null;
  }

  nextAlias(kind) {
    const base = {
      rollup: "Total",
      computed: "Value",
      query: "Found",
      recursive: "Hierarchy"
    }[kind];
    const used = new Set(
      allNodes(this.definition).map((x) => (x.node.alias || "").toLowerCase())
    );
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) {
      name = `${base}${i}`;
    }
    return name;
  }

  // ------------------------------------------------------------------ edits

  patch(patch) {
    this.fire("nodechange", { id: this._nodeId, patch });
  }

  handleText(e) {
    const key = e.target.dataset.key;
    const v = e.target.value;
    this.patch({ [key]: v === "" ? undefined : v });
  }

  handleNumber(e) {
    const key = e.target.dataset.key;
    const v = e.target.value;
    if (e.target.checkValidity && e.target.checkValidity() === false) {
      e.target.reportValidity();
      return;
    }
    this.patch({ [key]: v === "" || v === null ? undefined : Number(v) });
  }

  handleCheck(e) {
    const key = e.target.dataset.key;
    this.patch({ [key]: e.target.checked ? true : undefined });
  }

  handlePick(e) {
    const key = e.target.dataset.key;
    this.patch({ [key]: e.detail.value || undefined });
  }

  handleTypes(e) {
    const types = e.target.value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    this.patch({ types: types.length ? types : undefined });
  }

  handleFilter(e) {
    this.patch({ filter: e.detail.filter || undefined });
  }

  setSort(fn) {
    const sort = (Array.isArray(this.node.sort) ? this.node.sort : []).map(
      (s) => ({ ...s })
    );
    fn(sort);
    this.patch({ sort: sort.length ? sort : undefined });
  }

  handleAddSort() {
    const first = this.sortFieldOptions[0];
    this.setSort((s) =>
      s.push({ field: first ? first.value : "Id", dir: "asc" })
    );
  }

  handleSortField(e) {
    const i = Number(e.target.dataset.index);
    this.setSort((s) => {
      s[i].field = e.detail.value;
    });
  }

  handleSortDir(e) {
    const i = Number(e.target.dataset.index);
    this.setSort((s) => {
      s[i].dir = e.detail.value;
    });
  }

  handleRemoveSort(e) {
    const i = Number(e.currentTarget.dataset.index);
    this.setSort((s) => s.splice(i, 1));
  }

  get pinnedFields() {
    const pinned = new Set(
      Array.isArray(this.node.fields) ? this.node.fields : []
    );
    return this.rowFields
      .filter((f) => !f.isChild)
      .map((f) => ({
        key: `pin-${f.apiName}`,
        name: f.apiName,
        label: `${f.label} (${f.apiName})`,
        checked: pinned.has(f.apiName)
      }));
  }

  get canPin() {
    return !this.isRoot && !["rollup", "computed"].includes(this.kind);
  }

  handlePin(e) {
    const name = e.target.dataset.name;
    const fields = new Set(
      Array.isArray(this.node.fields) ? this.node.fields : []
    );
    if (e.target.checked) {
      fields.add(name);
    } else {
      fields.delete(name);
    }
    this.patch({ fields: fields.size ? [...fields] : undefined });
  }

  handleRemove() {
    this.fire("removenode", { id: this._nodeId });
  }

  handleCrumb(e) {
    this.fire("select", { id: e.currentTarget.dataset.id });
  }

  fire(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }
}
