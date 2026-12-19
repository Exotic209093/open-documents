import { createElement } from "lwc";
import OdStudioHeader, {
  publishBlockedReason,
  stateChip
} from "c/odStudioHeader";

const flush = () => Promise.resolve();

function mount(props = {}) {
  const el = createElement("c-od-studio-header", { is: OdStudioHeader });
  Object.assign(el, {
    templateName: "Opportunity Quote",
    objectName: "Opportunity",
    liveVersion: 2,
    hasDraft: false,
    active: true,
    ready: true,
    saveState: "idle",
    ...props
  });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);

describe("stateChip", () => {
  it.each([
    [
      { liveVersion: null, hasDraft: false, active: false },
      "Not published",
      "draft",
      "Not published. Users can't generate with this template yet."
    ],
    [
      { liveVersion: null, hasDraft: true, active: true },
      "Not published",
      "draft",
      "Not published. Publish the draft so users can generate with it."
    ],
    [
      { liveVersion: 2, hasDraft: false, active: true },
      "Live v2",
      "live",
      "Users get version 2."
    ],
    [
      { liveVersion: 2, hasDraft: true, active: true },
      "Draft changes · v2 live",
      "changed",
      "Users get version 2. Your draft has changes that are not published."
    ],
    [
      { liveVersion: 3, hasDraft: false, active: false },
      "Inactive · v3",
      "inactive",
      "Inactive: users can't generate with this template. Version 3 is published."
    ],
    [
      { liveVersion: 3, hasDraft: true, active: false },
      "Inactive · draft changes",
      "inactive",
      "Inactive: users can't generate with this template. Version 3 is published. Your draft has changes that are not published."
    ]
  ])("%j reads %s", (input, label, tone, title) => {
    expect(stateChip(input)).toEqual(
      expect.objectContaining({ label, tone, title })
    );
  });

  it("prefixes Locked and its reason, with a lock icon", () => {
    const chip = stateChip({
      liveVersion: 2,
      hasDraft: false,
      active: true,
      locked: true
    });
    expect(chip.label).toBe("Locked · Live v2");
    expect(chip.icon).toBe("utility:lock");
    expect(chip.title).toBe(
      "Locked: only users with the Manage Locked Templates permission can change it. Users get version 2."
    );
  });
});

describe("publishBlockedReason", () => {
  const ok = {
    ready: true,
    readOnly: false,
    publishing: false,
    saveState: "idle",
    hasDraft: true
  };

  it("allows publishing a draft or unsaved changes", () => {
    expect(publishBlockedReason(ok)).toBeNull();
    expect(
      publishBlockedReason({ ...ok, hasDraft: false, saveState: "dirty" })
    ).toBeNull();
  });

  it.each([
    [{ ready: false }, /^The template is loading\.$/],
    [{ readOnly: true }, /locked/],
    [{ publishing: true }, /^Publishing…$/],
    [{ saveState: "conflict" }, /Choose a version in the status bar/],
    [{ hasDraft: false }, /^There are no changes to publish\.$/]
  ])("blocks %j", (change, reason) => {
    expect(publishBlockedReason({ ...ok, ...change })).toMatch(reason);
  });
});

describe("c-od-studio-header", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.useRealTimers();
  });

  it("shows the name, object and one state chip in one row", () => {
    const el = mount({ hasDraft: true, saveState: "idle" });
    expect($(el, ".od-title").textContent).toContain("Opportunity Quote");
    expect($(el, ".od-object").textContent).toBe("Opportunity");
    const chips = el.shadowRoot.querySelectorAll(".od-state-chip");
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toContain("Draft changes · v2 live");
    expect(chips[0].title).toBe(
      "Users get version 2. Your draft has changes that are not published."
    );
    expect($(el, ".od-save-state")).toBeNull();
  });

  it("counts unsaved edits as draft changes", async () => {
    const el = mount({ hasDraft: false });
    expect($(el, ".od-state-chip").textContent).toContain("Live v2");
    el.saveState = "dirty";
    await flush();
    expect($(el, ".od-state-chip").textContent).toContain("Draft changes");
  });

  it("disables Publish with the reason in its title", async () => {
    const el = mount({ hasDraft: false });
    const publish = $(el, ".od-publish");
    expect(publish.disabled).toBe(true);
    expect(publish.title).toBe("There are no changes to publish.");
    const handler = jest.fn();
    el.addEventListener("publish", handler);
    el.hasDraft = true;
    await flush();
    expect(publish.disabled).toBe(false);
    expect(publish.title).toBe("Publish this draft so users generate with it");
    publish.click();
    expect(handler).toHaveBeenCalledTimes(1);
    el.publishing = true;
    await flush();
    expect(publish.disabled).toBe(true);
    expect(publish.textContent).toContain("Publishing…");
  });

  it("switches between Visual, Code and Test with pressed states", async () => {
    const el = mount({ mode: "visual" });
    const [visual, code, test] = el.shadowRoot.querySelectorAll(".od-mode");
    expect(visual.getAttribute("aria-pressed")).toBe("true");
    expect(code.getAttribute("aria-pressed")).toBe("false");
    const handler = jest.fn();
    el.addEventListener("mode", handler);
    visual.click();
    expect(handler).not.toHaveBeenCalled();
    code.click();
    expect(handler.mock.calls[0][0].detail).toEqual({ mode: "code" });
    el.mode = "code";
    await flush();
    expect(code.getAttribute("aria-pressed")).toBe("true");
    expect(test.getAttribute("aria-pressed")).toBe("false");
    test.click();
    expect(handler.mock.calls[1][0].detail).toEqual({ mode: "test" });
    el.mode = "test";
    await flush();
    expect(test.getAttribute("aria-pressed")).toBe("true");
    expect(visual.getAttribute("aria-pressed")).toBe("false");
    expect(code.getAttribute("aria-pressed")).toBe("false");
  });

  it("toggles the preview", async () => {
    const el = mount({ previewOpen: true });
    const toggle = $(el, ".od-preview-toggle");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("Preview");
    const handler = jest.fn();
    el.addEventListener("preview", handler);
    toggle.click();
    expect(handler.mock.calls[0][0].detail).toEqual({ open: false });
    el.previewOpen = false;
    await flush();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.title).toBe("Show the preview");
  });

  it("fires back, refresh, history and commands", () => {
    const el = mount();
    const events = ["back", "refresh", "history", "commands"].map((name) => {
      const fn = jest.fn();
      el.addEventListener(name, fn);
      return fn;
    });
    $(el, ".od-back").click();
    $(el, ".od-refresh-preview").click();
    $(el, ".od-history").click();
    $(el, ".od-commands").click();
    events.forEach((fn) => expect(fn).toHaveBeenCalledTimes(1));
    expect($(el, ".od-commands").title).toBe("Command palette (Ctrl+K)");
  });

  it("turns template menu choices into events", () => {
    const el = mount();
    const fired = [];
    ["settings", "history", "importword"].forEach((name) =>
      el.addEventListener(name, () => fired.push(name))
    );
    const menu = $(el, ".od-template-menu");
    ["settings", "history", "importword", "other"].forEach((value) =>
      menu.dispatchEvent(new CustomEvent("select", { detail: { value } }))
    );
    expect(fired).toEqual(["settings", "history", "importword"]);
  });

  it("disables Import Word in the menu when importing is not allowed", () => {
    const el = mount({ importDisabled: true });
    const item = [
      ...el.shadowRoot.querySelectorAll("lightning-menu-item")
    ].find((i) => i.value === "importword");
    expect(item.disabled).toBe(true);
  });

  it("focuses Back on request", () => {
    const el = mount();
    const focus = jest.spyOn(HTMLElement.prototype, "focus");
    el.focusBack();
    expect(focus.mock.contexts).toContain($(el, ".od-back"));
    focus.mockRestore();
  });

  it("marks a locked template on the chip", () => {
    const el = mount({ locked: true, readOnly: true, hasDraft: true });
    const chip = $(el, ".od-lock-badge");
    expect(chip.textContent).toContain("Locked");
    expect($(el, ".od-publish").disabled).toBe(true);
    expect($(el, ".od-publish").title).toMatch(/locked/);
  });

  it("leaves out the view switch, preview controls and Import Word for a Word template", () => {
    const el = mount({ wordTemplate: true, hasDraft: true });
    expect($(el, ".od-modes")).toBeNull();
    expect($(el, ".od-preview-toggle")).toBeNull();
    expect($(el, ".od-refresh-preview")).toBeNull();
    expect($(el, 'lightning-menu-item[data-value="importword"]')).toBeNull();
    expect(
      Array.from(el.shadowRoot.querySelectorAll("lightning-menu-item")).map(
        (i) => i.value
      )
    ).toEqual(["settings", "history"]);
    expect($(el, ".od-history")).not.toBeNull();
    expect($(el, ".od-publish").disabled).toBe(false);
  });

  it("keeps Publish off for a reason given by the Studio", () => {
    const el = mount({
      wordTemplate: true,
      hasDraft: true,
      publishBlocked: "Fix the errors in the Word file first."
    });
    expect($(el, ".od-publish").disabled).toBe(true);
    expect($(el, ".od-publish").title).toBe(
      "Fix the errors in the Word file first."
    );
  });
});
