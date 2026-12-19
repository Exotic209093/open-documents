import { LightningElement } from "lwc";
import { HELPER_GROUPS } from "./helpers";

/**
 * The rail's Blocks tab (#201): the snippet groups for every tag in the template language
 * (helpers.js), each a disclosure with a body-size heading. Clicking a snippet inserts it at
 * the cursor. Fires `insert` with { text, isHtml }.
 */
export default class OdStudioBlocks extends LightningElement {
  /** Keys of the groups shown open; the first group starts open. */
  open = new Set([HELPER_GROUPS[0].key]);

  get groups() {
    return HELPER_GROUPS.map((g) => {
      const expanded = this.open.has(g.key);
      return {
        key: g.key,
        label: g.label,
        count: g.items.length,
        listId: `od-blocks-${g.key}`,
        expanded,
        ariaExpanded: String(expanded),
        icon: expanded ? "utility:chevrondown" : "utility:chevronright",
        items: g.items.map((item, index) => ({
          key: `${g.key}-${index}`,
          label: item.label,
          text: item.text,
          group: g.key,
          index,
          title: `Insert ${item.text}`
        }))
      };
    });
  }

  handleToggle(event) {
    const key = event.currentTarget.dataset.group;
    const next = new Set(this.open);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    this.open = next;
  }

  handleInsert(event) {
    const { group, index } = event.currentTarget.dataset;
    const item = HELPER_GROUPS.find((g) => g.key === group).items[
      Number(index)
    ];
    this.dispatchEvent(
      new CustomEvent("insert", {
        detail: { text: item.text, isHtml: !!item.isHtml }
      })
    );
  }
}
