/**
 * Pure helpers for editing a data model definition (docs/contracts.md, Data models) in the
 * builder: node kinds and glyphs, the outline's visible rows, finding, adding and removing
 * nodes, and the describe path of a node's object. No Apex, no DOM.
 */

/** Glyph (decorative), word and colour role of each node kind (design §7.4). */
export const KINDS = {
  root: { glyph: "◆", label: "Record", role: "lookup" },
  parent: { glyph: "↖", label: "Lookup", role: "lookup" },
  poly: { glyph: "◇", label: "Polymorphic lookup", role: "lookup" },
  children: { glyph: "▤", label: "List", role: "list" },
  junction: { glyph: "⧉", label: "Junction list", role: "list" },
  recursive: { glyph: "⟳", label: "Hierarchy", role: "list" },
  query: { glyph: "◎", label: "Found by criteria", role: "data" },
  rollup: { glyph: "Σ", label: "Rollup", role: "value" },
  computed: { glyph: "ƒ", label: "Computed value", role: "value" }
};

/** Kinds that can hold other nodes. */
export const CONTAINERS = new Set([
  "parent",
  "children",
  "junction",
  "recursive",
  "query"
]);

/** Kinds whose rows are a list (filter, sort and limit apply). */
export const LIST_KINDS = new Set(["children", "junction", "query"]);

/** Most nodes in one model (ODQueryPlanner.MAX_MODEL_NODES). */
export const MAX_NODES = 100;

/** A name: a letter, then letters, digits and underscores. */
export const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Parses definition JSON; null when it isn't a definition object. */
export function parseDefinition(text) {
  try {
    const d = JSON.parse(text || "");
    if (!d || typeof d !== "object" || Array.isArray(d)) {
      return null;
    }
    if (!Array.isArray(d.nodes)) {
      d.nodes = [];
    }
    return d;
  } catch {
    return null;
  }
}

/** The definition as the JSON the controller saves (2-space indent, stable). */
export function serialize(definition) {
  return JSON.stringify(definition, null, 2);
}

/** Every node, depth first, with its parent node (null at the top) and depth (1 at the top). */
export function allNodes(definition) {
  const out = [];
  const walk = (nodes, parent, depth) => {
    for (const n of nodes || []) {
      if (n && typeof n === "object") {
        out.push({ node: n, parent, depth });
        walk(n.nodes, n, depth + 1);
      }
    }
  };
  walk(definition && definition.nodes, null, 1);
  return out;
}

/** The node with `id`, with its parent; null when there is none. */
export function findNode(definition, id) {
  return allNodes(definition).find((e) => e.node.id === id) || null;
}

/** The nodes from the top down to the node with `id` (empty when there is none). */
export function ancestry(definition, id) {
  const path = [];
  const walk = (nodes) => {
    for (const n of nodes || []) {
      path.push(n);
      if (n.id === id || walk(n.nodes)) {
        return true;
      }
      path.pop();
    }
    return false;
  };
  walk(definition && definition.nodes);
  return path;
}

/** A node's name in the outline: its alias, else its path, else its kind. */
export function displayName(n) {
  if (!n) {
    return "";
  }
  return n.alias || n.path || (KINDS[n.kind] || {}).label || n.kind || "";
}

/** A new node id not used in `definition` (n1, n2, …). */
export function nextId(definition) {
  const used = new Set(allNodes(definition).map((e) => String(e.node.id)));
  let i = used.size + 1;
  while (used.has(`n${i}`)) {
    i++;
  }
  return `n${i}`;
}

/**
 * Adds `node` (given an id when it has none) inside the node with `parentId`, or at the top
 * for a blank parentId; returns its id.
 */
export function addNode(definition, parentId, node) {
  const n = { ...node, id: node.id || nextId(definition) };
  if (!parentId) {
    definition.nodes.push(n);
  } else {
    const p = findNode(definition, parentId);
    if (!p) {
      throw new Error(`No node ${parentId}`);
    }
    p.node.nodes = p.node.nodes || [];
    p.node.nodes.push(n);
  }
  return n.id;
}

/** Removes the node with `id` (and the nodes inside it); returns its parent's id ('' at the top). */
export function removeNode(definition, id) {
  const e = findNode(definition, id);
  if (!e) {
    return "";
  }
  const list = e.parent ? e.parent.nodes : definition.nodes;
  list.splice(list.indexOf(e.node), 1);
  return e.parent ? e.parent.id : "";
}

/**
 * The describe target of the records a node's children attach to, for describeFields:
 * the root object, then each node's path (lookups, child relationships, a junction's rowAs),
 * dot-separated. A query node starts again at its object. Null when a node on the way has no
 * path.
 */
export function describePath(definition, id) {
  if (!id) {
    return definition.root;
  }
  let target = definition.root;
  for (const n of ancestry(definition, id)) {
    if (n.kind === "query") {
      target = n.object;
    } else if (n.kind === "recursive") {
      // A self relationship: the same object.
    } else if (!n.path) {
      return null;
    } else {
      target = `${target}.${n.path}`;
      if (n.kind === "junction" && n.rowAs) {
        target = `${target}.${n.rowAs}`;
      }
    }
    if (!target) {
      return null;
    }
  }
  return target;
}

/** The describe target of the records a node's own fields, filter and sort use. */
export function rowsPath(definition, id) {
  const e = findNode(definition, id);
  if (!e) {
    return definition.root;
  }
  const n = e.node;
  if (n.kind === "junction") {
    // Filter and sort apply to the junction rows themselves.
    const above = describePath(definition, e.parent ? e.parent.id : "");
    return above && n.path ? `${above}.${n.path}` : null;
  }
  return describePath(definition, id);
}

/**
 * The outline's visible rows: the root, then nodes depth first, each with its level, whether it
 * has children, is expanded and selected, its problem count, and its position among siblings.
 * Nodes inside a collapsed node are left out.
 * @param {object} definition
 * @param {Set<string>} collapsed node ids ('' for the root)
 * @param {string} selectedId
 * @param {Map<string, {errors: number, warnings: number}>} problems by node id
 */
export function outlineRows(definition, collapsed, selectedId, problems) {
  const rows = [];
  const push = (n, id, level, pos, size, parentId) => {
    const kind = id === "" ? "root" : n.kind;
    const meta = KINDS[kind] || { glyph: "•", label: kind, role: "value" };
    const kids = id === "" ? definition.nodes : n.nodes || [];
    const p = (problems && problems.get(id)) || { errors: 0, warnings: 0 };
    const row = {
      id,
      key: `node-${id || "root"}`,
      level,
      pos,
      size,
      parentId,
      label: id === "" ? definition.root : displayName(n),
      kind,
      kindLabel: meta.label,
      glyph: meta.glyph,
      role: meta.role,
      detail: id === "" ? "" : n.alias && n.path ? n.path : "",
      hasChildren: kids.length > 0,
      expanded: kids.length > 0 && !collapsed.has(id),
      selected: id === selectedId,
      errors: p.errors,
      warnings: p.warnings
    };
    rows.push(row);
    if (row.expanded) {
      kids.forEach((k, i) =>
        push(k, String(k.id), level + 1, i + 1, kids.length, id)
      );
    }
  };
  push(definition, "", 1, 1, 1, null);
  return rows;
}

/** Problems per node id ('' for the model): counts of errors and warnings. */
export function problemCounts(issues) {
  const out = new Map();
  for (const i of issues || []) {
    const id = i.nodeId || "";
    const c = out.get(id) || { errors: 0, warnings: 0 };
    if (i.severity === "error") {
      c.errors++;
    } else {
      c.warnings++;
    }
    out.set(id, c);
  }
  return out;
}

/**
 * Why `alias` can't name node `id`: not a name, or used by a sibling node (case-insensitive).
 * Empty when it can; a blank alias is allowed unless the kind needs one.
 */
export function aliasProblem(definition, id, alias, kind) {
  const needs = kind === "rollup" || kind === "computed" || kind === "query";
  if (!alias) {
    return needs ? "This kind of node needs an alias." : "";
  }
  if (!NAME_PATTERN.test(alias)) {
    return "Start with a letter. Use letters, numbers and underscores.";
  }
  const e = findNode(definition, id);
  const siblings = e && e.parent ? e.parent.nodes : definition.nodes;
  const clash = (siblings || []).some(
    (s) =>
      s.id !== id && s.alias && s.alias.toLowerCase() === alias.toLowerCase()
  );
  return clash ? "Another node here already uses this name." : "";
}
