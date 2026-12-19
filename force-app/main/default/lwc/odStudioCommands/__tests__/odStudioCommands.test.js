import { createElement } from "lwc";
import OdStudioCommands, {
  filterCommands,
  studioCommands
} from "c/odStudioCommands";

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

const COMMANDS = [
  {
    id: "visual",
    group: "Editor",
    label: "Visual editor",
    icon: "utility:edit"
  },
  {
    id: "undo",
    group: "Editor",
    label: "Undo",
    icon: "utility:undo",
    shortcut: "Ctrl+Z",
    disabled: true,
    hint: "Nothing to undo."
  },
  {
    id: "save",
    group: "Editor",
    label: "Save now",
    icon: "utility:save",
    shortcut: "Ctrl+S"
  },
  {
    id: "publish",
    group: "Template",
    label: "Publish",
    icon: "utility:upload",
    shortcut: "Ctrl+Shift+Enter"
  }
];

// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(commands = COMMANDS) {
  const el = createElement("c-od-studio-commands", { is: OdStudioCommands });
  el.commands = commands;
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));
const search = (el) => $(el, ".od-command-search");
const active = (el) => $(el, '[role="option"][aria-selected="true"]');

function key(el, name) {
  search(el).dispatchEvent(
    new KeyboardEvent("keydown", { key: name, cancelable: true })
  );
  return flush();
}

async function type(el, value) {
  search(el).value = value;
  search(el).dispatchEvent(new CustomEvent("input"));
  await flush();
}

describe("c-od-studio-commands", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    mockClose.mockReset();
  });

  it("lists only New template in the gallery", () => {
    expect(studioCommands({ open: false }).map((c) => c.id)).toEqual(["new"]);
  });

  it("disables the editor views and Import Word for a Word template", () => {
    const byId = Object.fromEntries(
      studioCommands({ open: true, wordTemplate: true, hasDraft: true }).map(
        (c) => [c.id, c]
      )
    );
    ["visual", "html", "css", "test", "word"].forEach((id) => {
      expect(byId[id]).toEqual(
        expect.objectContaining({
          disabled: true,
          hint: "A Word template is edited in Word."
        })
      );
    });
    expect(byId.publish.disabled).toBe(false);
    expect(byId.history.disabled).toBe(false);
  });

  it("disables commands that can't run now, with the reason", () => {
    const byId = (state) =>
      Object.fromEntries(studioCommands(state).map((c) => [c.id, c]));
    const idle = byId({ open: true, hasLive: true });
    expect(idle.undo).toEqual(
      expect.objectContaining({ disabled: true, hint: "Nothing to undo." })
    );
    expect(idle.publish.disabled).toBe(true);
    expect(idle.compare.hint).toBe("There is no draft.");
    expect(idle.download.disabled).toBe(true);
    expect(idle.panel.label).toBe("Show side panel");
    expect(idle.refresh.label).toBe("Refresh preview");
    expect(idle.test.label).toBe("Test mode");
    expect(byId({ open: true, testing: true }).refresh.label).toBe("Run tests");

    const busy = byId({
      open: true,
      canUndo: true,
      hasDraft: true,
      hasLive: true,
      previewShown: true,
      panelOpen: true
    });
    expect(busy.undo.disabled).toBe(false);
    expect(busy.publish.disabled).toBe(false);
    expect(busy.compare.disabled).toBe(false);
    expect(busy.download.disabled).toBe(false);
    expect(busy.panel).toEqual(
      expect.objectContaining({ label: "Hide side panel", shortcut: "Ctrl+\\" })
    );

    const readOnly = byId({
      open: true,
      readOnly: true,
      canUndo: true,
      hasDraft: true
    });
    ["undo", "redo", "save", "publish", "word"].forEach((id) => {
      expect(readOnly[id]).toEqual(
        expect.objectContaining({
          disabled: true,
          hint: "You can't edit this template."
        })
      );
    });
    expect(byId({ open: true }).compare.hint).toBe("No version is live yet.");
  });

  it("filters by label or group, case-insensitively", () => {
    expect(filterCommands(COMMANDS, "PUB").map((c) => c.id)).toEqual([
      "publish"
    ]);
    expect(filterCommands(COMMANDS, "editor").map((c) => c.id)).toEqual([
      "visual",
      "undo",
      "save"
    ]);
    expect(filterCommands(COMMANDS, "  ")).toBe(COMMANDS);
  });

  it("opens with the search focused and the commands grouped", async () => {
    const el = mount();
    await flush();
    expect($(el, "lightning-modal-header").label).toBe("Command palette");
    const input = search(el);
    expect(el.shadowRoot.activeElement).toBe(input);
    // The modal focuses its title after opening: the first time, focus returns to the search.
    const header = $(el, "lightning-modal-header");
    input.blur();
    header.dispatchEvent(new CustomEvent("focusin"));
    expect(el.shadowRoot.activeElement).toBe(input);
    input.blur();
    header.dispatchEvent(new CustomEvent("focusin"));
    expect(el.shadowRoot.activeElement).not.toBe(input);
    input.focus();
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.placeholder).toBe("Search commands…");
    expect(
      $$(el, ".od-command-group").map((g) => g.textContent.trim())
    ).toEqual(["Editor", "Template"]);
    expect($$(el, ".od-command-label").map((n) => n.textContent)).toEqual([
      "Visual editor",
      "Undo",
      "Save now",
      "Publish"
    ]);
    expect($$(el, ".od-command-shortcut").map((n) => n.textContent)).toEqual([
      "Ctrl+Z",
      "Ctrl+S",
      "Ctrl+Shift+Enter"
    ]);
    // The first command is highlighted, and the search points at it.
    expect(active(el).dataset.id).toBe("visual");
    expect(input.getAttribute("aria-activedescendant")).toBe(active(el).id);
    expect(input.getAttribute("aria-controls")).toBe(
      $(el, ".od-command-list").id
    );
  });

  it("moves with the arrow keys, skipping disabled commands and wrapping", async () => {
    const el = mount();
    await flush();
    await key(el, "ArrowDown");
    expect(active(el).dataset.id).toBe("save");
    await key(el, "ArrowDown");
    expect(active(el).dataset.id).toBe("publish");
    await key(el, "ArrowDown");
    expect(active(el).dataset.id).toBe("visual");
    await key(el, "ArrowUp");
    expect(active(el).dataset.id).toBe("publish");
    expect(search(el).getAttribute("aria-activedescendant")).toBe(
      active(el).id
    );
  });

  it("runs the highlighted command with Enter", async () => {
    const el = mount();
    await flush();
    await type(el, "save");
    expect($$(el, '[role="option"]')).toHaveLength(1);
    await key(el, "Enter");
    expect(mockClose).toHaveBeenCalledWith("save");
  });

  it("runs a clicked command", async () => {
    const el = mount();
    await flush();
    $(el, '[data-id="publish"]').click();
    expect(mockClose).toHaveBeenCalledWith("publish");
  });

  it("shows disabled commands with their reason and never runs them", async () => {
    const el = mount();
    await flush();
    const undo = $(el, '[data-id="undo"]');
    expect(undo.getAttribute("aria-disabled")).toBe("true");
    expect(undo.textContent).toContain("Nothing to undo.");
    undo.click();
    await type(el, "undo");
    await key(el, "Enter");
    expect(mockClose).not.toHaveBeenCalled();
    // No enabled command is listed, so nothing is active.
    expect(search(el).getAttribute("aria-activedescendant") || "").toBe("");
  });

  it("keeps Ctrl+K from the browser while it is open", async () => {
    const el = mount();
    await flush();
    const event = new KeyboardEvent("keydown", {
      key: "k",
      ctrlKey: true,
      cancelable: true
    });
    search(el).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("says when nothing matches", async () => {
    const el = mount();
    await flush();
    await type(el, "zzz");
    expect($(el, ".od-command-list")).toBeNull();
    expect($(el, ".od-command-empty").textContent.trim()).toBe(
      "No matching commands."
    );
    await key(el, "Enter");
    expect(mockClose).not.toHaveBeenCalled();
  });
});
