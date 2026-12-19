import { LightningElement, api } from "lwc";
import { reduceError } from "c/odUtils";
import {
  MAX_DEPTH,
  childTableHtml,
  loadFields,
  pickColumns,
  searchFields,
  tagFor,
  wordCondition,
  wordList,
  wordTableRow,
  wordVariants
} from "c/odStudioFields";

/** How long "Copied …" stays on screen. */
export const COPY_STATUS_MS = 3000;

/**
 * Field tree for the template's root object, lazy lookups and child relationship
 * scaffolds (the rail's Fields tab; snippets are in odStudioBlocks). Fires `insert` with
 * { text, isHtml }.
 *
 * With `mode` "copy" (a Word template, #221) nothing is inserted: a field's row and its
 * Copy tag button put {{Path}} on the clipboard, and its menu offers the formatted variants
 * (dates, currency, numbers, percentages, checkboxes) and Copy condition. A child
 * relationship copies a table row (tab-separated cells, {{#each Rel}} in the first and
 * {{/each}} in the last) or a list (three lines), or a condition. A short "Copied …"
 * confirmation follows, and `copy` fires with { text, copied }.
 */
export default class OdStudioFieldPicker extends LightningElement {
  /** "insert" (HTML templates) or "copy" (Word templates). */
  @api mode = "insert";

  copyStatus = "";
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
      const fields = await loadFields(this._rootObject);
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
      const fields = await loadFields(node.referenceTo);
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

  /** Up to four useful columns of a child relationship's object; none when they can't load. */
  async childColumns(node) {
    if (!node.referenceTo) {
      return [];
    }
    try {
      return pickColumns(await loadFields(node.referenceTo), node.referenceTo);
    } catch {
      return [];
    }
  }

  async insertChildTable(node) {
    const columns = await this.childColumns(node);
    this.fireInsert(
      childTableHtml(node.relationshipName || node.path, columns),
      true
    );
  }

  get isCopyMode() {
    return this.mode === "copy";
  }

  /** Runs one copy action ("tag", "variant:<n>", "condition", "row" or "list") for a row. */
  async copyAction(node, action) {
    if (node.isChild) {
      const rel = node.relationshipName || node.path;
      if (action === "condition") {
        await this.copy(wordCondition(rel), `{{#if ${rel}}} … {{/if}}`);
        return;
      }
      const columns = await this.childColumns(node);
      if (action === "list") {
        await this.copy(wordList(rel, columns), `a list of ${node.label}`);
      } else {
        await this.copy(
          wordTableRow(rel, columns),
          `a table row for ${node.label}`
        );
      }
      return;
    }
    if (action === "condition") {
      await this.copy(
        wordCondition(node.path),
        `{{#if ${node.path}}} … {{/if}}`
      );
      return;
    }
    if (action && action.startsWith("variant:")) {
      const variant = wordVariants(node.path, node.type)[
        Number(action.slice(8))
      ];
      if (variant) {
        await this.copy(variant.text, variant.text);
      }
      return;
    }
    await this.copy(`{{${node.path}}}`, `{{${node.path}}}`);
  }

  /** Puts `text` on the clipboard and says so; `what` names it in the confirmation. */
  async copy(text, what) {
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      copied = this.copyWithBuffer(text);
    }
    this.copyStatus = copied
      ? `Copied ${what}. Paste it in Word.`
      : `Couldn't copy. Select and copy this: ${text}`;
    clearTimeout(this._statusTimer);
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._statusTimer = setTimeout(() => {
      this.copyStatus = "";
    }, COPY_STATUS_MS);
    this.dispatchEvent(new CustomEvent("copy", { detail: { text, copied } }));
  }

  /** The fallback without the Clipboard API: select the text in a hidden field and copy. */
  copyWithBuffer(text) {
    const buffer = this.refs.buffer;
    if (!buffer) {
      return false;
    }
    const active = this.template.activeElement;
    buffer.value = text;
    buffer.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    if (active && active.focus) {
      active.focus();
    }
    return copied;
  }

  disconnectedCallback() {
    clearTimeout(this._statusTimer);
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
    } else if (this.isCopyMode) {
      this.copyAction(node, node.isChild ? "row" : "tag");
    } else if (node.isChild) {
      this.insertChildTable(node);
    } else {
      this.fireInsert(tagFor(node.path, node.type), false);
    }
  }

  handleCopyClick(event) {
    const node = this.nodes[event.currentTarget.dataset.key];
    if (node) {
      this.copyAction(node, node.isChild ? "row" : "tag");
    }
  }

  handleCopyMenu(event) {
    const node = this.nodes[event.currentTarget.dataset.key];
    if (node) {
      this.copyAction(node, event.detail.value);
    }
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
      const copyable = this.isCopyMode && !node.isReference;
      return {
        ...node,
        hint,
        copyable,
        copyLabel: node.isChild
          ? `Copy a table row for ${node.label}`
          : `Copy tag {{${node.path}}}`,
        menuLabel: `More ways to copy ${node.label}`,
        copyItems: copyable ? this.copyItems(node) : [],
        indentStyle: `padding-left: ${indent}rem`,
        toggleIcon: node.expanded
          ? "utility:chevrondown"
          : "utility:chevronright",
        typeLabel: node.isChild ? "list" : node.type,
        ariaExpanded: node.isReference ? String(!!node.expanded) : null,
        title: this.rowTitle(node)
      };
    };
    if (term) {
      searchFields(Object.values(this.nodes), term).forEach((node) => {
        out.push(decorate({ ...node, depth: 0 }));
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

  rowTitle(node) {
    if (node.isReference) {
      return `Show fields of ${node.label}`;
    }
    if (this.isCopyMode) {
      return node.isChild
        ? `Copy a table row that repeats for each ${node.label} record`
        : `Copy {{${node.path}}}`;
    }
    return node.isChild
      ? `Insert a table that repeats for each ${node.label} record`
      : `Insert ${tagFor(node.path, node.type)}`;
  }

  /** The copy menu of a row: `{ value, label }`. */
  copyItems(node) {
    if (node.isChild) {
      return [
        { value: "row", label: "Copy table row" },
        { value: "list", label: "Copy list" },
        { value: "condition", label: "Copy condition" }
      ];
    }
    return [
      { value: "tag", label: `Copy tag {{${node.path}}}` },
      ...wordVariants(node.path, node.type).map((v, i) => ({
        value: `variant:${i}`,
        label: `${v.label}: ${v.text}`
      })),
      { value: "condition", label: "Copy condition" }
    ];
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
}
