import { createElement } from "lwc";
import OdStudioNewTemplate, { MAX_OBJECT_OPTIONS } from "c/odStudioNewTemplate";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import createTemplate from "@salesforce/apex/ODTemplateController.createTemplate";
import listSamples from "@salesforce/apex/ODSampleInstaller.listSamples";
import createFromSample from "@salesforce/apex/ODSampleInstaller.createFromSample";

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
  "@salesforce/apex/ODSampleInstaller.listSamples",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSampleInstaller.createFromSample",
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

const SAMPLES = [
  {
    name: "Opportunity Quote",
    rootObject: "Opportunity",
    description: "A quote with line items and totals.",
    pageSize: "A4",
    orientation: "Portrait",
    available: true
  },
  {
    name: "Asset Register",
    rootObject: "Asset__c",
    description: "Assets by location.",
    pageSize: "Letter",
    orientation: "Landscape",
    available: false
  },
  {
    name: "Account Summary",
    rootObject: "Account",
    description: "One page per account.",
    pageSize: "Letter",
    orientation: "Portrait",
    available: true
  }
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

  it("starts from Blank and does not load the samples", async () => {
    const el = mount();
    await flush();
    expect($(el, ".od-start-from").value).toBe("blank");
    expect($(el, ".od-object")).not.toBeNull();
    expect($(el, ".od-samples")).toBeNull();
    expect(listSamples).not.toHaveBeenCalled();
  });

  it("closes without a result on cancel", async () => {
    const el = mount();
    await flush();
    $(el, ".od-cancel").dispatchEvent(new CustomEvent("click"));
    expect(mockClose).toHaveBeenCalledWith(undefined);
  });

  describe("start from a sample", () => {
    async function mountSample() {
      const el = mount();
      await flush();
      $(el, ".od-start-from").dispatchEvent(
        new CustomEvent("change", { detail: { value: "sample" } })
      );
      await flush();
      return el;
    }

    function pick(el, index) {
      const input = $$(el, ".od-sample-input")[index];
      input.checked = true;
      input.dispatchEvent(new CustomEvent("change"));
    }

    beforeEach(() => {
      listSamples.mockResolvedValue(SAMPLES);
      createFromSample.mockResolvedValue("a00000000000010AAA");
    });

    it("lists the samples with object, page and description, disabling unavailable ones", async () => {
      const el = await mountSample();
      expect(listSamples).toHaveBeenCalledTimes(1);
      expect($(el, ".od-object")).toBeNull();
      expect($(el, ".od-page-size")).toBeNull();
      expect($(el, ".od-orientation")).toBeNull();

      expect(
        $$(el, ".od-sample-name").map((n) => n.textContent.trim())
      ).toEqual(["Opportunity Quote", "Asset Register", "Account Summary"]);
      expect(
        $$(el, ".od-sample-meta").map((n) => n.textContent.trim())
      ).toEqual([
        "Opportunity, A4 portrait",
        "Asset__c, Letter landscape",
        "Account, Letter portrait"
      ]);
      expect($$(el, ".od-sample-description")[0].textContent.trim()).toBe(
        "A quote with line items and totals."
      );

      const inputs = $$(el, ".od-sample-input");
      expect(inputs.map((i) => i.disabled)).toEqual([false, true, false]);
      const reasons = $$(el, ".od-sample-reason");
      expect(reasons).toHaveLength(1);
      expect(reasons[0].textContent.trim()).toBe(
        "Not available: this org has no Asset__c object."
      );
      // The reason is part of the disabled option's description.
      expect(inputs[1].getAttribute("aria-describedby")).toBeTruthy();
    });

    it("loads the samples once when switching back and forth", async () => {
      const el = await mountSample();
      const start = $(el, ".od-start-from");
      start.dispatchEvent(
        new CustomEvent("change", { detail: { value: "blank" } })
      );
      await flush();
      expect($(el, ".od-object")).not.toBeNull();
      start.dispatchEvent(
        new CustomEvent("change", { detail: { value: "sample" } })
      );
      await flush();
      expect(listSamples).toHaveBeenCalledTimes(1);
      expect($$(el, ".od-sample-input")).toHaveLength(3);
    });

    it("fills Name when a sample is chosen, without replacing a typed name", async () => {
      const el = await mountSample();
      pick(el, 0);
      await flush();
      expect($(el, ".od-name").value).toBe("Opportunity Quote");
      expect($$(el, ".od-sample")[0].className).toContain("od-sample_checked");

      // Another sample replaces the name the first one filled in.
      pick(el, 2);
      await flush();
      expect($(el, ".od-name").value).toBe("Account Summary");

      typeName(el, "Key accounts");
      pick(el, 0);
      await flush();
      expect($(el, ".od-name").value).toBe("Key accounts");
    });

    it("ignores a disabled sample", async () => {
      const el = await mountSample();
      pick(el, 1);
      await flush();
      expect($(el, ".od-name").value).toBe("");
      expect($$(el, ".od-sample_checked")).toHaveLength(0);
    });

    it("creates the template from the chosen sample and closes with its Id", async () => {
      const el = await mountSample();
      pick(el, 0);
      await flush();
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(createFromSample).toHaveBeenCalledWith({
        sampleName: "Opportunity Quote",
        name: "Opportunity Quote"
      });
      expect(createTemplate).not.toHaveBeenCalled();
      expect(mockClose).toHaveBeenCalledWith("a00000000000010AAA");
    });

    it("submits from Name with Enter, using the typed name", async () => {
      const el = await mountSample();
      pick(el, 2);
      await flush();
      const name = typeName(el, "  Key accounts ");
      key(name, "Enter");
      await flush();
      expect(createFromSample).toHaveBeenCalledWith({
        sampleName: "Account Summary",
        name: "Key accounts"
      });
    });

    it("asks for a sample before creating", async () => {
      const el = await mountSample();
      typeName(el, "Quote");
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect($(el, ".od-sample-error").textContent.trim()).toBe(
        "Choose a sample to start from."
      );
      expect($(el, ".od-sample-field").className).toContain("slds-has-error");
      expect(createFromSample).not.toHaveBeenCalled();

      pick(el, 0);
      await flush();
      expect($(el, ".od-sample-error")).toBeNull();
    });

    it("shows a server error from create and stays open", async () => {
      createFromSample.mockRejectedValue({
        body: { message: "Object Opportunity is not available in this org." }
      });
      const el = await mountSample();
      pick(el, 0);
      await flush();
      $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
      await flush();
      expect($(el, ".od-create-error").textContent).toContain(
        "Object Opportunity is not available in this org."
      );
      expect(mockClose).not.toHaveBeenCalled();
      expect($(el, ".od-create").disabled).toBe(false);
    });

    it("says when the samples could not be loaded", async () => {
      listSamples.mockRejectedValue({ body: { message: "No access" } });
      const el = await mountSample();
      expect($(el, ".od-samples-error").textContent).toContain("No access");
      expect($(el, ".od-samples")).toBeNull();
    });

    it("says when there are no samples", async () => {
      listSamples.mockResolvedValue([]);
      const el = await mountSample();
      expect($(el, ".od-samples-status").textContent.trim()).toBe(
        "There are no samples to start from."
      );
    });
  });
});
