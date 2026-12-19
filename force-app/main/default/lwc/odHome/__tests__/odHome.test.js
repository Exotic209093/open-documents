import { createElement } from "lwc";
import OdHome, { activityRow, recentTemplates, tabName } from "c/odHome";
import { CurrentPageReference } from "lightning/navigation";
import { getObjectInfo } from "lightning/uiObjectInfoApi";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import { loadEngine, engineInfo } from "c/odDocify";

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
jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  renderPdf: jest.fn(),
  renderSvgPages: jest.fn(),
  renderPngPages: jest.fn(),
  engineInfo: jest.fn(),
  uploadPdf: jest.fn(),
  toBase64: jest.fn()
}));
jest.mock(
  "@salesforce/apex/ODGenerateController.getMetrics",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.listTemplates",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock("@salesforce/user/Id", () => ({ default: "005000000000001AAA" }), {
  virtual: true
});
jest.mock(
  "@salesforce/apex/ODSampleInstaller.installSamples",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.getStatus",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.searchUsers",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.assignPermissionSet",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.saveSettings",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.getDeploymentStatus",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.testHostedConnection",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.scheduleMaintenance",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const METRICS = {
  orgName: "Northwind Traders",
  days: 30,
  total: 12,
  counts: [
    { renderer: "In_Browser", status: "Succeeded", count: 9 },
    { renderer: "Native", status: "Succeeded", count: 2 },
    { renderer: "Native", status: "Failed", count: 1 }
  ],
  averageMs: 640,
  sampled: false,
  p50Ms: 410,
  p95Ms: 2300,
  slowest: [
    {
      id: "a02000000000001AAA",
      templateName: "Big report",
      renderer: "In_Browser",
      durationMs: 4100,
      createdDate: "2026-12-11T10:00:00.000Z",
      contentDocumentId: "069000000000001AAA"
    }
  ],
  failedCount: 1,
  recent: [
    {
      id: "a02000000000010AAA",
      templateName: "Quote",
      status: "Succeeded",
      createdDate: "2026-12-11T10:00:00.000Z",
      createdByName: "Ada Admin",
      contentDocumentId: "069000000000010AAA",
      recordId: "006000000000001AAA",
      recordName: "Acme renewal"
    },
    {
      id: "a02000000000011AAA",
      templateName: "Invoice",
      status: "Failed",
      error: "Field not readable",
      createdDate: "2026-12-10T10:00:00.000Z",
      createdByName: "Una User",
      recordId: "001000000000001AAA",
      recordName: null
    }
  ]
};

// ODSetupController.getStatus for an org where every required step is done.
const DONE_STATUS = {
  adminCount: 2,
  userCount: 5,
  templateCount: 6,
  hasSamples: true,
  hasGenerated: true,
  settings: { warnOnNativeFallback: true, publishEvents: true },
  branding: {},
  emailDeliverability: true,
  maintenance: { scheduled: true, nextRun: null, state: "WAITING" }
};
const ME = "005000000000001AAA";
const OTHER = "005000000000002AAA";
const FULL_ACCESS = {
  apiName: "Document_Template__c",
  createable: true,
  updateable: true
};
// Six templates the user edited (T1 oldest) and a newer one someone else edited.
const TEMPLATES = [
  ...[1, 2, 3, 4, 5, 6].map((n) => ({
    id: `a0000000000000${n}AAA`,
    name: `T${n}`,
    rootObject: n === 6 ? "Opportunity" : null,
    hasDraft: n === 5,
    lastEdited: `2026-12-0${n}T10:00:00.000Z`,
    // A 15-character Id matches its 18-character form.
    lastEditedById: n === 4 ? ME.slice(0, 15) : ME
  })),
  {
    id: "a00000000000009AAA",
    name: "Someone else's",
    lastEdited: "2026-12-14T10:00:00.000Z",
    lastEditedById: OTHER
  }
];

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount() {
  const el = createElement("c-od-home", { is: OdHome });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => el.shadowRoot.querySelectorAll(sel);
const wizard = (el) => $(el, "c-od-setup-wizard");
const inWizard = (el, sel) => wizard(el).shadowRoot.querySelector(sel);
const inWizardAll = (el, sel) => wizard(el).shadowRoot.querySelectorAll(sel);

describe("c-od-home", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, loadMs: 412, version: "1.2.0" });
    getMetrics.mockResolvedValue(METRICS);
    getStatus.mockResolvedValue(DONE_STATUS);
    listTemplates.mockResolvedValue([]);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("has one setup card with one progress count and no second checklist", async () => {
    const el = mount();
    await flush();

    expect($(el, "lightning-card.od-activity").title).toBe(
      "Activity in Northwind Traders"
    );
    // The app page draws the page header; the component adds no second one.
    expect($(el, ".slds-page-header")).toBeNull();
    // No Getting started card, no second progress label, no toolbar refresh.
    expect($$(el, "lightning-card")).toHaveLength(1);
    expect($(el, ".od-progress-label")).toBeNull();
    expect($(el, ".od-install")).toBeNull();
    expect($(el, ".od-refresh")).toBeNull();
    expect(inWizardAll(el, ".od-setup-progress")).toHaveLength(1);
  });

  it("shows a completed org a one-line setup summary", async () => {
    const el = mount();
    await flush();

    expect(inWizard(el, ".od-setup-progress").textContent).toBe(
      "Setup complete, 1 to check by hand"
    );
    expect(inWizard(el, ".od-engine-status").textContent).toContain("412 ms");
    expect(inWizard(el, "lightning-button.od-setup-review")).not.toBeNull();
    expect(inWizard(el, "lightning-vertical-navigation")).toBeNull();
  });

  it("offers Install sample templates once, in the setup card", async () => {
    getStatus.mockResolvedValue({
      ...DONE_STATUS,
      templateCount: 0,
      hasSamples: false
    });
    const el = mount();
    await flush();

    expect($(el, ".od-install")).toBeNull();
    const installs = Array.from(
      inWizardAll(el, "lightning-button.od-setup-install")
    );
    expect(installs).toHaveLength(1);
    expect(installs[0].label).toBe("Install sample templates");
  });

  it("reloads activity when the setup card checks again", async () => {
    const el = mount();
    await flush();
    expect(getMetrics).toHaveBeenCalledTimes(1);
    inWizard(el, "lightning-button-icon.od-setup-refresh").dispatchEvent(
      new CustomEvent("click")
    );
    await flush();
    expect(getMetrics).toHaveBeenCalledTimes(2);
    expect(getStatus).toHaveBeenCalledTimes(2);
  });

  describe("tabs", () => {
    const tabs = (el) => $(el, "lightning-tabset");
    const settings = (el) => $(el, "c-od-settings");
    const openTab = (el, value) =>
      $(el, `lightning-tab[data-tab="${value}"]`).dispatchEvent(
        new CustomEvent("active")
      );

    it("opens on Overview and loads Settings only when its tab is opened", async () => {
      const el = mount();
      await flush();
      expect(
        Array.from($$(el, "lightning-tab")).map((t) => `${t.value}:${t.label}`)
      ).toEqual(["overview:Overview", "settings:Settings"]);
      expect(tabs(el).activeTabValue).toBe("overview");
      expect(settings(el)).toBeNull();
      // The setup card asked for the status once; Settings has not.
      expect(getStatus).toHaveBeenCalledTimes(1);

      openTab(el, "settings");
      await flush();
      expect(tabs(el).activeTabValue).toBe("settings");
      expect(settings(el)).not.toBeNull();
      expect(settings(el).section).toBe("branding");
      expect(getStatus).toHaveBeenCalledTimes(2);

      // Going back keeps Settings as it was.
      openTab(el, "overview");
      await flush();
      expect(tabs(el).activeTabValue).toBe("overview");
      expect(settings(el)).not.toBeNull();
    });

    it("opens the Settings tab and section named in the page state", async () => {
      const el = mount();
      CurrentPageReference.emit({
        type: "standard__navItemPage",
        attributes: { apiName: "OD_Home" },
        state: { c__tab: "settings", c__section: "email" }
      });
      await flush();
      expect(tabs(el).activeTabValue).toBe("settings");
      expect(settings(el).section).toBe("email");
      expect(
        settings(el).shadowRoot.querySelector(".od-settings-section").dataset
          .section
      ).toBe("email");
    });

    it("stays on Overview for any other page state", async () => {
      const el = mount();
      CurrentPageReference.emit({ state: { c__tab: "nope" } });
      await flush();
      expect(tabs(el).activeTabValue).toBe("overview");
      expect(settings(el)).toBeNull();
      expect(tabName("SETTINGS")).toBe("settings");
      expect(tabName(undefined)).toBe("overview");
    });

    it("opens the matching Settings section from a link on the setup card", async () => {
      getStatus.mockResolvedValue({ ...DONE_STATUS, hasGenerated: false });
      const el = mount();
      await flush();
      inWizard(el, '.od-setting-link[data-section="rendering"]').click();
      await flush();
      expect(tabs(el).activeTabValue).toBe("settings");
      expect(settings(el).section).toBe("rendering");

      // The user moves to Email, goes back, and the same link opens Rendering again.
      settings(el).dispatchEvent(
        new CustomEvent("sectionchange", { detail: { section: "email" } })
      );
      openTab(el, "overview");
      await flush();
      inWizard(el, '.od-setting-link[data-section="rendering"]').click();
      await flush();
      expect(settings(el).section).toBe("rendering");
    });

    it("checks the setup card again after a setting is saved", async () => {
      const el = mount();
      await flush();
      openTab(el, "settings");
      await flush();
      const calls = getStatus.mock.calls.length;
      settings(el).dispatchEvent(new CustomEvent("saved"));
      await flush();
      expect(getStatus.mock.calls.length).toBe(calls + 1);
      // Only the setup card reloads; the activity is unchanged.
      expect(getMetrics).toHaveBeenCalledTimes(1);
    });
  });

  it("shows Documents, Failed and Median time tiles", async () => {
    const el = mount();
    await flush();

    const value = (key) =>
      $(el, `.od-stats [data-stat="${key}"] .od-stat-value`).textContent.trim();
    expect(value("total")).toBe("12");
    expect(value("failed")).toBe("1");
    expect(value("p50")).toBe("410 ms");
    expect($$(el, ".od-stats [data-stat]")).toHaveLength(3);
    // Sentence-case headings, no all-caps section labels.
    expect($(el, ".slds-text-title_caps")).toBeNull();
  });

  it("opens the Failed list view from the Failed tile", async () => {
    const el = mount();
    await flush();
    const link = $(el, ".od-failed-link");
    expect(link.getAttribute("href")).toBe(
      "/lightning/o/Document_Generation__c/list?filterName=Failed"
    );
    link.click();
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__objectPage",
      attributes: {
        objectApiName: "Document_Generation__c",
        actionName: "list"
      },
      state: { filterName: "Failed" }
    });
  });

  it("lists recent generations with record and file links", async () => {
    const el = mount();
    await flush();

    const rows = $$(el, ".od-activity-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].dataset.status).toBe("Succeeded");
    expect(rows[0].querySelector(".od-activity-template").textContent).toBe(
      "Quote"
    );
    expect(rows[0].querySelector(".od-activity-meta").textContent).toMatch(
      /^Ada Admin, /
    );
    const icon = rows[1].querySelector("lightning-icon.od-activity-status");
    expect(icon.iconName).toBe("utility:error");
    expect(icon.title).toBe("Failed: Field not readable");
    // No file for the failed row; the record falls back to its Id.
    expect(rows[1].querySelector(".od-activity-file")).toBeNull();
    expect(rows[1].querySelector(".od-activity-record").textContent).toBe(
      "001000000000001AAA"
    );

    const record = rows[0].querySelector(".od-activity-record");
    expect(record.textContent).toBe("Acme renewal");
    expect(record.getAttribute("href")).toBe(
      "/lightning/r/006000000000001AAA/view"
    );
    record.click();
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__recordPage",
      attributes: { recordId: "006000000000001AAA", actionName: "view" }
    });

    const file = rows[0].querySelector(".od-activity-file");
    expect(file.getAttribute("href")).toBe(
      "/lightning/r/ContentDocument/069000000000010AAA/view"
    );
    file.click();
    expect(mockNavigate.mock.calls[1][0]).toEqual({
      type: "standard__namedPage",
      attributes: { pageName: "filePreview" },
      state: { selectedRecordId: "069000000000010AAA" }
    });
  });

  it("leaves modified clicks on links to the browser", async () => {
    const el = mount();
    await flush();
    const file = $(el, ".od-activity-file");
    // Stands in for the browser opening a new tab (jsdom can't navigate).
    file.addEventListener("click", (event) => event.preventDefault());
    file.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true
      })
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("keeps performance details closed until opened", async () => {
    const el = mount();
    await flush();

    const toggle = $(el, ".od-performance-toggle");
    const body = $(el, ".od-performance-body");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(body.hidden).toBe(true);

    toggle.click();
    await flush();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(body.hidden).toBe(false);

    const value = (key) =>
      $(el, `.od-perf-stats [data-stat="${key}"] .od-stat-value`).textContent;
    expect(value("avg")).toBe("640 ms");
    expect(value("p95")).toBe("2.3 s");
    const byRenderer = $(el, ".od-by-renderer").textContent;
    expect(byRenderer).toContain("In-browser");
    expect(byRenderer).toContain("Basic (server)");
    expect(byRenderer).toContain("3");
    const byStatus = $(el, ".od-by-status").textContent;
    expect(byStatus).toContain("Succeeded");
    expect(byStatus).toContain("11");
    expect(byStatus).toContain("Failed");
    const slowest = $(el, ".od-slowest").textContent;
    expect(slowest).toContain("4.1 s");
    expect(slowest).toContain("Big report");

    $(el, ".od-open-file").click();
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__namedPage",
      attributes: { pageName: "filePreview" },
      state: { selectedRecordId: "069000000000001AAA" }
    });
  });

  it("is accessible loaded, with performance details open, empty and failed", async () => {
    let el = mount();
    await flush();
    await expect(el).toBeAccessible();
    $(el, ".od-performance-toggle").click();
    await flush();
    await expect(el).toBeAccessible();
    document.body.removeChild(el);

    getMetrics.mockResolvedValue({ ...METRICS, total: 0, recent: [] });
    el = mount();
    await flush();
    await expect(el).toBeAccessible();
    document.body.removeChild(el);

    getMetrics.mockRejectedValue({ body: { message: "Boom" } });
    getStatus.mockRejectedValue({ body: { message: "Boom" } });
    el = mount();
    await flush();
    await expect(el).toBeAccessible();
  });

  it("explains missing access when the controllers refuse the user", async () => {
    getMetrics.mockRejectedValue({
      body: {
        message:
          "You do not have access to the Apex class named 'ODGenerateController'."
      }
    });
    getStatus.mockRejectedValue({
      body: { message: "You do not have access to ODSetupController." }
    });
    const el = mount();
    await flush();

    expect(inWizard(el, ".od-setup-error").textContent).toContain(
      "Open Documents User or Open Documents Admin permission set"
    );
    expect(el.shadowRoot.querySelector(".od-metrics-error")).not.toBeNull();
    expect(
      el.shadowRoot.querySelector("lightning-card.od-activity").title
    ).toBe("Activity");
  });

  it("tells an Open Documents User that setup is for admins and shows an engine failure", async () => {
    getStatus.mockRejectedValue({
      body: {
        message:
          "You do not have access to the Apex class named 'ODSetupController'."
      }
    });
    loadEngine.mockRejectedValue(new Error("WebAssembly is blocked"));
    const el = mount();
    await flush();

    const message = inWizard(el, ".od-setup-error").textContent;
    expect(message).toContain("Setup is for Open Documents admins.");
    expect(message).toContain("You can generate documents");
    expect(message).not.toContain("permission set");
    expect(inWizard(el, ".od-engine-error").textContent).toContain(
      "The in-browser engine did not load: WebAssembly is blocked."
    );
    expect(el.shadowRoot.querySelector(".od-stats")).not.toBeNull();
  });

  it("points to the Generate action when nothing has been generated", async () => {
    getMetrics.mockResolvedValue({
      ...METRICS,
      total: 0,
      counts: [],
      slowest: [],
      averageMs: null,
      p50Ms: null,
      p95Ms: null,
      failedCount: 0,
      recent: []
    });
    const el = mount();
    await flush();
    expect($(el, ".od-no-usage").textContent).toContain(
      "Generate Document action"
    );
    expect($(el, ".od-activity-list")).toBeNull();
    expect($(el, ".od-performance")).toBeNull();
    expect(
      $(el, '.od-stats [data-stat="p50"] .od-stat-value').textContent.trim()
    ).toBe("–");
  });

  it("opens the New template dialog in one click for users who can create templates", async () => {
    const el = mount();
    getObjectInfo.emit(FULL_ACCESS);
    await flush();

    const button = $(el, "lightning-button.od-new-template");
    expect(button.label).toBe("New template");
    expect(button.variant).toBe("brand");
    button.dispatchEvent(new CustomEvent("click"));
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" },
      state: { c__new: "1" }
    });
  });

  it("lists the user's five most recently edited templates under Continue editing", async () => {
    listTemplates.mockResolvedValue(TEMPLATES);
    const el = mount();
    getObjectInfo.emit(FULL_ACCESS);
    await flush();

    expect($(el, "lightning-card.od-recent").title).toBe("Continue editing");
    const names = Array.from($$(el, ".od-open-template")).map((b) =>
      b.textContent.trim()
    );
    expect(names).toEqual(["T6", "T5", "T4", "T3", "T2"]);
    expect($$(el, ".od-recent-draft")).toHaveLength(1);
    // Words keep their spaces (the relative date renders nothing in Jest).
    const meta = Array.from($$(el, ".od-recent-meta")).map(
      (p) => p.textContent
    );
    expect(meta[0]).toBe("Opportunity, edited ");
    expect(meta[1]).toBe("Edited ");

    $$(el, ".od-open-template")[1].click();
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" },
      state: { c__templateId: "a00000000000005AAA" }
    });
    expect(listTemplates).toHaveBeenCalledTimes(1);
  });

  it("shows neither entry point to users without template access", async () => {
    listTemplates.mockResolvedValue(TEMPLATES);
    const el = mount();
    getObjectInfo.emit({
      ...FULL_ACCESS,
      createable: false,
      updateable: false
    });
    await flush();

    expect($(el, ".od-new-template")).toBeNull();
    expect($(el, ".od-recent")).toBeNull();
    expect(listTemplates).not.toHaveBeenCalled();
    // The Studio stays reachable.
    expect($(el, "lightning-button.od-open-studio").label).toBe(
      "Open Template Studio"
    );
  });

  it("shows neither entry point when the object info can't load", async () => {
    const el = mount();
    getObjectInfo.error();
    await flush();
    expect($(el, ".od-new-template")).toBeNull();
    expect($(el, ".od-recent")).toBeNull();
  });

  it("leaves Continue editing out when the template list fails", async () => {
    listTemplates.mockRejectedValue({ body: { message: "No access" } });
    const el = mount();
    getObjectInfo.emit(FULL_ACCESS);
    await flush();
    expect($(el, ".od-recent")).toBeNull();
    expect($(el, ".od-new-template")).not.toBeNull();
  });

  it("links to Template Studio and the docs", async () => {
    const el = mount();
    await flush();
    el.shadowRoot
      .querySelector(".od-open-studio")
      .dispatchEvent(new CustomEvent("click"));
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__navItemPage",
      attributes: { apiName: "OD_Template_Studio" }
    });
    expect(el.shadowRoot.querySelector(".od-docs").href).toContain(
      "github.com"
    );
  });

  it("hides the dashboard button when the user cannot see the dashboard", async () => {
    const el = mount();
    await flush();
    expect($(el, ".od-open-dashboard")).toBeNull();
  });

  it("opens the generations dashboard when the user can see it", async () => {
    getMetrics.mockResolvedValue({
      ...METRICS,
      dashboardId: "01Z000000000001AAA"
    });
    const el = mount();
    await flush();
    mockNavigate.mockClear();
    $(el, ".od-open-dashboard").dispatchEvent(new CustomEvent("click"));
    expect(mockNavigate).toHaveBeenCalledWith(
      {
        type: "standard__recordPage",
        attributes: {
          recordId: "01Z000000000001AAA",
          objectApiName: "Dashboard",
          actionName: "view"
        }
      },
      undefined
    );
  });
});

describe("activityRow", () => {
  const FROM = new Date("2026-12-11T10:05:00.000Z");

  it("labels a blank template as Document and leaves out a missing record", () => {
    const row = activityRow(
      { id: "x", status: "Queued", createdDate: "2026-12-11T10:00:00.000Z" },
      FROM
    );
    expect(row.templateLabel).toBe("Document");
    expect(row.statusIcon).toBe("utility:clock");
    expect(row.hasRecord).toBe(false);
    expect(row.hasFile).toBe(false);
    expect(row.meta).toBe("5 minutes ago");
  });

  it("falls back to the running icon for an unknown status", () => {
    expect(activityRow({ id: "x", status: "Odd" }, FROM).statusIcon).toBe(
      "utility:sync"
    );
  });
});

describe("recentTemplates", () => {
  it("keeps the user's rows, newest first, up to the limit", () => {
    const rows = recentTemplates(TEMPLATES, ME, 2);
    expect(rows.map((r) => r.name)).toEqual(["T6", "T5"]);
  });

  it("returns nothing without rows or a user", () => {
    expect(recentTemplates(null, ME)).toEqual([]);
    expect(recentTemplates(TEMPLATES, "")).toEqual([]);
  });
});
