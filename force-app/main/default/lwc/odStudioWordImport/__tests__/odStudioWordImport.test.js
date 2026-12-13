import { createElement } from "lwc";
import OdStudioWordImport, {
  MAX_DOCX_BYTES,
  bodyOf,
  matchField,
  renameTag
} from "c/odStudioWordImport";
import describeFields from "@salesforce/apex/ODTemplateController.describeFields";
import { importDocx, toBase64 } from "c/odDocify";

jest.mock(
  "c/odDocify",
  () => ({
    loadEngine: jest.fn(),
    renderPdf: jest.fn(),
    renderDocx: jest.fn(),
    mergePdfs: jest.fn(),
    importDocx: jest.fn(),
    renderPngPages: jest.fn(),
    engineInfo: jest.fn(),
    uploadPdf: jest.fn(),
    toBase64: jest.fn()
  }),
  { virtual: true }
);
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
    apiName: "Cases",
    label: "Cases",
    type: "child",
    isChild: true,
    relationshipName: "Cases"
  }
];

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

async function settle(times = 6) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

function mount() {
  const el = createElement("c-od-studio-word-import", {
    is: OdStudioWordImport
  });
  el.rootObject = "Contact";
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
    expect(matchField("Account_Name", "Contact", withLookup)).toBe(
      "Account.Name"
    );
    expect(matchField("account.Owner.Name", "Contact", withLookup)).toBe(
      "Account.Owner.Name"
    );
    expect(matchField("Account_Region__c", "Contact", withLookup)).toBe(
      "Account.Region__c"
    );
    expect(matchField("Foo_Bar", "Contact", withLookup)).toBeNull();
    expect(matchField("", "Contact", fields)).toBeNull();
  });
});

describe("c-od-studio-word-import", () => {
  beforeEach(() => {
    describeFields.mockResolvedValue(FIELDS);
    importDocx.mockResolvedValue(IMPORTED);
    toBase64.mockReturnValue("UEsDBA==");
  });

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

  it("rejects files that are not .docx", async () => {
    const el = mount();
    await el.importFile(fakeFile("old.doc", 100));
    await settle(1);
    expect(importDocx).not.toHaveBeenCalled();
    expect($(el, ".od-import-error").textContent).toContain(".docx");
  });

  it("rejects files over 10 MB", async () => {
    const el = mount();
    await el.importFile(fakeFile("big.docx", MAX_DOCX_BYTES + 1));
    await settle(1);
    expect(importDocx).not.toHaveBeenCalled();
    expect($(el, ".od-import-error").textContent).toContain("up to 10.0 MB");
  });

  it("shows warnings and maps detected fields, then fires import", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("import", handler);
    await el.importFile(fakeFile("Welcome.docx", 2048));
    await settle();

    expect(importDocx).toHaveBeenCalledTimes(1);
    expect(importDocx.mock.calls[0][0]).toBeInstanceOf(Uint8Array);
    expect(describeFields).toHaveBeenCalledWith({ objectApiName: "Contact" });
    expect($(el, ".od-import-summary").textContent).toContain(
      "3 merge fields found"
    );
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
    await settle(1);
    $(el, "lightning-button.od-import-confirm").dispatchEvent(
      new CustomEvent("click")
    );
    await settle(1);

    expect(handler).toHaveBeenCalledTimes(1);
    const detail = handler.mock.calls[0][0].detail;
    expect(detail.html).toBe(
      "<p>Dear {{FirstName}} {{LastName}}, {{ Email }}</p><p>{{LastName}}</p>"
    );
    expect(detail.css).toBe("p { margin: 0 }");
    expect(detail.fileName).toBe("Welcome.docx");
    expect(detail.base64Docx).toBe("UEsDBA==");
    expect(detail.pageSettings).toEqual({
      pageSize: "Letter",
      orientation: "Portrait",
      marginMm: 25
    });
    expect(detail.tagCount).toBe(3);
    expect(typeof detail.importMs).toBe("number");
    expect($(el, ".od-import-dialog")).toBeNull();
  });

  it("offers a lookup path the importer matched through a relationship", async () => {
    importDocx.mockResolvedValue({
      html: "<p>{{Account_Name}}</p>",
      css: "",
      tags: [{ path: "Account_Name", original: "MERGEFIELD Account_Name" }]
    });
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("import", handler);
    await el.importFile(fakeFile("a.docx", 10));
    await settle();
    const map = $(el, "lightning-combobox.od-map");
    expect(map.value).toBe("Account.Name");
    expect(map.options[1]).toEqual({
      label: "Account.Name (lookup)",
      value: "Account.Name"
    });
    $(el, "lightning-button.od-import-confirm").dispatchEvent(
      new CustomEvent("click")
    );
    expect(handler.mock.calls[0][0].detail.html).toBe(
      "<p>{{Account.Name}}</p>"
    );
  });

  it("can skip the document's page settings", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("import", handler);
    await el.importFile(fakeFile("Welcome.docx", 2048));
    await settle();
    const box = $(el, ".od-apply-page");
    box.checked = false;
    box.dispatchEvent(new CustomEvent("change"));
    $(el, "lightning-button.od-import-confirm").dispatchEvent(
      new CustomEvent("click")
    );
    expect(handler.mock.calls[0][0].detail.pageSettings).toBeNull();
  });

  it("does not send the original file over 3 MB", async () => {
    const big = new Uint8Array(3 * 1024 * 1024 + 1);
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("import", handler);
    await el.importFile(fakeFile("Big.docx", big.length, big));
    await settle();
    expect($(el, ".slds-modal__content").textContent).toContain(
      "over 3 MB, so it is not stored"
    );
    $(el, "lightning-button.od-import-confirm").dispatchEvent(
      new CustomEvent("click")
    );
    expect(toBase64).not.toHaveBeenCalled();
    expect(handler.mock.calls[0][0].detail.base64Docx).toBeNull();
  });

  it("shows a readable error when the importer fails", async () => {
    importDocx.mockRejectedValue(new Error("not a Word document"));
    const el = mount();
    await el.importFile(fakeFile("broken.docx", 10));
    await settle();
    expect($(el, ".od-import-error").textContent).toBe(
      "The Word document could not be imported: not a Word document"
    );
    expect($(el, "lightning-button.od-import-confirm").disabled).toBe(true);
    $(el, "lightning-button.od-import-cancel").dispatchEvent(
      new CustomEvent("click")
    );
    await settle(1);
    expect($(el, ".od-import-dialog")).toBeNull();
  });

  it("handles documents without merge fields or page settings", async () => {
    importDocx.mockResolvedValue({ html: "<p>Plain</p>", css: "" });
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("import", handler);
    await el.importFile(fakeFile("plain.docx", 10));
    await settle();
    expect($(el, "lightning-combobox.od-map")).toBeNull();
    expect($(el, ".od-apply-page")).toBeNull();
    $(el, "lightning-button.od-import-confirm").dispatchEvent(
      new CustomEvent("click")
    );
    expect(handler.mock.calls[0][0].detail).toEqual(
      expect.objectContaining({ html: "<p>Plain</p>", pageSettings: null })
    );
  });
});
