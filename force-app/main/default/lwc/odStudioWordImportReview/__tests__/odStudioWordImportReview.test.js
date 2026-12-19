import { createElement } from "lwc";
import OdStudioWordImportReview, {
  MAX_DOCX_BYTES,
  MAX_TEMPLATE_HTML,
  bodyOf,
  canStoreImage,
  indefiniteArticle,
  matchField,
  projectedLength,
  renameTag,
  storeImages
} from "c/odStudioWordImportReview";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import { importDocx, toBase64 } from "c/odDocify";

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
jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  renderPdf: jest.fn(),
  renderDocx: jest.fn(),
  mergePdfs: jest.fn(),
  importDocx: jest.fn(),
  renderPngPages: jest.fn(),
  engineInfo: jest.fn(),
  uploadPdf: jest.fn(),
  toBase64: jest.fn()
}));
jest.mock(
  "@salesforce/apex/ODTemplateController.describeFields",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const FIELDS = [
  {
    apiName: "FirstName",
    label: "First Name",
    type: "string",
    path: "FirstName"
  },
  { apiName: "LastName", label: "Last Name", type: "string", path: "LastName" },
  { apiName: "Email", label: "Email", type: "email", path: "Email" },
  {
    apiName: "AccountId",
    label: "Account ID",
    type: "reference",
    path: "AccountId",
    referenceTo: "Account",
    relationshipName: "Account"
  },
  {
    apiName: "OwnerId",
    label: "Owner ID",
    type: "reference",
    path: "OwnerId",
    referenceTo: "User",
    relationshipName: "Owner"
  },
  {
    apiName: "Cases",
    label: "Cases",
    type: "child",
    isChild: true,
    relationshipName: "Cases"
  }
];

const DESCRIBE = {
  Contact: FIELDS,
  "Contact.Account": [
    {
      apiName: "Name",
      label: "Account Name",
      type: "string",
      path: "Account.Name"
    }
  ],
  "Contact.Owner": [
    { apiName: "Name", label: "Full Name", type: "string", path: "Owner.Name" },
    { apiName: "Email", label: "Email", type: "email", path: "Owner.Email" }
  ]
};

const IMPORTED = {
  html: "<html><body><p>Dear {{Contact.FirstName}} {{Surname}}, {{ Email }}</p><p>{{Surname}}</p></body></html>",
  css: "p { margin: 0 }",
  pageSize: "Letter",
  orientation: "Portrait",
  marginMm: 25.4,
  warnings: [
    { severity: "warning", message: "Text box flattened", count: 2 },
    { severity: "info", message: "Comments removed", count: 1 }
  ],
  tags: [
    {
      path: "Contact.FirstName",
      syntax: "mergefield",
      original: "MERGEFIELD FirstName",
      occurrences: 1,
      renamed: false
    },
    {
      path: "Surname",
      syntax: "guillemet",
      original: "«Surname»",
      occurrences: 2,
      renamed: true
    },
    {
      path: "Email",
      syntax: "handlebars",
      original: "{{ Email }}",
      occurrences: 1,
      renamed: false
    }
  ]
};

function fakeFile(name, size, bytes = new Uint8Array([80, 75, 3, 4])) {
  return {
    name,
    size,
    arrayBuffer: () => Promise.resolve(bytes.buffer.slice(0))
  };
}

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(file) {
  const el = createElement("c-od-studio-word-import-review", {
    is: OdStudioWordImportReview
  });
  el.rootObject = "Contact";
  el.file = file;
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => el.shadowRoot.querySelectorAll(sel);

describe("odStudioWordImport helpers", () => {
  it("renames tags but leaves triple-stash and other tags alone", () => {
    expect(renameTag("{{A}} {{ A }} {{{A}}} {{AB}}", "A", "Account.Name")).toBe(
      "{{Account.Name}} {{Account.Name}} {{{A}}} {{AB}}"
    );
    expect(renameTag("{{A.B}}", "A.B", "C")).toBe("{{C}}");
    expect(renameTag("{{AxB}}", "A.B", "C")).toBe("{{AxB}}");
  });

  it("extracts the body of a full document", () => {
    expect(bodyOf("<html><body class='x'><p>a</p></body></html>")).toBe(
      "<p>a</p>"
    );
    expect(bodyOf("<p>b</p>")).toBe("<p>b</p>");
  });

  it("matches guessed paths to fields", () => {
    const fields = FIELDS.map((f) => ({
      path: f.path,
      apiName: f.apiName,
      label: f.label
    }));
    expect(matchField("Contact.FirstName", "Contact", fields)).toBe(
      "FirstName"
    );
    expect(matchField("last_name", "Contact", fields)).toBe("LastName");
    expect(matchField("Surname", "Contact", fields)).toBeNull();
    const withLookup = [
      ...fields,
      {
        path: "AccountId",
        apiName: "AccountId",
        label: "Account ID",
        relationshipName: "Account"
      }
    ];
    const related = {
      Account: [
        { path: "Account.Name", apiName: "Name", label: "Account Name" },
        { path: "Account.Region__c", apiName: "Region__c", label: "Region" },
        {
          path: "Account.OwnerId",
          apiName: "OwnerId",
          label: "Owner ID",
          relationshipName: "Owner"
        }
      ],
      "Account.Owner": [
        { path: "Account.Owner.Name", apiName: "Name", label: "Full Name" }
      ]
    };
    expect(matchField("Account_Name", "Contact", withLookup, related)).toBe(
      "Account.Name"
    );
    expect(
      matchField("account.Owner.Name", "Contact", withLookup, related)
    ).toBe("Account.Owner.Name");
    expect(
      matchField("Account_Region__c", "Contact", withLookup, related)
    ).toBe("Account.Region__c");
    expect(matchField("Foo_Bar", "Contact", withLookup, related)).toBeNull();
    expect(matchField("", "Contact", fields)).toBeNull();
  });

  it("picks a or an for the object name in the unmatched note", () => {
    expect(indefiniteArticle("Opportunity")).toBe("an");
    expect(indefiniteArticle("Account")).toBe("an");
    expect(indefiniteArticle("Invoice__c")).toBe("an");
    expect(indefiniteArticle("Upsell__c")).toBe("an");
    expect(indefiniteArticle("Contact")).toBe("a");
    expect(indefiniteArticle("User")).toBe("a");
    expect(indefiniteArticle("record")).toBe("a");
    expect(indefiniteArticle("")).toBe("a");
  });

  it("matches a lookup path only when the parent has the field", () => {
    const fields = [
      {
        path: "OwnerId",
        apiName: "OwnerId",
        label: "Owner ID",
        relationshipName: "Owner"
      }
    ];
    const related = {
      Owner: [
        { path: "Owner.Name", apiName: "Name", label: "Full Name" },
        { path: "Owner.Email", apiName: "Email", label: "Email" }
      ]
    };
    expect(matchField("Owner_Email", "Contact", fields, related)).toBe(
      "Owner.Email"
    );
    expect(matchField("Owner_Full_Name", "Contact", fields, related)).toBe(
      "Owner.Name"
    );
    expect(
      matchField("Owner_Rep_Nickname", "Contact", fields, related)
    ).toBeNull();

    // Without the parent's fields nothing is matched, and the lookup is reported.
    const missing = new Set();
    expect(
      matchField("Owner_Rep_Nickname", "Contact", fields, {}, missing)
    ).toBeNull();
    expect([...missing]).toEqual(["Owner"]);
    expect(matchField("Owner_Email", "Contact", fields)).toBeNull();
  });
});

function picture(sha8, mime, base64Length) {
  const base64 = "A".repeat(base64Length);
  return {
    sha8,
    mime,
    base64,
    src: `data:${mime};base64,${base64}`,
    sizeBytes: (base64Length * 3) / 4
  };
}

describe("imported pictures", () => {
  const LOGO = picture("0123abcd", "image/png", 400);
  const PHOTO = picture("89abcdef", "image/jpeg", 800);
  const HTML = `<p><img src="${LOGO.src}" width="120" alt="Logo"></p><p><img src="${PHOTO.src}" height="80"></p><div class="od-footer"><img src="${LOGO.src}" width="60" alt="Logo"></div>`;

  it("stores each picture once and points every use at its File", async () => {
    const upload = jest
      .fn()
      .mockResolvedValueOnce("068000000000001AAA")
      .mockResolvedValueOnce("068000000000002AAA");
    const result = await storeImages(HTML, [LOGO, PHOTO], upload);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls.map((c) => c[0].sha8)).toEqual([
      "0123abcd",
      "89abcdef"
    ]);
    expect(result.stored).toBe(2);
    expect(result.failed).toEqual([]);
    expect(result.html).not.toContain("data:");
    expect(result.html).toBe(
      '<p><img src="/sfc/servlet.shepherd/version/download/068000000000001AAA" width="120" alt="Logo"></p>' +
        '<p><img src="/sfc/servlet.shepherd/version/download/068000000000002AAA" height="80"></p>' +
        '<div class="od-footer"><img src="/sfc/servlet.shepherd/version/download/068000000000001AAA" width="60" alt="Logo"></div>'
    );
  });

  it("keeps a picture inline when it can't be stored", async () => {
    const huge = { ...PHOTO, sizeBytes: 3 * 1024 * 1024 + 1 };
    const emf = picture("deadbeef", "image/x-emf", 40);
    const upload = jest.fn().mockRejectedValue({
      body: { message: "Insufficient access" }
    });
    const result = await storeImages(
      `${HTML}<img src="${emf.src}">`,
      [LOGO, huge, emf],
      upload
    );
    expect(upload).toHaveBeenCalledTimes(1);
    expect(result.stored).toBe(0);
    expect(result.html).toBe(`${HTML}<img src="${emf.src}">`);
    expect(result.failed).toEqual([
      { sha8: "0123abcd", reason: "Insufficient access" },
      { sha8: "89abcdef", reason: expect.stringContaining("over 3 MB") },
      {
        sha8: "deadbeef",
        reason: "image/x-emf can't be stored as a File"
      }
    ]);
  });

  it("skips pictures the HTML does not use and uploads with no Id as a failure", async () => {
    const upload = jest.fn().mockResolvedValue(undefined);
    const result = await storeImages(
      `<img src="${LOGO.src}">`,
      [LOGO, PHOTO],
      upload
    );
    expect(upload).toHaveBeenCalledTimes(1);
    expect(result.failed[0].reason).toBe("no File was returned");
    expect(result.html).toContain(LOGO.src);
  });

  it("estimates the HTML length with pictures stored as Files", () => {
    const fileUrl = "/sfc/servlet.shepherd/version/download/068000000000001AAA";
    expect(projectedLength(HTML, [LOGO, PHOTO])).toBe(
      HTML.length -
        2 * (LOGO.src.length - fileUrl.length) -
        (PHOTO.src.length - fileUrl.length)
    );
    const emf = picture("deadbeef", "image/x-emf", 400);
    expect(projectedLength(`<img src="${emf.src}">`, [emf])).toBe(
      `<img src="${emf.src}">`.length
    );
    expect(canStoreImage(LOGO)).toBe(true);
    expect(canStoreImage({ ...LOGO, sizeBytes: 0 })).toBe(false);
    expect(canStoreImage(null)).toBe(false);
  });
});

describe("c-od-studio-word-import-review", () => {
  beforeEach(() => {
    describeFields.mockImplementation(({ objectApiName }) =>
      Promise.resolve(DESCRIBE[objectApiName] || [])
    );
    importDocx.mockResolvedValue(IMPORTED);
    toBase64.mockReturnValue("UEsDBA==");
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  const confirm = (el) =>
    $(el, "lightning-button.od-import-confirm").dispatchEvent(
      new CustomEvent("click")
    );
  const closedWith = () => mockClose.mock.calls[0][0];

  it("rejects files that are not .docx", async () => {
    const el = mount(fakeFile("old.doc", 100));
    await flush();
    expect(importDocx).not.toHaveBeenCalled();
    expect($(el, ".od-import-error").textContent).toContain(".docx");
    expect($(el, "lightning-button.od-import-confirm").disabled).toBe(true);
  });

  it("rejects files over 10 MB", async () => {
    const el = mount(fakeFile("big.docx", MAX_DOCX_BYTES + 1));
    await flush();
    expect(importDocx).not.toHaveBeenCalled();
    expect($(el, ".od-import-error").textContent).toContain("up to 10.0 MB");
  });

  it("shows warnings and maps detected fields, then closes with the import detail", async () => {
    const el = mount(fakeFile("Welcome.docx", 2048));
    await flush();

    expect(importDocx).toHaveBeenCalledTimes(1);
    expect(importDocx.mock.calls[0][0]).toBeInstanceOf(Uint8Array);
    expect(describeFields).toHaveBeenCalledWith({ objectApiName: "Contact" });
    expect($(el, "lightning-modal-header").label).toBe("Import Welcome.docx");
    expect($(el, ".od-import-summary").textContent).toContain(
      "3 merge fields found"
    );
    const headings = Array.from($$(el, "h2")).map((h) => h.textContent.trim());
    expect(headings).toEqual(["Conversion notes", "Merge fields"]);
    expect($(el, ".slds-text-title_caps")).toBeNull();
    const warnings = $$(el, ".od-import-warnings li");
    expect(warnings).toHaveLength(2);
    expect(warnings[0].textContent).toContain("Text box flattened (2 times)");

    const maps = $$(el, "lightning-combobox.od-map");
    expect(maps).toHaveLength(3);
    expect(maps[0].value).toBe("FirstName");
    expect(maps[1].value).toBe("__keep__");
    expect(maps[2].value).toBe("Email");
    // child relationships are not offered
    expect(maps[0].options.map((o) => o.value)).not.toContain("Cases");
    expect($(el, ".od-unmatched").textContent).toContain(
      "1 field doesn't match a Contact field"
    );
    expect($(el, ".od-apply-page").label).toBe(
      "Use the document's page settings (Letter, Portrait, 25 mm margins)"
    );

    // map the unmatched field by hand
    maps[1].dispatchEvent(
      new CustomEvent("change", { detail: { value: "LastName" } })
    );
    await flush();
    confirm(el);

    expect(mockClose).toHaveBeenCalledTimes(1);
    const detail = closedWith();
    expect(detail.html).toBe(
      "<p>Dear {{FirstName}} {{LastName}}, {{ Email }}</p><p>{{LastName}}</p>"
    );
    expect(detail.css).toBe("p { margin: 0 }");
    expect(detail.fileName).toBe("Welcome.docx");
    expect(detail.sizeBytes).toBe(2048);
    expect(detail.base64Docx).toBe("UEsDBA==");
    expect(detail.pageSettings).toEqual({
      pageSize: "Letter",
      orientation: "Portrait",
      marginMm: 25
    });
    expect(detail.images).toEqual([]);
    expect(detail.tagCount).toBe(3);
    expect(typeof detail.importMs).toBe("number");
  });

  it("offers a lookup path the importer matched through a relationship", async () => {
    importDocx.mockResolvedValue({
      html: "<p>{{Account_Name}}</p>",
      css: "",
      tags: [{ path: "Account_Name", original: "MERGEFIELD Account_Name" }]
    });
    const el = mount(fakeFile("a.docx", 10));
    await flush();
    const map = $(el, "lightning-combobox.od-map");
    expect(map.value).toBe("Account.Name");
    expect(map.options[1]).toEqual({
      label: "Account.Name (lookup)",
      value: "Account.Name"
    });
    confirm(el);
    expect(closedWith().html).toBe("<p>{{Account.Name}}</p>");
  });

  it("does not match a lookup field the parent object does not have", async () => {
    importDocx.mockResolvedValue({
      html: "<p>«Owner_Rep_Nickname» {{Owner_Email}}</p>",
      css: "",
      tags: [
        { path: "Owner_Rep_Nickname", original: "«Owner_Rep_Nickname»" },
        { path: "Owner_Email", original: "{{Owner_Email}}" }
      ]
    });
    const el = mount(fakeFile("a.docx", 10));
    await flush();
    await flush();
    expect(describeFields).toHaveBeenCalledWith({
      objectApiName: "Contact.Owner"
    });
    expect(describeFields).toHaveBeenCalledTimes(2);
    const maps = $$(el, "lightning-combobox.od-map");
    expect(maps[0].value).toBe("__keep__");
    expect(maps[1].value).toBe("Owner.Email");
    const rows = $$(el, "li.od-mapping");
    expect(rows[0].textContent).toContain("No match");
    expect(rows[1].textContent).not.toContain("No match");
    expect($(el, ".od-unmatched").textContent).toContain(
      "1 field doesn't match a Contact field"
    );
  });

  it("leaves a lookup field unmatched when the parent's fields can't be listed", async () => {
    describeFields.mockImplementation(({ objectApiName }) => {
      if (objectApiName === "Contact") {
        return Promise.resolve(FIELDS);
      }
      return Promise.reject(new Error("no access"));
    });
    importDocx.mockResolvedValue({
      html: "<p>{{Account_Name}}</p>",
      css: "",
      tags: [{ path: "Account_Name", original: "{{Account_Name}}" }]
    });
    const el = mount(fakeFile("a.docx", 10));
    await flush();
    await flush();
    expect($(el, "lightning-combobox.od-map").value).toBe("__keep__");
    expect($(el, ".od-unmatched").textContent).toContain("1 field doesn't");
  });

  it("can skip the document's page settings", async () => {
    const el = mount(fakeFile("Welcome.docx", 2048));
    await flush();
    const box = $(el, ".od-apply-page");
    box.checked = false;
    box.dispatchEvent(new CustomEvent("change"));
    confirm(el);
    expect(closedWith().pageSettings).toBeNull();
  });

  it("does not send the original file over 3 MB", async () => {
    const big = new Uint8Array(3 * 1024 * 1024 + 1);
    const el = mount(fakeFile("Big.docx", big.length, big));
    await flush();
    expect($(el, ".od-import-body").textContent).toContain(
      "over 3 MB, so it is not stored"
    );
    confirm(el);
    expect(toBase64).not.toHaveBeenCalled();
    expect(closedWith().base64Docx).toBeNull();
  });

  it("passes the pictures on and says they are stored as Files", async () => {
    const logo = picture("0123abcd", "image/png", 400);
    const unused = picture("ffffffff", "image/png", 40);
    importDocx.mockResolvedValue({
      html: `<p><img src="${logo.src}"></p><p><img src="${logo.src}"></p>`,
      css: "",
      images: [logo, unused]
    });
    const el = mount(fakeFile("logo.docx", 10));
    await flush();
    const content = $(el, ".od-import-body").textContent;
    expect(content).toContain("2 pictures are stored as Files");
    expect($(el, ".od-import-too-long")).toBeNull();
    confirm(el);
    expect(closedWith().images).toEqual([logo]);
  });

  it("warns before Confirm when the HTML would still be too long", async () => {
    const logo = picture("0123abcd", "image/png", 400);
    importDocx.mockResolvedValue({
      html: `<p><img src="${logo.src}"></p><p>${"x".repeat(MAX_TEMPLATE_HTML)}</p>`,
      css: "",
      images: [logo]
    });
    const el = mount(fakeFile("long.docx", 10));
    await flush();
    const warning = $(el, ".od-import-too-long");
    expect(warning).not.toBeNull();
    expect(warning.textContent).toContain("over the 131,072-character limit");
    expect(warning.textContent).toContain("even with pictures stored as Files");
  });

  it("does not warn when storing pictures as Files brings the HTML under the limit", async () => {
    const logo = picture("0123abcd", "image/png", MAX_TEMPLATE_HTML);
    importDocx.mockResolvedValue({
      html: `<p><img src="${logo.src}"></p>`,
      css: "",
      images: [logo]
    });
    const el = mount(fakeFile("logo.docx", 10));
    await flush();
    expect($(el, ".od-import-too-long")).toBeNull();
    expect($(el, "lightning-button.od-import-confirm").disabled).toBe(false);
  });

  it("shows a readable error when the importer fails, and closes with nothing on Cancel", async () => {
    importDocx.mockRejectedValue(new Error("not a Word document"));
    const el = mount(fakeFile("broken.docx", 10));
    await flush();
    expect($(el, ".od-import-error").textContent).toBe(
      "The Word document could not be imported: not a Word document"
    );
    expect($(el, "lightning-button.od-import-confirm").disabled).toBe(true);
    $(el, "lightning-button.od-import-cancel").dispatchEvent(
      new CustomEvent("click")
    );
    expect(mockClose).toHaveBeenCalledWith(undefined);
  });

  it("handles documents without merge fields or page settings", async () => {
    importDocx.mockResolvedValue({ html: "<p>Plain</p>", css: "" });
    const el = mount(fakeFile("plain.docx", 10));
    await flush();
    expect($(el, "lightning-combobox.od-map")).toBeNull();
    expect($(el, ".od-apply-page")).toBeNull();
    confirm(el);
    expect(closedWith()).toEqual(
      expect.objectContaining({ html: "<p>Plain</p>", pageSettings: null })
    );
  });
});
