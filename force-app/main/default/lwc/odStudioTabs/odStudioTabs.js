import { LightningElement, api } from "lwc";

/**
 * Underlined tab strip (docs/design/prototype/studio.css, `.tabs`): the ARIA tabs pattern with
 * one Tab stop, Left/Right/Home/End to move (selection follows focus), and Enter, Space or
 * click. It draws only the tabs; the owner shows the matching panel with `role="tabpanel"` and
 * an `aria-label` naming the tab, since ids cannot be referenced across shadow roots.
 *
 * Fires `select` with `{ value }` when a different tab is chosen.
 */
export default class OdStudioTabs extends LightningElement {
  /** `[{ value, label, title? }]` */
  @api tabs = [];
  @api value;
  /** Accessible name of the tab list. */
  @api label = "";

  _focusValue;

  get items() {
    const tabs = this.tabs || [];
    const selected = tabs.some((t) => t.value === this.value)
      ? this.value
      : tabs.length
        ? tabs[0].value
        : null;
    return tabs.map((t) => {
      const on = t.value === selected;
      return {
        ...t,
        key: t.value,
        selected: on ? "true" : "false",
        tabIndex: on ? "0" : "-1",
        className: on ? "od-tab od-tab_on" : "od-tab"
      };
    });
  }

  /** Focuses the selected tab. */
  @api
  focus() {
    const on = this.template.querySelector('[aria-selected="true"]');
    if (on) {
      on.focus();
    }
  }

  handleClick(event) {
    this.choose(event.currentTarget.dataset.value);
  }

  handleKeydown(event) {
    const buttons = [...this.template.querySelectorAll(".od-tab")];
    const at = buttons.indexOf(event.currentTarget);
    let next = -1;
    if (event.key === "ArrowRight") {
      next = (at + 1) % buttons.length;
    } else if (event.key === "ArrowLeft") {
      next = (at - 1 + buttons.length) % buttons.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = buttons.length - 1;
    }
    if (next < 0) {
      return;
    }
    event.preventDefault();
    const target = buttons[next];
    target.focus();
    // Automatic activation: the panels are cheap to switch.
    this.choose(target.dataset.value);
  }

  choose(value) {
    if (value && value !== this.value) {
      this.dispatchEvent(new CustomEvent("select", { detail: { value } }));
    }
  }
}
