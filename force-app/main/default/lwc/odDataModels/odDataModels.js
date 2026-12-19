import { LightningElement, wire } from "lwc";
import { CurrentPageReference, NavigationMixin } from "lightning/navigation";
import OdDataModelNew from "c/odDataModelNew";
import { dataModelsPageRef } from "c/odUtils";

/**
 * The Data Models tab (OD_Data_Models). The URL holds the view: `c__modelId` opens that model in
 * the builder, otherwise the gallery shows. `c__new=1` opens the New model dialog, with
 * `c__template` (start from that template's fields) or `c__object` preselected.
 */
export default class OdDataModels extends NavigationMixin(LightningElement) {
  modelId;
  objectApiName;
  _hostKey;
  _newOpen = false;

  @wire(CurrentPageReference)
  wiredPageRef(ref) {
    if (ref) {
      // Only the page the tab sits on may change the view.
      const host = `${ref.type}/${(ref.attributes && ref.attributes.apiName) || ""}`;
      if (this._hostKey && host !== this._hostKey) {
        return;
      }
      this._hostKey = host;
    }
    const state = (ref && ref.state) || {};
    this.modelId = state.c__modelId || undefined;
    this.objectApiName = state.c__object || undefined;
    if (
      !this.modelId &&
      (state.c__new === "1" || state.c__new === "true") &&
      !this._newOpen
    ) {
      this.openNew({
        templateId: state.c__template,
        objectApiName: state.c__object,
        startFrom: state.c__template ? "template" : undefined
      });
    }
  }

  get showBuilder() {
    return Boolean(this.modelId);
  }

  handleOpen(e) {
    this[NavigationMixin.Navigate](dataModelsPageRef(e.detail.modelId));
  }

  handleBack() {
    this[NavigationMixin.Navigate](dataModelsPageRef());
  }

  handleNew(e) {
    this.openNew({
      startFrom: e.detail && e.detail.fromTemplate ? "template" : undefined
    });
  }

  async openNew(options) {
    this._newOpen = true;
    let result;
    try {
      result = await OdDataModelNew.open({ size: "small", ...options });
    } finally {
      this._newOpen = false;
    }
    if (result && result.modelId) {
      this[NavigationMixin.Navigate](dataModelsPageRef(result.modelId));
    }
  }
}
