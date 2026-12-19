import { createElement } from "lwc";
import OdEmailComposer from "c/odEmailComposer";
import getEmailDefaults from "@salesforce/apex/ODGenerateController.getEmailDefaults";
import emailDocument from "@salesforce/apex/ODGenerateController.emailDocument";
import sendEmailOnly from "@salesforce/apex/ODGenerateController.sendEmailOnly";

jest.mock(
  "@salesforce/apex/ODGenerateController.getEmailDefaults",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ODGenerateController.emailDocument",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/ODGenerateController.sendEmailOnly",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const GEN_ID = "a02000000000001AAA";
const DEFAULTS = {
  to: [
    { label: "Ada Lovelace", address: "ada@example.com" },
    { label: "Billing", address: "billing@example.com" }
  ],
  subject: "Your quote",
  body: "<p>Please find your quote attached.</p>"
};

async function settle(times = 4) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve();
  }
}

function mount() {
  const el = createElement("c-od-email-composer", { is: OdEmailComposer });
  el.generationId = GEN_ID;
  el.fileName = "Quote-Acme.pdf";
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => el.shadowRoot.querySelectorAll(sel);

function type(el, sel, text, key = "Enter") {
  const input = $(el, sel);
  input.value = text;
  input.dispatchEvent(new CustomEvent("input"));
  input.dispatchEvent(new KeyboardEvent("keydown", { key }));
}

describe("c-od-email-composer", () => {
  beforeEach(() => {
    getEmailDefaults.mockResolvedValue(DEFAULTS);
    emailDocument.mockResolvedValue(undefined);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("prefills the first suggestion, subject and body", async () => {
    const el = mount();
    await settle();
    expect(getEmailDefaults).toHaveBeenCalledWith({ generationId: GEN_ID });
    const pills = $(el, "lightning-pill-container.od-to-pills");
    expect(pills.items).toEqual([
      { label: "Ada Lovelace <ada@example.com>", name: "ada@example.com" }
    ]);
    const suggestions = $$(el, "lightning-button.od-suggestion");
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].label).toBe("Billing <billing@example.com>");
    expect($(el, "lightning-input.od-subject").value).toBe("Your quote");
    expect($(el, "lightning-input-rich-text.od-body").value).toBe(
      DEFAULTS.body
    );
    expect($(el, ".od-attachment").textContent).toContain("Quote-Acme.pdf");
    expect($(el, ".od-from")).toBeNull();
  });

  it("shows the org-wide From address", async () => {
    getEmailDefaults.mockResolvedValue({
      ...DEFAULTS,
      from: "sales@example.com"
    });
    const el = mount();
    await settle();
    expect($(el, ".od-from").textContent).toContain("sales@example.com");
  });

  it("says the email comes from the user when the org-wide address can't be used", async () => {
    getEmailDefaults.mockResolvedValue({
      ...DEFAULTS,
      from: null,
      fromProblem: '"billing@example.com" is not verified yet'
    });
    const el = mount();
    await settle();
    expect($(el, ".od-from").textContent).toBe(
      'From: you ("billing@example.com" is not verified yet)'
    );
  });

  it("adds a suggestion with one click", async () => {
    const el = mount();
    await settle();
    $(el, "lightning-button.od-suggestion").dispatchEvent(
      new CustomEvent("click")
    );
    await settle(1);
    expect(
      $(el, "lightning-pill-container.od-to-pills").items.map((i) => i.name)
    ).toEqual(["ada@example.com", "billing@example.com"]);
    expect($(el, "lightning-button.od-suggestion")).toBeNull();
  });

  it("turns typed addresses into pills and removes them", async () => {
    const el = mount();
    await settle();
    type(el, ".od-to-input", "x@example.com, y@example.com");
    await settle(1);
    let names = $(el, "lightning-pill-container.od-to-pills").items.map(
      (i) => i.name
    );
    expect(names).toEqual([
      "ada@example.com",
      "x@example.com",
      "y@example.com"
    ]);
    expect($(el, ".od-to-input").value).toBe("");

    $(el, "lightning-pill-container.od-to-pills").dispatchEvent(
      new CustomEvent("itemremove", {
        detail: { item: { name: "x@example.com" } }
      })
    );
    await settle(1);
    names = $(el, "lightning-pill-container.od-to-pills").items.map(
      (i) => i.name
    );
    expect(names).toEqual(["ada@example.com", "y@example.com"]);
  });

  it("sends with to, cc, subject and body and shows the sent state", async () => {
    const el = mount();
    const sent = jest.fn();
    el.addEventListener("sent", sent);
    await settle();
    $(el, "lightning-button.od-show-cc").dispatchEvent(
      new CustomEvent("click")
    );
    await settle(1);
    type(el, ".od-cc-input", "boss@example.com");
    const subject = $(el, "lightning-input.od-subject");
    subject.value = "Quote for Acme";
    subject.dispatchEvent(new CustomEvent("change"));
    await settle(1);

    $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
    await settle();
    expect(emailDocument).toHaveBeenCalledWith({
      generationId: GEN_ID,
      toAddresses: ["ada@example.com"],
      ccAddresses: ["boss@example.com"],
      subject: "Quote for Acme",
      body: DEFAULTS.body
    });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0][0].detail).toEqual({
      to: ["ada@example.com"],
      cc: ["boss@example.com"],
      subject: "Quote for Acme",
      message: null
    });
    const done = $(el, "[data-email-state='sent']");
    expect(done).not.toBeNull();
    expect($(el, ".od-sent-summary").textContent).toBe(
      "Sent to ada@example.com (cc boss@example.com)."
    );
  });

  it("sends with one click when the address was typed without Enter", async () => {
    getEmailDefaults.mockResolvedValue({ ...DEFAULTS, to: [] });
    const el = mount();
    await settle();
    const input = $(el, ".od-to-input");
    input.value = "typed@example.com";
    input.dispatchEvent(new CustomEvent("input"));
    await settle(1);

    // Pressing Send must not move focus out of the input (that blur would add a
    // pill, grow the form and move Send before the click lands).
    const send = $(el, "lightning-button.od-send");
    const mousedown = new MouseEvent("mousedown", {
      bubbles: true,
      composed: true,
      cancelable: true
    });
    send.dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);

    // Blur still commits the typed text, and Send still sends afterwards.
    input.dispatchEvent(new CustomEvent("blur"));
    await settle(1);
    expect(
      $(el, "lightning-pill-container.od-to-pills").items.map((i) => i.name)
    ).toEqual(["typed@example.com"]);
    send.dispatchEvent(new CustomEvent("click"));
    await settle();
    expect(emailDocument).toHaveBeenCalledTimes(1);
    expect(emailDocument.mock.calls[0][0].toAddresses).toEqual([
      "typed@example.com"
    ]);
    expect($(el, "[data-email-state='sent']")).not.toBeNull();
  });

  it("blocks sending to an invalid address", async () => {
    const el = mount();
    await settle();
    type(el, ".od-to-input", "not-an-address");
    await settle(1);
    const pill = $(el, "lightning-pill-container.od-to-pills").items[1];
    expect(pill.iconName).toBe("utility:warning");
    $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
    await settle();
    expect(emailDocument).not.toHaveBeenCalled();
    expect($(el, ".od-send-error").textContent).toContain("not-an-address");
  });

  it("needs a recipient and a subject", async () => {
    getEmailDefaults.mockResolvedValue({ to: [], subject: "", body: "" });
    const el = mount();
    await settle();
    $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
    await settle();
    expect($(el, ".od-send-error").textContent).toBe(
      "Add at least one recipient."
    );
    type(el, ".od-to-input", "a@example.com");
    await settle(1);
    $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
    await settle();
    expect($(el, ".od-send-error").textContent).toBe("Add a subject.");
    expect(emailDocument).not.toHaveBeenCalled();
  });

  it("shows a readable error when sending fails", async () => {
    emailDocument.mockRejectedValue({
      body: { message: "Email deliverability is set to System email only." }
    });
    const el = mount();
    await settle();
    $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
    await settle();
    expect($(el, ".od-send-error").textContent).toBe(
      "The e-mail was not sent: Email deliverability is set to System email only."
    );
    expect($(el, "[data-email-state='sent']")).toBeNull();
  });

  it("still works when the defaults cannot load", async () => {
    getEmailDefaults.mockRejectedValue(new Error("no access"));
    const el = mount();
    await settle();
    expect($(el, ".od-load-error").textContent).toContain("no access");
    type(el, ".od-to-input", "a@example.com");
    const subject = $(el, "lightning-input.od-subject");
    subject.value = "Hello";
    subject.dispatchEvent(new CustomEvent("change"));
    $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
    await settle();
    expect(emailDocument).toHaveBeenCalled();
  });

  it("fires cancel", async () => {
    const el = mount();
    const cancel = jest.fn();
    el.addEventListener("cancel", cancel);
    await settle();
    $(el, "lightning-button.od-cancel-email").dispatchEvent(
      new CustomEvent("click")
    );
    expect(cancel).toHaveBeenCalled();
  });

  describe("email only", () => {
    function mountEmailOnly() {
      const el = createElement("c-od-email-composer", { is: OdEmailComposer });
      el.emailOnly = true;
      el.generationId = GEN_ID;
      el.fileName = "Reminder.pdf";
      document.body.appendChild(el);
      return el;
    }

    it("hides the message field and the attachment, and says the template is the message", async () => {
      const el = mountEmailOnly();
      await settle();
      expect($(el, "lightning-input-rich-text.od-body")).toBeNull();
      expect($(el, ".od-attachment")).toBeNull();
      expect($(el, ".od-email-only-note").textContent).toContain(
        "The message is the template"
      );
    });

    it("sends with sendEmailOnly, not emailDocument, and reports the subject", async () => {
      sendEmailOnly.mockResolvedValue("Generated the email Reminder.");
      const el = mountEmailOnly();
      const sent = jest.fn();
      el.addEventListener("sent", sent);
      await settle();
      $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
      await settle();
      expect(emailDocument).not.toHaveBeenCalled();
      expect(sendEmailOnly).toHaveBeenCalledWith({
        generationId: GEN_ID,
        toAddresses: ["ada@example.com"],
        ccAddresses: [],
        subject: "Your quote"
      });
      expect(sent.mock.calls[0][0].detail).toEqual({
        to: ["ada@example.com"],
        cc: [],
        subject: "Your quote",
        message: "Generated the email Reminder."
      });
    });

    it("shows the server's reason when the email can't be sent", async () => {
      sendEmailOnly.mockRejectedValue({
        body: { message: "Email is turned off in this org." }
      });
      const el = mountEmailOnly();
      const sent = jest.fn();
      el.addEventListener("sent", sent);
      await settle();
      $(el, "lightning-button.od-send").dispatchEvent(new CustomEvent("click"));
      await settle();
      expect(sent).not.toHaveBeenCalled();
      expect($(el, ".od-send-error").textContent).toBe(
        "The e-mail was not sent: Email is turned off in this org."
      );
    });
  });
});
