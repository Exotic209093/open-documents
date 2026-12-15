import { LightningElement, api } from "lwc";

/**
 * Template Studio version list. Fires `view` with { versionId }, `compare` with
 * { versionId, target: "draft" | "live" } and `restore` with { versionId }.
 */
export default class OdStudioVersions extends LightningElement {
  /** Published and archived versions from getTemplate; the draft comes in separately. */
  @api versions = [];
  @api draftId;
  @api draftVersionNumber;
  @api activeVersionId;
  @api readOnly = false;
  /** Disables Restore as draft (a restore is running or the draft is in conflict). */
  @api busy = false;

  get rows() {
    const activeId = this.activeVersionId;
    const rows = [...(this.versions || [])];
    // getTemplate lists the draft separately from published and archived versions.
    if (this.draftId && !rows.some((v) => v.id === this.draftId)) {
      rows.push({
        id: this.draftId,
        versionNumber: this.draftVersionNumber,
        status: "Draft"
      });
    }
    return rows
      .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0))
      .map((v) => ({
        ...v,
        label: `Version ${v.versionNumber}`,
        isLive: v.id === activeId,
        canRestore: v.status !== "Draft" && !this.readOnly,
        noLive: !activeId || v.id === activeId,
        badgeClass:
          v.status === "Published"
            ? "slds-badge slds-theme_success"
            : v.status === "Draft"
              ? "slds-badge slds-badge_inverse"
              : "slds-badge"
      }));
  }

  get hasVersions() {
    return (this.versions || []).length > 0 || !!this.draftId;
  }

  fire(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  handleView(event) {
    this.fire("view", { versionId: event.currentTarget.dataset.id });
  }

  handleCompare(event) {
    this.fire("compare", {
      versionId: event.currentTarget.dataset.id,
      target: event.detail.value === "live" ? "live" : "draft"
    });
  }

  handleRestore(event) {
    this.fire("restore", { versionId: event.currentTarget.dataset.id });
  }
}
