import { createElement } from "lwc";
import OdSetupWizard, { POLL_MS, SEARCH_DELAY_MS } from "c/odSetupWizard";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import searchUsers from "@salesforce/apex/ODSetupController.searchUsers";
import assignPermissionSet from "@salesforce/apex/ODSetupController.assignPermissionSet";
import getDeploymentStatus from "@salesforce/apex/ODSetupController.getDeploymentStatus";
import installSamples from "@salesforce/apex/ODSampleInstaller.installSamples";
import scheduleMaintenance from "@salesforce/apex/ODSetupController.scheduleMaintenance";
import getActionPlacement from "@salesforce/apex/ODSetupController.getActionPlacement";
import addActionToLayouts from "@salesforce/apex/ODSetupController.addActionToLayouts";
import { loadEngine, engineInfo } from "c/odDocify";

jest.mock("c/odDocify", () => ({
  loadEngine: jest.fn(),
  engineInfo: jest.fn()
}));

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
  "@salesforce/apex/ODSetupController.getDeploymentStatus",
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
jest.mock(
  "@salesforce/apex/ODSetupController.getActionPlacement",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODSetupController.addActionToLayouts",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const layout = (objectName, layoutName, hasAction) => ({
  objectName,
  layoutFullName: `${objectName}-${encodeURIComponent(layoutName)}`,
  layoutName,
  hasAction
});
// One layout per object; Account already has the action.
const PLACEMENTS = [
  layout("Account", "Account Layout", true),
  layout("Contact", "Contact Layout", false),
  layout("Opportunity", "Opportunity Layout", false),
  layout("Case", "Case Layout", false)
];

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
  // The optional settings: links to the Settings tab, each with its state.
  const settingStates = (el) =>
    Array.from($$(el, ".od-setting-link")).map(
      (b) => `${b.dataset.section}:${b.dataset.state}`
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
    expect(settingStates(el)).toEqual([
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
      "First document"
    ]);
    expect(
      Array.from($$(el, ".od-setting-link")).map((b) => b.textContent.trim())
    ).toEqual(["Branding", "Rendering", "Email"]);
    expect($(el, ".od-setup-progress").textContent).toBe(
      "4 steps to do, 1 to check by hand"
    );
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
    await expect(el).toBeAccessible();
  });

  it("folds to one line with a Review button when the required steps are done", async () => {
    getStatus.mockResolvedValue(DONE_STATUS);
    const el = await mount();
    expect($(el, ".od-setup-progress").textContent).toBe(
      "Setup complete, 1 to check by hand"
    );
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
    expect(settingStates(el)).toEqual([
      "branding:default",
      "rendering:default",
      "email:default"
    ]);
    await goTo(el, "action");
    expect($(el, ".od-step-state").textContent).toBe("Check by hand");
    expect($(el, ".od-setup-progress").textContent).toBe(
      "Setup complete, 1 to check by hand"
    );
    await goTo(el, "generated");
    expect($(el, ".od-generated-summary").textContent).toBe(
      "Documents have been generated in this org."
    );

    // The chevron folds it back to the one-line summary.
    click(el, "lightning-button-icon.od-setup-toggle");
    await settle(1);
    expect($(el, "lightning-vertical-navigation")).toBeNull();
    expect($(el, "lightning-button.od-setup-review")).not.toBeNull();
    await expect(el).toBeAccessible();
  });

  it("makes the first document the last required step", async () => {
    getStatus.mockResolvedValue({ ...DONE_STATUS, hasGenerated: false });
    const el = await mount();
    expect($(el, ".od-setup-progress").textContent).toBe(
      "1 step to do, 1 to check by hand"
    );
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
    expect($(el, ".od-setup-progress").textContent).toBe(
      "1 step to do, 1 to check by hand"
    );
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
    expect($(el, ".od-setup-progress").textContent).toBe(
      "Setup complete, 1 to check by hand"
    );
    expect($(el, ".od-engine-status").textContent).toContain("412 ms");
    await expect(el).toBeAccessible();
  });

  it("counts one step left in the singular", async () => {
    getStatus.mockResolvedValue({
      ...DONE_STATUS,
      maintenance: { scheduled: false, nextRun: null, state: null }
    });
    // The steps stay open while one is left.
    const el = await mount();
    expect($(el, ".od-setup-progress").textContent).toBe(
      "1 step to do, 1 to check by hand"
    );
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
    expect(settingStates(el)).toEqual([
      "branding:custom",
      "rendering:custom",
      "email:custom"
    ]);
    expect($(el, ".od-setup-progress").textContent).toBe(
      "4 steps to do, 1 to check by hand"
    );
    expect(
      Array.from($$(el, ".od-setting-state")).map((s) => s.textContent)
    ).toEqual(["Customised", "Customised", "Customised"]);
    expect($(el, ".od-setting-link").getAttribute("aria-label")).toBe(
      "Branding settings, Customised"
    );

    getStatus.mockResolvedValue({ ...STATUS, emailDeliverability: false });
    click(el, "lightning-button-icon.od-setup-refresh");
    await settle();
    expect(settingStates(el)).toEqual([
      "branding:default",
      "rendering:default",
      "email:default"
    ]);
    expect(
      Array.from($$(el, ".od-setting-state")).map((s) => s.textContent)
    ).toEqual(["Default", "Default", "Default"]);
  });

  it("links each optional setting to its Settings section instead of opening a step", async () => {
    const el = await mount();
    const opened = jest.fn();
    el.addEventListener("opensettings", (e) => opened(e.detail));
    for (const link of $$(el, ".od-setting-link")) {
      link.click();
    }
    await settle(1);
    expect(opened.mock.calls.map(([d]) => d.section)).toEqual([
      "branding",
      "rendering",
      "email"
    ]);
    // The step on screen stays as it was, and the forms are not in the card.
    expect($(el, ".od-setup-step").dataset.step).toBe("permissions");
    expect($(el, "lightning-button.od-save-branding")).toBeNull();
    await expect(el).toBeAccessible();
  });

  it("checks setup again when the host asks, without firing refresh", async () => {
    const el = await mount();
    const refresh = jest.fn();
    el.addEventListener("refresh", refresh);
    getStatus.mockResolvedValue({
      ...STATUS,
      settings: { ...STATUS.settings, brandCompanyName: "Contoso" }
    });
    await el.refresh();
    await settle(1);
    expect(settingStates(el)).toContain("branding:custom");
    expect(refresh).not.toHaveBeenCalled();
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
      expect(settingStates(el)).toContain("branding:custom");
    }
  );

  it("shows Branding as Default when the source is the theme and nothing is saved", async () => {
    getStatus.mockResolvedValue({
      ...STATUS,
      branding: { ...STATUS.branding, source: "theme" }
    });
    const el = await mount();
    expect(settingStates(el)).toContain("branding:default");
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
    await expect(el).toBeAccessible();
  });

  it("only tells users who cannot generate to get a permission set", async () => {
    getStatus.mockRejectedValue({
      body: {
        message:
          "You do not have access to the Apex class named 'ODSetupController'."
      }
    });
    const el = await mount();
    const text = () => $(el, ".od-setup-error").textContent;
    expect(text()).not.toContain("permission set");

    el.canGenerate = true;
    await settle(1);
    expect(text()).toBe(
      "Setup is for Open Documents admins. You can generate documents; ask an admin if a setting needs to change."
    );

    el.canGenerate = false;
    await settle(1);
    expect(text()).toContain("'ODSetupController'");
    expect(text()).toContain(
      "you need the Open Documents User or Open Documents Admin permission set."
    );
  });

  it("keeps other setup errors for users who can generate", async () => {
    getStatus.mockRejectedValue({ body: { message: "Request timed out." } });
    const el = createElement("c-od-setup-wizard", { is: OdSetupWizard });
    el.canGenerate = true;
    document.body.appendChild(el);
    await settle();
    expect($(el, ".od-setup-error").textContent).toBe(
      "Setup is for Open Documents admins. Request timed out."
    );
  });

  it("shows an engine failure when the steps are not shown", async () => {
    getStatus.mockRejectedValue({
      body: { message: "You do not have access to ODSetupController." }
    });
    loadEngine.mockRejectedValue(new Error("blocked by CSP"));
    const el = await mount();
    expect($(el, ".od-engine-status")).toBeNull();
    expect($(el, ".od-engine-error").textContent).toContain("blocked by CSP");
    await expect(el).toBeAccessible();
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

    it("lists each layout as Added or Not added and adds the action in one deployment", async () => {
      jest.useFakeTimers();
      getActionPlacement
        .mockResolvedValueOnce(PLACEMENTS)
        .mockResolvedValue(PLACEMENTS.map((p) => ({ ...p, hasAction: true })));
      addActionToLayouts.mockResolvedValue("0Af000000000002AAA");
      getDeploymentStatus
        .mockResolvedValueOnce("Pending")
        .mockResolvedValueOnce("Succeeded");
      const el = await mount();
      expect(states(el, ".od-nav-required")).toContain("action:todo");
      // No step is left to check by hand.
      expect($(el, ".od-setup-progress").textContent).toBe("5 steps to do");

      await goTo(el, "action");
      expect($(el, ".od-step-state").textContent).toBe("Not done");
      expect($(el, ".od-action-summary").textContent).toContain(
        "1 of 4 page layouts have the Generate Document action."
      );
      const rows = Array.from($$(el, ".od-action-layout"));
      expect(rows.map((r) => r.dataset.added)).toEqual([
        "true",
        "false",
        "false",
        "false"
      ]);
      expect(
        rows.map((r) => r.querySelector(".od-action-state").textContent)
      ).toEqual(["Added", "Not added", "Not added", "Not added"]);
      // The manual steps are folded under Other ways.
      expect($(el, "details.od-action-other").open).toBe(false);

      // Leave Case out, then add to the rest.
      const caseCheck = $(
        el,
        'lightning-input.od-action-check[data-layout="Case-Case%20Layout"]'
      );
      caseCheck.checked = false;
      caseCheck.dispatchEvent(new CustomEvent("change"));
      click(el, "lightning-button.od-action-add");
      await settle();
      expect(addActionToLayouts).toHaveBeenCalledWith({
        layoutFullNames: [
          "Contact-Contact%20Layout",
          "Opportunity-Opportunity%20Layout"
        ]
      });
      expect($(el, "[data-deploy]").dataset.deploy).toBe("deploying");
      expect($(el, "lightning-button.od-action-add").disabled).toBe(true);

      jest.advanceTimersByTime(POLL_MS);
      await settle(10);
      expect($(el, "[data-deploy]").dataset.deploy).toBe("done");
      expect(getActionPlacement).toHaveBeenCalledTimes(2);
      expect($(el, ".od-step-state").textContent).toBe("Done");
      expect($(el, ".od-action-summary").textContent).toContain(
        "Every listed page layout has the Generate Document action (4 of 4)."
      );
      expect($(el, "lightning-button.od-action-add")).toBeNull();
    });

    it("counts the step as done when every layout has the action", async () => {
      getStatus.mockResolvedValue(DONE_STATUS);
      getActionPlacement.mockResolvedValue(
        PLACEMENTS.map((p) => ({ ...p, hasAction: true }))
      );
      const el = await mount();
      expect($(el, ".od-setup-progress").textContent).toBe("Setup complete");
    });

    it("shows a failed layout deployment", async () => {
      getActionPlacement.mockResolvedValue(PLACEMENTS);
      addActionToLayouts.mockResolvedValue("0Af000000000002AAA");
      getDeploymentStatus.mockResolvedValue("Failed: Layout is locked");
      const el = await mount();
      await goTo(el, "action");
      click(el, "lightning-button.od-action-add");
      await settle(10);
      expect($(el, "[data-deploy]").textContent).toBe(
        "The action was not added: Layout is locked"
      );
      expect($(el, ".od-step-state").textContent).toBe("Not done");
    });

    it("keeps the manual steps open when the layouts can't be checked", async () => {
      getActionPlacement.mockRejectedValue({
        body: { message: "You need Customize Application." }
      });
      const el = await mount();
      await goTo(el, "action");
      expect($(el, ".od-action-manual").textContent).toContain(
        "could not be checked from here"
      );
      expect($(el, "details.od-action-other").open).toBe(true);
      expect($(el, ".od-action-layouts")).toBeNull();
    });

    it("explains when none of the standard layouts exist", async () => {
      getActionPlacement.mockResolvedValue([]);
      const el = await mount();
      await goTo(el, "action");
      expect($(el, ".od-step-state").textContent).toBe("Check by hand");
      expect($(el, ".od-action-manual").textContent).toContain(
        "None of the standard page layouts"
      );
    });

    it("explains the list button with a link to each object", async () => {
      const el = await mount();
      await goTo(el, "action");
      const links = Array.from($$(el, "a.od-search-layout-link"));
      expect(links.map((a) => a.getAttribute("href"))).toEqual([
        "/lightning/setup/ObjectManager/Account/view",
        "/lightning/setup/ObjectManager/Contact/view",
        "/lightning/setup/ObjectManager/Opportunity/view",
        "/lightning/setup/ObjectManager/Case/view"
      ]);
      expect(el.shadowRoot.textContent).toContain("OD_Generate_Documents");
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
      await expect(el).toBeAccessible();
    });
  });

  describe("generation log", () => {
    it("shows the schedule and links to the retention settings", async () => {
      const el = await mount();
      await goTo(el, "maintenance");
      expect($(el, ".od-setup-step").dataset.step).toBe("maintenance");
      expect($(el, ".od-maintenance-summary").textContent).toBe(
        "Log maintenance is not scheduled."
      );
      expect($(el, ".od-maintenance-next")).toBeNull();
      const button = $(el, "lightning-button.od-schedule-maintenance");
      expect(button.label).toBe("Schedule daily");
      expect(button.disabled).toBe(false);
      expect($(el, ".od-step-state").textContent).toBe("Not done");
      // Retention is a setting now.
      expect($(el, "lightning-input.od-retention-days")).toBeNull();
      const opened = jest.fn();
      el.addEventListener("opensettings", (e) => opened(e.detail));
      $(el, ".od-log-settings").click();
      expect(opened).toHaveBeenCalledWith({ section: "log" });
      await expect(el).toBeAccessible();
    });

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
