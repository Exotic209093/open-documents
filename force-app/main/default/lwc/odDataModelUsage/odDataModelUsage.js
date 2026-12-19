import { api } from "lwc";
import LightningModal from "lightning/modal";
import { NavigationMixin } from "lightning/navigation";
import getModel from "@salesforce/apex/ODDataModelController.getModel";
import { reduceError, templateStudioPageRef } from "c/odUtils";

/**
 * The templates bound to a data model, one row per template: the model version its published
 * version is pinned to and the one its draft uses. Each opens in Template Studio.
 */
export function usageRows(dependants) {
  const byTemplate = new Map();
  for (const d of dependants || []) {
    let row = byTemplate.get(d.templateId);
    if (!row) {
      row = { templateId: d.templateId, name: d.templateName, parts: [] };
      byTemplate.set(d.templateId, row);
    }
    row.parts.push(
      d.status === "Draft"
        ? `Draft uses v${d.modelVersionNumber}`
        : `Published v${d.templateVersionNumber} pinned to v${d.modelVersionNumber}`
    );
  }
  return [...byTemplate.values()].map((r) => ({
    ...r,
    detail: r.parts.join(" · ")
  }));
}

export default class OdDataModelUsage extends NavigationMixin(LightningModal) {
  @api modelId;
  @api modelName;

  rows = [];
  loading = true;
  error;

  async connectedCallback() {
    try {
      const detail = await getModel({ modelId: this.modelId });
      this.rows = usageRows(detail && detail.dependants);
    } catch (e) {
      this.error = reduceError(e);
    } finally {
      this.loading = false;
    }
  }

  get isEmpty() {
    return !this.loading && !this.error && this.rows.length === 0;
  }

  handleOpen(e) {
    e.preventDefault();
    this[NavigationMixin.Navigate](
      templateStudioPageRef(e.currentTarget.dataset.id)
    );
    this.close();
  }

  handleClose() {
    this.close();
  }
}
