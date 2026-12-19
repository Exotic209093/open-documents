import { LightningElement, api } from "lwc";
import getModel from "@salesforce/apex/ODDataModelController.getModel";
import saveDraft from "@salesforce/apex/ODDataModelController.saveDraft";
import { formatRelativeTime, reduceError } from "c/odUtils";
import { modelState, objectTile, plural } from "c/odDataModelUtils";
import {
  MAX_NODES,
  addNode,
  allNodes,
  displayName,
  findNode,
  outlineRows,
  parseDefinition,
  problemCounts,
  removeNode,
  serialize
} from "c/odDataModelTree";

/** Wait after the last edit before the draft is saved. */
export const SAVE_DELAY_MS = 800;
const DRAFT_CONFLICT = "DRAFT_CONFLICT";

/**
 * The model builder (design §7.4): header with the save state, the outline tree, the problems
 * and the inspector for the selected node. Every edit saves the draft (ODDataModelController
 * .saveDraft) after SAVE_DELAY_MS, with the stamp it was loaded at, so a change someone else
 * saved in between is never overwritten (DRAFT_CONFLICT). Fires `back`.
 */
export default class OdDataModelBuilder extends LightningElement {
  detail;
  loading = true;
  error;
  definition;
  definitionError;
  issues = [];
  stamp;
  versionNumber;
  isDraft = false;
  selectedId = "";
  collapsed = new Set();
  saveState = "saved";
  saveError;
  savedAt;
  _modelId;
  _timer;
  _saving;
  _again = false;

  @api
  get modelId() {
    return this._modelId;
  }
  set modelId(value) {
    const changed = value !== this._modelId;
    this._modelId = value;
    if (changed && value) {
      this.load();
    }
  }

  disconnectedCallback() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = undefined;
      this.save();
    }
  }

  async load() {
    this.loading = true;
    this.error = undefined;
    try {
      const detail = await getModel({ modelId: this._modelId });
      this.detail = detail;
      const draft = detail.draft || {};
      this.definition = parseDefinition(draft.definition);
      this.definitionError = this.definition
        ? undefined
        : "The definition isn't valid JSON, so it can't be edited here.";
      this.issues = detail.issues || [];
      this.stamp = draft.stamp;
      this.savedAt = draft.stamp;
      this.versionNumber = draft.versionNumber;
      this.isDraft = draft.isDraft === true;
      this.saveState = "saved";
      this.saveError = undefined;
      if (
        this.selectedId &&
        !findNode(this.definition || { nodes: [] }, this.selectedId)
      ) {
        this.selectedId = "";
      }
    } catch (e) {
      this.detail = undefined;
      this.error = reduceError(e);
    } finally {
      this.loading = false;
    }
  }

  // ------------------------------------------------------------------ header

  get model() {
    return (this.detail && this.detail.model) || {};
  }

  get ready() {
    return !this.loading && !this.error && Boolean(this.detail);
  }

  get canEdit() {
    return this.model.canEdit === true && Boolean(this.definition);
  }

  get readOnly() {
    return !this.canEdit;
  }

  get stateLabel() {
    return modelState({
      activeVersionNumber: this.model.activeVersionNumber,
      hasDraft: this.isDraft
    }).label;
  }

  get stateClass() {
    return this.model.activeVersionNumber
      ? "od-state od-state_live"
      : "od-state";
  }

  get tile() {
    return objectTile(this.model.rootObject);
  }

  get versionLabel() {
    if (!this.versionNumber) {
      return "";
    }
    return this.isDraft
      ? `Draft v${this.versionNumber}`
      : `v${this.versionNumber}`;
  }

  get saveLabel() {
    switch (this.saveState) {
      case "dirty":
        return "Unsaved changes";
      case "saving":
        return "Saving…";
      case "error":
        return "Not saved";
      case "conflict":
        return "Changed elsewhere";
      default: {
        const when = formatRelativeTime(this.savedAt);
        return when ? `Saved ${when}` : "";
      }
    }
  }

  get saveFailed() {
    return this.saveState === "error";
  }

  get conflict() {
    return this.saveState === "conflict";
  }

  get readOnlyNote() {
    if (!this.ready || this.canEdit) {
      return "";
    }
    return this.definition
      ? "You can view this data model. Only Open Documents admins can edit it."
      : "";
  }

  // ------------------------------------------------------------------ outline and problems

  get problemMap() {
    return problemCounts(this.issues);
  }

  get rows() {
    return this.definition
      ? outlineRows(
          this.definition,
          this.collapsed,
          this.selectedId,
          this.problemMap
        )
      : [];
  }

  get nodeCountLabel() {
    const n = this.definition ? allNodes(this.definition).length : 0;
    return `${plural(n, "node")} of ${MAX_NODES}`;
  }

  get problems() {
    return (this.issues || []).map((i, n) => {
      const e =
        i.nodeId && this.definition
          ? findNode(this.definition, i.nodeId)
          : null;
      return {
        ...i,
        key: `p${n}`,
        icon: i.severity === "error" ? "utility:error" : "utility:warning",
        label: i.severity === "error" ? "Error" : "Warning",
        where: e
          ? displayName(e.node)
          : i.nodeId
            ? `Node ${i.nodeId}`
            : "Model",
        canGo: Boolean(e),
        goLabel: e ? `Go to ${displayName(e.node)}` : ""
      };
    });
  }

  get problemsLabel() {
    return plural(this.problems.length, "problem", "No problems");
  }

  get definitionText() {
    return this.definition
      ? serialize(this.definition)
      : (this.detail && this.detail.draft && this.detail.draft.definition) ||
          "";
  }

  get dependantsLabel() {
    const ids = new Set(
      ((this.detail && this.detail.dependants) || []).map((d) => d.templateId)
    );
    return `Used by ${plural(ids.size, "template")}`;
  }

  handleSelect(e) {
    this.selectedId = e.detail.id;
  }

  handleToggle(e) {
    const id = e.detail.id;
    const next = new Set(this.collapsed);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    this.collapsed = next;
  }

  handleGoTo(e) {
    this.reveal(e.currentTarget.dataset.id);
  }

  /** Selects node `id`, expands the nodes above it and moves focus to its outline row. */
  reveal(id) {
    const next = new Set(this.collapsed);
    next.delete("");
    let e = findNode(this.definition, id);
    while (e && e.parent) {
      next.delete(e.parent.id);
      e = findNode(this.definition, e.parent.id);
    }
    this.collapsed = next;
    this.selectedId = id;
    const outline = this.template.querySelector("c-od-data-model-outline");
    if (outline) {
      outline.focusRow(id);
    }
  }

  // ------------------------------------------------------------------ edits

  edit(fn) {
    if (this.readOnly) {
      return;
    }
    const next = JSON.parse(JSON.stringify(this.definition));
    fn(next);
    this.definition = next;
    this.saveState = "dirty";
    this.saveError = undefined;
    if (this._timer) {
      clearTimeout(this._timer);
    }
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this._timer = setTimeout(() => {
      this._timer = undefined;
      this.save();
    }, SAVE_DELAY_MS);
  }

  handleNodeChange(e) {
    const { id, patch } = e.detail;
    this.edit((d) => {
      const found = findNode(d, id);
      if (!found) {
        return;
      }
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) {
          delete found.node[k];
        } else {
          found.node[k] = v;
        }
      }
    });
  }

  handleAddNode(e) {
    const { parentId, node } = e.detail;
    if (allNodes(this.definition).length >= MAX_NODES) {
      this.saveState = "error";
      this.saveError = `A data model holds at most ${MAX_NODES} nodes.`;
      return;
    }
    let id;
    this.edit((d) => {
      id = addNode(d, parentId, node);
    });
    if (id) {
      this.reveal(id);
    }
  }

  handleRemoveNode(e) {
    let parentId = "";
    this.edit((d) => {
      parentId = removeNode(d, e.detail.id);
    });
    this.selectedId = parentId;
  }

  handleInspectorSelect(e) {
    this.reveal(e.detail.id);
  }

  handleRetry() {
    this.save();
  }

  handleReload() {
    this.load();
  }

  /** Saves the draft; an edit made while saving saves again once this save is done. */
  async save() {
    if (this._saving) {
      this._again = true;
      return;
    }
    this._saving = true;
    this.saveState = "saving";
    const text = serialize(this.definition);
    try {
      const result = await saveDraft({
        modelId: this._modelId,
        definition: text,
        expectedStamp: this.stamp
      });
      this.stamp = result.stamp;
      this.savedAt = result.stamp;
      this.versionNumber = result.versionNumber;
      this.isDraft = true;
      this.issues = result.issues || [];
      this.saveState = this._timer ? "dirty" : "saved";
    } catch (err) {
      const message = reduceError(err);
      if (message.startsWith(DRAFT_CONFLICT)) {
        this.saveState = "conflict";
        this.saveError =
          message.slice(DRAFT_CONFLICT.length).replace(/^[:\s]+/, "") ||
          "Someone else changed this data model. Reload to see their changes; yours aren't saved.";
      } else {
        this.saveState = "error";
        this.saveError = message;
      }
      this._again = false;
    } finally {
      this._saving = false;
    }
    if (this._again) {
      this._again = false;
      this.save();
    }
  }

  handleBack(e) {
    e.preventDefault();
    this.dispatchEvent(new CustomEvent("back"));
  }
}
