import { LightningElement, api } from "lwc";
import OdStudioWordImportReview from "c/odStudioWordImportReview";

// The import helpers live with the review dialog; Template Studio imports them from here.
export {
  MAX_DOCX_BYTES,
  MAX_TEMPLATE_HTML,
  bodyOf,
  canStoreImage,
  docxFileError,
  matchField,
  projectedLength,
  renameTag,
  storeImages,
  usesImage
} from "c/odStudioWordImportReview";

/** Merge-field styles odDocify.importDocx detects; shown beside the button. */
export const RECOGNISED_STYLES =
  "Reads merge fields written as MERGEFIELD, «Field», {{Field}}, [[!Field!]] or {!Field}.";

/**
 * "Import Word" for Template Studio: picks a .docx, or takes one from `importFile(file)`,
 * opens the odStudioWordImportReview dialog and fires `import` with the detail it closes with
 * (see docs/contracts.md, Word import). Nothing is fired when the dialog is cancelled.
 */
export default class OdStudioWordImport extends LightningElement {
  @api rootObject;
  @api disabled = false;
  /** Hides the button and help text: another control (a menu) calls `choose()`. */
  @api buttonless = false;

  helpText = RECOGNISED_STYLES;

  get showButton() {
    return !this.buttonless;
  }

  /** Opens the file picker, as the button does. Does nothing while disabled. */
  @api
  choose() {
    if (!this.disabled) {
      this.handleChoose();
    }
  }

  handleChoose() {
    const input = this.refs.file;
    if (input) {
      input.value = null;
      input.click();
    }
  }

  async handleFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) {
      return;
    }
    await this.importFile(file);
  }

  /**
   * Reviews and imports one File; other entry points (drag and drop, a menu) can call it.
   * Resolves when the dialog closes.
   */
  @api
  async importFile(file) {
    if (!file) {
      return;
    }
    const detail = await OdStudioWordImportReview.open({
      size: "medium",
      label: `Import ${file.name || "a Word document"}`,
      description: "Review the Word document before it replaces the draft",
      file,
      rootObject: this.rootObject
    });
    if (detail) {
      this.dispatchEvent(new CustomEvent("import", { detail }));
    }
  }
}
