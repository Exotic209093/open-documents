import { createElement } from "lwc";
import OdStudioNewTemplate from "c/odStudioNewTemplate";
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

const OBJECTS = [
  { apiName: "Account", label: "Account" },
  { apiName: "Invoice__c", label: "Invoice" },
  { apiName: "Opportunity", label: "Opportunity" }
];

function mount() {
  const el = createElement("c-od-studio-new-template", {
    is: OdStudioNewTemplate
  });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);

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

  it("offers objects, with shortcuts for common ones, and filters them", async () => {
    const el = mount();
    await flush();
    expect($(el, ".od-object").options).toHaveLength(3);
    const common = el.shadowRoot.querySelectorAll(".od-common");
    expect(Array.from(common).map((b) => b.label)).toEqual([
      "Account",
      "Opportunity"
    ]);

    const filter = $(el, ".od-object-filter");
    filter.value = "invoice";
    filter.dispatchEvent(new CustomEvent("change"));
    await flush();
    expect($(el, ".od-object").options).toEqual([
      { label: "Invoice (Invoice__c)", value: "Invoice__c" }
    ]);
  });

  it("creates the template and closes with its Id", async () => {
    const el = mount();
    await flush();
    const name = $(el, ".od-name");
    name.value = "Quote";
    name.dispatchEvent(new CustomEvent("change"));
    el.shadowRoot
      .querySelectorAll(".od-common")[1]
      .dispatchEvent(new CustomEvent("click"));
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
    expect(mockClose).toHaveBeenCalledWith("a00000000000009AAA");
  });

  it("asks for a name and an object before creating", async () => {
    const el = mount();
    await flush();
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect($(el, ".od-create-error").textContent).toContain("name");
    const name = $(el, ".od-name");
    name.value = "Quote";
    name.dispatchEvent(new CustomEvent("change"));
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect($(el, ".od-create-error").textContent).toContain("object");
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it("shows server errors and stays open", async () => {
    createTemplate.mockRejectedValue({ body: { message: "Duplicate name" } });
    const el = mount();
    await flush();
    const name = $(el, ".od-name");
    name.value = "Quote";
    name.dispatchEvent(new CustomEvent("change"));
    $(el, ".od-object").dispatchEvent(
      new CustomEvent("change", { detail: { value: "Account" } })
    );
    $(el, ".od-create").dispatchEvent(new CustomEvent("click"));
    await flush();
    expect($(el, ".od-create-error").textContent).toContain("Duplicate name");
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("closes without a result on cancel", async () => {
    const el = mount();
    await flush();
    $(el, ".od-cancel").dispatchEvent(new CustomEvent("click"));
    expect(mockClose).toHaveBeenCalledWith(undefined);
  });
});
