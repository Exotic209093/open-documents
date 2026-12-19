import { api } from "lwc";
import LightningModal from "lightning/modal";

/**
 * Commands whose label (or group) contains the query, in their given order.
 * @param {object[]} commands [{ id, label, group, icon, shortcut, hint, disabled }]
 * @param {string} query
 */
export function filterCommands(commands, query) {
  const q = String(query || "")
    .trim()
    .toLowerCase();
  const list = Array.isArray(commands) ? commands : [];
  if (!q) {
    return list;
  }
  return list.filter((c) =>
    `${c.label} ${c.group || ""}`.toLowerCase().includes(q)
  );
}

const WORD_HINT = "A Word template is edited in Word.";

/**
 * The Studio's commands, in display order: every header action and the views, or only New
 * template in the gallery. The Studio runs them by id (odTemplateStudio runCommand).
 * @param {object} state { open, readOnly, canUndo, canRedo, panelOpen, previewShown, hasDraft,
 *   hasLive, testing, wordTemplate }
 * @returns {object[]} [{ id, group, label, icon, shortcut, hint, disabled }]
 */
export function studioCommands(state = {}) {
  const command = (id, group, label, icon, extra = {}) => ({
    id,
    group,
    label,
    icon,
    shortcut: extra.shortcut || "",
    hint: extra.hint || "",
    disabled: !!extra.disabled
  });
  const newTemplate = command(
    "new",
    "Templates",
    "New template",
    "utility:add"
  );
  if (!state.open) {
    return [newTemplate];
  }
  const readOnly = !!state.readOnly;
  const editHint = readOnly ? "You can't edit this template." : "";
  // A Word template is edited in Word: the Studio has no editors or test mode for it.
  const inWord = { disabled: !!state.wordTemplate, hint: WORD_HINT };
  return [
    command("visual", "Editor", "Visual editor", "utility:edit", inWord),
    command("html", "Editor", "Edit HTML", "utility:insert_tag_field", inWord),
    command("css", "Editor", "Edit CSS", "utility:brush", inWord),
    command("test", "Editor", "Test mode", "utility:task", inWord),
    command("find", "Editor", "Find and replace", "utility:search", {
      shortcut: "Ctrl+F",
      ...inWord
    }),
    command("undo", "Editor", "Undo", "utility:undo", {
      shortcut: "Ctrl+Z",
      disabled: readOnly || !state.canUndo,
      hint: editHint || "Nothing to undo."
    }),
    command("redo", "Editor", "Redo", "utility:redo", {
      shortcut: "Ctrl+Shift+Z",
      disabled: readOnly || !state.canRedo,
      hint: editHint || "Nothing to redo."
    }),
    command("save", "Editor", "Save now", "utility:save", {
      shortcut: "Ctrl+S",
      disabled: readOnly,
      hint: editHint
    }),
    command(
      "refresh",
      "Preview",
      state.testing ? "Run tests" : "Refresh preview",
      "utility:refresh",
      { shortcut: "Ctrl+Enter" }
    ),
    command(
      "panel",
      "Preview",
      state.panelOpen ? "Hide side panel" : "Show side panel",
      "utility:preview",
      { shortcut: "Ctrl+\\" }
    ),
    command("download", "Preview", "Download test PDF", "utility:download", {
      disabled: !state.previewShown,
      hint: "Show the preview first."
    }),
    command("publish", "Template", "Publish", "utility:upload", {
      shortcut: "Ctrl+Shift+Enter",
      disabled: readOnly || !state.hasDraft,
      hint: editHint || "There are no changes to publish."
    }),
    command(
      "compare",
      "Template",
      "Compare draft with live version",
      "utility:merge",
      {
        disabled: !state.hasLive || !state.hasDraft,
        hint: state.hasLive ? "There is no draft." : "No version is live yet."
      }
    ),
    command("problems", "Template", "Review problems", "utility:warning"),
    command("details", "Template", "Template settings", "utility:settings"),
    command("history", "Template", "Version history", "utility:clock"),
    command("word", "Template", "Import Word", "utility:file", {
      disabled: readOnly || !!state.wordTemplate,
      hint: editHint || WORD_HINT
    }),
    command("back", "Templates", "Back to templates", "utility:back"),
    newTemplate
  ];
}

/**
 * Template Studio command palette (docs/contracts.md, Command palette): one search box over the
 * Studio's commands, grouped, with the combobox pattern. Up and Down move between the enabled
 * commands, Enter or a click chooses one, and the dialog closes with its id; Escape closes it
 * without one. The Studio runs the command.
 */
export default class OdStudioCommands extends LightningModal {
  /** [{ id, label, group, icon, shortcut, hint, disabled }] */
  @api commands = [];

  query = "";
  activeId = null;
  _focused = false;
  _headerFocused = false;

  /**
   * The modal moves focus to its title just after opening; the first time, hand it back to the
   * search so the author can type at once. Later visits to the title (Shift+Tab) stay there.
   */
  handleHeaderFocus() {
    if (this._headerFocused) {
      return;
    }
    this._headerFocused = true;
    const search = this.refs.search;
    if (search) {
      search.focus();
    }
  }

  get results() {
    return filterCommands(this.commands, this.query);
  }

  /** Enabled results: the ones the arrow keys move between. */
  get choices() {
    return this.results.filter((c) => !c.disabled);
  }

  /** The highlighted command's id: the chosen one while it is still listed, else the first. */
  get currentId() {
    const choices = this.choices;
    if (choices.some((c) => c.id === this.activeId)) {
      return this.activeId;
    }
    return choices.length ? choices[0].id : null;
  }

  get rows() {
    const current = this.currentId;
    const rows = [];
    let group = null;
    this.results.forEach((c) => {
      if (c.group && c.group !== group) {
        group = c.group;
        rows.push({ key: `g-${group}`, isGroup: true, label: group });
      }
      const active = c.id === current;
      rows.push({
        ...c,
        key: `c-${c.id}`,
        isGroup: false,
        selected: active ? "true" : "false",
        ariaDisabled: c.disabled ? "true" : "false",
        className: `slds-media slds-listbox__option slds-listbox__option_plain slds-media_small od-command${
          active ? " slds-has-focus" : ""
        }${c.disabled ? " od-command_disabled" : ""}`
      });
    });
    return rows;
  }

  get hasResults() {
    return this.results.length > 0;
  }

  renderedCallback() {
    const search = this.refs.search;
    if (!search) {
      return;
    }
    if (!this._focused) {
      this._focused = true;
      search.focus();
    }
    // LWC rewrites ids written in a template, so the reference is set from the rendered option.
    const option = this.template.querySelector(`[data-id="${this.currentId}"]`);
    if (option) {
      search.setAttribute("aria-activedescendant", option.id);
      if (typeof option.scrollIntoView === "function") {
        option.scrollIntoView({ block: "nearest" });
      }
    } else {
      search.removeAttribute("aria-activedescendant");
    }
    const list = this.refs.list;
    if (list) {
      search.setAttribute("aria-controls", list.id);
    }
  }

  handleInput(event) {
    this.query = event.target.value;
    this.activeId = null;
  }

  handleKeydown(event) {
    const choices = this.choices;
    if (
      (event.ctrlKey || event.metaKey) &&
      String(event.key).toLowerCase() === "k"
    ) {
      // The palette is already open: keep the browser's own Ctrl/Cmd+K (address bar search) away.
      event.preventDefault();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!choices.length) {
        return;
      }
      const at = choices.findIndex((c) => c.id === this.currentId);
      const step = event.key === "ArrowDown" ? 1 : -1;
      this.activeId = choices[(at + step + choices.length) % choices.length].id;
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.choose(this.currentId);
    }
  }

  handleOptionClick(event) {
    this.choose(event.currentTarget.dataset.id);
  }

  handleOptionHover(event) {
    const id = event.currentTarget.dataset.id;
    if (this.choices.some((c) => c.id === id)) {
      this.activeId = id;
    }
  }

  choose(id) {
    if (id && this.choices.some((c) => c.id === id)) {
      this.close(id);
    }
  }
}
