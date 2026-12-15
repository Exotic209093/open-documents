import { LightningElement, api } from "lwc";
import { placeMenu } from "./placement";

/** Turns an item id into a value that is safe in an id attribute. */
const idPart = (id) => String(id).replace(/\s+/g, "_");

/**
 * Template Studio menu that opens at the caret (fields, blocks). Presentational:
 * it never takes focus. The editor keeps focus, handles the keys, calls
 * moveActive(delta) and activeItem(), and points aria-controls at listboxId and
 * aria-activedescendant at the active option's id (see the `activechange`
 * event). Fires `choose` with { id, item } when an option is clicked.
 */
export default class OdStudioTagMenu extends LightningElement {
  /** Options: { id, label, hint, icon, group }. Groups show in the order they first appear. */
  @api items = [];
  /** Accessible name of the listbox. */
  @api label = "Suggestions";
  _top = 0;
  _left = 0;
  _anchorHeight = 0;
  _rendered = false;

  /**
   * Viewport coordinates (px) of the bottom-left corner of the caret. Changing
   * them (or anchorHeight) moves the menu without a re-render.
   */
  @api
  get top() {
    return this._top;
  }
  set top(value) {
    this._top = value;
    this.reposition();
  }

  @api
  get left() {
    return this._left;
  }
  set left(value) {
    this._left = value;
    this.reposition();
  }

  /** Caret line height (px); the menu opens above this line when it does not fit below. */
  @api
  get anchorHeight() {
    return this._anchorHeight;
  }
  set anchorHeight(value) {
    this._anchorHeight = value;
    this.reposition();
  }
  /** Shows "Loading…" instead of the options. */
  @api loading = false;
  /** Shown when there are no options. */
  @api emptyMessage = "No matches";

  _activeId;
  _notifiedOptionId;

  /** Id of the highlighted option. When it is missing or not in `items`, the first option is active. */
  @api
  get activeId() {
    const item = this.activeEntry();
    return item ? item.id : undefined;
  }
  set activeId(value) {
    this._activeId = value;
  }

  /** The rendered id of the listbox, for the editor's aria-controls. */
  @api
  get listboxId() {
    const listbox = this.template.querySelector('[role="listbox"]');
    return listbox ? listbox.id : undefined;
  }

  /**
   * Moves the highlight by `delta` options in display order, wrapping at either
   * end, and returns the newly active item (see activeItem).
   */
  @api
  moveActive(delta) {
    const ordered = this.ordered();
    if (!ordered.length) {
      return null;
    }
    const current = ordered.indexOf(this.activeEntry());
    const count = ordered.length;
    const next = (((current + (Number(delta) || 0)) % count) + count) % count;
    this._activeId = ordered[next].id;
    return this.activeItem();
  }

  /**
   * The active item, as a copy with `optionId` (the rendered option id, once
   * the menu has rendered it), or null when nothing can be chosen.
   */
  @api
  activeItem() {
    const item = this.activeEntry();
    if (!item) {
      return null;
    }
    const option = this.optionElement(item.id);
    return { ...item, optionId: option ? option.id : undefined };
  }

  get busy() {
    return this.loading ? "true" : "false";
  }

  get note() {
    if (this.loading) {
      return "Loading…";
    }
    return this.ordered().length ? null : this.emptyMessage;
  }

  get groups() {
    if (this.loading) {
      return [];
    }
    const activeId = this.activeId;
    return this.grouped().map((group, index) => {
      const headingId = `group-${index}`;
      return {
        key: `${index}:${group.name}`,
        name: group.name,
        headingId,
        role: group.name ? "group" : "presentation",
        labelledBy: group.name ? headingId : undefined,
        options: group.items.map((item) => ({
          ...item,
          optionId: `option-${idPart(item.id)}`,
          selected: item.id === activeId ? "true" : "false"
        }))
      };
    });
  }

  renderedCallback() {
    this._rendered = true;
    this.position();
    const item = this.activeItem();
    const optionId = item ? item.optionId : undefined;
    if (optionId !== this._notifiedOptionId) {
      this._notifiedOptionId = optionId;
      const option = item && this.optionElement(item.id);
      if (option && typeof option.scrollIntoView === "function") {
        option.scrollIntoView({ block: "nearest" });
      }
      this.dispatchEvent(
        new CustomEvent("activechange", {
          detail: { id: item ? item.id : undefined, optionId }
        })
      );
    }
  }

  /** Places the menu again after a top, left or anchorHeight change, once it has rendered. */
  reposition() {
    if (this._rendered) {
      this.position();
    }
  }

  position() {
    const menu = this.template.querySelector(".od-tag-menu");
    if (!menu) {
      return;
    }
    const rect = menu.getBoundingClientRect();
    const place = placeMenu({
      top: Number(this.top) || 0,
      left: Number(this.left) || 0,
      anchorHeight: Number(this.anchorHeight) || 0,
      menuHeight: rect.height,
      menuWidth: rect.width,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth
    });
    menu.style.top = `${place.top}px`;
    menu.style.left = `${place.left}px`;
    menu.dataset.placement = place.placement;
  }

  handleMouseDown(event) {
    // Keep focus (and the caret) in the editor.
    event.preventDefault();
  }

  handleClick(event) {
    const id = event.currentTarget.dataset.id;
    const item = this.ordered().find((entry) => String(entry.id) === id);
    if (!item) {
      return;
    }
    this._activeId = item.id;
    this.dispatchEvent(
      new CustomEvent("choose", { detail: { id: item.id, item: { ...item } } })
    );
  }

  grouped() {
    const groups = [];
    const byName = new Map();
    for (const item of this.items || []) {
      const name = item.group || "";
      if (!byName.has(name)) {
        const group = { name, items: [] };
        byName.set(name, group);
        groups.push(group);
      }
      byName.get(name).items.push(item);
    }
    return groups;
  }

  /** Items in display order (grouped). */
  ordered() {
    return this.loading ? [] : this.grouped().flatMap((group) => group.items);
  }

  activeEntry() {
    const ordered = this.ordered();
    return (
      ordered.find((item) => item.id === this._activeId) || ordered[0] || null
    );
  }

  optionElement(id) {
    return [...this.template.querySelectorAll('[role="option"]')].find(
      (el) => el.dataset.id === String(id)
    );
  }
}
