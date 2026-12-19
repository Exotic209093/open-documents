import { createElement } from "lwc";
import OdStudioWordTemplate, {
  base64ToBytes,
  checkSummary,
  checklist,
  countFindings,
  tagSheetFileName
} from "c/odStudioWordTemplate";
import checkWord from "@salesforce/apex/ODTemplateController.checkWord";
import tagSheet from "@salesforce/apex/ODTemplateController.tagSheet";

jest.mock(
  "@salesforce/apex/ODTemplateController.checkWord",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.tagSheet",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const VERSION = "a01000000000001AAA";
const DOC = "069000000000001AAA";
const OK = {
  hasFile: true,
  contentDocumentId: DOC,
  fileName: "Letter.docx",
  fileSize: 24576,
  findings: [],
  fields: [
    { tag: "{{Name}}", context: null },
    { tag: "{{#each Contacts}}", context: null },
    { tag: "{{LastName}}", context: "Contacts" }
  ]
};
const BROKEN = {
  ...OK,
  fields: [],
  findings: [
    {
      severity: "warning",
      code: "UNKNOWN_FIELD",
      tag: "{{Nope__c}}",
      near: "Hello ",
      part: "Body",
      message: "Account has no field Nope__c."
    },
    {
      severity: "info",
      code: "MERGEFIELD_CONVERTED",
      tag: "{{Phone}}",
      near: "Call ",
      part: "Footer",
      message: "A Word merge field, filled as this tag."
    },
    {
      severity: "error",
      code: "BLOCK_NOT_CLOSED",
      tag: "{{#if Phone}}",
      near: "Dear Sir ",
      part: "Body",
      message: "Not closed. Add {{/if}}."
    }
  ]
};

function mount(props = {}) {
  const el = createElement("c-od-studio-word-template", {
    is: OdStudioWordTemplate
  });
  Object.assign(el, { versionId: VERSION, hasDraft: true, ...props });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));
const rowStates = (el) =>
  $$(el, ".od-word-row").map((r) => [
    r.dataset.state,
    r.querySelector(".od-word-tag").textContent
  ]);

describe("c-od-studio-word-template", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows the file, an all-clear summary and the fields the tags read", async () => {
    checkWord.mockResolvedValue(OK);
    const checked = jest.fn();
    const el = mount();
    el.addEventListener("checked", checked);
    await flush();
    expect(checkWord).toHaveBeenCalledWith({ versionId: VERSION });
    expect($(el, ".od-word-file-name").textContent.trim()).toBe("Letter.docx");
    expect($(el, ".od-word-file-size").textContent).toBe("24 KB");
    expect($(el, ".od-word-summary").textContent).toBe(
      "No problems found. The tags read 3 fields and lists."
    );
    expect(rowStates(el)).toEqual([
      ["ok", "{{Name}}"],
      ["ok", "{{#each Contacts}}"],
      ["ok", "{{LastName}}"]
    ]);
    expect($$(el, ".od-word-part").map((p) => p.textContent)).toEqual([
      "",
      "",
      "In Contacts"
    ]);
    expect($(el, ".od-word-download").getAttribute("href")).toBe(
      `/sfc/servlet.shepherd/document/download/${DOC}`
    );
    expect($(el, ".od-word-publish").disabled).toBe(false);
    expect(checked).toHaveBeenLastCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          hasFile: true,
          errors: 0,
          warnings: 0
        })
      })
    );
    await expect(el).toBeAccessible();
  });

  it("lists errors first, then warnings and notes, each with its icon, tag and the text near it", async () => {
    checkWord.mockResolvedValue(BROKEN);
    const el = mount();
    await flush();
    expect(rowStates(el)).toEqual([
      ["error", "{{#if Phone}}"],
      ["warning", "{{Nope__c}}"],
      ["info", "{{Phone}}"]
    ]);
    const first = $(el, ".od-word-row");
    expect(first.querySelector("lightning-icon").iconName).toBe(
      "utility:error"
    );
    expect(first.querySelector("lightning-icon").alternativeText).toBe("Error");
    expect(first.querySelector(".od-word-message").textContent).toBe(
      "Not closed. Add {{/if}}."
    );
    expect(first.querySelector(".od-word-near").textContent).toBe("…Dear Sir ");
    expect(first.querySelector(".od-word-part").textContent).toBe("Body");
    expect($(el, ".od-word-summary").textContent).toBe(
      "1 error and 1 warning. Fix the errors in Word, then replace the file to publish."
    );
    await expect(el).toBeAccessible();
  });

  it("disables Publish while a finding is an error, saying why", async () => {
    checkWord.mockResolvedValue(BROKEN);
    const el = mount();
    const publish = jest.fn();
    el.addEventListener("publish", publish);
    await flush();
    const button = $(el, ".od-word-publish");
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Fix the errors in the Word file first.");
    button.click();
    expect(publish).not.toHaveBeenCalled();
  });

  it("fires publish when the file has warnings only", async () => {
    checkWord.mockResolvedValue({
      ...BROKEN,
      findings: BROKEN.findings.filter((f) => f.severity !== "error")
    });
    const el = mount();
    const publish = jest.fn();
    el.addEventListener("publish", publish);
    await flush();
    expect($(el, ".od-word-summary").textContent).toBe(
      "1 warning. You can publish; check the warnings first."
    );
    $(el, ".od-word-publish").click();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ readOnly: true }, "This template is locked."],
    [{ publishing: true }, "Publishing…"],
    [{ replacing: true }, "Checking the Word file…"],
    [{ hasDraft: false }, "There are no changes to publish."]
  ])("disables Publish when %j", async (props, reason) => {
    checkWord.mockResolvedValue(OK);
    const el = mount(props);
    await flush();
    expect($(el, ".od-word-publish").disabled).toBe(true);
    expect($(el, ".od-word-publish").title).toBe(reason);
  });

  it("asks for a file when the version has none", async () => {
    checkWord.mockResolvedValue({ hasFile: false, findings: [], fields: [] });
    const el = mount();
    await flush();
    expect($(el, ".od-word-file-name").textContent).toBe("No Word file yet");
    expect($(el, ".od-word-publish").title).toBe("Upload the Word file first.");
    expect($(el, ".od-word-download").disabled).toBe(true);
    expect($$(el, ".od-word-row")).toHaveLength(0);
    await expect(el).toBeAccessible();
  });

  it("replaces the file: checks it, then fires replace with its base64", async () => {
    checkWord.mockResolvedValue(OK);
    const el = mount();
    const replace = jest.fn();
    el.addEventListener("replace", replace);
    await flush();
    const input = $(el, ".od-word-input");
    const clicked = jest.fn();
    input.addEventListener("click", clicked);
    $(el, ".od-word-replace").click();
    expect(clicked).toHaveBeenCalled();

    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ name: "Old.doc", size: 10 }]
    });
    input.dispatchEvent(new CustomEvent("change"));
    await flush();
    expect($(el, ".od-word-file-error").textContent).toContain("(.docx)");
    expect(replace).not.toHaveBeenCalled();

    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File(["hi"], "New letter.docx")]
    });
    input.dispatchEvent(new CustomEvent("change"));
    await flush();
    await flush();
    expect($(el, ".od-word-file-error")).toBeNull();
    expect(replace).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: { fileName: "New letter.docx", base64Docx: "aGk=" }
      })
    );
  });

  it("checks again on refresh and when the version changes", async () => {
    checkWord.mockResolvedValueOnce(BROKEN).mockResolvedValueOnce(OK);
    const el = mount();
    await flush();
    expect($(el, ".od-word-publish").disabled).toBe(true);
    await el.refresh();
    await flush();
    expect(checkWord).toHaveBeenCalledTimes(2);
    expect($(el, ".od-word-publish").disabled).toBe(false);
    checkWord.mockResolvedValue(OK);
    el.versionId = "a01000000000002AAA";
    await flush();
    expect(checkWord).toHaveBeenLastCalledWith({
      versionId: "a01000000000002AAA"
    });
  });

  it("shows a load error with Check again", async () => {
    checkWord.mockRejectedValueOnce({ body: { message: "No access" } });
    const el = mount();
    await flush();
    expect($(el, ".od-word-error").textContent).toBe(
      "The Word file could not be checked: No access"
    );
    expect($(el, ".od-word-publish").disabled).toBe(true);
    await expect(el).toBeAccessible();
    checkWord.mockResolvedValue(OK);
    $(el, ".od-word-retry").click();
    await flush();
    expect($(el, ".od-word-error")).toBeNull();
    expect(rowStates(el)).toHaveLength(3);
  });

  it("summarises and orders checks as plain functions", () => {
    expect(countFindings(BROKEN.findings)).toEqual({
      error: 1,
      warning: 1,
      info: 1
    });
    expect(checkSummary(undefined)).toBe("");
    expect(checkSummary({ hasFile: true, findings: [], fields: [] })).toBe(
      "No problems found."
    );
    expect(checklist({ hasFile: false })).toEqual([]);
  });

  it("offers the fields to copy, with the picker in copy mode", async () => {
    checkWord.mockResolvedValue(OK);
    const el = mount({ rootObject: "Account" });
    await flush();
    const picker = $(el, "c-od-studio-field-picker");
    expect(picker.mode).toBe("copy");
    expect(picker.rootObject).toBe("Account");
    expect($(el, "#od-word-fields-title, .od-word-fields h3").textContent).toBe(
      "Copy tags"
    );
  });

  describe("tag sheet (#222)", () => {
    let created;
    let clicked;
    let realCreate;
    let realRevoke;

    beforeEach(() => {
      realCreate = URL.createObjectURL;
      realRevoke = URL.revokeObjectURL;
      created = [];
      clicked = [];
      URL.createObjectURL = jest.fn((blob) => {
        created.push(blob);
        return "blob:sheet";
      });
      URL.revokeObjectURL = jest.fn();
      jest
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(function click() {
          clicked.push({ href: this.href, download: this.download });
        });
    });

    afterEach(() => {
      URL.createObjectURL = realCreate;
      URL.revokeObjectURL = realRevoke;
      jest.restoreAllMocks();
    });

    it("downloads the tag sheet for the object as a Word file", async () => {
      checkWord.mockResolvedValue(OK);
      let finish;
      tagSheet.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      const el = mount({ rootObject: "Opportunity" });
      await flush();
      const button = $(el, ".od-word-tag-sheet");
      expect(button.label).toBe("Download tag sheet");
      button.click();
      await flush();
      expect(tagSheet).toHaveBeenCalledWith({ rootObject: "Opportunity" });
      expect(button.label).toBe("Making the tag sheet…");
      expect(button.disabled).toBe(true);
      finish(btoa("PK sheet"));
      await flush();
      expect(created).toHaveLength(1);
      // Lightning Web Security refuses the Word MIME type for a Blob.
      expect(created[0].type).toBe("application/octet-stream");
      expect(clicked).toEqual([
        { href: "blob:sheet", download: "Opportunity tags.docx" }
      ]);
      expect(button.label).toBe("Download tag sheet");
      expect(button.disabled).toBe(false);
      expect($(el, ".od-word-sheet-error")).toBeNull();
    });

    it("says why when the tag sheet can't be made, and saves nothing", async () => {
      checkWord.mockResolvedValue(OK);
      tagSheet.mockRejectedValue({ body: { message: "Choose an object." } });
      const el = mount({ rootObject: "Opportunity" });
      await flush();
      $(el, ".od-word-tag-sheet").click();
      await flush();
      expect($(el, ".od-word-sheet-error").textContent).toBe(
        "The tag sheet could not be made: Choose an object."
      );
      expect(created).toHaveLength(0);
    });

    it("is off without an object", async () => {
      checkWord.mockResolvedValue(OK);
      const el = mount();
      await flush();
      expect($(el, ".od-word-tag-sheet").disabled).toBe(true);
    });

    it("names the file and decodes base64 as plain functions", () => {
      expect(tagSheetFileName("Account")).toBe("Account tags.docx");
      expect(Array.from(base64ToBytes(btoa("PK")))).toEqual([80, 75]);
    });
  });
});
