import { createElement } from "lwc";
import OdStudioFieldPicker, { COPY_STATUS_MS } from "c/odStudioFieldPicker";
import { clearFieldCache } from "c/odStudioFields";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";

jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const OPPORTUNITY = [
  { apiName: "Name", label: "Name", type: "string", path: "Name" },
  { apiName: "Amount", label: "Amount", type: "currency", path: "Amount" },
  {
    apiName: "CloseDate",
    label: "Close Date",
    type: "date",
    path: "CloseDate"
  },
  {
    apiName: "AccountId",
    label: "Account",
    type: "reference",
    path: "AccountId",
    referenceTo: "Account",
    relationshipName: "Account"
  },
  {
    apiName: "OpportunityLineItems",
    label: "Products",
    type: "child",
    path: "OpportunityLineItems",
    referenceTo: "OpportunityLineItem",
    relationshipName: "OpportunityLineItems",
    isChild: true
  }
];
const ACCOUNT = [
  { apiName: "Name", label: "Account Name", type: "string", path: "Name" },
  {
    apiName: "OwnerId",
    label: "Owner",
    type: "reference",
    path: "OwnerId",
    referenceTo: "User",
    relationshipName: "Owner"
  },
  {
    apiName: "Contacts",
    label: "Contacts",
    type: "child",
    isChild: true,
    relationshipName: "Contacts",
    referenceTo: "Contact"
  }
];
const LINE_ITEM = [
  { apiName: "Id", label: "Id", type: "id" },
  { apiName: "Name", label: "Product Name", type: "string" },
  { apiName: "Quantity", label: "Quantity", type: "double" },
  { apiName: "UnitPrice", label: "Sales Price", type: "currency" },
  { apiName: "CreatedDate", label: "Created", type: "datetime" },
  { apiName: "ServiceDate", label: "Date", type: "date" },
  { apiName: "LastSyncTime", label: "Last Sync Time", type: "datetime" },
  {
    apiName: "Product2Id",
    label: "Product",
    type: "reference",
    referenceTo: "Product2",
    relationshipName: "Product2"
  },
  { apiName: "TotalPrice", label: "Total Price", type: "currency" }
];

function mount() {
  const el = createElement("c-od-studio-field-picker", {
    is: OdStudioFieldPicker
  });
  el.rootObject = "Opportunity";
  document.body.appendChild(el);
  return el;
}

const row = (el, path) =>
  el.shadowRoot.querySelector(`[data-path="${path}"] button`);

describe("c-od-studio-field-picker", () => {
  beforeEach(() => {
    describeFields.mockImplementation(({ objectApiName }) =>
      Promise.resolve(
        {
          Opportunity: OPPORTUNITY,
          Account: ACCOUNT,
          OpportunityLineItem: LINE_ITEM
        }[objectApiName] || []
      )
    );
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    clearFieldCache();
  });

  it("inserts fields with the right helper", async () => {
    const el = mount();
    await flush();
    expect(describeFields).toHaveBeenCalledWith({
      objectApiName: "Opportunity"
    });
    const handler = jest.fn();
    el.addEventListener("insert", handler);
    row(el, "Amount").click();
    row(el, "CloseDate").click();
    row(el, "Name").click();
    expect(handler.mock.calls.map((c) => c[0].detail)).toEqual([
      { text: "{{currency Amount}}", isHtml: false },
      { text: "{{date CloseDate}}", isHtml: false },
      { text: "{{Name}}", isHtml: false }
    ]);
  });

  it("expands lookups lazily and prefixes their paths", async () => {
    const el = mount();
    await flush();
    const lookup = row(el, "AccountId");
    expect(lookup.getAttribute("aria-expanded")).toBe("false");
    expect(row(el, "Account.Name")).toBeNull();
    lookup.click();
    await flush();
    expect(describeFields).toHaveBeenCalledWith({ objectApiName: "Account" });
    expect(row(el, "AccountId").getAttribute("aria-expanded")).toBe("true");
    const handler = jest.fn();
    el.addEventListener("insert", handler);
    row(el, "Account.Name").click();
    expect(handler.mock.calls[0][0].detail.text).toBe("{{Account.Name}}");
    // nested lookup gets a longer prefix; child lists of a lookup are hidden
    expect(row(el, "Account.OwnerId")).not.toBeNull();
    expect(el.shadowRoot.querySelector('[data-path="Contacts"]')).toBeNull();

    row(el, "AccountId").click();
    await flush();
    expect(row(el, "Account.Name")).toBeNull();
    row(el, "AccountId").click();
    await flush();
    expect(describeFields).toHaveBeenCalledTimes(2);
  });

  it("inserts an each table for child relationships", async () => {
    const el = mount();
    await flush();
    const handler = jest.fn();
    el.addEventListener("insert", handler);
    row(el, "OpportunityLineItems").click();
    await flush();
    const detail = handler.mock.calls[0][0].detail;
    expect(detail.isHtml).toBe(true);
    expect(detail.text).toContain("{{#each OpportunityLineItems}}");
    expect(detail.text).toContain(
      "<thead><tr><th>Product</th><th>Quantity</th><th>Unit Price</th><th>Total</th></tr></thead>"
    );
    expect(detail.text).toContain(
      "<tr><td>{{Product2.Name}}</td><td>{{Quantity}}</td>" +
        "<td>{{currency UnitPrice}}</td><td>{{currency TotalPrice}}</td></tr>"
    );
    expect(detail.text).not.toContain("LastSyncTime");
  });

  it("filters fields by search", async () => {
    const el = mount();
    await flush();
    const search = el.shadowRoot.querySelector("lightning-input");
    search.value = "close";
    search.dispatchEvent(new CustomEvent("change"));
    await flush();
    const paths = Array.from(
      el.shadowRoot.querySelectorAll(".od-field-row")
    ).map((li) => li.dataset.path);
    expect(paths).toEqual(["CloseDate"]);
  });

  it("shows a readable error", async () => {
    describeFields.mockRejectedValue({ body: { message: "No access" } });
    const el = mount();
    await flush();
    expect(
      el.shadowRoot.querySelector(".od-field-error").textContent
    ).toContain("No access");
  });

  describe("copy mode (Word templates)", () => {
    let writeText;

    function mountCopy() {
      const el = createElement("c-od-studio-field-picker", {
        is: OdStudioFieldPicker
      });
      el.mode = "copy";
      el.rootObject = "Opportunity";
      document.body.appendChild(el);
      return el;
    }
    const li = (el, path) =>
      el.shadowRoot.querySelector(`[data-path="${path}"]`);
    const menu = (el, path) => li(el, path).querySelector(".od-copy-menu");
    const menuItems = (el, path) =>
      Array.from(menu(el, path).querySelectorAll("lightning-menu-item")).map(
        (i) => [i.value, i.label]
      );
    const choose = (el, path, value) =>
      menu(el, path).dispatchEvent(
        new CustomEvent("select", { detail: { value } })
      );
    const status = (el) =>
      el.shadowRoot.querySelector(".od-copy-status").textContent.trim();

    beforeEach(() => {
      writeText = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText }
      });
    });

    afterEach(() => {
      delete navigator.clipboard;
    });

    it("copies a field's tag from its row or Copy tag button, and says so", async () => {
      const el = mountCopy();
      await flush();
      const insert = jest.fn();
      const copied = jest.fn();
      el.addEventListener("insert", insert);
      el.addEventListener("copy", copied);
      expect(row(el, "Amount").title).toBe("Copy {{Amount}}");
      row(el, "Amount").click();
      await flush();
      expect(writeText).toHaveBeenLastCalledWith("{{Amount}}");
      expect(status(el)).toBe("Copied {{Amount}}. Paste it in Word.");
      const button = li(el, "Name").querySelector(".od-copy");
      expect(button.alternativeText).toBe("Copy tag {{Name}}");
      button.click();
      await flush();
      expect(writeText).toHaveBeenLastCalledWith("{{Name}}");
      expect(insert).not.toHaveBeenCalled();
      expect(copied.mock.calls[1][0].detail).toEqual({
        text: "{{Name}}",
        copied: true
      });
    });

    it("clears the confirmation after a few seconds", async () => {
      const el = mountCopy();
      await flush();
      jest.useFakeTimers();
      row(el, "Name").click();
      await Promise.resolve();
      await Promise.resolve();
      expect(status(el)).toContain("Copied");
      jest.advanceTimersByTime(COPY_STATUS_MS);
      await Promise.resolve();
      expect(status(el)).toBe("");
      jest.useRealTimers();
    });

    it.each([
      [
        "CloseDate",
        [
          ["tag", "Copy tag {{CloseDate}}"],
          ["variant:0", 'Date, 5 March 2027: {{date CloseDate "d MMMM yyyy"}}'],
          ["variant:1", 'Date, 05/03/2027: {{date CloseDate "dd/MM/yyyy"}}'],
          ["variant:2", "Date, the reader's short date: {{date CloseDate}}"],
          ["condition", "Copy condition"]
        ]
      ],
      [
        "Amount",
        [
          ["tag", "Copy tag {{Amount}}"],
          ["variant:0", "Currency: {{currency Amount}}"],
          ["condition", "Copy condition"]
        ]
      ],
      [
        "Name",
        [
          ["tag", "Copy tag {{Name}}"],
          ["condition", "Copy condition"]
        ]
      ]
    ])("offers the formatted variants of %s", async (path, items) => {
      const el = mountCopy();
      await flush();
      expect(menuItems(el, path)).toEqual(items);
    });

    it("copies a formatted variant and a condition", async () => {
      const el = mountCopy();
      await flush();
      choose(el, "CloseDate", "variant:0");
      await flush();
      expect(writeText).toHaveBeenLastCalledWith(
        '{{date CloseDate "d MMMM yyyy"}}'
      );
      choose(el, "Amount", "condition");
      await flush();
      expect(writeText).toHaveBeenLastCalledWith("{{#if Amount}}\n\n{{/if}}");
      expect(status(el)).toBe(
        "Copied {{#if Amount}} … {{/if}}. Paste it in Word."
      );
    });

    it("copies a child list as a table row, a list or a condition", async () => {
      const el = mountCopy();
      await flush();
      expect(menuItems(el, "OpportunityLineItems")).toEqual([
        ["row", "Copy table row"],
        ["list", "Copy list"],
        ["condition", "Copy condition"]
      ]);
      row(el, "OpportunityLineItems").click();
      await flush();
      expect(writeText).toHaveBeenLastCalledWith(
        "{{#each OpportunityLineItems}}{{Product2.Name}}\t{{Quantity}}\t{{currency UnitPrice}}\t{{currency TotalPrice}}{{/each}}"
      );
      expect(status(el)).toBe(
        "Copied a table row for Products. Paste it in Word."
      );
      choose(el, "OpportunityLineItems", "list");
      await flush();
      expect(writeText).toHaveBeenLastCalledWith(
        "{{#each OpportunityLineItems}}\n{{Product2.Name}} {{Quantity}} {{currency UnitPrice}} {{currency TotalPrice}}\n{{/each}}"
      );
      choose(el, "OpportunityLineItems", "condition");
      await flush();
      expect(writeText).toHaveBeenLastCalledWith(
        "{{#if OpportunityLineItems}}\n\n{{/if}}"
      );
    });

    it("has no copy controls on lookups, which still open", async () => {
      const el = mountCopy();
      await flush();
      expect(li(el, "AccountId").querySelector(".od-copy")).toBeNull();
      row(el, "AccountId").click();
      await flush();
      expect(row(el, "Account.Name")).not.toBeNull();
      expect(writeText).not.toHaveBeenCalled();
    });

    it("falls back to a selected field and execCommand without the Clipboard API", async () => {
      delete navigator.clipboard;
      document.execCommand = jest.fn(() => true);
      const el = mountCopy();
      await flush();
      row(el, "Name").click();
      await flush();
      expect(document.execCommand).toHaveBeenCalledWith("copy");
      expect(el.shadowRoot.querySelector(".od-copy-buffer").value).toBe(
        "{{Name}}"
      );
      expect(status(el)).toBe("Copied {{Name}}. Paste it in Word.");
      document.execCommand = jest.fn(() => false);
      row(el, "Amount").click();
      await flush();
      expect(status(el)).toBe(
        "Couldn't copy. Select and copy this: {{Amount}}"
      );
      delete document.execCommand;
    });

    it("keeps insert mode without copy controls", async () => {
      const el = mount();
      await flush();
      expect(el.shadowRoot.querySelector(".od-copy")).toBeNull();
      expect(el.shadowRoot.querySelector(".od-copy-status")).toBeNull();
    });
  });
});
