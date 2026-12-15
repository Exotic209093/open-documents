import {
  MAX_DEPTH,
  childTableHtml,
  clearFieldCache,
  isSystemField,
  loadFields,
  pickColumns,
  searchFields,
  tagFor
} from "c/odStudioFields";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";

jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const LINE_ITEM = [
  { apiName: "Id", label: "Id", type: "id" },
  { apiName: "Name", label: "Product Name", type: "string" },
  { apiName: "Quantity", label: "Quantity", type: "double" },
  { apiName: "UnitPrice", label: "Sales Price", type: "currency" },
  { apiName: "CreatedDate", label: "Created", type: "datetime" },
  { apiName: "ServiceDate", label: "Date", type: "date" }
];

const ACCOUNT = [
  { apiName: "CreatedDate", label: "Created Date", path: "CreatedDate" },
  { apiName: "Type", label: "Account Type", path: "Type" },
  { apiName: "Name", label: "Account Name", path: "Name" },
  { apiName: "LastModifiedDate", label: "Last Modified Date" },
  { apiName: "Phone", label: "Phone", path: "Phone" },
  { apiName: "Close_Date__c", label: "Date to close", path: "Close_Date__c" }
];

const names = (fields) => fields.map((f) => f.apiName);

describe("c/odStudioFields", () => {
  afterEach(() => {
    clearFieldCache();
    jest.clearAllMocks();
  });

  describe("loadFields", () => {
    it("loads each object path once per page", async () => {
      describeFields.mockResolvedValue(LINE_ITEM);
      const first = await loadFields("Opportunity.OpportunityLineItems");
      const second = await loadFields("Opportunity.OpportunityLineItems");
      expect(first).toBe(LINE_ITEM);
      expect(second).toBe(first);
      expect(describeFields).toHaveBeenCalledTimes(1);
      expect(describeFields).toHaveBeenCalledWith({
        objectApiName: "Opportunity.OpportunityLineItems"
      });

      await loadFields("Account");
      expect(describeFields).toHaveBeenCalledTimes(2);
    });

    it("shares one request between callers that ask at the same time", async () => {
      describeFields.mockResolvedValue(ACCOUNT);
      const [a, b] = await Promise.all([
        loadFields("Account"),
        loadFields("Account")
      ]);
      expect(a).toBe(b);
      expect(describeFields).toHaveBeenCalledTimes(1);
    });

    it("does not cache a failure", async () => {
      describeFields.mockRejectedValueOnce({ body: { message: "No access" } });
      await expect(loadFields("Account")).rejects.toEqual({
        body: { message: "No access" }
      });
      describeFields.mockResolvedValueOnce(ACCOUNT);
      await expect(loadFields("Account")).resolves.toBe(ACCOUNT);
      expect(describeFields).toHaveBeenCalledTimes(2);
    });

    it("loads again after the cache is cleared", async () => {
      describeFields.mockResolvedValue(ACCOUNT);
      await loadFields("Account");
      clearFieldCache();
      await loadFields("Account");
      expect(describeFields).toHaveBeenCalledTimes(2);
    });

    it("returns an empty list for no object or no result", async () => {
      await expect(loadFields("")).resolves.toEqual([]);
      expect(describeFields).not.toHaveBeenCalled();
      describeFields.mockResolvedValue(null);
      await expect(loadFields("Account")).resolves.toEqual([]);
    });
  });

  describe("searchFields", () => {
    it("matches label, API name and path, ignoring case", () => {
      expect(names(searchFields(ACCOUNT, "PHONE"))).toEqual(["Phone"]);
      expect(names(searchFields(ACCOUNT, "account type"))).toEqual(["Type"]);
      expect(
        names(
          searchFields(
            [{ apiName: "Email", label: "Email", path: "Owner.Email" }],
            "owner."
          )
        )
      ).toEqual(["Email"]);
      expect(searchFields(ACCOUNT, "zzz")).toEqual([]);
    });

    it("ranks prefix matches first and system fields last", () => {
      expect(names(searchFields(ACCOUNT, "date"))).toEqual([
        "Close_Date__c", // label starts with the term
        "CreatedDate", // system field, though its label contains the term
        "LastModifiedDate"
      ]);
      expect(names(searchFields(ACCOUNT, "name"))).toEqual(["Name"]);
      expect(names(searchFields(ACCOUNT, "c"))).toEqual([
        "Close_Date__c",
        "Type",
        "Name",
        "CreatedDate"
      ]);
    });

    it("keeps every field, in order with system fields last, for a blank term", () => {
      expect(names(searchFields(ACCOUNT, "  "))).toEqual([
        "Type",
        "Name",
        "Phone",
        "Close_Date__c",
        "CreatedDate",
        "LastModifiedDate"
      ]);
      expect(searchFields(null, "a")).toEqual([]);
    });
  });

  it("knows the system fields", () => {
    expect(isSystemField("Id")).toBe(true);
    expect(isSystemField({ apiName: "SystemModstamp" })).toBe(true);
    expect(isSystemField({ apiName: "Name" })).toBe(false);
    expect(isSystemField(null)).toBe(false);
  });

  it("allows five levels of parent relationships", () => {
    expect(MAX_DEPTH).toBe(4);
  });

  it("picks the helper for each field type", () => {
    expect(tagFor("Amount", "currency")).toBe("{{currency Amount}}");
    expect(tagFor("CloseDate", "date")).toBe("{{date CloseDate}}");
    expect(tagFor("CreatedDate", "datetime")).toBe("{{date CreatedDate}}");
    expect(tagFor("Discount__c", "percent")).toBe("{{percent Discount__c}}");
    expect(tagFor("Description", "richtext")).toBe("{{{Description}}}");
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
    expect(html).toContain("<th>Product Name</th>");
    expect(html).toContain("<td>{{currency UnitPrice}}</td>");
    expect(html).toContain("{{/each}}");
  });

  it("falls back to a Name column and escapes labels", () => {
    expect(childTableHtml("Contacts", [])).toContain("<td>{{Name}}</td>");
    expect(
      childTableHtml("Contacts", [
        { label: "R&D <x>", apiName: "Dept__c", type: "string" }
      ])
    ).toContain("<th>R&amp;D &lt;x&gt;</th>");
  });
});
