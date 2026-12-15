import { createElement } from "lwc";
import OdStudioNewTemplate, { MAX_OBJECT_OPTIONS } from "c/odStudioNewTemplate";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import createTemplate from "@salesforce/apex/ODTemplateController.createTemplate";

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
});
