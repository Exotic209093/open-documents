import { VersionPanel, panelTitle } from "c/odStudioVersionPanel";

function makeHost(overrides = {}) {
  const host = {
    readOnly: false,
    saveState: "idle",
    draftId: "d2",
    draftVersionNumber: 2,
    liveVersionId: "v1",
    versionNumberOf: (id) => ({ v1: 1, d2: 2 })[id] || null,
    confirm: jest.fn().mockResolvedValue(true),
    applyContent: jest.fn(),
    saveNow: jest.fn().mockResolvedValue("d2"),
    reloadDetail: jest.fn().mockResolvedValue(undefined),
    validateNow: jest.fn(),
    toast: jest.fn(),
    draft: {
      versionContent: jest.fn().mockResolvedValue({ view: { bodyHtml: "x" } }),
      loadVersion: jest
        .fn()
        .mockResolvedValue({ bodyHtml: "<p>1</p>", css: "p{}" }),
      stop: jest.fn(),
      contentReplaced: jest.fn(),
      assertSaved: jest.fn()
    },
    ...overrides
  };
  return host;
}

describe("odStudioVersionPanel", () => {
  it("titles View and Compare", () => {
    expect(panelTitle(3, "view")).toBe("Version 3");
    expect(panelTitle(3, "compare", "live")).toBe(
      "Version 3 compared with the live version"
    );
    expect(panelTitle(3, "compare", "draft")).toBe(
      "Version 3 compared with the current draft"
    );
  });

  it("opens a version, loading first, and closes it", async () => {
    const host = makeHost();
    const states = [];
    const panel = new VersionPanel({ host, onChange: (s) => states.push(s) });
    await panel.open("v1", "compare", "live");
    expect(host.draft.versionContent).toHaveBeenCalledWith(
      "v1",
      "compare",
      "live",
      "v1"
    );
    expect(states[0].panel).toEqual(
      expect.objectContaining({ loading: true, title: expect.any(String) })
    );
    expect(panel.state.panel).toEqual(
      expect.objectContaining({ loading: false, view: { bodyHtml: "x" } })
    );
    panel.close();
    expect(panel.state.panel).toBeNull();
  });

  it("drops a slow result after close and reports errors", async () => {
    let resolve;
    const host = makeHost();
    host.draft.versionContent.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      })
    );
    const panel = new VersionPanel({ host });
    const pending = panel.open("v1", "view");
    panel.close();
    resolve({ view: {} });
    await pending;
    expect(panel.state.panel).toBeNull();

    host.draft.versionContent.mockRejectedValueOnce({
      body: { message: "Gone" }
    });
    await panel.open("v1", "view");
    expect(panel.state.panel.error).toBe("Gone");
  });

  it("restores after confirming and saves through the host", async () => {
    const host = makeHost();
    const panel = new VersionPanel({ host });
    await panel.open("v1", "view");
    await panel.restore("v1");
    expect(host.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ label: "Restore version 1?" })
    );
    expect(host.applyContent).toHaveBeenCalledWith({
      bodyHtml: "<p>1</p>",
      css: "p{}"
    });
    expect(host.draft.contentReplaced).toHaveBeenCalled();
    expect(host.saveNow).toHaveBeenCalled();
    expect(host.validateNow).toHaveBeenCalled();
    expect(panel.state).toEqual({ panel: null, restoring: false });
    expect(host.toast).toHaveBeenCalledWith(
      "Version restored",
      "Version 1 is now draft version 2. Publish it to make it live.",
      "success"
    );
  });

  it("does not restore when read-only, in conflict or cancelled", async () => {
    const readOnly = makeHost({ readOnly: true });
    await new VersionPanel({ host: readOnly }).restore("v1");
    const conflict = makeHost({ saveState: "conflict" });
    const busy = new VersionPanel({ host: conflict });
    expect(busy.busy).toBe(true);
    await busy.restore("v1");
    const cancelled = makeHost();
    cancelled.confirm.mockResolvedValue(false);
    await new VersionPanel({ host: cancelled }).restore("v1");
    for (const host of [readOnly, conflict, cancelled]) {
      expect(host.saveNow).not.toHaveBeenCalled();
    }
  });

  it("toasts a failed restore and clears the busy flag", async () => {
    const host = makeHost({ draftId: null });
    host.draft.assertSaved.mockImplementation(() => {
      throw new Error("Not saved");
    });
    const panel = new VersionPanel({ host });
    await panel.restore("v1");
    expect(host.confirm).not.toHaveBeenCalled();
    expect(host.toast).toHaveBeenCalledWith(
      "Not restored",
      "Not saved",
      "error"
    );
    expect(panel.state.restoring).toBe(false);
  });
});
