import { createElement } from "lwc";
import OdBulkGenerate, {
  parseIds,
  POLL_MS,
  MAX_RECORDS,
  MAX_CONSOLIDATED_RECORDS,
  MAX_POLL_ERRORS,
  LOG_LIST_VIEW
} from "c/odBulkGenerate";
import { CurrentPageReference } from "lightning/navigation";
import getTemplatesForObject from "@salesforce/apex/ODGenerateController.getTemplatesForObject";
import startBatch from "@salesforce/apex/ODGenerateController.startBatch";
import getBatchProgress from "@salesforce/apex/ODGenerateController.getBatchProgress";

const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
  const {
    createTestWireAdapter
  } = require("@salesforce/wire-service-jest-util");
  const Navigate = Symbol("Navigate");
  const GenerateUrl = Symbol("GenerateUrl");
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate](pageReference, replace) {
        mockNavigate(pageReference, replace);
      }
      [GenerateUrl]() {
        return Promise.resolve("/generated");
      }
    };
  NavigationMixin.Navigate = Navigate;
  NavigationMixin.GenerateUrl = GenerateUrl;
  return {
    NavigationMixin,
    CurrentPageReference: createTestWireAdapter(jest.fn())
  };
});
jest.mock(
  "@salesforce/apex/ODGenerateController.getTemplatesForObject",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.startBatch",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.getBatchProgress",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const OPP_1 = "006000000000001AAA";
const OPP_2 = "006000000000002AAA";
const OPP_3 = "006000000000003AAA";
const JOB_ID = "707000000000001AAA";
const TEMPLATES = [
  {
    id: "a00000000000001AAA",
    name: "Quote",
    description: "One-page quote",
    outputFormat: "PDF"
  },
  {
    id: "a00000000000002AAA",
    name: "Renewal letter",
    description: null,
    outputFormat: "DOCX"
  }
];

function progress(overrides) {
  return {
    jobStatus: "Processing",
    jobError: null,
    total: 3,
    succeeded: 0,
    failed: 0,
    queued: 3,
    finished: false,
    failures: [],
    outputs: [],
    ...overrides
  };
}

async function drain(times = 10) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

function q(el, selector) {
  return el.shadowRoot.querySelector(selector);
}

async function mount(state, templates = TEMPLATES) {
  const el = createElement("c-od-bulk-generate", { is: OdBulkGenerate });
  document.body.appendChild(el);
  CurrentPageReference.emit({
    type: "standard__component",
    attributes: { componentName: "c__odBulkGenerate" },
    state
  });
  await drain();
  if (templates) {
    getTemplatesForObject.emit(templates);
    await drain();
  }
  return el;
}

const STATE = {
  c__objectApiName: "Opportunity",
  c__recordIds: `${OPP_1},${OPP_2},${OPP_3}`,
  c__filterName: "00B000000000001AAA"
};

describe("parseIds", () => {
  it("splits, trims, validates and removes repeats", () => {
    expect(
      parseIds(` ${OPP_1}, ${OPP_2},,${OPP_1} bad 006000000000003`)
    ).toEqual([OPP_1, OPP_2, "006000000000003"]);
    expect(parseIds([OPP_1, OPP_1, "x", null])).toEqual([OPP_1]);
    expect(parseIds(undefined)).toEqual([]);
  });
});

describe("c-od-bulk-generate", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("lists the object's templates for the selected records", async () => {
    const el = await mount(STATE, null);
    expect(getTemplatesForObject.getLastConfig()).toEqual({
      objectApiName: "Opportunity"
    });
    expect(q(el, "lightning-spinner")).not.toBeNull();
    getTemplatesForObject.emit(TEMPLATES);
    await drain();

    expect(q(el, ".od-summary").textContent).toBe(
      "3 Opportunity records selected."
    );
    expect(q(el, "lightning-spinner")).toBeNull();
    const picker = q(el, ".od-template-picker");
    expect(picker.options).toEqual([
      { label: "Quote", value: TEMPLATES[0].id },
      { label: "Renewal letter (Word)", value: TEMPLATES[1].id }
    ]);
    const generate = q(el, ".od-generate");
    expect(generate.disabled).toBe(true);
    expect(generate.label).toBe("Generate 3 documents");

    picker.dispatchEvent(
      new CustomEvent("change", { detail: { value: TEMPLATES[0].id } })
    );
    await drain();
    expect(q(el, ".od-description").textContent).toBe("One-page quote");
    expect(q(el, ".od-generate").disabled).toBe(false);
  });

  it("selects the only template", async () => {
    const el = await mount(STATE, [TEMPLATES[0]]);
    expect(q(el, ".od-template-picker").value).toBe(TEMPLATES[0].id);
    expect(q(el, ".od-generate").disabled).toBe(false);
  });

  it("takes objectApiName and recordIds as properties", async () => {
    const el = createElement("c-od-bulk-generate", { is: OdBulkGenerate });
    el.objectApiName = "Account";
    el.recordIds = ["001000000000001AAA"];
    document.body.appendChild(el);
    await drain();
    getTemplatesForObject.emit([TEMPLATES[0]]);
    await drain();
    expect(getTemplatesForObject.getLastConfig()).toEqual({
      objectApiName: "Account"
    });
    expect(q(el, ".od-summary").textContent).toBe("1 Account record selected.");
    expect(q(el, ".od-generate").label).toBe("Generate 1 document");
  });

  it("says when no records were selected", async () => {
    const el = await mount({ c__objectApiName: "Opportunity" }, null);
    expect(q(el, ".od-no-records")).not.toBeNull();
    expect(q(el, ".od-template-picker")).toBeNull();
  });

  it("refuses more than the cap", async () => {
    const ids = Array.from(
      { length: MAX_RECORDS + 1 },
      (_, i) => `006${String(i).padStart(12, "0")}`
    );
    const el = await mount(
      { c__objectApiName: "Opportunity", c__recordIds: ids.join(",") },
      null
    );
    expect(q(el, ".od-too-many").textContent).toContain(
      "Select at most 2,000 at a time"
    );
    expect(q(el, ".od-generate")).toBeNull();
  });

  it("says when there are no templates, or they fail to load", async () => {
    const el = await mount(STATE, []);
    expect(q(el, ".od-no-templates").textContent).toContain(
      "no active templates for Opportunity"
    );
    getTemplatesForObject.error({ message: "No access" });
    await drain();
    expect(q(el, ".od-template-error").textContent).toContain("No access");
    expect(q(el, ".od-no-templates")).toBeNull();
  });

  it("starts the batch and follows it to the end with links to failures", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress
      .mockResolvedValueOnce(progress({ succeeded: 1, queued: 2 }))
      .mockResolvedValueOnce(
        progress({
          jobStatus: "Completed",
          succeeded: 2,
          failed: 1,
          queued: 0,
          finished: true,
          failures: [
            {
              generationId: "a02000000000001AAA",
              generationName: "GEN-0001",
              recordId: OPP_3,
              recordName: "Big deal",
              error: "Field X is not accessible"
            }
          ],
          outputs: [
            {
              generationId: "a02000000000002AAA",
              generationName: "GEN-0002",
              recordId: OPP_1,
              recordName: "Small deal",
              contentDocumentId: "069000000000001AAA"
            },
            {
              generationId: "a02000000000003AAA",
              generationName: "GEN-0003",
              recordId: OPP_2,
              recordName: null,
              contentDocumentId: "069000000000002AAA"
            }
          ]
        })
      );
    const el = await mount(STATE, [TEMPLATES[0]]);
    q(el, ".od-generate").click();
    await drain();

    expect(startBatch).toHaveBeenCalledWith({
      templateId: TEMPLATES[0].id,
      recordIds: [OPP_1, OPP_2, OPP_3],
      zip: false,
      combinedPdf: false,
      skipUnchanged: false
    });
    expect(getBatchProgress).toHaveBeenCalledWith({
      jobId: JOB_ID,
      templateId: TEMPLATES[0].id,
      recordIds: [OPP_1, OPP_2, OPP_3],
      zip: false,
      combinedPdf: false,
      skipUnchanged: false
    });
    expect(q(el, ".od-template-picker")).toBeNull();
    expect(q(el, ".od-count-succeeded dd").textContent).toBe("1");
    expect(q(el, ".od-count-failed dd").textContent).toBe("0");
    expect(q(el, ".od-count-queued dd").textContent).toBe("2");
    expect(q(el, ".od-count-skipped")).toBeNull();
    expect(q(el, "lightning-progress-bar").value).toBe(33);
    expect(q(el, ".od-status").textContent).toBe(
      "Generating 3 documents. You can leave this page; each file is saved to its record."
    );
    expect(q(el, ".od-progress").textContent).not.toContain("Processing");
    expect(q(el, ".od-another")).toBeNull();
    expect(q(el, ".od-view-log")).toBeNull();
    expect(q(el, ".od-outputs")).toBeNull();
    expect(q(el, ".od-consolidated")).toBeNull();
    expect(q(el, ".od-back")).not.toBeNull();

    jest.advanceTimersByTime(POLL_MS);
    await drain();
    expect(getBatchProgress).toHaveBeenCalledTimes(2);
    expect(q(el, ".od-count-succeeded dd").textContent).toBe("2");
    expect(q(el, ".od-count-failed dd").textContent).toBe("1");
    expect(q(el, ".od-count-queued dd").textContent).toBe("0");
    expect(q(el, "lightning-progress-bar").value).toBe(100);
    expect(q(el, ".od-status").textContent).toBe(
      "Finished: 2 succeeded, 1 failed."
    );
    const record = q(el, ".od-failure-record");
    expect(record.textContent).toBe("Big deal");
    expect(record.getAttribute("href")).toBe(`/lightning/r/${OPP_3}/view`);
    expect(q(el, ".od-failure-generation").getAttribute("href")).toBe(
      "/lightning/r/a02000000000001AAA/view"
    );
    expect(q(el, ".od-failures").textContent).toContain(
      "Field X is not accessible"
    );

    // Each generated file is one click away.
    expect(q(el, ".od-outputs").hasAttribute("open")).toBe(true);
    expect(q(el, ".od-outputs-summary").textContent.trim()).toBe(
      "Generated files (2)"
    );
    const records = el.shadowRoot.querySelectorAll(".od-output-record");
    const files = el.shadowRoot.querySelectorAll(".od-output-file");
    expect([...records].map((a) => a.textContent)).toEqual([
      "Small deal",
      OPP_2
    ]);
    expect(records[0].getAttribute("href")).toBe(`/lightning/r/${OPP_1}/view`);
    expect([...files].map((a) => a.getAttribute("href"))).toEqual([
      "/lightning/r/ContentDocument/069000000000001AAA/view",
      "/lightning/r/ContentDocument/069000000000002AAA/view"
    ]);
    expect(files[0].getAttribute("aria-label")).toBe(
      "Open file for Small deal"
    );
    expect(q(el, ".od-more-outputs")).toBeNull();

    // Finished actions: Back to list is the primary one; the header button goes.
    expect(q(el, ".od-back")).toBeNull();
    expect(q(el, ".od-done-back").variant).toBe("brand");
    q(el, ".od-done-back").click();
    expect(mockNavigate).toHaveBeenLastCalledWith(
      {
        type: "standard__objectPage",
        attributes: { objectApiName: "Opportunity", actionName: "list" },
        state: { filterName: "00B000000000001AAA" }
      },
      undefined
    );
    q(el, ".od-view-log").click();
    expect(mockNavigate).toHaveBeenLastCalledWith(
      {
        type: "standard__objectPage",
        attributes: {
          objectApiName: "Document_Generation__c",
          actionName: "list"
        },
        state: { filterName: LOG_LIST_VIEW }
      },
      undefined
    );

    // Finished: no more polling.
    jest.advanceTimersByTime(POLL_MS * 3);
    await drain();
    expect(getBatchProgress).toHaveBeenCalledTimes(2);

    q(el, ".od-another").click();
    await drain();
    expect(q(el, ".od-template-picker")).not.toBeNull();
    expect(q(el, ".od-progress")).toBeNull();
  });

  it("shows failures without a generation and says when some are left out", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(
      progress({
        jobStatus: "Failed",
        succeeded: 0,
        failed: 3,
        queued: 0,
        finished: true,
        failures: [
          {
            generationId: null,
            generationName: null,
            recordId: OPP_1,
            recordName: null,
            error: "First error: limit"
          }
        ]
      })
    );
    const el = await mount(STATE, [TEMPLATES[0]]);
    q(el, ".od-generate").click();
    await drain();
    expect(q(el, ".od-failure-record").textContent).toBe(OPP_1);
    expect(q(el, ".od-failure-generation")).toBeNull();
    expect(q(el, ".od-more-failures").textContent).toBe(
      "Showing the first 1 of 3 failures. See the Document Generations tab for the rest."
    );
    expect(q(el, ".od-status").textContent).toBe(
      "Finished: 0 succeeded, 3 failed."
    );
    expect(q(el, ".od-outputs")).toBeNull();
  });

  it("says when some generated files are left out of the list", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(
      progress({
        jobStatus: "Completed",
        succeeded: 3,
        queued: 0,
        finished: true,
        outputs: [
          {
            generationId: "a02000000000002AAA",
            generationName: "GEN-0002",
            recordId: OPP_1,
            recordName: "Small deal",
            contentDocumentId: null
          }
        ]
      })
    );
    const el = await mount(STATE, [TEMPLATES[0]]);
    q(el, ".od-generate").click();
    await drain();
    expect(q(el, ".od-output-record").textContent).toBe("Small deal");
    expect(q(el, ".od-output-file")).toBeNull();
    expect(q(el, ".od-more-outputs").textContent.trim()).toBe(
      "Showing the first 1 of 3 files. See the generation log for the rest."
    );
  });

  function tick(el, selector, checked = true) {
    const box = q(el, selector);
    box.checked = checked;
    box.dispatchEvent(new CustomEvent("change"));
  }

  it("offers one ZIP and one combined PDF, and links to them when finished", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress
      .mockResolvedValueOnce(progress({ succeeded: 3, queued: 0 }))
      .mockResolvedValueOnce(
        progress({
          jobStatus: "Completed",
          succeeded: 3,
          queued: 0,
          finished: true,
          consolidated: [
            {
              generationId: "a02000000000008AAA",
              generationName: "GEN-0008",
              format: "PDF",
              contentDocumentId: "069000000000008AAA",
              downloadUrl:
                "https://example.my.salesforce.com/sfc/servlet.shepherd/document/download/069000000000008AAA",
              recordCount: 3,
              message: null
            },
            {
              generationId: "a02000000000009AAA",
              generationName: "GEN-0009",
              format: "ZIP",
              contentDocumentId: "069000000000009AAA",
              downloadUrl:
                "https://example.my.salesforce.com/sfc/servlet.shepherd/document/download/069000000000009AAA",
              recordCount: 2,
              message: "Left out 1 of 3 records: 006000000000003AAA: Failed."
            }
          ]
        })
      );
    const el = await mount(STATE, [TEMPLATES[0]]);
    expect(q(el, ".od-zip").label).toBe("Also make one ZIP");
    expect(q(el, ".od-combined").label).toBe("Also make one combined PDF");
    expect(q(el, ".od-zip").disabled).toBe(false);
    expect(q(el, ".od-combined").disabled).toBe(false);
    expect(q(el, ".od-extras-note")).toBeNull();
    tick(el, ".od-zip");
    tick(el, ".od-combined");
    await drain();
    q(el, ".od-generate").click();
    await drain();

    expect(startBatch).toHaveBeenCalledWith({
      templateId: TEMPLATES[0].id,
      recordIds: [OPP_1, OPP_2, OPP_3],
      zip: true,
      combinedPdf: true,
      skipUnchanged: false
    });
    // Progress is asked for with the run's options, so it waits for those files.
    expect(getBatchProgress).toHaveBeenCalledWith({
      jobId: JOB_ID,
      templateId: TEMPLATES[0].id,
      recordIds: [OPP_1, OPP_2, OPP_3],
      zip: true,
      combinedPdf: true,
      skipUnchanged: false
    });
    // Every document is done, but the run is not: the files for the whole run come last.
    expect(q(el, ".od-status").textContent).toBe(
      "The documents are done. Building the ZIP and combined PDF; you can leave this page."
    );
    expect(q(el, ".od-consolidated")).toBeNull();
    expect(q(el, ".od-another")).toBeNull();

    jest.advanceTimersByTime(POLL_MS);
    await drain();
    const rows = [...el.shadowRoot.querySelectorAll(".od-consolidated li")];
    expect(
      rows.map((li) => li.querySelector(".od-consolidated-label").textContent)
    ).toEqual(["Combined PDF (3 records)", "ZIP of all files (2 records)"]);
    const links = rows.map((li) =>
      li.querySelector(".od-consolidated-download")
    );
    expect(links.map((a) => a.textContent)).toEqual([
      "Download combined PDF",
      "Download ZIP"
    ]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://example.my.salesforce.com/sfc/servlet.shepherd/document/download/069000000000008AAA",
      "https://example.my.salesforce.com/sfc/servlet.shepherd/document/download/069000000000009AAA"
    ]);
    expect(rows[0].querySelector(".od-consolidated-message")).toBeNull();
    expect(rows[1].querySelector(".od-consolidated-message").textContent).toBe(
      "Left out 1 of 3 records: 006000000000003AAA: Failed."
    );
  });

  it("says why a file for the whole run could not be built", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(
      progress({
        jobStatus: "Completed",
        succeeded: 0,
        failed: 3,
        queued: 0,
        finished: true,
        consolidated: [
          {
            generationId: "a02000000000009AAA",
            format: "ZIP",
            contentDocumentId: null,
            downloadUrl: null,
            recordCount: 0,
            message: "No file was generated in this run."
          }
        ]
      })
    );
    const el = await mount(STATE, [TEMPLATES[0]]);
    tick(el, ".od-zip");
    q(el, ".od-generate").click();
    await drain();
    expect(startBatch).toHaveBeenCalledWith(
      expect.objectContaining({ zip: true, combinedPdf: false })
    );
    expect(getBatchProgress).toHaveBeenCalledWith(
      expect.objectContaining({ zip: true, combinedPdf: false })
    );
    expect(q(el, ".od-consolidated-label").textContent).toBe(
      "ZIP of all files (0 records)"
    );
    expect(q(el, ".od-consolidated-download")).toBeNull();
    expect(q(el, ".od-consolidated-message").textContent).toBe(
      "No file was generated in this run."
    );
  });

  it("names one file for the whole run in the progress line", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(progress());
    const el = await mount(STATE, [TEMPLATES[0]]);
    tick(el, ".od-combined");
    q(el, ".od-generate").click();
    await drain();
    expect(q(el, ".od-status").textContent).toBe(
      "Generating 3 documents, then a combined PDF of them. You can leave this page; each file is saved to its record, and the combined PDF to your own files."
    );
  });

  it("disables the ZIP above its cap, says why and keeps the combined PDF", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(progress());
    const ids = Array.from(
      { length: MAX_CONSOLIDATED_RECORDS + 1 },
      (_, i) => `006${String(i).padStart(12, "0")}AAA`
    );
    const el = await mount(
      { c__objectApiName: "Opportunity", c__recordIds: ids.join(",") },
      [TEMPLATES[0]]
    );
    expect(q(el, ".od-zip").disabled).toBe(true);
    expect(q(el, ".od-combined").disabled).toBe(false);
    expect(q(el, ".od-extras-note").textContent).toBe(
      "One ZIP holds at most 500 records, and you selected 501. Select fewer records to make a ZIP."
    );
    // A ZIP tick made some other way is not sent; the combined PDF is.
    tick(el, ".od-zip");
    tick(el, ".od-combined");
    await drain();
    q(el, ".od-generate").click();
    await drain();
    expect(startBatch).toHaveBeenCalledWith(
      expect.objectContaining({ zip: false, combinedPdf: true })
    );
  });

  it("offers neither file for a Word template above the ZIP cap", async () => {
    getBatchProgress.mockResolvedValue(progress());
    const ids = Array.from(
      { length: MAX_CONSOLIDATED_RECORDS + 1 },
      (_, i) => `006${String(i).padStart(12, "0")}AAA`
    );
    const el = await mount(
      { c__objectApiName: "Opportunity", c__recordIds: ids.join(",") },
      [{ ...TEMPLATES[0], outputFormat: "DOCX", templateType: "Word" }]
    );
    expect(q(el, ".od-zip").disabled).toBe(true);
    expect(q(el, ".od-combined").disabled).toBe(true);
    expect(q(el, ".od-extras-note").textContent).toBe(
      "One ZIP holds at most 500 records, and you selected 501. Select fewer records to make a ZIP. A combined PDF needs an HTML template, and this is a Word template."
    );
  });

  it("offers only the ZIP for a Word template", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(progress());
    const word = {
      id: "a00000000000003AAA",
      name: "Offer letter",
      outputFormat: "DOCX",
      templateType: "Word"
    };
    const el = await mount(STATE, [TEMPLATES[0], word]);
    q(el, ".od-template-picker").dispatchEvent(
      new CustomEvent("change", { detail: { value: TEMPLATES[0].id } })
    );
    tick(el, ".od-combined");
    await drain();
    expect(q(el, ".od-combined").checked).toBe(true);

    q(el, ".od-template-picker").dispatchEvent(
      new CustomEvent("change", { detail: { value: word.id } })
    );
    await drain();
    expect(q(el, ".od-zip").disabled).toBe(false);
    expect(q(el, ".od-combined").disabled).toBe(true);
    expect(q(el, ".od-combined").checked).toBe(false);
    expect(q(el, ".od-extras-note").textContent).toBe(
      "A combined PDF needs an HTML template. This is a Word template, so only the ZIP is available."
    );
    tick(el, ".od-zip");
    q(el, ".od-generate").click();
    await drain();
    expect(startBatch).toHaveBeenCalledWith(
      expect.objectContaining({ zip: true, combinedPdf: false })
    );
  });

  it("skips unchanged records when asked and counts them at the end", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress
      .mockResolvedValueOnce(progress({ succeeded: 1, queued: 2 }))
      .mockResolvedValueOnce(
        progress({
          jobStatus: "Completed",
          succeeded: 1,
          skipped: 2,
          queued: 0,
          finished: true,
          outputs: [
            {
              generationId: "a02000000000002AAA",
              generationName: "GEN-0002",
              recordId: OPP_1,
              recordName: "Small deal",
              contentDocumentId: "069000000000001AAA"
            }
          ]
        })
      );
    const el = await mount(STATE, [TEMPLATES[0]]);
    expect(q(el, ".od-skip").checked).toBe(false);
    expect(q(el, ".od-skip-note").textContent).toContain(
      "If that file was deleted, the document is generated again."
    );
    tick(el, ".od-skip");
    await drain();
    q(el, ".od-generate").click();
    await drain();

    expect(startBatch).toHaveBeenCalledWith(
      expect.objectContaining({ skipUnchanged: true, zip: false })
    );
    expect(getBatchProgress).toHaveBeenCalledWith(
      expect.objectContaining({ skipUnchanged: true })
    );
    expect(q(el, ".od-count-skipped dd").textContent).toBe("0");
    expect(q(el, ".od-count-skipped").className).toContain("slds-size_1-of-4");
    expect(q(el, ".od-status").textContent).toBe(
      "Checking 3 records and generating the documents that changed. You can leave this page; each file is saved to its record. Unchanged records are counted when the run ends."
    );

    jest.advanceTimersByTime(POLL_MS);
    await drain();
    expect(q(el, ".od-count-succeeded dd").textContent).toBe("1");
    expect(q(el, ".od-count-skipped dd").textContent).toBe("2");
    expect(q(el, ".od-count-queued dd").textContent).toBe("0");
    expect(q(el, "lightning-progress-bar").value).toBe(100);
    expect(q(el, ".od-status").textContent).toBe(
      "Finished: 1 generated, 2 unchanged and skipped."
    );
    expect(el.shadowRoot.querySelectorAll(".od-output-record")).toHaveLength(1);
  });

  it("names the failures of a run that skipped records", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(
      progress({
        jobStatus: "Completed",
        succeeded: 0,
        skipped: 2,
        failed: 1,
        queued: 0,
        finished: true,
        failures: [
          {
            generationId: "a02000000000001AAA",
            generationName: "GEN-0001",
            recordId: OPP_3,
            recordName: "Big deal",
            error: "Field X is not accessible"
          }
        ]
      })
    );
    const el = await mount(STATE, [TEMPLATES[0]]);
    tick(el, ".od-skip");
    q(el, ".od-generate").click();
    await drain();
    expect(q(el, ".od-status").textContent).toBe(
      "Finished: 0 generated, 2 unchanged and skipped, 1 failed."
    );
  });

  it("stays on the picker with the error when the batch can't start", async () => {
    startBatch.mockRejectedValue({
      body: { message: "Select at most 2,000 records at a time." }
    });
    const el = await mount(STATE, [TEMPLATES[0]]);
    q(el, ".od-generate").click();
    await drain();
    expect(q(el, ".od-error").textContent).toContain("Select at most 2,000");
    expect(q(el, ".od-template-picker")).not.toBeNull();
    expect(getBatchProgress).not.toHaveBeenCalled();
  });

  it("keeps polling through errors, then offers to check again", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockRejectedValue({ body: { message: "Timeout" } });
    const el = await mount(STATE, [TEMPLATES[0]]);
    q(el, ".od-generate").click();
    await drain();
    expect(q(el, ".od-error").textContent).toBe(
      "Progress could not be loaded: Timeout"
    );
    for (let i = 1; i < MAX_POLL_ERRORS; i++) {
      jest.advanceTimersByTime(POLL_MS);
      // eslint-disable-next-line no-await-in-loop
      await drain();
    }
    expect(getBatchProgress).toHaveBeenCalledTimes(MAX_POLL_ERRORS);
    jest.advanceTimersByTime(POLL_MS * 2);
    await drain();
    expect(getBatchProgress).toHaveBeenCalledTimes(MAX_POLL_ERRORS);
    const again = q(el, ".od-refresh");
    expect(again).not.toBeNull();

    getBatchProgress.mockResolvedValue(progress({ succeeded: 3, queued: 0 }));
    again.click();
    await drain();
    expect(q(el, ".od-error")).toBeNull();
    expect(q(el, ".od-count-succeeded dd").textContent).toBe("3");
  });

  it("goes back to the list view it came from", async () => {
    const el = await mount(STATE);
    q(el, ".od-back").click();
    expect(mockNavigate).toHaveBeenCalledWith(
      {
        type: "standard__objectPage",
        attributes: { objectApiName: "Opportunity", actionName: "list" },
        state: { filterName: "00B000000000001AAA" }
      },
      undefined
    );
  });

  it("stops polling when removed", async () => {
    startBatch.mockResolvedValue(JOB_ID);
    getBatchProgress.mockResolvedValue(progress());
    const el = await mount(STATE, [TEMPLATES[0]]);
    q(el, ".od-generate").click();
    await drain();
    expect(getBatchProgress).toHaveBeenCalledTimes(1);
    document.body.removeChild(el);
    jest.advanceTimersByTime(POLL_MS * 2);
    await drain();
    expect(getBatchProgress).toHaveBeenCalledTimes(1);
  });
});
