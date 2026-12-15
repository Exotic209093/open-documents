import { createElement } from "lwc";
import OdSetupWizard, { SEARCH_DELAY_MS } from "c/odSetupWizard";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import searchUsers from "@salesforce/apex/ODSetupController.searchUsers";
import assignPermissionSet from "@salesforce/apex/ODSetupController.assignPermissionSet";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import scheduleMaintenance from "@salesforce/apex/ODSetupController.scheduleMaintenance";
import { loadEngine, engineInfo } from "c/odDocify";

jest.mock(
  "c/odDocify",
  () => ({ loadEngine: jest.fn(), engineInfo: jest.fn() }),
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
  "@salesforce/apex/ODSampleInstaller.installSamples",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.scheduleMaintenance",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const STATUS = {
  adminCount: 1,
  userCount: 0,
  templateCount: 0,
  hasSamples: false,
  settings: {
    hostedEnabled: false,
    namedCredential: null,
    warnOnNativeFallback: true,
    publishEvents: true,
    brandPrimaryColor: null,
    brandLogoUrl: null,
    brandCompanyName: null,
    retentionDays: null,
    abandonedAfterMinutes: 60,
    emailFromAddress: null,
    emailAllowedDomains: null,
    emailFromAutomation: true,
    emailLogActivity: false
  },
  branding: {
    primarycolor: "#0176d3",
    textcolor: "#181818",
    logourl: null,
    companyname: "Northwind Traders"
  },
  emailDeliverability: true,
  maintenance: { scheduled: false, nextRun: null, state: null }
};

const DONE_STATUS = {
  ...STATUS,
  adminCount: 2,
  userCount: 5,
  templateCount: 6,
  hasSamples: true,
  hasGenerated: true,
  branding: { ...STATUS.branding, primarycolor: "#1b5e20" },
  maintenance: {
    scheduled: true,
    nextRun: "2026-12-15T02:00:00.000Z",
    state: "WAITING"
  }
};

async function settle(times = 6) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

async function mount() {
  const el = createElement("c-od-setup-wizard", { is: OdSetupWizard });
  document.body.appendChild(el);
  await settle();
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => el.shadowRoot.querySelectorAll(sel);
const click = (el, sel) => $(el, sel).dispatchEvent(new CustomEvent("click"));

async function goTo(el, name) {
  $(el, "lightning-vertical-navigation").dispatchEvent(
    new CustomEvent("select", { detail: { name } })
  );
  await settle(1);
}

function setValue(el, sel, value) {
  const input = $(el, sel);
  input.value = value;
  input.dispatchEvent(new CustomEvent("change"));
}

describe("c-od-setup-wizard", () => {
  beforeEach(() => {
    getStatus.mockResolvedValue(STATUS);
    loadEngine.mockResolvedValue(undefined);
    engineInfo.mockReturnValue({ loaded: true, loadMs: 412 });
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  const states = (el, sel) =>
    Array.from($$(el, `${sel} lightning-vertical-navigation-item-icon`)).map(
      (i) => `${i.name}:${i.dataset.state}`
    );

  it("counts only the required steps and opens the first unfinished one", async () => {
    const el = await mount();
    expect(states(el, ".od-nav-required")).toEqual([
      "permissions:todo",
      "templates:todo",
      "action:manual",
      "maintenance:todo",
      "generated:todo"
    ]);
    expect(states(el, ".od-nav-settings")).toEqual([
      "branding:default",
      "rendering:default",
      "email:default"
    ]);
    const labels = Array.from(
      $$(el, "lightning-vertical-navigation-item-icon")
    ).map((i) => i.label);
    expect(labels).toEqual([
      "Permissions",
      "Templates",
      "Generate action",
      "Generation log",
      "First document",
      "Branding",
      "Rendering",
      "Email"
    ]);
    expect($(el, ".od-setup-progress").textContent).toBe("4 steps to do");
    expect($(el, ".od-setup-step").dataset.step).toBe("permissions");
    // The engine loaded, so it is a header status line, not a step.
    expect($(el, ".od-engine-status").textContent).toBe(
      "Render engine loaded in 412 ms"
    );
    expect($(el, ".od-own-access").textContent).toContain(
      "You have access to Open Documents setup."
    );
    expect($(el, ".od-access-summary").textContent).toBe(
      "1 admin and 0 users have Open Documents access."
    );
  });

  it("folds to one line with a Review button when the required steps are done", async () => {
    getStatus.mockResolvedValue(DONE_STATUS);
    const el = await mount();
    expect($(el, ".od-setup-progress").textContent).toBe("Setup complete");
    expect($(el, "lightning-vertical-navigation")).toBeNull();
    expect($(el, "lightning-button-icon.od-setup-toggle")).toBeNull();
    click(el, "lightning-button.od-setup-review");
    await settle(1);
    expect($(el, "lightning-vertical-navigation")).not.toBeNull();
    expect($(el, "lightning-button.od-setup-review")).toBeNull();
    expect(states(el, ".od-nav-required")).toEqual([
      "permissions:done",
      "templates:done",
      "action:manual",
      "maintenance:done",
      "generated:done"
    ]);
    // A theme colour and the default rendering and email settings are fine as they are.
    expect(states(el, ".od-nav-settings")).toEqual([
      "branding:default",
      "rendering:default",
      "email:default"
    ]);
    await goTo(el, "action");
    expect($(el, ".od-step-state").textContent).toBe("Check by hand");
    expect($(el, ".od-setup-progress").textContent).toBe("Setup complete");
    await goTo(el, "generated");
    expect($(el, ".od-generated-summary").textContent).toBe(
      "Documents have been generated in this org."
    );

    // The chevron folds it back to the one-line summary.
    click(el, "lightning-button-icon.od-setup-toggle");
    await settle(1);
    expect($(el, "lightning-vertical-navigation")).toBeNull();
    expect($(el, "lightning-button.od-setup-review")).not.toBeNull();
  });

  it("makes the first document the last required step", async () => {
    getStatus.mockResolvedValue({ ...DONE_STATUS, hasGenerated: false });
    const el = await mount();
    expect($(el, ".od-setup-progress").textContent).toBe("1 step to do");
    expect($(el, "lightning-button.od-setup-review")).toBeNull();
    expect($(el, ".od-setup-step").dataset.step).toBe("generated");
    expect($(el, ".od-generated-summary").textContent).toBe(
      "No document has been generated yet."
    );
  });

  it("turns the engine into a required step only when it fails to load", async () => {
    getStatus.mockResolvedValue(DONE_STATUS);
    loadEngine.mockRejectedValue(new Error("blocked by CSP"));
    const el = await mount();
    expect($(el, ".od-engine-status")).toBeNull();
    expect($(el, ".od-setup-progress").textContent).toBe("1 step to do");
    expect(states(el, ".od-nav-required")[0]).toBe("engine:error");
    expect($(el, ".od-setup-step").dataset.step).toBe("engine");
    expect($(el, ".od-step-state").textContent).toBe("Problem");
    const detail = $(el, ".od-engine-detail").textContent;
    expect(detail).toContain("blocked by CSP");
    expect(detail).toContain("basic server renderer");

    // Checking again after the engine loads removes the step and completes setup.
    loadEngine.mockResolvedValue(undefined);
    const refresh = jest.fn();
    el.addEventListener("refresh", refresh);
    click(el, "lightning-button-icon.od-setup-refresh");
    await settle();
    expect(refresh).toHaveBeenCalled();
    expect(states(el, ".od-nav-required")).not.toContain("engine:error");
    expect($(el, ".od-setup-progress").textContent).toBe("Setup complete");
    expect($(el, ".od-engine-status").textContent).toContain("412 ms");
  });

  it("counts one step left in the singular", async () => {
    getStatus.mockResolvedValue({
      ...DONE_STATUS,
      maintenance: { scheduled: false, nextRun: null, state: null }
    });
    // The steps stay open while one is left.
    const el = await mount();
    expect($(el, ".od-setup-progress").textContent).toBe("1 step to do");
    expect($(el, ".od-setup-step").dataset.step).toBe("maintenance");
  });

  it("shows settings as Default or Customised, never Not done", async () => {
    getStatus.mockResolvedValue({
      ...STATUS,
      emailDeliverability: false,
      settings: {
        ...STATUS.settings,
        brandCompanyName: "Contoso",
        publishEvents: false,
        emailAllowedDomains: "example.com"
      }
    });
    const el = await mount();
    expect(states(el, ".od-nav-settings")).toEqual([
      "branding:custom",
      "rendering:custom",
      "email:custom"
    ]);
    expect($(el, ".od-setup-progress").textContent).toBe("4 steps to do");

    getStatus.mockResolvedValue({ ...STATUS, emailDeliverability: false });
    click(el, "lightning-button-icon.od-setup-refresh");
    await settle();
    expect(states(el, ".od-nav-settings")).toEqual([
      "branding:default",
      "rendering:default",
      "email:default"
    ]);
  });

  it("opens the matching Settings section instead of a step", async () => {
    const el = await mount();
    const opened = [];
    el.addEventListener("opensettings", (e) => opened.push(e.detail.section));
    for (const name of ["branding", "rendering", "email"]) {
      // eslint-disable-next-line no-await-in-loop
      await goTo(el, name);
    }
    // The step on show does not change, and the settings forms are not in the card.
    expect($(el, ".od-setup-step").dataset.step).toBe("permissions");
    expect($(el, "lightning-button.od-save-branding")).toBeNull();
    expect($(el, "lightning-input.od-email-from")).toBeNull();

    // The generation log step links to its retention settings.
    await goTo(el, "maintenance");
    expect($(el, "lightning-input.od-retention-days")).toBeNull();
    click(el, "lightning-button.od-log-settings");
    expect(opened).toEqual(["branding", "rendering", "email", "log"]);
  });

  it("checks the status again when the page asks", async () => {
    const el = await mount();
    expect(states(el, ".od-nav-settings")).toContain("branding:default");
    getStatus.mockResolvedValue({
      ...STATUS,
      settings: { ...STATUS.settings, brandCompanyName: "Contoso" }
    });
    await el.reload();
    await settle(1);
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(states(el, ".od-nav-settings")).toContain("branding:custom");
  });

  // ODBranding.get() sets source to "settings" only when the colour is overridden.
  it.each([
    ["a company name", { brandCompanyName: "Contoso" }, "theme"],
    ["a logo URL", { brandLogoUrl: "/resource/logo" }, "default"]
  ])(
    "shows Branding as Customised with only %s saved",
    async (_what, overrides, source) => {
      getStatus.mockResolvedValue({
        ...STATUS,
        settings: { ...STATUS.settings, ...overrides },
        branding: { ...STATUS.branding, source }
      });
      const el = await mount();
      expect(states(el, ".od-nav-settings")).toContain("branding:custom");
    }
  );

  it("shows Branding as Default when the source is the theme and nothing is saved", async () => {
    getStatus.mockResolvedValue({
      ...STATUS,
      branding: { ...STATUS.branding, source: "theme" }
    });
    const el = await mount();
    expect(states(el, ".od-nav-settings")).toContain("branding:default");
  });

  it("explains when the user can't run setup", async () => {
    getStatus.mockRejectedValue({
      body: { message: "You don't have access to ODSetupController." }
    });
    const el = await mount();
    expect($(el, ".od-setup-error").textContent).toContain(
      "Setup is for Open Documents admins."
    );
    expect($(el, "lightning-vertical-navigation")).toBeNull();
  });

  describe("permissions", () => {
    const USERS = [
      {
        id: "005000000000001AAA",
        name: "Ada Lovelace",
        email: "ada@example.com",
        hasAdmin: false,
        hasUser: true
      },
      {
        id: "005000000000002AAA",
        name: "Alan Turing",
        email: "alan@example.com",
        hasAdmin: true,
        hasUser: false
      }
    ];

    it("searches after a pause and assigns the chosen permission set", async () => {
      jest.useFakeTimers();
      searchUsers.mockResolvedValue(USERS);
      assignPermissionSet.mockResolvedValue(undefined);
      const el = await mount();
      const toast = jest.fn();
      el.addEventListener("lightning__showtoast", toast);

      setValue(el, "lightning-input.od-user-search", "a");
      jest.advanceTimersByTime(SEARCH_DELAY_MS);
      expect(searchUsers).not.toHaveBeenCalled();

      setValue(el, "lightning-input.od-user-search", "al");
      jest.advanceTimersByTime(SEARCH_DELAY_MS - 1);
      expect(searchUsers).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(searchUsers).toHaveBeenCalledWith({ term: "al" });
      await settle();

      const rows = $$(el, "[data-user]");
      expect(rows).toHaveLength(2);
      expect(rows[1].textContent).toContain("Admin");
      expect($(el, "lightning-button.od-assign-admin").disabled).toBe(true);

      const check = $(el, "lightning-input.od-user-check");
      check.checked = true;
      check.dispatchEvent(new CustomEvent("change"));
      await settle(1);
      expect($(el, "lightning-button.od-assign-admin").disabled).toBe(false);

      click(el, "lightning-button.od-assign-admin");
      await settle();
      expect(assignPermissionSet).toHaveBeenCalledWith({
        userIds: ["005000000000001AAA"],
        which: "Admin"
      });
      expect(toast.mock.calls[0][0].detail.message).toBe(
        "1 user now has Open Documents Admin access."
      );
      expect(getStatus).toHaveBeenCalledTimes(2);
    });

    it("reports assignment errors", async () => {
      jest.useFakeTimers();
      searchUsers.mockResolvedValue(USERS);
      assignPermissionSet.mockRejectedValue({
        body: { message: "You need the Assign Permission Sets permission." }
      });
      const el = await mount();
      const toast = jest.fn();
      el.addEventListener("lightning__showtoast", toast);
      setValue(el, "lightning-input.od-user-search", "ada");
      jest.advanceTimersByTime(SEARCH_DELAY_MS);
      await settle();
      const check = $(el, "lightning-input.od-user-check");
      check.checked = true;
      check.dispatchEvent(new CustomEvent("change"));
      await settle(1);
      click(el, "lightning-button.od-assign-user");
      await settle();
      expect(toast.mock.calls[0][0].detail).toEqual(
        expect.objectContaining({
          title: "Access not given",
          variant: "error"
        })
      );
    });

    it("says when nobody matches", async () => {
      jest.useFakeTimers();
      searchUsers.mockResolvedValue([]);
      const el = await mount();
      setValue(el, "lightning-input.od-user-search", "zz");
      jest.advanceTimersByTime(SEARCH_DELAY_MS);
      await settle();
      expect($(el, ".od-no-users")).not.toBeNull();
    });
  });

  describe("templates and action", () => {
    it("installs the samples and tells the home page", async () => {
      installSamples.mockResolvedValue({ created: 6 });
      const el = await mount();
      const installed = jest.fn();
      el.addEventListener("samplesinstalled", installed);
      await goTo(el, "templates");
      expect($(el, ".od-templates-summary").textContent).toBe(
        "No templates yet."
      );
      click(el, "lightning-button.od-setup-install");
      await settle();
      expect(installSamples).toHaveBeenCalled();
      expect(installed).toHaveBeenCalled();
      expect(getStatus).toHaveBeenCalledTimes(2);
    });

    it("links to Object Manager for each object", async () => {
      getStatus.mockResolvedValue({ ...STATUS, emailDeliverability: false });
      const el = await mount();
      await goTo(el, "action");
      const links = $$(el, "a.od-layout-link");
      expect(Array.from(links).map((a) => a.dataset.object)).toEqual([
        "Account",
        "Contact",
        "Opportunity",
        "Case"
      ]);
      expect(links[0].getAttribute("href")).toBe(
        "/lightning/setup/ObjectManager/Account/PageLayouts/view"
      );
      expect($(el, ".od-step-state").textContent).toBe("Check by hand");
      expect($(el, ".od-email-note")).toBeNull();
    });
  });

  describe("generation log", () => {
    it("schedules the maintenance job and shows when it runs next", async () => {
      scheduleMaintenance.mockResolvedValue({
        scheduled: true,
        nextRun: "2026-12-15T02:00:00.000Z",
        state: "WAITING"
      });
      const el = await mount();
      const toasts = [];
      el.addEventListener("lightning__showtoast", (e) => toasts.push(e.detail));
      await goTo(el, "maintenance");
      click(el, "lightning-button.od-schedule-maintenance");
      await settle();
      expect(scheduleMaintenance).toHaveBeenCalled();
      expect(toasts[0].variant).toBe("success");
      expect($(el, ".od-maintenance-summary").textContent).toBe(
        "Log maintenance is scheduled to run every day."
      );
      expect($(el, ".od-maintenance-next").value).toBe(
        "2026-12-15T02:00:00.000Z"
      );
      const button = $(el, "lightning-button.od-schedule-maintenance");
      expect(button.label).toBe("Scheduled");
      expect(button.disabled).toBe(true);
      expect($(el, ".od-step-state").textContent).toBe("Done");
    });

    it("reports a schedule that fails", async () => {
      scheduleMaintenance.mockRejectedValue({
        body: { message: "You need the Open Documents Admin permission set." }
      });
      const el = await mount();
      const toasts = [];
      el.addEventListener("lightning__showtoast", (e) => toasts.push(e.detail));
      await goTo(el, "maintenance");
      click(el, "lightning-button.od-schedule-maintenance");
      await settle();
      expect(toasts[0]).toEqual(
        expect.objectContaining({
          title: "Not scheduled",
          variant: "error"
        })
      );
      expect($(el, "lightning-button.od-schedule-maintenance").disabled).toBe(
        false
      );
    });
  });
});
