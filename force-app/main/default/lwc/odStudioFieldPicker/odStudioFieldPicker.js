import { LightningElement, api } from "lwc";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import { reduceError } from "c/odUtils";
import { HELPER_GROUPS } from "./helpers";

/** SOQL allows five levels of parent relationships. */
export const MAX_DEPTH = 4;

const SYSTEM_FIELDS = new Set([
  "Id",
  "IsDeleted",
  "CreatedById",
  "CreatedDate",
  "LastModifiedById",
  "LastModifiedDate",
  "SystemModstamp",
  "LastActivityDate",
  "LastViewedDate",
  "LastReferencedDate"
]);
const SCAFFOLD_TYPES = new Set([
  "string",
  "currency",
  "double",
  "integer",
  "percent",
  "date",
  "datetime",
  "picklist"
]);

/**
 * The tag to insert for a field, by type.
 * @param {string} path full merge path
 * @param {string} type field type from describeFields
 */
export function tagFor(path, type) {
  const t = String(type || "").toLowerCase();
  if (t === "currency") {
    return `{{currency ${path}}}`;
  }
  if (t === "date" || t === "datetime") {
    return `{{date ${path}}}`;
  }
  if (t === "percent") {
    return `{{percent ${path}}}`;
  }
  if (t === "richtext" || t === "html") {
    return `{{{${path}}}}`;
  }
  if (t === "boolean") {
    return `{{yesno ${path} "Yes" "No"}}`;
  }
  return `{{${path}}}`;
}

function escapeText(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Table scaffold for a child relationship.
 * @param {string} relationshipName
 * @param {{label: string, apiName: string, type: string}[]} columns
 */
export function childTableHtml(relationshipName, columns) {
  const cols = columns.length
    ? columns
    : [{ label: "Name", apiName: "Name", type: "string" }];
  const head = cols.map((c) => `<th>${escapeText(c.label)}</th>`).join("");
  const cells = cols
    .map((c) => `<td>${tagFor(c.apiName, c.type)}</td>`)
    .join("");
  return (
    '<table class="od-table" style="width: 100%; border-collapse: collapse">\n' +
    `  <thead><tr>${head}</tr></thead>\n` +
    "  <tbody>\n" +
    `    {{#each ${relationshipName}}}\n` +
    `    <tr>${cells}</tr>\n` +
    "    {{/each}}\n" +
    "  </tbody>\n" +
    "</table>\n"
  );
}

/**
 * Picks up to four useful columns for a child table: Name first, then data fields.
 * @param {object[]} fields describeFields result for the child object
 */
export function pickColumns(fields) {
  const usable = (fields || []).filter(
    (f) =>
      !f.isChild &&
      !SYSTEM_FIELDS.has(f.apiName) &&
      SCAFFOLD_TYPES.has(String(f.type || "").toLowerCase())
  );
  const name = usable.find((f) => f.apiName === "Name");
  const rest = usable.filter((f) => f !== name).slice(0, name ? 3 : 4);
  return (name ? [name, ...rest] : rest).map((f) => ({
    label: f.label,
    apiName: f.path || f.apiName,
    type: f.type
  }));
}

/**
 * Field tree for the template's root object, lazy lookups, child relationship
 * scaffolds and helper snippets. Fires `insert` with { text, isHtml }.
 */
export default class OdStudioFieldPicker extends LightningElement {
  helperGroups = HELPER_GROUPS.map((g) => ({
    ...g,
    items: g.items.map((item, index) => ({
      ...item,
      key: `${g.key}-${index}`
    }))
  }));

  loading = false;
  error;
  searchTerm = "";
  nodes = {};
  rootKeys = [];

  _rootObject;
  _seq = 0;

  @api
  get rootObject() {
    return this._rootObject;
  }
  set rootObject(value) {
    if (value === this._rootObject) {
      return;
    }
    this._rootObject = value;
    this.loadRoot();
  }

  async loadRoot() {
    this.nodes = {};
    this.rootKeys = [];
    this.error = null;
    if (!this._rootObject) {
      return;
    }
    const seq = ++this._seq;
    this.loading = true;
    try {
      const fields = await describeFields({
        objectApiName: this._rootObject
      });
      if (seq !== this._seq) {
        return;
      }
      const added = this.addNodes(fields, "", 0, "");
      this.rootKeys = added;
    } catch (error) {
      if (seq === this._seq) {
        this.error = reduceError(error);
      }
    } finally {
      if (seq === this._seq) {
        this.loading = false;
      }
    }
  }

  addNodes(fields, prefix, depth, parentKey) {
    const nodes = { ...this.nodes };
    const keys = [];
    (fields || []).forEach((f) => {
      const isChild = !!f.isChild || f.type === "child";
      if (isChild && depth > 0) {
        return; // children of a parent lookup can't be looped over
      }
      const ownPath = f.path || f.apiName;
      const key = `${parentKey}/${f.relationshipName || f.apiName}`;
      const isReference =
        !isChild &&
        String(f.type).toLowerCase() === "reference" &&
        !!f.referenceTo &&
        !!f.relationshipName &&
        depth < MAX_DEPTH;
      nodes[key] = {
        key,
        label: f.label,
        apiName: f.apiName,
        type: f.type,
        path: isChild ? f.relationshipName || ownPath : prefix + ownPath,
        referenceTo: f.referenceTo,
        relationshipName: f.relationshipName,
        isChild,
        isReference,
        depth,
        childPrefix: isReference ? `${prefix}${f.relationshipName}.` : null,
        expanded: false,
        loading: false,
        childKeys: null
      };
      keys.push(key);
    });
    this.nodes = nodes;
    return keys;
  }

  updateNode(key, changes) {
    this.nodes = { ...this.nodes, [key]: { ...this.nodes[key], ...changes } };
  }

  async toggle(key) {
    const node = this.nodes[key];
    if (!node || !node.isReference) {
      return;
    }
    if (node.expanded) {
      this.updateNode(key, { expanded: false });
      return;
    }
    if (node.childKeys) {
      this.updateNode(key, { expanded: true });
      return;
    }
    this.updateNode(key, { expanded: true, loading: true, error: null });
    try {
      const fields = await describeFields({ objectApiName: node.referenceTo });
      const childKeys = this.addNodes(
        fields,
        node.childPrefix,
        node.depth + 1,
        key
      );
      this.updateNode(key, { childKeys, loading: false });
    } catch (error) {
      this.updateNode(key, { loading: false, error: reduceError(error) });
    }
  }

  async insertChildTable(node) {
    let columns = [];
    if (node.referenceTo) {
      try {
        columns = pickColumns(
          await describeFields({ objectApiName: node.referenceTo })
        );
      } catch {
        columns = [];
      }
    }
    this.fireInsert(
      childTableHtml(node.relationshipName || node.path, columns),
      true
    );
  }

  fireInsert(text, isHtml) {
    this.dispatchEvent(
      new CustomEvent("insert", { detail: { text, isHtml: !!isHtml } })
    );
  }

  // ---------- events ----------

  handleSearch(event) {
    this.searchTerm = (event.target.value || "").trim().toLowerCase();
  }

  handleRowClick(event) {
    const node = this.nodes[event.currentTarget.dataset.key];
    if (!node) {
      return;
    }
    if (node.isReference) {
      this.toggle(node.key);
    } else if (node.isChild) {
      this.insertChildTable(node);
    } else {
      this.fireInsert(tagFor(node.path, node.type), false);
    }
  }

  handleHelperClick(event) {
    const { group, index } = event.currentTarget.dataset;
    const item = HELPER_GROUPS.find((g) => g.key === group).items[
      Number(index)
    ];
    this.fireInsert(item.text, item.isHtml);
  }

  // ---------- view ----------

  get rows() {
    const out = [];
    const term = this.searchTerm;
    const decorate = (node) => {
      const indent = node.depth * 1.25;
      let hint = node.path;
      if (node.isChild) {
        hint = `Table of ${node.relationshipName || node.path}`;
      } else if (node.isReference) {
        hint = `${node.childPrefix.slice(0, -1)} (lookup)`;
      }
      return {
        ...node,
        hint,
        indentStyle: `padding-left: ${indent}rem`,
        toggleIcon: node.expanded
          ? "utility:chevrondown"
          : "utility:chevronright",
        typeLabel: node.isChild ? "list" : node.type,
        ariaExpanded: node.isReference ? String(!!node.expanded) : null,
        title: node.isReference
          ? `Show fields of ${node.label}`
          : node.isChild
            ? `Insert a table that repeats for each ${node.label} record`
            : `Insert ${tagFor(node.path, node.type)}`
      };
    };
    if (term) {
      Object.values(this.nodes).forEach((node) => {
        const hay = `${node.label} ${node.apiName} ${node.path}`.toLowerCase();
        if (hay.includes(term)) {
          out.push(decorate({ ...node, depth: 0 }));
        }
      });
      return out;
    }
    const walk = (keys) => {
      keys.forEach((key) => {
        const node = this.nodes[key];
        if (!node) {
          return;
        }
        out.push(decorate(node));
        if (node.expanded && node.childKeys) {
          walk(node.childKeys);
        }
      });
    };
    walk(this.rootKeys);
    return out;
  }

  get hasRows() {
    return this.rows.length > 0;
  }

  get showNoMatch() {
    return !this.loading && !this.error && !!this.searchTerm && !this.hasRows;
  }

  get showPickObject() {
    return !this._rootObject;
  }

  get helperItems() {
    return this.helperGroups.map((g) => ({
      ...g,
      items: g.items.map((item, index) => ({
        ...item,
        index,
        group: g.key
      }))
    }));
  }
}
