import { createElement } from "lwc";
import OdHome from "c/odHome";
import getMetrics from "@salesforce/apex/ODGenerateController.getMetrics";
import listTemplates from "@salesforce/apex/ODTemplateController.listTemplates";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import { loadEngine, engineInfo } from "c/odDocify";

const mockNavigate = jest.fn();
jest.mock("lightning/navigation", () => {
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
  return { NavigationMixin };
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
  "@salesforce/apex/ODTemplateController.listTemplates",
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

const TOAST = "lightning__showtoast";
// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount() {
  const el = createElement("c-od-home", { is: OdHome });
  document.body.appendChild(el);
  return el;
}

const check = (el, key) => el.shadowRoot.querySelector(`[data-check="${key}"]`);

describe("c-od-home", () => {
  beforeEach(() => {
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, loadMs: 412, version: "1.2.0" });
    getMetrics.mockResolvedValue(METRICS);
    listTemplates.mockResolvedValue([{ id: "a00000000000001AAA" }]);
    installSamples.mockResolvedValue({
      created: 3,
      createdNames: ["Quote", "Invoice", "Letter"],
      skipped: []
    });
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("uses the org name and passes every check", async () => {
    const el = mount();
    await flush();

    expect(el.shadowRoot.querySelector("lightning-card.od-usage").title).toBe(
      "Usage in Northwind Traders"
    );
    // The app page draws the page header; the component adds no second one.
    expect(el.shadowRoot.querySelector(".slds-page-header")).toBeNull();
    ["access", "engine", "templates", "generated"].forEach((key) => {
      expect(check(el, key).dataset.status).toBe("done");
    });
    expect(check(el, "engine").textContent).toContain("412 ms");
    expect(
      el.shadowRoot.querySelector(".od-progress-label").textContent
    ).toContain("4 of 4 done");
    expect(el.shadowRoot.querySelector(".od-install")).toBeNull();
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

  it("offers sample templates when there are none and installs them", async () => {
    listTemplates.mockResolvedValueOnce([]);
    const el = mount();
    await flush();

    expect(check(el, "templates").dataset.status).toBe("todo");
    const toast = jest.fn();
    el.addEventListener(TOAST, toast);
    el.shadowRoot
      .querySelector(".od-install")
      .dispatchEvent(new CustomEvent("click"));
    await flush();

    expect(installSamples).toHaveBeenCalled();
    expect(toast.mock.calls[0][0].detail.title).toBe(
      "Sample templates installed"
    );
    expect(listTemplates).toHaveBeenCalledTimes(2);
    expect(check(el, "templates").dataset.status).toBe("done");
  });

  it("reports an install failure", async () => {
    listTemplates.mockResolvedValue([]);
    installSamples.mockRejectedValue({ body: { message: "No create access" } });
    const el = mount();
    await flush();
    const toast = jest.fn();
    el.addEventListener(TOAST, toast);
    el.shadowRoot
      .querySelector(".od-install")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(toast.mock.calls[0][0].detail.variant).toBe("error");
    expect(toast.mock.calls[0][0].detail.message).toBe("No create access");
  });

  it("flags missing access when the controllers refuse the user", async () => {
    getMetrics.mockRejectedValue({
      body: {
        message:
          "You do not have access to the Apex class named 'ODGenerateController'."
      }
    });
    const el = mount();
    await flush();

    expect(check(el, "access").dataset.status).toBe("error");
    expect(check(el, "access").textContent).toContain(
      "Open Documents User or Open Documents Admin permission set"
    );
    expect(el.shadowRoot.querySelector(".od-metrics-error")).not.toBeNull();
    expect(el.shadowRoot.querySelector("lightning-card.od-usage").title).toBe(
      "Usage"
    );
  });

  it("explains when the engine does not load", async () => {
    loadEngine.mockRejectedValue(new Error("blocked by CSP"));
    const el = mount();
    await flush();
    expect(check(el, "engine").dataset.status).toBe("error");
    expect(check(el, "engine").textContent).toContain("blocked by CSP");
    expect(check(el, "engine").textContent).toContain("basic server renderer");
  });

  it("shows a to-do when nothing has been generated", async () => {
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
    expect(check(el, "generated").dataset.status).toBe("todo");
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

  it("shows the setup wizard and refreshes templates after it installs samples", async () => {
    getStatus.mockResolvedValue({
      adminCount: 1,
      userCount: 0,
      templateCount: 0
    });
    const el = createElement("c-od-home", { is: OdHome });
    document.body.appendChild(el);
    await Promise.resolve();
    await Promise.resolve();
    const wizard = el.shadowRoot.querySelector("c-od-setup-wizard");
    expect(wizard).not.toBeNull();
    const before = listTemplates.mock.calls.length;
    wizard.dispatchEvent(new CustomEvent("samplesinstalled"));
    expect(listTemplates.mock.calls.length).toBe(before + 1);
  });
});
