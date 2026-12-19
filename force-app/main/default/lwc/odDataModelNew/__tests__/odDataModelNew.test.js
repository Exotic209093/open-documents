import { createElement } from "lwc";
import OdDataModelNew from "c/odDataModelNew";
import listObjects from "@salesforce/apex/ODTemplateController.listObjects";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import createModel from "@salesforce/apex/ODDataModelController.createModel";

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
  "@salesforce/apex/ODTemplateController.listTemplates",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODDataModelController.createModel",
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
const TEMPLATES = [
  { id: "t1", name: "Quote", rootObject: "Opportunity" },
  { id: "t2", name: "Statement", rootObject: "Account" },
  { id: "t3", name: "Block", rootObject: null }
];

async function mount(props = {}) {
  listObjects.mockResolvedValue(OBJECTS);
  listTemplates.mockResolvedValue(TEMPLATES);
  const el = createElement("c-od-data-model-new", { is: OdDataModelNew });
  Object.assign(el, props);
  document.body.appendChild(el);
  await flush();
  return el;
}

const q = (el, sel) => el.shadowRoot.querySelector(sel);

async function change(el, sel, detail, value) {
  const node = q(el, sel);
  if (value !== undefined) {
    node.value = value;
  }
  node.dispatchEvent(new CustomEvent("change", { detail }));
  await flush();
}

describe("c-od-data-model-new", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("lists common objects first", async () => {
    const el = await mount();
    expect(q(el, ".od-object").options.map((o) => o.value)).toEqual([
      "Opportunity",
      "Account",
      "Invoice__c"
    ]);
    expect(q(el, ".od-object").options[2].label).toBe("Invoice (Invoice__c)");
    await expect(el).toBeAccessible();
  });

  it("requires a name and an object", async () => {
    const el = await mount();
    q(el, ".od-create").click();
    await flush();
    const errors = [...el.shadowRoot.querySelectorAll(".od-field-error")].map(
      (p) => p.textContent
    );
    expect(errors).toEqual([
      "Give the data model a name.",
      "Choose the object the model starts from."
    ]);
    expect(createModel).not.toHaveBeenCalled();
    await expect(el).toBeAccessible();
  });

  it("creates a blank model and closes with its Id", async () => {
    createModel.mockResolvedValue("m1");
    const el = await mount({ objectApiName: "Account" });
    await change(el, ".od-name", undefined, "  Accounts  ");
    q(el, ".od-create").click();
    await flush();
    expect(createModel).toHaveBeenCalledWith({
      name: "Accounts",
      rootObject: "Account",
      fromTemplateId: null
    });
    expect(mockClose).toHaveBeenCalledWith({ modelId: "m1" });
  });

  it("starts from a template of the chosen object and suggests a name", async () => {
    createModel.mockResolvedValue("m2");
    const el = await mount();
    await change(el, ".od-object", { value: "Opportunity" });
    await change(el, ".od-start", { value: "template" });
    expect(q(el, ".od-template").options).toEqual([
      { label: "Quote", value: "t1" }
    ]);
    await change(el, ".od-template", { value: "t1" });
    expect(q(el, ".od-name").value).toBe("Quote data");
    q(el, ".od-create").click();
    await flush();
    expect(createModel).toHaveBeenCalledWith({
      name: "Quote data",
      rootObject: "Opportunity",
      fromTemplateId: "t1"
    });
  });

  it("opens on a template from the URL with its object", async () => {
    const el = await mount({ templateId: "t2" });
    expect(q(el, ".od-start").value).toBe("template");
    expect(q(el, ".od-object").value).toBe("Account");
    expect(q(el, ".od-template").value).toBe("t2");
    expect(q(el, ".od-name").value).toBe("Statement data");
  });

  it("says when the object has no templates and can't create", async () => {
    const el = await mount({
      objectApiName: "Invoice__c",
      startFrom: "template"
    });
    expect(el.shadowRoot.textContent).toContain(
      "No templates for this object."
    );
    expect(q(el, ".od-create").disabled).toBe(true);
  });

  it("drops a template that isn't for the new object", async () => {
    const el = await mount({ templateId: "t1" });
    await change(el, ".od-object", { value: "Account" });
    expect(q(el, ".od-template").value).toBe("");
  });

  it("shows a server error and stays open", async () => {
    createModel.mockRejectedValue({
      body: { message: 'A data model named "Quote data" already exists.' }
    });
    const el = await mount({ templateId: "t1" });
    q(el, ".od-create").click();
    await flush();
    expect(q(el, ".od-error").textContent).toContain("already exists");
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("cancels", async () => {
    const el = await mount();
    q(el, ".od-cancel").click();
    expect(mockClose).toHaveBeenCalledWith(undefined);
  });
});
