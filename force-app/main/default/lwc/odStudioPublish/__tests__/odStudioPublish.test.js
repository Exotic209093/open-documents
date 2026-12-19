import { createElement } from "lwc";
import OdStudioPublish, {
  MAX_NOTE,
  PROBLEMS_SHOWN,
  changeLine
} from "c/odStudioPublish";

const mockClose = jest.fn();
jest.mock("lightning/modal", () => {
  const { LightningElement } = require("lwc");
  return {
    __esModule: true,
    default: class extends LightningElement {
      close(result) {
        mockClose(result);
      }
    }
  };
});

const flush = () => Promise.resolve();

const BASE = {
  templateName: "Quote",
  versionNumber: 3,
  liveVersionNumber: 2,
  changes: [
    { label: "HTML", added: 3, removed: 1 },
    { label: "CSS", added: 1, removed: 0 }
  ],
  errors: [],
  warnings: [],
  showActivate: false,
  nothingToPublish: false
};

function mount(props = {}) {
  const el = createElement("c-od-studio-publish", { is: OdStudioPublish });
  Object.assign(el, BASE, props);
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));
const texts = (el, sel) => $$(el, sel).map((n) => n.textContent.trim());

async function typeNote(el, value) {
  const input = $(el, ".od-publish-note");
  input.value = value;
  input.dispatchEvent(new CustomEvent("change", { detail: { value } }));
  await flush();
}

describe("c-od-studio-publish", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    mockClose.mockReset();
  });

  it("formats change lines", () => {
    expect(changeLine({ label: "HTML", added: 1, removed: 2 })).toBe(
      "HTML · 1 line added, 2 removed"
    );
    expect(changeLine({ label: "CSS", added: 0, removed: 0 })).toBe(
      "CSS · 0 lines added, 0 removed"
    );
  });

  it("shows the counts against the live version", async () => {
    const el = mount();
    await flush();
    expect($(el, "lightning-modal-header").label).toBe("Publish version 3?");
    expect($(el, ".od-publish-name").textContent.trim()).toBe("Quote");
    expect($(el, ".od-publish-replaces").textContent).toBe(
      "This replaces version 2 for new documents. Previous versions stay in history."
    );
    expect(texts(el, ".od-publish-change")).toEqual([
      "HTML · 3 lines added, 1 removed",
      "CSS · 1 line added, 0 removed"
    ]);
    expect($(el, ".od-publish-ok").textContent).toContain("Validation passed.");
    expect($(el, ".od-publish-review")).toBeNull();
    expect($(el, ".od-publish-confirm").label).toBe("Publish version 3");
    expect($(el, ".od-publish-note").maxLength).toBe(MAX_NOTE);
    expect($(el, ".od-publish-note").required).toBe(true);
  });

  it("says when this is the first version", async () => {
    const el = mount({ liveVersionNumber: null, changes: [] });
    await flush();
    expect($(el, ".od-publish-replaces").textContent).toBe(
      "This becomes the first live version."
    );
    expect($(el, ".od-publish-changes")).toBeNull();
  });

  it("blocks publishing on errors and lists them", async () => {
    const el = mount({
      errors: ["Line 2, column 1: Missing {{/each}}."],
      warnings: ['Line 3, column 9: Unknown field "Bogus".']
    });
    await flush();
    expect(texts(el, ".od-publish-error")).toEqual([
      "Line 2, column 1: Missing {{/each}}."
    ]);
    expect(texts(el, ".od-publish-warning")).toHaveLength(1);
    expect($(el, ".od-publish-hint").textContent).toBe(
      "Resolve errors before publishing."
    );
    expect($(el, ".od-publish-confirm")).toBeNull();
    expect($(el, ".od-publish-note")).toBeNull();
    $(el, ".od-publish-review").click();
    expect(mockClose).toHaveBeenCalledWith({ action: "review" });
  });

  it("lists warnings and still publishes", async () => {
    const warnings = Array.from(
      { length: PROBLEMS_SHOWN + 2 },
      (_, i) => `Line ${i + 1}, column 1: Unknown field "F${i}".`
    );
    const el = mount({ warnings });
    await flush();
    const listed = texts(el, ".od-publish-warning");
    expect(listed).toHaveLength(PROBLEMS_SHOWN + 1);
    expect(listed[PROBLEMS_SHOWN]).toBe("…and 2 more.");
    expect($(el, ".od-publish-hint").textContent).toBe(
      "Unknown fields will render blank."
    );
    expect($(el, ".od-publish-review")).not.toBeNull();
    await typeNote(el, "Renamed the total");
    $(el, ".od-publish-confirm").click();
    expect(mockClose).toHaveBeenCalledWith({
      action: "publish",
      note: "Renamed the total",
      makeActive: false
    });
  });

  it("requires a note that is not blank", async () => {
    const el = mount();
    await flush();
    const input = $(el, ".od-publish-note");
    input.reportValidity = jest.fn();
    input.setCustomValidity = jest.fn();
    input.focus = jest.fn();
    $(el, ".od-publish-confirm").click();
    await typeNote(el, "   ");
    $(el, ".od-publish-confirm").click();
    expect(mockClose).not.toHaveBeenCalled();
    expect(input.setCustomValidity).toHaveBeenCalledWith(
      "Write what changed in this version."
    );
    expect(input.reportValidity).toHaveBeenCalled();
    expect(input.focus).toHaveBeenCalled();

    // Enter in the note publishes, with the note trimmed.
    await typeNote(el, "  Fixed the footer  ");
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", cancelable: true })
    );
    expect(mockClose).toHaveBeenCalledWith({
      action: "publish",
      note: "Fixed the footer",
      makeActive: false
    });
  });

  it("activates an inactive template on publish unless switched off", async () => {
    const el = mount({ showActivate: true });
    await flush();
    const toggle = $(el, ".od-publish-active");
    expect(toggle.label).toBe("Make available for generation");
    expect(toggle.checked).toBe(true);
    await typeNote(el, "First release");
    $(el, ".od-publish-confirm").click();
    expect(mockClose).toHaveBeenLastCalledWith({
      action: "publish",
      note: "First release",
      makeActive: true
    });

    toggle.checked = false;
    toggle.dispatchEvent(new CustomEvent("change"));
    await flush();
    $(el, ".od-publish-confirm").click();
    expect(mockClose).toHaveBeenLastCalledWith(
      expect.objectContaining({ makeActive: false })
    );
  });

  it("hides the switch when errors block publishing", async () => {
    const el = mount({ showActivate: true, errors: ["Bad tag."] });
    await flush();
    expect($(el, ".od-publish-active")).toBeNull();
  });

  it("cancels without a result", async () => {
    const el = mount();
    await flush();
    $(el, ".od-publish-cancel").click();
    expect(mockClose).toHaveBeenCalledWith(undefined);
  });

  it("offers only Close with nothing to publish", async () => {
    const el = mount({ nothingToPublish: true });
    await flush();
    expect($(el, "lightning-modal-header").label).toBe("Nothing to publish");
    expect($(el, ".od-publish-nothing").textContent).toContain(
      "The draft matches the live version"
    );
    expect($(el, ".od-publish-confirm")).toBeNull();
    expect($(el, ".od-publish-cancel")).toBeNull();
    expect($(el, ".od-publish-note")).toBeNull();
    $(el, ".od-publish-close").click();
    expect(mockClose).toHaveBeenCalledWith(undefined);
  });
  it("warns about a failed test run but still offers Publish", async () => {
    const el = mount({
      testRun: {
        text: "1 of 3 test records failed in the last test run.",
        failed: true,
        warn: false,
        stale: false
      }
    });
    await flush();
    const note = $(el, ".od-publish-tests");
    expect(note.className).toContain("od-publish-tests_failed");
    expect(note.textContent).toContain(
      "1 of 3 test records failed in the last test run."
    );
    expect(note.textContent).toContain("You can still publish this version.");
    expect($(el, ".od-publish-confirm")).not.toBeNull();
    await typeNote(el, "Ship it");
    $(el, ".od-publish-confirm").click();
    expect(mockClose).toHaveBeenCalledWith(
      expect.objectContaining({ action: "publish", note: "Ship it" })
    );
  });

  it("shows a passed or stale run, and nothing without a run", async () => {
    const el = mount({
      testRun: {
        text: "All 2 test records passed in the last test run.",
        failed: false,
        warn: false,
        stale: false
      }
    });
    await flush();
    expect($(el, ".od-publish-tests").className).toContain(
      "od-publish-tests_ok"
    );
    el.testRun = {
      text: "All 2 test records passed in the last test run, before your latest changes.",
      failed: false,
      warn: false,
      stale: true
    };
    await flush();
    expect($(el, ".od-publish-tests").className).toContain(
      "od-publish-tests_warn"
    );
    el.testRun = null;
    await flush();
    expect($(el, ".od-publish-tests")).toBeNull();
  });
});
