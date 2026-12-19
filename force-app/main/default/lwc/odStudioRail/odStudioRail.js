import { LightningElement, api } from "lwc";

const FIELDS = {
  value: "fields",
  label: "Fields",
  title: "Fields of the template's object",
  icon: "utility:merge_field"
};
/** Reserved for the document outline (plan row A6); shown only with `outline`. */
const OUTLINE = {
  value: "outline",
  label: "Outline",
  title: "The document's sections",
  icon: "utility:hierarchy"
};
const BLOCKS = {
  value: "blocks",
  label: "Blocks",
  title: "Snippets for every tag",
  icon: "utility:snippet"
};

/** The rail's tabs, in the prototype's order (Fields, Outline, Blocks). */
export function railTabs(withOutline = false) {
  return withOutline ? [FIELDS, OUTLINE, BLOCKS] : [FIELDS, BLOCKS];
}

/** A tab the rail shows, else "fields". */
export function railTabOf(value, withOutline = false) {
  return railTabs(withOutline).some((t) => t.value === value)
    ? value
    : "fields";
}

const STORAGE_KEY = "od.studio.rail";

/**
 * The rail state this browser remembers for the author: { open, tab }. Open on Fields when
 * nothing is stored or storage is unavailable.
 */
export function loadRailState() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    if (saved) {
      return { open: saved.open !== false, tab: railTabOf(saved.tab) };
    }
  } catch {
    // Storage blocked or unreadable: use the default.
  }
  return { open: true, tab: "fields" };
}

/** Remembers { open, tab }; ignores storage that is unavailable. */
export function saveRailState(state) {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ open: !!state.open, tab: state.tab })
    );
  } catch {
    // Not remembered; the rail still works.
  }
}

/**
 * The workspace's left rail (#201, docs/design/prototype/studio.js `left`): open, a head with
 * the Fields and Blocks tabs (and Outline when `outline` is set) and a hide button, then the
 * owner's content for the active tab in the default slot. Closed, a 3 rem strip with one icon
 * button per tab that opens it. Escape inside the panel returns focus to its tab.
 *
 * Fires `select` with `{ tab }` (also from the closed strip, which means "open it") and `hide`.
 */
export default class OdStudioRail extends LightningElement {
  @api open = false;
  @api tab = "fields";
  /** Shows the reserved Outline tab. */
  @api outline = false;

  _focus = null;

  get tabs() {
    return railTabs(this.outline);
  }

  get active() {
    return railTabOf(this.tab, this.outline);
  }

  get activeLabel() {
    return this.tabs.find((t) => t.value === this.active).label;
  }

  get strip() {
    return this.tabs.map((t) => ({
      ...t,
      showTitle: `Show ${t.label.toLowerCase()}`,
      pressed: String(t.value === this.active && this.open)
    }));
  }

  /** Focuses the selected tab, or its strip button while closed. */
  @api
  focus() {
    if (this.open) {
      const tabs = this.template.querySelector("c-od-studio-tabs");
      if (tabs) {
        tabs.focus();
      }
      return;
    }
    const button = this.template.querySelector(
      `.od-rail-button[data-tab="${this.active}"]`
    );
    if (button) {
      button.focus();
    }
  }

  renderedCallback() {
    // Focus follows the rail opening or closing once the owner re-renders it.
    if (this._focus !== null && this._focus === this.open) {
      this._focus = null;
      this.focus();
    }
  }

  handleSelect(event) {
    this.fire("select", { tab: event.detail.value });
  }

  handleOpen(event) {
    this._focus = true;
    this.fire("select", { tab: event.currentTarget.dataset.tab });
  }

  handleHide() {
    this._focus = false;
    this.fire("hide");
  }

  handleKeydown(event) {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.stopPropagation();
      this.focus();
    }
  }

  fire(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }
}
