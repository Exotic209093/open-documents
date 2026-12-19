import { LightningElement, api } from "lwc";

const OP_LABELS = {
  eq: "equals",
  ne: "not equal to",
  gt: "greater than",
  gte: "at least",
  lt: "less than",
  lte: "at most",
  in: "is one of",
  notIn: "is none of",
  like: "matches (% wildcard)",
  isNull: "is blank",
  notNull: "is not blank"
};
const ORDERED = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "notIn",
  "isNull",
  "notNull"
];
const TEXT = [...ORDERED, "like"];
const BOOLEAN = ["eq", "ne"];
const BLANK_ONLY = ["isNull", "notNull"];
const NUMBER_TYPES = new Set([
  "double",
  "currency",
  "percent",
  "integer",
  "long"
]);
const NO_VALUE = new Set(["isNull", "notNull"]);
const LIST_OPS = new Set(["in", "notIn"]);
/** Most levels of groups (ODQueryPlanner: 10). */
const MAX_DEPTH = 10;

/** Operators that suit a field type (docs/contracts.md, Data models, OPERATOR_TYPE). */
export function operatorsFor(type) {
  const t = (type || "").toLowerCase();
  if (t === "boolean") {
    return BOOLEAN;
  }
  if (t === "multipicklist") {
    return BLANK_ONLY;
  }
  if (NUMBER_TYPES.has(t) || t === "date" || t === "datetime" || t === "time") {
    return ORDERED;
  }
  return TEXT;
}

/** The value typed into a condition, as the definition stores it for the field type. */
export function typedValue(text, type, op) {
  const t = (type || "").toLowerCase();
  const one = (s) => {
    const v = s.trim();
    if (v.startsWith("$")) {
      return v;
    }
    if (t === "boolean") {
      return v === "true";
    }
    if (NUMBER_TYPES.has(t) && v !== "" && !Number.isNaN(Number(v))) {
      return Number(v);
    }
    return v;
  };
  if (LIST_OPS.has(op)) {
    return String(text || "")
      .split(",")
      .filter((s) => s.trim() !== "")
      .map(one);
  }
  return one(String(text ?? ""));
}

const isGroup = (e) =>
  e && typeof e === "object" && (Array.isArray(e.all) || Array.isArray(e.any));
const entries = (g) => (Array.isArray(g.all) ? g.all : g.any);
const clone = (v) => JSON.parse(JSON.stringify(v));

/**
 * A data model filter ({ "all" | "any": [conditions and groups] }) as editable rows: each group
 * with its AND/OR switch, each condition with field, operator and value (or, with allowRef, a
 * field of the root record). Fires `change` with `detail.filter` (null when it has no
 * conditions).
 */
export default class OdDataModelFilter extends LightningElement {
  /** The filter, or null for none. */
  @api filter;
  /** Fields of the rows: { value (path), label, type }. */
  @api fields = [];
  /** Whether a condition can compare with a field of the root record (`ref`: query nodes only). */
  @api allowRef = false;
  @api label = "Filter";

  get root() {
    return isGroup(this.filter) ? this.filter : { all: [] };
  }

  get isEmpty() {
    return entries(this.root).length === 0;
  }

  get fieldOptions() {
    const opts = (this.fields || []).map((f) => ({
      label:
        f.label && f.label !== f.value ? `${f.label} (${f.value})` : f.value,
      value: f.value
    }));
    // A path the list doesn't offer (a lookup typed into the JSON) still shows.
    const known = new Set(opts.map((o) => o.value));
    for (const r of this.rows) {
      if (r.isCondition && r.field && !known.has(r.field)) {
        known.add(r.field);
        opts.push({ label: r.field, value: r.field });
      }
    }
    return opts;
  }

  typeOf(path) {
    const f = (this.fields || []).find((x) => x.value === path);
    return f ? f.type : "";
  }

  /** Groups and conditions, depth first, each with the index path that reaches it. */
  get rows() {
    const out = [];
    const walk = (g, path, depth) => {
      const logic = Array.isArray(g.all) ? "all" : "any";
      out.push({
        key: `g${path.join(".")}`,
        isGroup: true,
        path: path.join("."),
        depth,
        logic,
        logicLabel:
          logic === "all" ? "All of these (AND)" : "Any of these (OR)",
        canNest: depth < MAX_DEPTH - 1,
        canRemove: path.length > 0,
        style: `margin-inline-start: ${depth * 1}rem`
      });
      entries(g).forEach((e, i) => {
        const p = [...path, i];
        if (isGroup(e)) {
          walk(e, p, depth + 1);
          return;
        }
        const c = e || {};
        const type = this.typeOf(c.field);
        const ops = operatorsFor(type);
        const op = c.op || "eq";
        const usesRef = c.ref !== undefined && c.ref !== null;
        const v = c.value;
        out.push({
          key: `c${p.join(".")}`,
          isCondition: true,
          path: p.join("."),
          number: i + 1,
          field: c.field || "",
          op,
          opOptions: (ops.includes(op) ? ops : [...ops, op]).map((o) => ({
            label: OP_LABELS[o] || o,
            value: o
          })),
          needsValue: !NO_VALUE.has(op),
          usesRef,
          ref: c.ref || "",
          valueText: Array.isArray(v)
            ? v.join(", ")
            : v === undefined || v === null
              ? ""
              : String(v),
          valueLabel: LIST_OPS.has(op)
            ? "Values, separated by commas"
            : "Value",
          style: `margin-inline-start: ${(depth + 1) * 1}rem`
        });
      });
    };
    walk(this.root, [], 0);
    return out;
  }

  /** The filter with `fn` applied to the entry at `path` (dot-separated indexes; '' is the root). */
  edit(path, fn) {
    const next = clone(this.root);
    let target = next;
    let parent = null;
    let index = -1;
    for (const part of path === "" ? [] : path.split(".")) {
      parent = target;
      index = Number(part);
      target = entries(target)[index];
    }
    fn(target, parent, index);
    this.emit(next);
  }

  emit(next) {
    const filter = entries(next).length ? next : null;
    this.dispatchEvent(new CustomEvent("change", { detail: { filter } }));
  }

  handleLogic(e) {
    const logic = e.detail.value;
    this.edit(e.target.dataset.path, (g) => {
      const list = entries(g);
      delete g.all;
      delete g.any;
      g[logic] = list;
    });
  }

  handleAddCondition(e) {
    const field = this.fieldOptions.length ? this.fieldOptions[0].value : "";
    this.edit(e.currentTarget.dataset.path, (g) => {
      entries(g).push({ field, op: "eq", value: "" });
    });
  }

  handleAddGroup(e) {
    this.edit(e.currentTarget.dataset.path, (g) => {
      entries(g).push({ any: [] });
    });
  }

  handleRemove(e) {
    this.edit(e.currentTarget.dataset.path, (t, parent, index) => {
      entries(parent).splice(index, 1);
    });
  }

  handleField(e) {
    const field = e.detail.value;
    const ops = operatorsFor(this.typeOf(field));
    this.edit(e.target.dataset.path, (c) => {
      c.field = field;
      if (!ops.includes(c.op)) {
        c.op = ops[0];
      }
    });
  }

  handleOp(e) {
    const op = e.detail.value;
    this.edit(e.target.dataset.path, (c) => {
      c.op = op;
      if (NO_VALUE.has(op)) {
        delete c.value;
        delete c.ref;
      } else if (c.ref === undefined) {
        c.value = typedValue(
          Array.isArray(c.value) ? c.value.join(",") : String(c.value ?? ""),
          this.typeOf(c.field),
          op
        );
      }
    });
  }

  handleValue(e) {
    const text = e.target.value;
    this.edit(e.target.dataset.path, (c) => {
      c.value = typedValue(text, this.typeOf(c.field), c.op);
    });
  }

  handleRef(e) {
    const ref = e.target.value;
    this.edit(e.target.dataset.path, (c) => {
      c.ref = ref;
    });
  }

  handleUseRef(e) {
    const on = e.target.checked;
    this.edit(e.target.dataset.path, (c) => {
      if (on) {
        delete c.value;
        c.ref = "";
      } else {
        delete c.ref;
        c.value = "";
      }
    });
  }

  get logicOptions() {
    return [
      { label: "All of these (AND)", value: "all" },
      { label: "Any of these (OR)", value: "any" }
    ];
  }
}
