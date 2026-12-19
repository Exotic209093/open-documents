import { createElement } from "lwc";
import OdStudioStatusBar, { saveStatus } from "c/odStudioStatusBar";
import { problemList } from "c/odStudioProblems";

const flush = () => Promise.resolve();

function mount(props = {}) {
  const el = createElement("c-od-studio-status-bar", { is: OdStudioStatusBar });
  Object.assign(el, { saveState: "idle", ...props });
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const PROBLEMS = problemList({
  errors: [{ message: "Unclosed {{#each}}", line: 7, column: 3 }],
  warnings: [
    { message: "Unknown field", source: "html", severity: "warning" },
    {
      message: "Grid is not supported",
      source: "css",
      line: 2,
      column: 1,
      severity: "info"
    }
  ]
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
    expect(saveStatus({ saveState: "conflict" }).title).toMatch(/status bar/);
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

describe("c-od-studio-status-bar", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.useRealTimers();
  });

  it("shows no problems, the save state, page count, caret, page setup and version", () => {
    const el = mount({
      problems: [],
      hasDraft: true,
      pageCount: 3,
      caret: { line: 4, column: 12 },
      pageSetup: "A4 portrait, 20 mm margins",
      versionNumber: 5
    });
    expect($(el, ".od-problems").textContent).toContain("No problems");
    expect($(el, ".od-problems").getAttribute("aria-expanded")).toBe("false");
    expect($(el, ".od-save-state").textContent).toContain("Draft");
    expect($(el, ".od-page-count").textContent).toBe("3 pages");
    expect($(el, ".od-caret").textContent).toBe("Ln 4, Col 12");
    expect($(el, ".od-page-setup").textContent).toContain("A4 portrait");
    expect($(el, ".od-version").textContent).toContain("Version 5");
    expect($(el, 'slot[name="data"]')).not.toBeNull();
  });

  it("leaves out page, caret and version until they are known", () => {
    const el = mount();
    expect($(el, ".od-page-count")).toBeNull();
    expect($(el, ".od-caret")).toBeNull();
    expect($(el, ".od-version")).toBeNull();
  });

  it("counts problems and lists them, errors first, with a way to each place", async () => {
    const el = mount({ problems: PROBLEMS });
    const button = $(el, ".od-problems");
    expect(button.textContent).toContain("3 problems");
    expect(button.title).toBe("1 error, 1 warning, 1 note");
    expect($(el, '[role="status"]').textContent).toBe(
      "1 error, 1 warning, 1 note"
    );
    button.click();
    await flush();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect($(el, ".od-problem-title").textContent).toBe("Problems (3)");
    const rows = $$(el, ".od-problem");
    expect(rows.map((r) => r.dataset.severity)).toEqual([
      "error",
      "warning",
      "info"
    ]);
    const go = $$(el, ".od-problem-go");
    expect(go.map((b) => b.textContent.trim())).toEqual([
      "Go to line 7",
      "Go to line 2 of the CSS"
    ]);
    expect($(el, ".od-native-info")).not.toBeNull();

    const onGoto = jest.fn();
    el.addEventListener("goto", onGoto);
    go[1].click();
    await flush();
    expect(onGoto.mock.calls[0][0].detail).toEqual({
      source: "css",
      line: 2,
      column: 1
    });
    expect($(el, ".od-problem-list")).toBeNull();
  });

  it("closes the list on Escape and returns focus to the button", async () => {
    const el = mount({ problems: PROBLEMS });
    el.openProblems();
    await flush();
    const list = $(el, ".od-problem-list");
    expect(el.shadowRoot.activeElement).toBe(list);
    list.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    await flush();
    expect($(el, ".od-problem-list")).toBeNull();
    expect(el.shadowRoot.activeElement).toBe($(el, ".od-problems"));
  });

  it("says so when the list is empty", async () => {
    const el = mount({ problems: [] });
    $(el, ".od-problems").click();
    await flush();
    expect($(el, ".od-problem-empty")).not.toBeNull();
  });

  it("announces save state changes politely and offers Retry after a failure", async () => {
    const el = mount({ saveState: "saving" });
    const live = $(el, '[aria-live="polite"]');
    expect(live.textContent).toBe("Saving");
    el.saveState = "error";
    el.saveError = "Row locked";
    await flush();
    expect(live.textContent).toBe("Not saved: Row locked");
    expect($(el, ".od-save-state").title).toBe("Not saved: Row locked");
    const retry = jest.fn();
    el.addEventListener("retry", retry);
    $(el, ".od-retry-save").click();
    expect(retry).toHaveBeenCalledTimes(1);
    el.saveState = "saved";
    el.savedAt = new Date();
    await flush();
    expect($(el, ".od-retry-save")).toBeNull();
    expect($(el, ".od-save-state").textContent).toContain("Saved just now");
  });

  it("updates relative times while open", async () => {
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

  it("shows a save conflict with Review changes, Keep mine and Load theirs", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 19, 10, 0, 0));
    const el = mount({
      saveState: "conflict",
      conflict: {
        text: "Sam changed this draft.",
        who: "Sam",
        at: new Date(2026, 11, 19, 9, 58, 0).toISOString(),
        published: false,
        loading: false
      }
    });
    expect($(el, ".od-save-state")).toBeNull();
    const text = $(el, ".od-conflict-text");
    expect(text.getAttribute("role")).toBe("alert");
    expect(text.textContent.trim()).toBe(
      "Sam saved a newer draft 2 minutes ago. Autosave paused."
    );
    const events = ["reviewconflict", "keepmine", "loadtheirs"];
    const handlers = events.map((name) => {
      const fn = jest.fn();
      el.addEventListener(name, fn);
      return fn;
    });
    $(el, ".od-review-conflict").click();
    $(el, ".od-keep-mine").click();
    $(el, ".od-load-theirs").click();
    handlers.forEach((fn) => expect(fn).toHaveBeenCalledTimes(1));
  });

  it("disables the conflict choices while the newer version loads", async () => {
    const el = mount({
      saveState: "conflict",
      conflict: { text: "Someone changed this draft.", loading: true }
    });
    expect($(el, ".od-conflict-text").textContent.trim()).toBe(
      "Someone changed this draft. Autosave paused."
    );
    [".od-review-conflict", ".od-keep-mine", ".od-load-theirs"].forEach((sel) =>
      expect($(el, sel).disabled).toBe(true)
    );
  });

  it("opens Details from page setup and History from the version", () => {
    const el = mount({ pageSetup: "Letter", versionNumber: 2 });
    const onSetup = jest.fn();
    const onHistory = jest.fn();
    el.addEventListener("pagesetup", onSetup);
    el.addEventListener("history", onHistory);
    $(el, ".od-page-setup").click();
    $(el, ".od-version").click();
    expect(onSetup).toHaveBeenCalledTimes(1);
    expect(onHistory).toHaveBeenCalledTimes(1);
  });
});
