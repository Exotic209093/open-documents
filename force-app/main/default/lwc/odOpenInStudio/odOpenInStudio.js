import { LightningElement, api } from "lwc";
import { NavigationMixin } from "lightning/navigation";
import { templateStudioPageRef } from "c/odUtils";

/**
 * Headless "Open in Template Studio" quick action on Document Template records
 * (docs/contracts.md, "Template Studio URL state"). Opens the Studio tab with this template selected.
 */
export default class OdOpenInStudio extends NavigationMixin(LightningElement) {
  @api recordId;

  @api
  invoke() {
    this[NavigationMixin.Navigate](templateStudioPageRef(this.recordId));
  }
}
