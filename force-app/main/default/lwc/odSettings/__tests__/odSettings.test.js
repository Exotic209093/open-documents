import { createElement } from "lwc";
import OdSettings, {
  POLL_LIMIT,
  POLL_MS,
  customisedSections,
  parseDomains
} from "c/odSettings";
import getStatus from "@salesforce/apex/ODSetupController.getStatus";
import saveSettings from "@salesforce/apex/ODSetupController.saveSettings";
import getDeploymentStatus from "@salesforce/apex/ODSetupController.getDeploymentStatus";
import testHostedConnection from "@salesforce/apex/ODSetupController.testHostedConnection";

jest.mock(
  "@salesforce/apex/ODSetupController.getStatus",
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

async function settle(times = 6) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

async function mount(props = {}) {
  const el = createElement("c-od-settings", { is: OdSettings });
  Object.assign(el, props);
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

describe("c-od-settings", () => {
  beforeEach(() => {
    getStatus.mockResolvedValue(STATUS);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  const states = (el) =>
    Array.from($$(el, "lightning-vertical-navigation-item-icon")).map(
      (i) => `${i.name}:${i.dataset.state}`
    );

  it("lists the four sections as Default or Customised and opens Branding first", async () => {
    const el = await mount();
    expect(states(el)).toEqual([
      "branding:default",
      "rendering:default",
      "email:default",
      "log:default"
    ]);
    expect(
      Array.from($$(el, "lightning-vertical-navigation-item-icon")).map(
        (i) => i.label
      )
    ).toEqual(["Branding", "Rendering", "Email", "Generation log"]);
    expect($(el, ".od-settings-section").dataset.section).toBe("branding");
    expect($(el, ".od-section-state").textContent).toBe("Default");
  });

  it("opens the section it is given and tells the page when another is chosen", async () => {
    const el = await mount({ section: "email" });
    expect($(el, ".od-settings-section").dataset.section).toBe("email");
    expect($(el, "lightning-input.od-email-from")).not.toBeNull();

    const changed = jest.fn();
    el.addEventListener("sectionchange", changed);
    await goTo(el, "log");
    expect(changed.mock.calls[0][0].detail).toEqual({ section: "log" });
    expect($(el, "lightning-input.od-retention-days")).not.toBeNull();

    // An unknown section is ignored.
    el.section = "nope";
    await settle(1);
    expect($(el, ".od-settings-section").dataset.section).toBe("log");
    el.section = "rendering";
    await settle(1);
    expect($(el, ".od-settings-section").dataset.section).toBe("rendering");
  });

  it("marks changed sections Customised", () => {
    expect(customisedSections(STATUS.settings)).toEqual({
      branding: false,
      rendering: false,
      email: false,
      log: false
    });
    expect(
      customisedSections({
        brandCompanyName: "Contoso",
        publishEvents: false,
        emailAllowedDomains: "example.com",
        retentionDays: 365
      })
    ).toEqual({ branding: true, rendering: true, email: true, log: true });
    expect(customisedSections({ abandonedAfterMinutes: 30 }).log).toBe(true);
    expect(customisedSections(null).log).toBe(false);
  });

  it("explains when the user can't change settings", async () => {
    getStatus.mockRejectedValue({
      body: { message: "You don't have access to ODSetupController." }
    });
    const el = await mount();
    expect($(el, ".od-settings-error").textContent).toContain(
      "Settings are for Open Documents admins."
    );
    expect($(el, "lightning-vertical-navigation")).toBeNull();
  });

  it("tells the page after a save so the setup card updates", async () => {
    saveSettings.mockResolvedValue("0Af000000000009AAA");
    getDeploymentStatus.mockResolvedValue("Succeeded");
    const el = await mount();
    const saved = jest.fn();
    el.addEventListener("saved", saved);
    click(el, "lightning-button.od-save-branding");
    await settle(10);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  describe("branding", () => {
    it("shows the resolved branding with a sample swatch", async () => {
      const el = await mount();
      await goTo(el, "branding");
      expect($(el, ".od-settings-section").dataset.section).toBe("branding");
      expect($(el, ".od-swatch").getAttribute("style")).toContain(
        "background-color: #0176d3"
      );
      expect($(el, ".od-brand-name").textContent).toContain(
        "Northwind Traders"
      );
      expect($(el, ".od-brand").textContent).toContain("Salesforce defaults");
      expect($(el, ".od-brand-intro").textContent).toContain(
        "through the {{$Brand.*}} tags."
      );
    });

    it("saves overrides and polls the deployment until it succeeds", async () => {
      jest.useFakeTimers();
      saveSettings.mockResolvedValue("0Af000000000001AAA");
      getDeploymentStatus
        .mockResolvedValueOnce("Pending")
        .mockResolvedValueOnce("Succeeded");
      const el = await mount();
      await goTo(el, "branding");
      setValue(el, "lightning-input.od-brand-color", "#1b5e20");
      setValue(el, "lightning-input.od-brand-company", "  Northwind  ");
      setValue(el, "lightning-input.od-brand-logo-url", "/resource/logo");
      click(el, "lightning-button.od-save-branding");
      await settle();
      expect(saveSettings).toHaveBeenCalledWith({
        values: {
          brandPrimaryColor: "#1b5e20",
          brandLogoUrl: "/resource/logo",
          brandCompanyName: "Northwind"
        }
      });
      expect(getDeploymentStatus).toHaveBeenCalledWith({
        deploymentId: "0Af000000000001AAA"
      });
      expect($(el, "[data-deploy]").dataset.deploy).toBe("deploying");
      expect($(el, "lightning-button.od-save-branding").disabled).toBe(true);

      jest.advanceTimersByTime(POLL_MS);
      await settle(10);
      expect(getDeploymentStatus).toHaveBeenCalledTimes(2);
      expect($(el, "[data-deploy]").dataset.deploy).toBe("done");
      expect($(el, "[data-deploy]").textContent).toContain("Saved in");
      expect(getStatus).toHaveBeenCalledTimes(2);
    });

    it("shows a failed deployment", async () => {
      saveSettings.mockResolvedValue("0Af000000000001AAA");
      getDeploymentStatus.mockResolvedValue("Failed: Invalid colour");
      const el = await mount();
      await goTo(el, "branding");
      click(el, "lightning-button.od-clear-branding");
      await settle(10);
      expect(saveSettings).toHaveBeenCalledWith({
        values: {
          brandPrimaryColor: null,
          brandLogoUrl: null,
          brandCompanyName: null
        }
      });
      expect($(el, "[data-deploy]").textContent).toBe(
        "The settings were not saved: Invalid colour"
      );
    });

    it("gives up polling after the limit", async () => {
      jest.useFakeTimers();
      saveSettings.mockResolvedValue("0Af000000000001AAA");
      getDeploymentStatus.mockResolvedValue("Pending");
      const el = await mount();
      await goTo(el, "branding");
      click(el, "lightning-button.od-save-branding");
      await settle();
      for (let i = 0; i < POLL_LIMIT; i++) {
        jest.advanceTimersByTime(POLL_MS);
        // eslint-disable-next-line no-await-in-loop
        await settle(3);
      }
      expect(getDeploymentStatus).toHaveBeenCalledTimes(POLL_LIMIT);
      expect($(el, "[data-deploy]").textContent).toContain(
        "taking longer than usual"
      );
    });

    it("checks the colour and logo before saving", async () => {
      const el = await mount();
      await goTo(el, "branding");
      setValue(el, "lightning-input.od-brand-color", "blue");
      click(el, "lightning-button.od-save-branding");
      await settle(1);
      expect(saveSettings).not.toHaveBeenCalled();
      expect($(el, "[data-deploy]").textContent).toContain("#1b5e20");
      setValue(el, "lightning-input.od-brand-color", "");
      setValue(el, "lightning-input.od-brand-logo-url", "http://x.test/a.png");
      click(el, "lightning-button.od-save-branding");
      await settle(1);
      expect(saveSettings).not.toHaveBeenCalled();
      expect($(el, "[data-deploy]").textContent).toContain("https://");
    });
  });

  describe("rendering", () => {
    it("needs a Named Credential to switch the hosted renderer on", async () => {
      const el = await mount();
      await goTo(el, "rendering");
      expect($(el, "lightning-input.od-named-credential").disabled).toBe(true);
      expect($(el, "lightning-button.od-test-connection").disabled).toBe(true);
      const toggle = $(el, "lightning-input.od-hosted");
      toggle.checked = true;
      toggle.dispatchEvent(new CustomEvent("change"));
      await settle(1);
      expect($(el, "lightning-input.od-named-credential").disabled).toBe(false);
      click(el, "lightning-button.od-save-rendering");
      await settle(1);
      expect(saveSettings).not.toHaveBeenCalled();
      expect($(el, "[data-deploy]").textContent).toContain("Named Credential");
      expect($(el, ".od-hosted-warning")).toBeNull();
    });

    it("warns when the hosted renderer is on without a Named Credential", async () => {
      getStatus.mockResolvedValue({
        ...STATUS,
        settings: { ...STATUS.settings, hostedEnabled: true }
      });
      const el = await mount();
      await goTo(el, "rendering");
      expect($(el, ".od-hosted-warning").textContent).toContain(
        "no Named Credential"
      );
    });

    it("saves rendering settings", async () => {
      saveSettings.mockResolvedValue("0Af000000000002AAA");
      getDeploymentStatus.mockResolvedValue("Succeeded");
      const el = await mount();
      await goTo(el, "rendering");
      const toggle = $(el, "lightning-input.od-hosted");
      toggle.checked = true;
      toggle.dispatchEvent(new CustomEvent("change"));
      await settle(1);
      setValue(el, "lightning-input.od-named-credential", "OD_Renderer");
      click(el, "lightning-button.od-save-rendering");
      await settle(10);
      expect(saveSettings).toHaveBeenCalledWith({
        values: {
          hostedEnabled: true,
          namedCredential: "OD_Renderer",
          warnOnNativeFallback: true,
          publishEvents: true
        }
      });
      expect($(el, "[data-deploy]").dataset.deploy).toBe("done");
    });

    it("turns generation events off", async () => {
      saveSettings.mockResolvedValue("0Af000000000003AAA");
      getDeploymentStatus.mockResolvedValue("Succeeded");
      const el = await mount();
      await goTo(el, "rendering");
      const events = $(el, "lightning-input.od-publish-events");
      expect(events.checked).toBe(true);
      events.checked = false;
      events.dispatchEvent(new CustomEvent("change"));
      await settle(1);
      click(el, "lightning-button.od-save-rendering");
      await settle(10);
      expect(saveSettings).toHaveBeenCalledWith({
        values: {
          hostedEnabled: false,
          namedCredential: null,
          warnOnNativeFallback: true,
          publishEvents: false
        }
      });
    });

    it("tests the saved connection", async () => {
      getStatus.mockResolvedValue({
        ...STATUS,
        settings: {
          ...STATUS.settings,
          hostedEnabled: true,
          namedCredential: "OD_Renderer"
        }
      });
      testHostedConnection.mockResolvedValue({
        ok: true,
        status: 200,
        ms: 84,
        message: "Docify 1.2.0"
      });
      const el = await mount();
      await goTo(el, "rendering");
      click(el, "lightning-button.od-test-connection");
      await settle();
      expect($(el, ".od-test-result").textContent).toBe(
        "Connected in 84 ms: Docify 1.2.0"
      );
      expect($(el, ".od-test-result").classList).toContain(
        "slds-text-color_success"
      );

      testHostedConnection.mockResolvedValue({
        ok: false,
        status: 401,
        ms: 30,
        message: "Unauthorized"
      });
      click(el, "lightning-button.od-test-connection");
      await settle();
      expect($(el, ".od-test-result").textContent).toBe(
        "Not connected (HTTP 401): Unauthorized"
      );
    });
  });

  describe("email", () => {
    it("shows deliverability and the saved email settings", async () => {
      getStatus.mockResolvedValue({
        ...STATUS,
        emailDeliverability: false,
        settings: {
          ...STATUS.settings,
          emailFromAddress: "billing@example.com",
          emailAllowedDomains: "example.com, .partner.org",
          emailFromAutomation: false,
          emailLogActivity: true
        }
      });
      const el = await mount();
      // Deliverability is explained on the step but never makes it "Not done".
      expect(states(el)).toContain("email:custom");
      await goTo(el, "email");
      expect($(el, ".od-email-note").textContent).toContain("deliverability");
      expect($(el, "lightning-input.od-email-from").value).toBe(
        "billing@example.com"
      );
      expect($(el, "lightning-textarea.od-email-domains").value).toBe(
        "example.com, .partner.org"
      );
      expect($(el, "lightning-input.od-email-automation").checked).toBe(false);
      expect($(el, "lightning-input.od-email-activity").checked).toBe(true);
    });

    it("saves the allowed domains and the automation switch", async () => {
      saveSettings.mockResolvedValue("0Af000000000003AAA");
      getDeploymentStatus.mockResolvedValue("Succeeded");
      const el = await mount();
      await goTo(el, "email");
      expect($(el, ".od-email-ok")).not.toBeNull();
      setValue(
        el,
        "lightning-textarea.od-email-domains",
        " Example.com;\n.Partner.org, example.com "
      );
      const automation = $(el, "lightning-input.od-email-automation");
      expect(automation.checked).toBe(true);
      automation.checked = false;
      automation.dispatchEvent(new CustomEvent("change"));
      setValue(el, "lightning-input.od-email-from", " billing@example.com ");
      await settle(1);
      click(el, "lightning-button.od-save-email");
      await settle(10);
      expect(saveSettings).toHaveBeenCalledWith({
        values: {
          emailFromAddress: "billing@example.com",
          emailAllowedDomains: "example.com, .partner.org",
          emailFromAutomation: false,
          emailLogActivity: false
        }
      });
      expect($(el, "[data-deploy]").dataset.deploy).toBe("done");
    });

    it("clears the domain list to allow any domain", async () => {
      saveSettings.mockResolvedValue("0Af000000000004AAA");
      getDeploymentStatus.mockResolvedValue("Succeeded");
      getStatus.mockResolvedValue({
        ...STATUS,
        settings: { ...STATUS.settings, emailAllowedDomains: "example.com" }
      });
      const el = await mount();
      await goTo(el, "email");
      setValue(el, "lightning-textarea.od-email-domains", "  ");
      click(el, "lightning-button.od-save-email");
      await settle(10);
      expect(saveSettings.mock.calls[0][0].values).toEqual(
        expect.objectContaining({
          emailAllowedDomains: null,
          emailFromAutomation: true
        })
      );
    });

    it("checks the address and domains before saving", async () => {
      const el = await mount();
      await goTo(el, "email");
      setValue(el, "lightning-input.od-email-from", "billing");
      click(el, "lightning-button.od-save-email");
      await settle(1);
      expect(saveSettings).not.toHaveBeenCalled();
      expect($(el, "[data-deploy]").textContent).toContain("email address");

      setValue(el, "lightning-input.od-email-from", "");
      setValue(el, "lightning-textarea.od-email-domains", "example.com, nope");
      click(el, "lightning-button.od-save-email");
      await settle(1);
      expect(saveSettings).not.toHaveBeenCalled();
      expect($(el, "[data-deploy]").textContent).toContain('"nope"');
    });

    it("parses domain lists like the server", () => {
      expect(parseDomains(" A.com ;@b.org\n a.com ")).toEqual([
        "a.com",
        "b.org"
      ]);
      expect(parseDomains(null)).toEqual([]);
    });
  });

  describe("generation log", () => {
    it("shows the retention fields and that maintenance is not scheduled", async () => {
      getStatus.mockResolvedValue({
        ...STATUS,
        settings: { ...STATUS.settings, retentionDays: 365 }
      });
      const el = await mount();
      await goTo(el, "log");
      expect($(el, ".od-settings-section").dataset.section).toBe("log");
      expect($(el, "lightning-input.od-retention-days").value).toBe("365");
      expect($(el, "lightning-input.od-abandoned-minutes").value).toBe("60");
      expect($(el, ".od-log-maintenance").textContent).toContain(
        "Log maintenance is not scheduled"
      );
      expect($(el, ".od-section-state").textContent).toBe("Customised");
    });

    it("saves both fields, with blank retention meaning keep everything", async () => {
      saveSettings.mockResolvedValue("0Af000000000003AAA");
      getDeploymentStatus.mockResolvedValue("Succeeded");
      const el = await mount();
      await goTo(el, "log");
      setValue(el, "lightning-input.od-retention-days", " 90 ");
      setValue(el, "lightning-input.od-abandoned-minutes", "30");
      click(el, "lightning-button.od-save-log");
      await settle(10);
      expect(saveSettings).toHaveBeenCalledWith({
        values: { retentionDays: 90, abandonedAfterMinutes: 30 }
      });
      expect($(el, "[data-deploy]").dataset.deploy).toBe("done");

      saveSettings.mockClear();
      setValue(el, "lightning-input.od-retention-days", "");
      setValue(el, "lightning-input.od-abandoned-minutes", "");
      click(el, "lightning-button.od-save-log");
      await settle(10);
      expect(saveSettings).toHaveBeenCalledWith({
        values: { retentionDays: null, abandonedAfterMinutes: null }
      });
    });

    it("checks the numbers before saving", async () => {
      const el = await mount();
      await goTo(el, "log");
      setValue(el, "lightning-input.od-retention-days", "0");
      click(el, "lightning-button.od-save-log");
      await settle(1);
      expect(saveSettings).not.toHaveBeenCalled();
      expect($(el, "[data-deploy]").textContent).toContain("1 to 3,650 days");

      setValue(el, "lightning-input.od-retention-days", "30");
      setValue(el, "lightning-input.od-abandoned-minutes", "2.5");
      click(el, "lightning-button.od-save-log");
      await settle(1);
      expect(saveSettings).not.toHaveBeenCalled();
      expect($(el, "[data-deploy]").textContent).toContain("5 to 10,080");
    });
  });
});
