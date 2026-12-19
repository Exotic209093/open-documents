import { LightningElement, api } from "lwc";
import { viewFromUrl } from "c/odStudioLayout";

export const PANELS = [
  { value: "preview", label: "Preview", title: "Preview with a record" },
  { value: "details", label: "Details", title: "Template settings" },
  { value: "history", label: "History", title: "Versions, compare and restore" }
];

/** A known panel name, or "preview" (the default). */
export function panelOf(value) {
  return viewFromUrl({ c__panel: value }).panel;
}

/**
 * The workspace's right panel (#142, docs/design/prototype/studio.css `#right`): a head with the
 * Preview, Details and History tabs and a hide button, then the owner's content for the active
 * tab in the default slot. The owner decides what to render for each tab.
 *
 * The layout menu focuses the panel (rail and canvas hidden) or sets its width to a preset,
 * a single-pointer alternative to dragging the separator (#200).
 *
 * Fires `select` with `{ panel }`, `layout` with `{ value }` (`focus`, `split`, `narrow`,
 * `standard` or `wide`) and `hide`.
 */
export default class OdStudioRightPanel extends LightningElement {
  @api panel = "preview";
  /** The panel fills the workspace, with the rail and canvas hidden (#200). */
  @api focused = false;

  get tabs() {
    return PANELS;
  }

  get active() {
    return panelOf(this.panel);
  }

  get activeLabel() {
    return PANELS.find((p) => p.value === this.active).label;
  }

  /** Focuses the selected tab, for Escape and the header's panel buttons. */
  @api
  focus() {
    const tabs = this.template.querySelector("c-od-studio-tabs");
    if (tabs) {
      tabs.focus();
    }
  }

  handleSelect(event) {
    this.dispatchEvent(
      new CustomEvent("select", { detail: { panel: event.detail.value } })
    );
  }

  get focusValue() {
    return this.focused ? "split" : "focus";
  }

  get focusLabel() {
    return this.focused ? "Back to split view" : "Focus panel";
  }

  get layoutIcon() {
    return this.focused ? "utility:contract_alt" : "utility:expand_alt";
  }

  handleLayout(event) {
    this.dispatchEvent(
      new CustomEvent("layout", { detail: { value: event.detail.value } })
    );
  }

  handleHide() {
    this.dispatchEvent(new CustomEvent("hide"));
  }
}
