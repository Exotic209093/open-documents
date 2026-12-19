import { LightningElement, api } from "lwc";
import { plural } from "c/odDataModelUtils";

/**
 * The model's node tree as an ARIA tree (WAI-ARIA tree view pattern): one tab stop that moves
 * with the arrow keys, Home and End, Right and Left to expand, collapse or move between parent
 * and child, Enter or Space to select, and type-ahead on the node names. Rows come from
 * odDataModelTree.outlineRows. Fires `select` and `toggle` with `detail.id` ('' for the root).
 */
export default class OdDataModelOutline extends LightningElement {
  @api rows = [];
  @api label = "Model outline";
  focusedId;
  typed = "";
  typedAt = 0;

  get items() {
    const focus = this.focusTarget;
    return (this.rows || []).map((r) => {
      const problems = [];
      if (r.errors) {
        problems.push(plural(r.errors, "error"));
      }
      if (r.warnings) {
        problems.push(plural(r.warnings, "warning"));
      }
      return {
        ...r,
        tabIndex: r.id === focus ? "0" : "-1",
        ariaExpanded: r.hasChildren ? String(r.expanded) : undefined,
        ariaSelected: String(r.selected),
        className: `od-item${r.selected ? " od-item_selected" : ""}`,
        indent: `padding-inline-start: ${(r.level - 1) * 1}rem`,
        glyphClass: `od-glyph od-glyph_${r.role}`,
        toggleIcon: r.expanded ? "utility:chevrondown" : "utility:chevronright",
        badge: problems.join(", "),
        badgeClass: r.errors ? "od-badge od-badge_error" : "od-badge",
        badgeIcon: r.errors ? "utility:error" : "utility:warning"
      };
    });
  }

  /** The row that holds the tab stop: the focused one, else the selected one, else the first. */
  get focusTarget() {
    const rows = this.rows || [];
    if (
      this.focusedId !== undefined &&
      rows.some((r) => r.id === this.focusedId)
    ) {
      return this.focusedId;
    }
    const sel = rows.find((r) => r.selected);
    return sel ? sel.id : rows.length ? rows[0].id : undefined;
  }

  /** Moves the tab stop and focus to the row with `id`. */
  @api
  focusRow(id) {
    this.focusedId = id;
    // Rendering sets tabindex; focus once the row is in the DOM.
    Promise.resolve().then(() => {
      const el = [...this.template.querySelectorAll('[role="treeitem"]')].find(
        (x) => x.dataset.id === id
      );
      if (el) {
        el.focus();
      }
    });
  }

  handleClick(e) {
    const id = e.currentTarget.dataset.id;
    this.focusedId = id;
    this.fire("select", id);
  }

  handleToggle(e) {
    e.stopPropagation();
    this.fire("toggle", e.currentTarget.dataset.id);
  }

  handleFocus(e) {
    this.focusedId = e.currentTarget.dataset.id;
  }

  handleKeydown(e) {
    const rows = this.rows || [];
    const at = rows.findIndex((r) => r.id === e.currentTarget.dataset.id);
    if (at < 0) {
      return;
    }
    const row = rows[at];
    let target;
    switch (e.key) {
      case "ArrowDown":
        target = rows[Math.min(rows.length - 1, at + 1)];
        break;
      case "ArrowUp":
        target = rows[Math.max(0, at - 1)];
        break;
      case "Home":
        target = rows[0];
        break;
      case "End":
        target = rows[rows.length - 1];
        break;
      case "ArrowRight":
        if (row.hasChildren && !row.expanded) {
          this.fire("toggle", row.id);
        } else if (row.expanded) {
          target = rows[at + 1];
        }
        break;
      case "ArrowLeft":
        if (row.expanded) {
          this.fire("toggle", row.id);
        } else if (row.parentId !== null) {
          target = rows.find((r) => r.id === row.parentId);
        }
        break;
      case "Enter":
      case " ":
        this.fire("select", row.id);
        break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          target = this.typeAhead(e.key, at);
          if (!target) {
            return;
          }
        } else {
          return;
        }
    }
    e.preventDefault();
    if (target) {
      this.focusRow(target.id);
    }
  }

  /** The next row (after `at`, wrapping) whose name starts with the letters typed in the last second. */
  typeAhead(key, at) {
    const now = Date.now();
    this.typed = now - this.typedAt > 1000 ? key : this.typed + key;
    this.typedAt = now;
    const rows = this.rows || [];
    const text = this.typed.toLowerCase();
    const start = this.typed.length > 1 ? at : at + 1;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[(start + i) % rows.length];
      if ((r.label || "").toLowerCase().startsWith(text)) {
        return r;
      }
    }
    return undefined;
  }

  fire(name, id) {
    this.dispatchEvent(new CustomEvent(name, { detail: { id } }));
  }
}
