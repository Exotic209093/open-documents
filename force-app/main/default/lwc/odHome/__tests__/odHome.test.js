import { createElement } from "lwc";
import OdHome from "c/odHome";
import { CurrentPageReference } from "lightning/navigation";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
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
jest.mock(
  "c/odDocify",
  () => ({
    loadEngine: jest.fn(),
    renderPdf: jest.fn(),
    renderSvgPages: jest.fn(),
    renderPngPages: jest.fn(),
    engineInfo: jest.fn(),
    uploadPdf: jest.fn(),
    toBase64: jest.fn()
  }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.getMetrics",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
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
const settings = (el) => $(el, "c-od-settings");
const inSettings = (el, sel) => settings(el).shadowRoot.querySelector(sel);

const HOME_PAGE = {
  type: "standard__navItemPage",
  attributes: { apiName: "OD_Home" }
};
const at = (state) => ({ ...HOME_PAGE, state: state || {} });

describe("c-od-home", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, loadMs: 412, version: "1.2.0" });
    getMetrics.mockResolvedValue(METRICS);
    getStatus.mockResolvedValue(DONE_STATUS);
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

    expect($(el, "lightning-card.od-usage").title).toBe(
      "Usage in Northwind Traders"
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
      "Setup complete"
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

  it("reloads usage when the setup card checks again", async () => {
    const el = mount();
    await flush();
    expect(getMetrics).toHaveBeenCalledTimes(1);
    inWizard(el, "lightning-button-icon.od-setup-refresh").dispatchEvent(
      new CustomEvent("click")
    );
    await flush();
    expect(getMetrics).toHaveBeenCalledTimes(2);
    // Once more for the setup card (the Settings tab loads its own copy once).
    expect(getStatus).toHaveBeenCalledTimes(3);
  });

  describe("tabs", () => {
    const tabset = (el) => $(el, "lightning-tabset.od-tabs");

    it("opens Overview by default, with Settings as the second tab", async () => {
      const el = mount();
      CurrentPageReference.emit(at());
      await flush();
      expect(tabset(el).activeTabValue).toBe("overview");
      expect(
        Array.from($$(el, "lightning-tab")).map((t) => `${t.value}:${t.label}`)
      ).toEqual(["overview:Overview", "settings:Settings"]);
      // The setup card and usage are on Overview.
      expect($(el, ".od-tab-overview c-od-setup-wizard")).not.toBeNull();
      expect($(el, ".od-tab-overview lightning-card.od-usage")).not.toBeNull();
      expect($(el, ".od-tab-settings c-od-settings")).not.toBeNull();
      expect(settings(el).section).toBe("branding");
    });

    it("opens a settings section from c__tab and c__section", async () => {
      const el = mount();
      CurrentPageReference.emit(
        at({ c__tab: "settings", c__section: "email" })
      );
      await flush();
      expect(tabset(el).activeTabValue).toBe("settings");
      expect(settings(el).section).toBe("email");
      expect(inSettings(el, ".od-settings-section").dataset.section).toBe(
        "email"
      );
      expect(inSettings(el, "lightning-input.od-email-from")).not.toBeNull();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it("opens Settings for a section alone and ignores unknown values", async () => {
      const el = mount();
      CurrentPageReference.emit(at({ c__section: "log" }));
      await flush();
      expect(tabset(el).activeTabValue).toBe("settings");
      expect(settings(el).section).toBe("log");

      CurrentPageReference.emit(at({ c__tab: "nope", c__section: "nope" }));
      await flush();
      expect(tabset(el).activeTabValue).toBe("overview");
      expect(settings(el).section).toBe("log");
    });

    it("keeps the tab and section in the page state", async () => {
      const el = mount();
      CurrentPageReference.emit(at({ c__other: "1" }));
      await flush();

      // The tabset reports the tab already open; nothing changes.
      $(el, "lightning-tab.od-tab-overview").dispatchEvent(
        new CustomEvent("active")
      );
      expect(mockNavigate).not.toHaveBeenCalled();

      $(el, "lightning-tab.od-tab-settings").dispatchEvent(
        new CustomEvent("active")
      );
      expect(mockNavigate).toHaveBeenLastCalledWith(
        at({ c__other: "1", c__tab: "settings", c__section: "branding" }),
        true
      );

      settings(el).dispatchEvent(
        new CustomEvent("sectionchange", { detail: { section: "rendering" } })
      );
      expect(mockNavigate).toHaveBeenLastCalledWith(
        at({ c__other: "1", c__tab: "settings", c__section: "rendering" }),
        true
      );

      $(el, "lightning-tab.od-tab-overview").dispatchEvent(
        new CustomEvent("active")
      );
      expect(mockNavigate).toHaveBeenLastCalledWith(
        at({ c__other: "1" }),
        true
      );
    });

    it("opens a setting chosen in the setup card on the Settings tab", async () => {
      getStatus.mockResolvedValue({
        ...DONE_STATUS,
        hasGenerated: false
      });
      const el = mount();
      CurrentPageReference.emit(at());
      await flush();
      inWizard(el, "lightning-vertical-navigation").dispatchEvent(
        new CustomEvent("select", { detail: { name: "email" } })
      );
      await flush();
      expect(tabset(el).activeTabValue).toBe("settings");
      expect(settings(el).section).toBe("email");
      // A new history entry, so Back returns to the setup card.
      expect(mockNavigate).toHaveBeenLastCalledWith(
        at({ c__tab: "settings", c__section: "email" }),
        false
      );
    });

    it("reaches every setting in two clicks once setup is complete", async () => {
      const el = mount();
      CurrentPageReference.emit(at());
      await flush();
      // Setup is folded to one line, so its steps are hidden.
      expect(inWizard(el, "lightning-vertical-navigation")).toBeNull();
      // Click 1: the Settings tab. Click 2: a section.
      $(el, "lightning-tab.od-tab-settings").dispatchEvent(
        new CustomEvent("active")
      );
      await flush();
      for (const name of ["branding", "rendering", "email", "log"]) {
        inSettings(el, "lightning-vertical-navigation").dispatchEvent(
          new CustomEvent("select", { detail: { name } })
        );
        // eslint-disable-next-line no-await-in-loop
        await flush();
        expect(inSettings(el, ".od-settings-section").dataset.section).toBe(
          name
        );
      }
    });

    it("checks setup again after a setting is saved", async () => {
      const el = mount();
      CurrentPageReference.emit(at());
      await flush();
      const calls = getStatus.mock.calls.length;
      settings(el).dispatchEvent(new CustomEvent("saved"));
      await flush();
      expect(getStatus).toHaveBeenCalledTimes(calls + 1);
    });
  });

  it("shows usage metrics, breakdowns and the slowest documents", async () => {
    const el = mount();
    await flush();

    const value = (key) =>
      el.shadowRoot.querySelector(`[data-stat="${key}"] .od-stat-value`)
        .textContent;
    expect(value("total")).toBe("12");
    expect(value("avg")).toBe("640 ms");
    expect(value("p50")).toBe("410 ms");
    expect(value("p95")).toBe("2.3 s");
    expect(
      el.shadowRoot.querySelector(".od-by-renderer").textContent
    ).toContain("In-browser");
    const byRenderer = el.shadowRoot.querySelector(".od-by-renderer");
    expect(byRenderer.textContent).toContain("Basic (server)");
    expect(byRenderer.textContent).toContain("3");
    const byStatus = el.shadowRoot.querySelector(".od-by-status").textContent;
    expect(byStatus).toContain("Succeeded");
    expect(byStatus).toContain("11");
    expect(byStatus).toContain("Failed");
    const slowest = el.shadowRoot.querySelector(".od-slowest").textContent;
    expect(slowest).toContain("4.1 s");
    expect(slowest).toContain("Big report");

    el.shadowRoot.querySelector(".od-open-file").click();
    expect(mockNavigate.mock.calls[0][0]).toEqual({
      type: "standard__namedPage",
      attributes: { pageName: "filePreview" },
      state: { selectedRecordId: "069000000000001AAA" }
    });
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
    expect(el.shadowRoot.querySelector("lightning-card.od-usage").title).toBe(
      "Usage"
    );
  });

  it("shows an empty usage card when nothing has been generated", async () => {
    getMetrics.mockResolvedValue({
      ...METRICS,
      total: 0,
      counts: [],
      slowest: [],
      averageMs: null,
      p50Ms: null,
      p95Ms: null
    });
    const el = mount();
    await flush();
    expect(el.shadowRoot.querySelector(".od-no-usage")).not.toBeNull();
    expect(
      el.shadowRoot.querySelector('[data-stat="avg"] .od-stat-value')
        .textContent
    ).toBe("–");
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
});
