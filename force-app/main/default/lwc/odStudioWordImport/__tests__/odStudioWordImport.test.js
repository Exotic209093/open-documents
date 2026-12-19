import { createElement } from "lwc";
import OdStudioWordImport, { RECOGNISED_STYLES } from "c/odStudioWordImport";
import OdStudioWordImportReview from "c/odStudioWordImportReview";

jest.mock("c/odStudioWordImportReview", () => ({
  __esModule: true,
  default: { open: jest.fn() },
  MAX_DOCX_BYTES: 10485760,
  MAX_TEMPLATE_HTML: 131072,
  bodyOf: jest.fn(),
  canStoreImage: jest.fn(),
  matchField: jest.fn(),
  projectedLength: jest.fn(),
  renameTag: jest.fn(),
  storeImages: jest.fn(),
  usesImage: jest.fn()
}));

const DETAIL = {
  html: "<p>{{FirstName}}</p>",
  css: "",
  images: [],
  fileName: "Welcome.docx",
  sizeBytes: 2048,
  importMs: 12,
  base64Docx: "UEsDBA==",
  pageSettings: null,
  tagCount: 1
};

function mount() {
  const el = createElement("c-od-studio-word-import", {
    is: OdStudioWordImport
  });
  el.rootObject = "Contact";
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);

describe("c-od-studio-word-import", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("opens the file chooser for .docx files", () => {
    const el = mount();
    const input = $(el, "input.od-file-input");
    expect(input.getAttribute("accept")).toContain(".docx");
    const click = jest.spyOn(input, "click").mockImplementation(() => {});
    $(el, "lightning-button.od-import-word").dispatchEvent(
      new CustomEvent("click")
    );
    expect(click).toHaveBeenCalled();
  });

  it("hides its button when buttonless and opens the chooser through choose()", async () => {
    const el = mount();
    el.buttonless = true;
    await Promise.resolve();
    expect($(el, "lightning-button.od-import-word")).toBeNull();
    expect($(el, ".od-import-help")).toBeNull();
    const click = jest
      .spyOn($(el, "input.od-file-input"), "click")
      .mockImplementation(() => {});
    el.choose();
    expect(click).toHaveBeenCalledTimes(1);
    el.disabled = true;
    el.choose();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("says which merge-field styles are recognised", () => {
    const el = mount();
    const help = $(el, ".od-import-help").textContent;
    expect(help).toBe(RECOGNISED_STYLES);
    ["MERGEFIELD", "«Field»", "{{Field}}", "[[!Field!]]", "{!Field}"].forEach(
      (style) => expect(help).toContain(style)
    );
  });

  it("reviews a chosen file in the dialog and fires import with its detail", async () => {
    OdStudioWordImportReview.open.mockResolvedValue(DETAIL);
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("import", handler);
    const file = { name: "Welcome.docx", size: 2048 };
    const input = $(el, "input.od-file-input");
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new CustomEvent("change"));
    await Promise.resolve();
    await Promise.resolve();

    expect(OdStudioWordImportReview.open).toHaveBeenCalledWith(
      expect.objectContaining({
        size: "medium",
        label: "Import Welcome.docx",
        file,
        rootObject: "Contact"
      })
    );
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].detail).toEqual(DETAIL);
  });

  it("takes a file from the caller and fires nothing when the dialog is cancelled", async () => {
    OdStudioWordImportReview.open.mockResolvedValue(undefined);
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("import", handler);
    await el.importFile({ name: "dropped.docx", size: 10 });
    expect(OdStudioWordImportReview.open).toHaveBeenCalledTimes(1);
    expect(handler).not.toHaveBeenCalled();
  });

  it("does nothing without a file", async () => {
    const el = mount();
    await el.importFile(null);
    expect(OdStudioWordImportReview.open).not.toHaveBeenCalled();
  });
});
