import { reduceError } from "c/odUtils";

/** The overlay title for a View or Compare. */
export function panelTitle(number, mode, target) {
  if (mode === "view") {
    return `Version ${number}`;
  }
  const other = target === "live" ? "live version" : "current draft";
  return `Version ${number} compared with the ${other}`;
}

/**
 * History's View, Compare and Restore as draft (#142), taken out of odTemplateStudio. View and
 * Compare fill `state.panel`, which the Studio shows over the editor with a Back to editing bar;
 * Restore copies a version into the draft through the host's save, so history stays linear.
 *
 * The host is the Studio. It provides:
 * - `draft`: the DraftSession (version cache, stop, contentReplaced, assertSaved);
 * - `readOnly`, `saveState`, `draftId`, `draftVersionNumber`, `liveVersionId` (read when used);
 * - `versionNumberOf(id)`, `confirm(options)` (LightningConfirm), `applyContent({ bodyHtml, css })`,
 *   `saveNow()`, `reloadDetail()`, `validateNow()` and `toast(title, message, variant)`.
 *
 * `onChange(state)` runs after every change, so the Studio can re-render from `state`.
 */
export class VersionPanel {
  /** `{ panel: { versionId, mode, target, title, loading, error, sources?, view? } | null, restoring }` */
  state = { panel: null, restoring: false };
  _seq = 0;

  constructor({ host, onChange }) {
    this.host = host;
    this.onChange = onChange || (() => {});
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  /** Opens a version read-only ("view") or compared with the draft or live version ("compare"). */
  async open(versionId, mode, target) {
    const seq = ++this._seq;
    const host = this.host;
    const base = {
      versionId,
      mode,
      target,
      loading: true,
      error: null,
      title: panelTitle(host.versionNumberOf(versionId), mode, target)
    };
    this.set({ panel: base });
    try {
      const content = await host.draft.versionContent(
        versionId,
        mode,
        target,
        host.liveVersionId
      );
      if (seq === this._seq) {
        this.set({ panel: { ...base, loading: false, ...content } });
      }
    } catch (error) {
      if (seq === this._seq) {
        this.set({
          panel: { ...base, loading: false, error: reduceError(error) }
        });
      }
    }
  }

  /**
   * Compares two contents that are already loaded, such as your draft and a newer one saved
   * elsewhere (the save conflict's Review changes). Closing it changes nothing.
   */
  showComparison(title, mine, theirs) {
    this._seq++;
    const text = (v, key) => (v && v[key]) || "";
    this.set({
      panel: {
        mode: "compare",
        title,
        loading: false,
        error: null,
        sources: [
          {
            label: "HTML",
            oldText: text(mine, "bodyHtml"),
            newText: text(theirs, "bodyHtml")
          },
          {
            label: "CSS",
            oldText: text(mine, "css"),
            newText: text(theirs, "css")
          }
        ]
      }
    });
  }

  /** Back to editing; a View or Compare still loading is dropped. */
  close() {
    this._seq++;
    if (this.state.panel) {
      this.set({ panel: null });
    }
  }

  /** Forgets everything, for a closed or newly opened template. */
  reset() {
    this._seq++;
    this.state = { panel: null, restoring: false };
    this.onChange(this.state);
  }

  /** True while Restore as draft must wait: a restore runs or the draft is in conflict. */
  get busy() {
    return this.state.restoring || this.host.saveState === "conflict";
  }

  /**
   * Copies a version's HTML and CSS into the draft through saveDraft, so publishing it creates a
   * new version number. Asks first when a draft or unsaved changes exist.
   */
  async restore(versionId) {
    const host = this.host;
    if (!versionId || host.readOnly || this.busy) {
      return;
    }
    const number = host.versionNumberOf(versionId);
    const unsaved = ["dirty", "saving", "error"].includes(host.saveState);
    if (unsaved || host.draftId) {
      const ok = await host.confirm({
        label: `Restore version ${number}?`,
        message: unsaved
          ? `Your unsaved changes will be replaced by version ${number}.`
          : `The current draft will be replaced by version ${number}. Published versions are not changed.`,
        theme: "warning"
      });
      if (!ok) {
        return;
      }
    }
    this.set({ restoring: true });
    try {
      const version = await host.draft.loadVersion(versionId);
      host.draft.stop();
      host.applyContent({
        bodyHtml: version.bodyHtml || "",
        css: version.css || ""
      });
      host.draft.contentReplaced();
      await host.saveNow();
      host.draft.assertSaved("restore again");
      await host.reloadDetail().catch(() => {
        // The version list refreshes on the next load.
      });
      host.validateNow();
      this.close();
      host.toast(
        "Version restored",
        `Version ${number} is now draft version ${host.draftVersionNumber}. Publish it to make it live.`,
        "success"
      );
    } catch (error) {
      host.toast("Not restored", reduceError(error), "error");
    } finally {
      this.set({ restoring: false });
    }
  }
}
