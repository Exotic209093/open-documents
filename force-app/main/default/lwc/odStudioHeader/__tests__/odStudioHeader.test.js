import { createElement } from "lwc";
import OdStudioHeader, {
  publishBlockedReason,
  saveStatus,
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

describe("saveStatus", () => {
  const now = new Date(2026, 11, 19, 10, 0, 0);

  it("says when it saved, relative and without seconds", () => {
    const savedAt = new Date(2026, 11, 19, 9, 58, 0);
    const s = saveStatus({ saveState: "saved", savedAt }, now);
    expect(s.text).toBe("Saved 2 minutes ago");
    expect(s.announce).toBe("Saved");
    expect(s.title).toMatch(/^Draft saved /);
    expect(saveStatus({ saveState: "saved", savedAt: now }, now).text).toBe(
      "Saved just now"
    );
  });

  it("covers every state", () => {
    expect(saveStatus({ saveState: "dirty" }).text).toBe("Unsaved changes");
    expect(saveStatus({ saveState: "saving" }).text).toBe("Saving…");
    const error = saveStatus({ saveState: "error", saveError: "Row locked" });
    expect(error.text).toBe("Not saved");
    expect(error.announce).toBe("Not saved: Row locked");
    expect(error.tone).toBe("error");
    expect(saveStatus({ saveState: "conflict" }).text).toBe(
      "Not saved: changed elsewhere"
    );
    expect(saveStatus({ saveState: "idle", hasDraft: true }).text).toBe(
      "Draft"
    );
    expect(saveStatus({ saveState: "idle" }).text).toBe(
      "No unpublished changes"
    );
    const base = saveStatus({ saveState: "idle", baseVersion: 4 });
    expect(base.text).toBe("Showing v4");
    expect(base.title).toBe(
      "Showing version 4. Your first change starts a new draft."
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
    [{ saveState: "conflict" }, /Choose a version in the banner/],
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

  it("shows the name, object, one state chip and the save state in one row", () => {
    const el = mount({ hasDraft: true, saveState: "idle" });
    expect($(el, ".od-title").textContent).toContain("Opportunity Quote");
    expect($(el, ".od-object").textContent).toBe("Opportunity");
    const chips = el.shadowRoot.querySelectorAll(".od-state-chip");
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toContain("Draft changes · v2 live");
    expect(chips[0].title).toBe(
      "Users get version 2. Your draft has changes that are not published."
    );
    expect($(el, ".od-save-state").textContent).toContain("Draft");
  });

  it("counts unsaved edits as draft changes", async () => {
    const el = mount({ hasDraft: false });
    expect($(el, ".od-state-chip").textContent).toContain("Live v2");
    el.saveState = "dirty";
    await flush();
    expect($(el, ".od-state-chip").textContent).toContain("Draft changes");
  });

  it("announces save state changes politely, without the ticking time", async () => {
    const el = mount({ saveState: "saving" });
    const live = $(el, '[aria-live="polite"]');
    expect(live.textContent).toBe("Saving");
    el.saveState = "saved";
    el.savedAt = new Date();
    await flush();
    expect(live.textContent).toBe("Saved");
    expect($(el, ".od-save-state").textContent).toContain("Saved just now");
  });

  it("updates the relative save time while open", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 19, 10, 0, 0));
    const el = mount({
      saveState: "saved",
      savedAt: new Date(2026, 11, 19, 10, 0, 0)
    });
    expect($(el, ".od-save-state").textContent).toContain("Saved just now");
    // The 30 s tick moves the clock too: 10:02:30 + 30 s = 3 minutes after the save.
    jest.setSystemTime(new Date(2026, 11, 19, 10, 2, 30));
    jest.advanceTimersByTime(30000);
    await flush();
    expect($(el, ".od-save-state").textContent).toContain(
      "Saved 3 minutes ago"
    );
  });

  it("offers Retry after a failed save and fires retry", async () => {
    const el = mount({ saveState: "error", saveError: "Row locked" });
    const retry = jest.fn();
    el.addEventListener("retry", retry);
    expect($(el, ".od-save-state").title).toBe("Not saved: Row locked");
    $(el, ".od-retry-save").click();
    expect(retry).toHaveBeenCalledTimes(1);
    el.saveState = "saved";
    await flush();
    expect($(el, ".od-retry-save")).toBeNull();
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

  it("switches between Visual and Code with pressed states", async () => {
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
    // Test is a placeholder for now: announced as unavailable, fires nothing.
    expect(test.getAttribute("aria-disabled")).toBe("true");
    test.click();
    expect(handler).toHaveBeenCalledTimes(1);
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

  it("fires back, refresh and history", () => {
    const el = mount();
    const events = ["back", "refresh", "history"].map((name) => {
      const fn = jest.fn();
      el.addEventListener(name, fn);
      return fn;
    });
    $(el, ".od-back").click();
    $(el, ".od-refresh-preview").click();
    $(el, ".od-history").click();
    events.forEach((fn) => expect(fn).toHaveBeenCalledTimes(1));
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
});
