import { LightningElement, api } from "lwc";
import getModel from "@salesforce/apex/ODDataModelController.getModel";
import { formatRelativeTime, reduceError } from "c/odUtils";
import { modelState, objectTile, plural } from "c/odDataModelUtils";

/**
 * One data model: header (back to the gallery, object, name, state) and the model's
 * definition and problems. Fires `back`.
 */
export default class OdDataModelBuilder extends LightningElement {
  detail;
  loading = true;
  error;
  _modelId;

  @api
  get modelId() {
    return this._modelId;
  }
  set modelId(value) {
    const changed = value !== this._modelId;
    this._modelId = value;
    if (changed && value) {
      this.load();
    }
  }

  async load() {
    this.loading = true;
    this.error = undefined;
    try {
      this.detail = await getModel({ modelId: this._modelId });
    } catch (e) {
      this.detail = undefined;
      this.error = reduceError(e);
    } finally {
      this.loading = false;
    }
  }

  get model() {
    return (this.detail && this.detail.model) || {};
  }

  get draft() {
    return (this.detail && this.detail.draft) || {};
  }

  get ready() {
    return !this.loading && !this.error && Boolean(this.detail);
  }

  get stateLabel() {
    return modelState({
      activeVersionNumber: this.model.activeVersionNumber,
      hasDraft: this.draft.isDraft === true
    }).label;
  }

  get stateClass() {
    return this.model.activeVersionNumber
      ? "od-state od-state_live"
      : "od-state";
  }

  get tile() {
    return objectTile(this.model.rootObject);
  }

  get definitionText() {
    const text = this.draft.definition || "";
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }

  get issues() {
    return ((this.detail && this.detail.issues) || []).map((i, n) => ({
      ...i,
      key: `${n}`,
      icon: i.severity === "error" ? "utility:error" : "utility:warning",
      label: i.severity === "error" ? "Error" : "Warning",
      where: i.nodeId ? `Node ${i.nodeId}` : "Model"
    }));
  }

  get problemsLabel() {
    return plural(this.issues.length, "problem", "No problems");
  }

  get versionLabel() {
    if (!this.draft.versionNumber) {
      return "";
    }
    return this.draft.isDraft
      ? `Draft v${this.draft.versionNumber}`
      : `v${this.draft.versionNumber} (${this.draft.status})`;
  }

  get savedLabel() {
    const when = formatRelativeTime(this.draft.stamp);
    return when ? `Saved ${when}` : "";
  }

  get dependantsLabel() {
    const ids = new Set(
      ((this.detail && this.detail.dependants) || []).map((d) => d.templateId)
    );
    return `Used by ${plural(ids.size, "template")}`;
  }

  handleBack(e) {
    e.preventDefault();
    this.dispatchEvent(new CustomEvent("back"));
  }
}
