import { createElement } from "lwc";
import OdStudioSettings from "c/odStudioSettings";
import saveSettings from "@salesforce/apex/ODTemplateController.saveSettings";
import sendTestEmail from "@salesforce/apex/ODTemplateController.sendTestEmail";

jest.mock(
  "@salesforce/apex/ODTemplateController.saveSettings",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODTemplateController.sendTestEmail",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const TEMPLATE = {
  id: "a00000000000001AAA",
  name: "Quote",
  description: "Customer quote",
  pageSize: "A4",
  orientation: "Portrait",
  marginMm: 20,
  fileNamePattern: "Quote-{{Name}}",
  preferredRenderer: "Auto",
  active: true
};

function mount(overrides = {}) {
  const el = createElement("c-od-studio-settings", { is: OdStudioSettings });
  el.templateInfo = { ...TEMPLATE, ...overrides };
  document.body.appendChild(el);
  return el;
}

const field = (el, name) =>
  el.shadowRoot.querySelector(`[data-field="${name}"]`);

describe("c-od-studio-settings", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("fills the form and keeps Save disabled until something changes", async () => {
    const el = mount();
    await flush();
    expect(field(el, "name").value).toBe("Quote");
    expect(field(el, "pageSize").value).toBe("A4");
    expect(field(el, "active").checked).toBe(true);
    expect(el.shadowRoot.querySelector(".od-save-settings").disabled).toBe(
      true
    );
  });

  it("fires pagesettings for page changes and saves API-named settings", async () => {
    saveSettings.mockResolvedValue(undefined);
    const el = mount();
    await flush();
    const pageHandler = jest.fn();
    const savedHandler = jest.fn();
    el.addEventListener("pagesettings", pageHandler);
    el.addEventListener("saved", savedHandler);

    field(el, "pageSize").dispatchEvent(
      new CustomEvent("change", { detail: { value: "Letter" } })
    );
    expect(pageHandler.mock.calls[0][0].detail.settings.pageSize).toBe(
      "Letter"
    );
    field(el, "marginMm").dispatchEvent(
      new CustomEvent("change", { detail: { value: "15" } })
    );
    field(el, "preferredRenderer").dispatchEvent(
      new CustomEvent("change", { detail: { value: "Native" } })
    );
    await flush();

    el.shadowRoot
      .querySelector(".od-save-settings")
      .dispatchEvent(new CustomEvent("click"));
    await flush();

    expect(saveSettings).toHaveBeenCalledWith({
      templateId: TEMPLATE.id,
      settings: {
        Name: "Quote",
        Description__c: "Customer quote",
        Page_Size__c: "Letter",
        Orientation__c: "Portrait",
        Margin_mm__c: 15,
        File_Name_Pattern__c: "Quote-{{Name}}",
        Preferred_Renderer__c: "Native",
        Active__c: true,
        Output_Format__c: "PDF",
        Email_Subject__c: null,
        Email_Body__c: null,
        Email_From_Address__c: null,
        Locked__c: false,
        Required_Permission__c: null
      }
    });
    expect(savedHandler.mock.calls[0][0].detail.settings.pageSize).toBe(
      "Letter"
    );
  });

  it("notes that the in-browser engine renders A3 as A4", async () => {
    const el = mount();
    await flush();
    field(el, "pageSize").dispatchEvent(
      new CustomEvent("change", { detail: { value: "A3" } })
    );
    await flush();
    expect(el.shadowRoot.querySelector(".od-a3-note")).not.toBeNull();
  });

  it("shows a readable error when saving fails", async () => {
    saveSettings.mockRejectedValue({ body: { message: "Name too long" } });
    const el = mount();
    await flush();
    field(el, "description").dispatchEvent(
      new CustomEvent("change", { detail: { value: "x" } })
    );
    await flush();
    el.shadowRoot
      .querySelector(".od-save-settings")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(
      el.shadowRoot.querySelector(".od-settings-error").textContent
    ).toContain("Name too long");
  });

  it("saves the output format and e-mail defaults", async () => {
    saveSettings.mockResolvedValue(undefined);
    const el = mount();
    await flush();
    expect(field(el, "outputFormat").value).toBeUndefined();
    field(el, "outputFormat").dispatchEvent(
      new CustomEvent("change", { detail: { value: "DOCX" } })
    );
    field(el, "emailSubject").dispatchEvent(
      new CustomEvent("change", { detail: { value: "Quote {{Name}}" } })
    );
    field(el, "emailBody").dispatchEvent(
      new CustomEvent("change", { detail: { value: "<p>Attached.</p>" } })
    );
    await flush();
    expect(el.shadowRoot.querySelector(".od-docx-note")).not.toBeNull();
    expect(field(el, "fileNamePattern").fieldLevelHelp).toContain(".docx");
    el.shadowRoot
      .querySelector(".od-save-settings")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(saveSettings.mock.calls[0][0].settings).toEqual(
      expect.objectContaining({
        Output_Format__c: "DOCX",
        Email_Subject__c: "Quote {{Name}}",
        Email_Body__c: "<p>Attached.</p>"
      })
    );
  });

  it("saves the From address and sends a test email from it", async () => {
    saveSettings.mockResolvedValue(undefined);
    sendTestEmail.mockResolvedValue(
      "Emailed to me@example.com from billing@example.com."
    );
    const el = mount({ emailFromAddress: "sales@example.com" });
    await flush();
    expect(field(el, "emailFromAddress").value).toBe("sales@example.com");
    field(el, "emailFromAddress").dispatchEvent(
      new CustomEvent("change", { detail: { value: " billing@example.com " } })
    );
    await flush();
    el.shadowRoot
      .querySelector(".od-send-test-email")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(sendTestEmail).toHaveBeenCalledWith({
      templateId: TEMPLATE.id,
      fromAddress: "billing@example.com"
    });
    const result = el.shadowRoot.querySelector(".od-test-email-result");
    expect(result.textContent).toBe(
      "Emailed to me@example.com from billing@example.com."
    );
    expect(result.classList).not.toContain("slds-text-color_error");

    el.shadowRoot
      .querySelector(".od-save-settings")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(saveSettings.mock.calls[0][0].settings).toEqual(
      expect.objectContaining({ Email_From_Address__c: "billing@example.com" })
    );
  });

  it("shows why a test email was not sent", async () => {
    sendTestEmail.mockRejectedValue({
      body: { message: "Email is switched off for this org." }
    });
    const el = mount();
    await flush();
    el.shadowRoot
      .querySelector(".od-send-test-email")
      .dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(sendTestEmail).toHaveBeenCalledWith({
      templateId: TEMPLATE.id,
      fromAddress: null
    });
    const result = el.shadowRoot.querySelector(".od-test-email-result");
    expect(result.textContent).toContain("switched off");
    expect(result.classList).toContain("slds-text-color_error");
  });

  describe("template access", () => {
    it("lets a template manager lock the template and restrict it", async () => {
      saveSettings.mockResolvedValue(undefined);
      const el = mount({ canEdit: true, canManageLocked: true });
      await flush();
      expect(field(el, "locked").disabled).toBe(false);
      const lock = field(el, "locked");
      lock.checked = true;
      lock.dispatchEvent(new CustomEvent("change"));
      field(el, "requiredPermission").dispatchEvent(
        new CustomEvent("change", {
          detail: { value: " Generate_HR_Documents " }
        })
      );
      await flush();
      el.shadowRoot
        .querySelector(".od-save-settings")
        .dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(saveSettings.mock.calls[0][0].settings).toEqual(
        expect.objectContaining({
          Locked__c: true,
          Required_Permission__c: "Generate_HR_Documents"
        })
      );
    });

    it("keeps the lock toggle disabled without Manage Locked Templates", async () => {
      const el = mount({ canEdit: true, canManageLocked: false });
      await flush();
      expect(field(el, "locked").disabled).toBe(true);
      expect(field(el, "name").disabled).toBe(false);
      expect(el.shadowRoot.querySelector(".od-settings-locked")).toBeNull();
    });

    it("shows a locked template read-only to users who can't change it", async () => {
      const el = mount({
        locked: true,
        canEdit: false,
        canManageLocked: false
      });
      await flush();
      expect(field(el, "locked").checked).toBe(true);
      expect(field(el, "name").disabled).toBe(true);
      expect(field(el, "requiredPermission").disabled).toBe(true);
      expect(
        el.shadowRoot.querySelector(".od-settings-locked").textContent
      ).toContain("locked");
      field(el, "description").dispatchEvent(
        new CustomEvent("change", { detail: { value: "x" } })
      );
      await flush();
      const save = el.shadowRoot.querySelector(".od-save-settings");
      expect(save.disabled).toBe(true);
      save.dispatchEvent(new CustomEvent("click"));
      await flush();
      expect(saveSettings).not.toHaveBeenCalled();
    });
  });
});
