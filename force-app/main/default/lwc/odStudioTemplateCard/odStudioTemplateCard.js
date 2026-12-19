import { LightningElement, api } from "lwc";
import { formatDateTime, formatRelativeTime } from "c/odUtils";

/** Height divided by width of each portrait page size. */
const PAGE_RATIOS = {
  A4: 297 / 210,
  Letter: 11 / 8.5,
  Legal: 14 / 8.5,
  A3: 420 / 297
};

/** The stage every sheet sits in has A4 portrait proportions. */
const STAGE_RATIO = PAGE_RATIOS.A4;

const percent = (value) => `${Math.round(value * 10000) / 100}%`;

/**
 * One template in the Template Studio gallery: its first page as a sheet at
 * the page's proportions, with name, object, state and last edit beneath.
 * Presentational only. Takes `row` (a TemplateRow, optionally with
 * `objectLabel` and `thumbnail`); fires `open` with { id } from the name, the
 * sheet and the menu's Open, and `action` with { id, action } (`duplicate`,
 * `activate`, `deactivate` or `record`) from the rest of the menu. The
 * thumbnail fades in over the placeholder once it has loaded; one that
 * fails to load leaves the placeholder.
 */
export default class OdStudioTemplateCard extends LightningElement {
  @api row;

  /** The thumbnail src that has loaded, and the one that failed. */
  loadedSrc;
  failedSrc;

  /** The row, or an empty one until it is set. */
  get item() {
    return this.row || {};
  }

  get showThumbnail() {
    const src = this.item.thumbnail;
    return Boolean(src) && src !== this.failedSrc;
  }

  get thumbnailLoaded() {
    return this.showThumbnail && this.item.thumbnail === this.loadedSrc;
  }

  get sheetClass() {
    return this.thumbnailLoaded ? "od-sheet od-sheet_loaded" : "od-sheet";
  }

  handleThumbnailLoad() {
    this.loadedSrc = this.item.thumbnail;
  }

  handleThumbnailError() {
    this.failedSrc = this.item.thumbnail;
  }

  get pageSize() {
    return PAGE_RATIOS[this.item.pageSize] ? this.item.pageSize : "A4";
  }

  get orientation() {
    return this.item.orientation === "Landscape" ? "Landscape" : "Portrait";
  }

  /** Height / width of the sheet. */
  get ratio() {
    const portrait = PAGE_RATIOS[this.pageSize];
    return this.orientation === "Landscape" ? 1 / portrait : portrait;
  }

  /** Width and height as percentages of the stage, bottom-aligned in it. */
  get sheetStyle() {
    const ratio = this.ratio;
    const width = ratio <= STAGE_RATIO ? 1 : STAGE_RATIO / ratio;
    const height = ratio <= STAGE_RATIO ? ratio / STAGE_RATIO : 1;
    return `width: ${percent(width)}; height: ${percent(height)};`;
  }

  get objectLabel() {
    return this.item.objectLabel || this.item.rootObject || "";
  }

  /** Word for a Word template, the publish state, then Inactive and Locked, each a word with an icon. */
  get states() {
    const row = this.item;
    const states = [];
    if (row.templateType === "Word") {
      states.push({ key: "word", icon: "utility:file", label: "Word" });
    }
    if (row.activeVersionNumber) {
      const live = `Live v${row.activeVersionNumber}`;
      states.push(
        row.hasDraft
          ? {
              key: "draft",
              icon: "utility:edit",
              label: `${live}, draft changes`
            }
          : { key: "live", icon: "utility:success", label: live }
      );
    } else {
      states.push({
        key: "unpublished",
        icon: "utility:dash",
        label: "Not published"
      });
    }
    if (row.active === false) {
      states.push({ key: "inactive", icon: "utility:ban", label: "Inactive" });
    }
    if (row.locked) {
      states.push({ key: "locked", icon: "utility:lock", label: "Locked" });
    }
    return states;
  }

  get edited() {
    const when = this.item.lastEdited;
    const relative = formatRelativeTime(when);
    if (!relative) {
      return null;
    }
    const by = this.item.lastEditedByName;
    return {
      iso: new Date(when).toISOString(),
      full: formatDateTime(when),
      text: `Edited ${relative}${by ? ` by ${by}` : ""}`
    };
  }

  /** A blank `active` (field not readable) counts as active, as the states do. */
  get isActive() {
    return this.item.active !== false;
  }

  /** False only when the server says the template is locked for this user. */
  get canEdit() {
    return this.item.canEdit !== false;
  }

  get menuLabel() {
    return `Actions for ${this.item.name || "template"}`;
  }

  get activationAction() {
    return this.isActive ? "deactivate" : "activate";
  }

  get activationLabel() {
    return this.isActive ? "Deactivate" : "Activate";
  }

  get activationDisabled() {
    return !this.canEdit;
  }

  /** Why Activate or Deactivate is unavailable, for the item's title; empty (not undefined, which would show as text) otherwise. */
  get lockedReason() {
    return this.canEdit
      ? ""
      : "This template is locked. Only users with the Manage Locked Templates permission can change it.";
  }

  handleOpen(event) {
    event.preventDefault();
    this.fireOpen();
  }

  handleMenuSelect(event) {
    const action = event.detail.value;
    if (action === "open") {
      this.fireOpen();
      return;
    }
    if ((action === "activate" || action === "deactivate") && !this.canEdit) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent("action", { detail: { id: this.item.id, action } })
    );
  }

  fireOpen() {
    this.dispatchEvent(
      new CustomEvent("open", { detail: { id: this.item.id } })
    );
  }
}
