import { createElement } from "lwc";
import OdStudioFieldPicker, {
  childTableHtml,
  pickColumns,
  tagFor
} from "c/odStudioFieldPicker";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import { HELPER_GROUPS } from "../helpers";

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
  { apiName: "ServiceDate", label: "Date", type: "date" }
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
  });

  it("picks the helper for each field type", () => {
    expect(tagFor("Amount", "currency")).toBe("{{currency Amount}}");
    expect(tagFor("CloseDate", "date")).toBe("{{date CloseDate}}");
    expect(tagFor("CreatedDate", "datetime")).toBe("{{date CreatedDate}}");
    expect(tagFor("Discount__c", "percent")).toBe("{{percent Discount__c}}");
    expect(tagFor("Name", "string")).toBe("{{Name}}");
    expect(tagFor("StageName", "picklist")).toBe("{{StageName}}");
    expect(tagFor("IsPrivate", "boolean")).toBe(
      '{{yesno IsPrivate "Yes" "No"}}'
    );
  });

  it("builds a child table scaffold with useful columns", () => {
    const cols = pickColumns(LINE_ITEM);
    expect(cols.map((c) => c.apiName)).toEqual([
      "Name",
      "Quantity",
      "UnitPrice",
      "ServiceDate"
    ]);
    const html = childTableHtml("OpportunityLineItems", cols);
    expect(html).toContain("{{#each OpportunityLineItems}}");
    expect(html).toContain("<td>{{currency UnitPrice}}</td>");
    expect(html).toContain("{{/each}}");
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
    expect(detail.text).toContain("{{currency UnitPrice}}");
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

  it("offers a snippet for every tag in the template language", async () => {
    const el = mount();
    await flush();
    const all = HELPER_GROUPS.flatMap((g) => g.items.map((i) => i.text)).join(
      " "
    );
    [
      "{{{",
      "#each",
      "{{else}}",
      "@index",
      "@number",
      "@first",
      "@last",
      "../",
      "#if",
      "#unless",
      "(eq ",
      "(ne ",
      "(gt ",
      "(gte ",
      "(lt ",
      "(lte ",
      "(and ",
      "(or ",
      "(not ",
      "{{date ",
      "{{number ",
      "{{currency ",
      "{{percent ",
      "(sum ",
      "{{count ",
      "(where ",
      '"gt" ',
      "(sortBy ",
      "(limit ",
      "(groupBy ",
      "{{Key}}",
      "{{Count}}",
      "Rows",
      "{{concat ",
      "{{default ",
      "{{upper ",
      "{{lower ",
      "(addDays ",
      "(addMonths ",
      "{{daysBetween ",
      "{{truncate ",
      "{{replace ",
      "{{trim ",
      "{{capitalize ",
      "{{lines ",
      "{{value ",
      "{{yesno ",
      "{{image ",
      "{{qr ",
      "$Org.Name",
      "$Org.Street",
      "$Org.City",
      "$Org.PostalCode",
      "$Org.Country",
      "$Org.Phone",
      "$User.Name",
      "$User.Email",
      "$User.Title",
      "$Brand.PrimaryColor",
      "$Brand.TextColor",
      "$Brand.LogoUrl",
      "$Brand.CompanyName",
      "$Today",
      "$Now",
      "$Locale",
      "(eq $Language ",
      'class="od-page"',
      'class="od-pages"',
      'class="od-header"',
      'class="od-footer"',
      "page-break-after",
      "{{!--"
    ].forEach((needle) => expect(all).toContain(needle));

    const handler = jest.fn();
    el.addEventListener("insert", handler);
    el.shadowRoot.querySelector('.od-helper[data-group="pages"]').click();
    expect(handler.mock.calls[0][0].detail.isHtml).toBe(true);
  });

  it("shows a readable error", async () => {
    describeFields.mockRejectedValue({ body: { message: "No access" } });
    const el = mount();
    await flush();
    expect(
      el.shadowRoot.querySelector(".od-field-error").textContent
    ).toContain("No access");
  });
});
