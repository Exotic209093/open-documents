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
 * Fires `select` with `{ panel }` and `hide`.
 */
export default class OdStudioRightPanel extends LightningElement {
  @api panel = "preview";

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

  handleHide() {
    this.dispatchEvent(new CustomEvent("hide"));
  }
}
