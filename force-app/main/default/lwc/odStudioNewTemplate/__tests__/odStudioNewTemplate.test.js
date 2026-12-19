import { createElement } from "lwc";
import OdStudioNewTemplate, {
  MAX_OBJECT_OPTIONS,
  TEMPLATE_KINDS,
  nameFromFileName,
  readBase64,
  wordTemplateFileError
} from "c/odStudioNewTemplate";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import createTemplate from "@salesforce/apex/ODTemplateController.createTemplate";
import createWordTemplate from "@salesforce/apex/ODTemplateController.createWordTemplate";
import duplicateTemplate from "@salesforce/apex/ODTemplateController.duplicateTemplate";

const mockClose = jest.fn();
jest.mock("lightning/modal", () => {
  const { LightningElement } = require("lwc");
  return {
    __esModule: true,
    default: class extends LightningElement {
      close(result) {
        mockClose(result);
      }
    }
  };
});
jest.mock(
  "@salesforce/apex/ODTemplateController.listObjects",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.createTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.createWordTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.duplicateTemplate",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// The Word file checks come from odStudioWordImport, which loads the engine for its review.
jest.mock("c/odDocify", () => ({ importDocx: jest.fn(), toBase64: jest.fn() }));
jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// Server order: by label.
const OBJECTS = [
  { apiName: "Account", label: "Account" },
  { apiName: "Invoice__c", label: "Invoice" },
  { apiName: "Opportunity", label: "Opportunity" },
  { apiName: "OpportunityLineItem", label: "Opportunity Product" },
  { apiName: "Shipment__c", label: "Shipment" }
];

function mount() {
  const el = createElement("c-od-studio-new-template", {
    is: OdStudioNewTemplate
  });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));
const optionLabels = (el) =>
  $$(el, ".od-object-option .slds-listbox__option-text").map(
    (n) => n.textContent
  );

function key(target, name) {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })
  );
}

function typeObject(el, text) {
  const input = $(el, ".od-object");
  input.value = text;
  input.dispatchEvent(new CustomEvent("input"));
}

function typeName(el, text) {
  const name = $(el, ".od-name");
  name.value = text;
  name.dispatchEvent(new CustomEvent("change"));
  return name;
}

describe("c-od-studio-new-template", () => {
  beforeEach(() => {
    listObjects.mockResolvedValue(OBJECTS);
    createTemplate.mockResolvedValue("a00000000000009AAA");
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("has one object control, listing common objects first", async () => {
    const el = mount();
    await flush();
    expect($$(el, "[role=combobox]")).toHaveLength(1);
    expect($$(el, "lightning-combobox.od-object")).toHaveLength(0);
    expect($(el, ".od-object-filter")).toBeNull();
    expect($$(el, ".od-common")).toHaveLength(0);

    const input = $(el, ".od-object");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    input.click();
    await flush();
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(
      $$(el, ".slds-listbox__option-header").map((h) => h.textContent.trim())
    ).toEqual(["Common", "All objects"]);
    expect(optionLabels(el)).toEqual([
      "Account",
      "Opportunity",
      "Invoice",
      "Opportunity Product",
      "Shipment"
    ]);
  });

  it("filters by label or API name and counts the matches", async () => {
    const el = mount();
    await flush();
    typeObject(el, "invoice__");
    await flush();
    expect(optionLabels(el)).toEqual(["Invoice"]);
    expect($(el, ".od-object-count").textContent.trim()).toBe("1 match");

    typeObject(el, "ship");
    await flush();
    expect(optionLabels(el)).toEqual(["Shipment"]);

    typeObject(el, "zzz");
    await flush();
    expect(optionLabels(el)).toEqual([]);
    expect($(el, ".od-object-status").textContent.trim()).toBe(
      "No objects match."
    );
    expect($(el, ".od-object-count").textContent.trim()).toBe("0 matches");
  });

  it(`caps the list at ${MAX_OBJECT_OPTIONS} options and says so`, async () => {
    const many = Array.from({ length: MAX_OBJECT_OPTIONS + 50 }, (_, i) => ({
      apiName: `Obj${String(i).padStart(3, "0")}__c`,
      label: `Obj ${String(i).padStart(3, "0")}`
    }));
    listObjects.mockResolvedValue(many);
    const el = mount();
    await flush();
    expect($(el, ".od-object-count").textContent.trim()).toBe(
      `Showing ${MAX_OBJECT_OPTIONS} of ${MAX_OBJECT_OPTIONS + 50} objects. Type to find others.`
    );
    typeObject(el, "obj");
    await flush();
    expect($$(el, ".od-object-option")).toHaveLength(MAX_OBJECT_OPTIONS);
    expect($(el, ".od-object-count").textContent.trim()).toBe(
      `${MAX_OBJECT_OPTIONS + 50} matches, showing the first ${MAX_OBJECT_OPTIONS}. Keep typing to narrow the list.`
    );
  });

  it("creates a template with the keyboard alone: name, type opp, Enter, Enter", async () => {
    const el = mount();
    await flush();
    const name = typeName(el, "Quote");
    const input = $(el, ".od-object");
    typeObject(el, "opp");
    await flush();
    // Common Opportunity comes before Opportunity Product and is highlighted.
    expect(optionLabels(el)).toEqual(["Opportunity", "Opportunity Product"]);
    expect(input.getAttribute("aria-activedescendant")).toBeTruthy();
    key(input, "Enter");
    await flush();
    expect(input.value).toBe("Opportunity");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(createTemplate).not.toHaveBeenCalled();

    key(input, "Enter");
    await flush();
    expect(createTemplate).toHaveBeenCalledWith({
      name: "Quote",
      rootObject: "Opportunity",
      pageSize: "A4",
      orientation: "Portrait"
    });
    expect(mockClose).toHaveBeenCalledWith("a00000000000009AAA");
    expect(name.value).toBe("Quote");
  });

  it("moves through options with the arrow keys and closes on Escape", async () => {
    const el = mount();
    await flush();
    typeName(el, "Lines");
    const input = $(el, ".od-object");
    typeObject(el, "opp");
    await flush();
    key(input, "ArrowDown");
    await flush();
    key(input, "Escape");
    await flush();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(mockClose).not.toHaveBeenCalled();

    key(input, "ArrowDown");
    await flush();
    key(input, "ArrowDown");
    await flush();
    key(input, "Enter");
    await flush();
    expect(input.value).toBe("Opportunity Product");
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(createTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ rootObject: "OpportunityLineItem" })
    );
  });

  it("picks an object with the mouse and changes orientation", async () => {
    const el = mount();
    await flush();
    typeName(el, "Quote");
    $(el, ".od-object").click();
    await flush();
    $$(el, ".od-object-option")[1].click();
    $(el, ".od-orientation").dispatchEvent(
      new CustomEvent("change", { detail: { value: "Landscape" } })
    );
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(createTemplate).toHaveBeenCalledWith({
      name: "Quote",
      rootObject: "Opportunity",
      pageSize: "A4",
      orientation: "Landscape"
    });
  });

  it("submits from Name with Enter only when the form is valid", async () => {
    const el = mount();
    await flush();
    const name = typeName(el, "Quote");
    name.setCustomValidity = jest.fn();
    name.reportValidity = jest.fn();
    key(name, "Enter");
    await flush();
    expect(createTemplate).not.toHaveBeenCalled();
    expect($(el, ".od-object-error").textContent).toContain("object");

    $(el, ".od-object").click();
    await flush();
    $$(el, ".od-object-option")[0].click();
    await flush();
    key(name, "Enter");
    await flush();
    expect(createTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Quote", rootObject: "Account" })
    );
  });

  it("shows required-field errors on the fields, not at the bottom", async () => {
    const el = mount();
    await flush();
    const name = $(el, ".od-name");
    name.setCustomValidity = jest.fn();
    name.reportValidity = jest.fn();
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(name.setCustomValidity).toHaveBeenCalledWith(
      "Give the template a name."
    );
    expect(name.reportValidity).toHaveBeenCalled();
    const input = $(el, ".od-object");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect($(el, ".od-object-error").textContent.trim()).toBe(
      "Choose the object the template is for."
    );
    expect($(el, ".od-create-error")).toBeNull();
    expect(createTemplate).not.toHaveBeenCalled();

    typeName(el, "Quote");
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(name.setCustomValidity).toHaveBeenLastCalledWith("");
    expect($(el, ".od-object-error")).not.toBeNull();

    input.click();
    await flush();
    $$(el, ".od-object-option")[0].click();
    await flush();
    expect($(el, ".od-object-error")).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("starts with focus on Name", async () => {
    const focused = [];
    const spy = jest
      .spyOn(HTMLElement.prototype, "focus")
      .mockImplementation(function record() {
        focused.push(this);
      });
    try {
      const el = mount();
      await flush();
      expect(focused).toEqual([$(el, ".od-name")]);
    } finally {
      spy.mockRestore();
    }
  });

  it("shows server errors and stays open", async () => {
    createTemplate.mockRejectedValue({ body: { message: "Duplicate name" } });
    const el = mount();
    await flush();
    typeName(el, "Quote");
    typeObject(el, "acc");
    await flush();
    key($(el, ".od-object"), "Enter");
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect($(el, ".od-create-error").textContent).toContain("Duplicate name");
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("preselects the object a link asked for, matching any case", async () => {
    const el = createElement("c-od-studio-new-template", {
      is: OdStudioNewTemplate
    });
    el.objectApiName = "opportunity";
    document.body.appendChild(el);
    await flush();
    expect($(el, ".od-object").value).toBe("Opportunity");
    // The chosen label counts as no search: the full list opens with it highlighted.
    $(el, ".od-object").click();
    await flush();
    expect(optionLabels(el)).toHaveLength(OBJECTS.length);
    const active = $(el, '.od-object-option[aria-selected="true"]');
    expect(active.querySelector(".slds-listbox__option-text").textContent).toBe(
      "Opportunity"
    );
    typeName(el, "Proposal");
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(createTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ rootObject: "Opportunity" })
    );
  });

  it("preselects by API name and shows the object's label", async () => {
    const el = createElement("c-od-studio-new-template", {
      is: OdStudioNewTemplate
    });
    el.objectApiName = "OPPORTUNITYLINEITEM";
    document.body.appendChild(el);
    await flush();
    expect($(el, ".od-object").value).toBe("Opportunity Product");
    typeName(el, "Lines");
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(createTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ rootObject: "OpportunityLineItem" })
    );
  });

  it("ignores a preselected object the user cannot choose", async () => {
    const el = createElement("c-od-studio-new-template", {
      is: OdStudioNewTemplate
    });
    el.objectApiName = "Secret__c";
    document.body.appendChild(el);
    await flush();
    expect($(el, ".od-object").value).toBe("");
    typeName(el, "Secret");
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(createTemplate).not.toHaveBeenCalled();
    expect($(el, ".od-object-error")).not.toBeNull();
  });

  it("closes without a result on cancel", async () => {
    const el = mount();
    await flush();
    $(el, ".od-cancel").dispatchEvent(new CustomEvent("click"));
    expect(mockClose).toHaveBeenCalledWith(undefined);
  });

  describe("duplicate a template", () => {
    const SOURCE = {
      id: "a00000000000001AAA",
      name: "Quote",
      rootObject: "Opportunity",
      objectLabel: "Opportunity"
    };

    function mountDuplicate(source = SOURCE) {
      const el = createElement("c-od-studio-new-template", {
        is: OdStudioNewTemplate
      });
      el.source = source;
      document.body.appendChild(el);
      return el;
    }

    it("prefills Copy of <name> and fixes the object", async () => {
      const el = mountDuplicate();
      await flush();
      expect($(el, ".od-name").value).toBe("Copy of Quote");
      const object = $(el, ".od-source-object");
      expect(object.value).toBe("Opportunity");
      expect(object.readOnly).toBe(true);
      expect($(el, ".od-object")).toBeNull();
      expect($(el, ".od-start")).toBeNull();
      expect($(el, ".od-page-size")).toBeNull();
      expect($(el, ".od-create").label).toBe("Duplicate");
      expect(listObjects).not.toHaveBeenCalled();
    });

    it("keeps the prefilled name within 80 characters", async () => {
      const el = mountDuplicate({ ...SOURCE, name: "x".repeat(80) });
      await flush();
      expect($(el, ".od-name").value).toHaveLength(80);
    });

    it("duplicates with Enter in Name and closes with the copy's Id", async () => {
      duplicateTemplate.mockResolvedValue("a00000000000009AAA");
      const el = mountDuplicate();
      await flush();
      const name = typeName(el, "  Quote (EU) ");
      name.setCustomValidity = jest.fn();
      name.reportValidity = jest.fn();
      key(name, "Enter");
      await flush();
      expect(duplicateTemplate).toHaveBeenCalledWith({
        templateId: SOURCE.id,
        name: "Quote (EU)"
      });
      expect(createTemplate).not.toHaveBeenCalled();
      expect(mockClose).toHaveBeenCalledWith("a00000000000009AAA");
    });

    it("asks for a name before duplicating", async () => {
      const el = mountDuplicate();
      await flush();
      const name = typeName(el, "  ");
      name.setCustomValidity = jest.fn();
      name.reportValidity = jest.fn();
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(name.setCustomValidity).toHaveBeenCalledWith(
        "Give the template a name."
      );
      expect(duplicateTemplate).not.toHaveBeenCalled();
      expect(mockClose).not.toHaveBeenCalled();
    });

    it("shows server errors and stays open", async () => {
      duplicateTemplate.mockRejectedValue({
        body: { message: "Template not found, or you don't have access to it." }
      });
      const el = mountDuplicate();
      await flush();
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect($(el, ".od-create-error").textContent).toContain(
        "Template not found"
      );
      expect(mockClose).not.toHaveBeenCalled();
    });
  });

  describe("start from a Word file", () => {
    const docx = (name = "Quote_letter.docx", size = 24 * 1024) => ({
      name,
      size
    });

    async function startFromWord(el) {
      $(el, ".od-start").dispatchEvent(
        new CustomEvent("change", { detail: { value: "word" } })
      );
      await flush();
      const input = $(el, ".od-docx");
      input.setCustomValidity = jest.fn();
      input.reportValidity = jest.fn();
      return input;
    }

    function chooseFile(input, file) {
      input.dispatchEvent(
        new CustomEvent("change", { detail: { files: [file] } })
      );
    }

    async function pickObject(el, text) {
      typeObject(el, text);
      await flush();
      key($(el, ".od-object"), "Enter");
      await flush();
    }

    it("starts blank, with no file input; A Word file shows it and hides page settings", async () => {
      const el = mount();
      await flush();
      expect($(el, ".od-start").value).toBe("blank");
      expect($(el, ".od-docx")).toBeNull();
      expect($(el, ".od-page-size")).not.toBeNull();

      await startFromWord(el);
      expect($(el, ".od-docx").accept).toContain(".docx");
      expect($(el, ".od-docx-help").textContent).toContain("MERGEFIELD");
      expect($(el, ".od-page-size")).toBeNull();
      expect($(el, ".od-orientation")).toBeNull();
    });

    it("refuses a file that is not .docx or is over 10 MB, with the import's messages", async () => {
      const el = mount();
      await flush();
      const input = await startFromWord(el);

      chooseFile(input, docx("Old letter.doc"));
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith(
        "Choose a Word document (.docx). Older .doc files need to be saved as .docx first."
      );
      expect(input.reportValidity).toHaveBeenCalled();
      expect($(el, ".od-docx-chosen")).toBeNull();
      expect($(el, ".od-name").value).toBe("");

      chooseFile(input, docx("Big.docx", 11 * 1024 * 1024));
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith(
        expect.stringContaining("can be imported.")
      );

      // Create keeps the reason on the field and creates nothing.
      typeName(el, "Quote");
      await pickObject(el, "opp");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith(
        expect.stringContaining("can be imported.")
      );
      expect(createTemplate).not.toHaveBeenCalled();

      chooseFile(input, docx());
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith("");
      expect($(el, ".od-docx-chosen").textContent).toContain(
        "Quote_letter.docx"
      );
    });

    it("asks for a file before creating", async () => {
      const el = mount();
      await flush();
      const input = await startFromWord(el);
      typeName(el, "Quote");
      await pickObject(el, "opp");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith(
        "Choose a Word document (.docx)."
      );
      expect(createTemplate).not.toHaveBeenCalled();
    });

    it("fills Name from the file name until the author types one", async () => {
      const el = mount();
      await flush();
      const input = await startFromWord(el);
      chooseFile(input, docx("Quote_letter.docx"));
      await flush();
      expect($(el, ".od-name").value).toBe("Quote letter");

      chooseFile(input, docx("Invoice.DOCX"));
      await flush();
      expect($(el, ".od-name").value).toBe("Invoice");

      typeName(el, "Customer invoice");
      chooseFile(input, docx("Other.docx"));
      await flush();
      expect($(el, ".od-name").value).toBe("Customer invoice");
    });

    it("creates the template and closes with its Id and the file", async () => {
      const el = mount();
      await flush();
      const input = await startFromWord(el);
      const file = docx();
      chooseFile(input, file);
      await flush();
      await pickObject(el, "opp");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(createTemplate).toHaveBeenCalledWith({
        name: "Quote letter",
        rootObject: "Opportunity",
        pageSize: "A4",
        orientation: "Portrait"
      });
      expect(mockClose).toHaveBeenCalledWith({
        id: "a00000000000009AAA",
        file
      });
    });

    it("suggests names without the extension, capped at 80 characters", () => {
      expect(nameFromFileName("  Welcome__pack .docx")).toBe("Welcome pack");
      expect(nameFromFileName(`${"x".repeat(100)}.docx`)).toHaveLength(80);
      expect(nameFromFileName(undefined)).toBe("");
    });
  });

  describe("Word template", () => {
    const wordFile = (name = "Welcome_letter.docx", size = 24 * 1024) =>
      new File([new Uint8Array(size)], name, {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      });

    async function chooseWordTemplate(el) {
      const radio = $(el, '.od-kind-input[data-kind="word"]');
      radio.checked = true;
      radio.dispatchEvent(new CustomEvent("change"));
      await flush();
      const input = $(el, ".od-word-file");
      input.setCustomValidity = jest.fn();
      input.reportValidity = jest.fn();
      return input;
    }

    function chooseFile(input, file) {
      input.dispatchEvent(
        new CustomEvent("change", { detail: { files: [file] } })
      );
    }

    async function pickObject(el, text) {
      typeObject(el, text);
      await flush();
      key($(el, ".od-object"), "Enter");
      await flush();
    }

    it("offers Word template and HTML template, each with its line; HTML is chosen first", async () => {
      const el = mount();
      await flush();
      const options = $$(el, ".od-kind-option");
      expect(
        options.map((o) => o.querySelector(".od-kind-label").textContent)
      ).toEqual(["Word template", "HTML template"]);
      expect(options[0].querySelector(".od-kind-description").textContent).toBe(
        TEMPLATE_KINDS[0].description
      );
      expect(TEMPLATE_KINDS[0].description).toContain("{{Account.Name}}");
      expect($(el, '.od-kind-input[data-kind="html"]').checked).toBe(true);
      expect(options[1].className).toContain("od-kind-option_selected");
      // The HTML path is unchanged: Start from, page size, no Word template file.
      expect($(el, ".od-start")).not.toBeNull();
      expect($(el, ".od-page-size")).not.toBeNull();
      expect($(el, ".od-word-file")).toBeNull();
    });

    it("asks for the object and a .docx only, not page settings or Start from", async () => {
      const el = mount();
      await flush();
      const input = await chooseWordTemplate(el);
      expect(input.label).toBe("Word document (.docx, up to 3 MB)");
      expect(input.accept).toContain(".docx");
      expect($(el, ".od-start")).toBeNull();
      expect($(el, ".od-page-size")).toBeNull();
      expect($(el, ".od-orientation")).toBeNull();
      expect($(el, ".od-object")).not.toBeNull();
      expect($$(el, ".od-kind-option")[0].className).toContain(
        "od-kind-option_selected"
      );
    });

    it("refuses a file that is not .docx or is over 3 MB before calling the server", async () => {
      const el = mount();
      await flush();
      const input = await chooseWordTemplate(el);
      chooseFile(input, { name: "Old.doc", size: 10 });
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith(
        expect.stringContaining("Choose a Word document (.docx).")
      );
      chooseFile(input, { name: "Big.docx", size: 4 * 1024 * 1024 });
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith(
        "Big.docx is 4.0 MB. A Word template can be up to 3 MB."
      );
      typeName(el, "Letter");
      await pickObject(el, "acc");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(createWordTemplate).not.toHaveBeenCalled();
      expect(createTemplate).not.toHaveBeenCalled();
    });

    it("asks for a file before creating", async () => {
      const el = mount();
      await flush();
      const input = await chooseWordTemplate(el);
      typeName(el, "Letter");
      await pickObject(el, "acc");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(input.setCustomValidity).toHaveBeenLastCalledWith(
        "Choose a Word document (.docx)."
      );
      expect(createWordTemplate).not.toHaveBeenCalled();
    });

    it("creates a Word template with the file and closes with its Id", async () => {
      createWordTemplate.mockResolvedValue("a00000000000010AAA");
      const el = mount();
      await flush();
      const input = await chooseWordTemplate(el);
      const file = wordFile("Welcome_letter.docx", 6);
      chooseFile(input, file);
      await flush();
      expect($(el, ".od-word-file-chosen").textContent).toContain(
        "Welcome_letter.docx"
      );
      expect($(el, ".od-name").value).toBe("Welcome letter");
      await pickObject(el, "acc");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      await flush();
      expect(createTemplate).not.toHaveBeenCalled();
      expect(createWordTemplate).toHaveBeenCalledWith({
        name: "Welcome letter",
        rootObject: "Account",
        fileName: "Welcome_letter.docx",
        base64Docx: "AAAAAAAA"
      });
      expect(mockClose).toHaveBeenCalledWith("a00000000000010AAA");
    });

    it("shows the server's reason for a refused file and stays open", async () => {
      createWordTemplate.mockRejectedValue({
        body: {
          message:
            "The Word file can't be used as a template. The file contains macros."
        }
      });
      const el = mount();
      await flush();
      const input = await chooseWordTemplate(el);
      chooseFile(input, wordFile());
      await flush();
      await pickObject(el, "acc");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      await flush();
      expect($(el, ".od-create-error").textContent).toBe(
        "The Word file can't be used as a template. The file contains macros."
      );
      expect(mockClose).not.toHaveBeenCalled();
      expect($(el, ".od-create").disabled).toBe(false);
    });

    it("forgets the file when switching back to HTML template", async () => {
      const el = mount();
      await flush();
      const input = await chooseWordTemplate(el);
      chooseFile(input, wordFile());
      await flush();
      const html = $(el, '.od-kind-input[data-kind="html"]');
      html.checked = true;
      html.dispatchEvent(new CustomEvent("change"));
      await flush();
      expect($(el, ".od-word-file")).toBeNull();
      await pickObject(el, "acc");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(createTemplate).toHaveBeenCalledWith({
        name: "Welcome letter",
        rootObject: "Account",
        pageSize: "A4",
        orientation: "Portrait"
      });
      expect(mockClose).toHaveBeenCalledWith("a00000000000009AAA");
    });

    it("checks files and reads them as base64", async () => {
      expect(
        wordTemplateFileError({ name: "a.docx", size: 3 * 1024 * 1024 })
      ).toBe("");
      expect(wordTemplateFileError(undefined)).toContain("(.docx)");
      await expect(readBase64(new File(["hi"], "a.docx"))).resolves.toBe(
        "aGk="
      );
    });
  });
});
