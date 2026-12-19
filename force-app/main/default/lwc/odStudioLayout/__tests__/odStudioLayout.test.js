import {
  WORKSPACE_GAP_PX,
  WORKSPACE_MIN_PX,
  fitWorkspace,
  workspaceHeight
} from "c/odStudioLayout";

describe("workspaceHeight", () => {
  it("fills the viewport below the top edge, less the gap", () => {
    expect(workspaceHeight({ viewportHeight: 900, top: 230 })).toBe(
      900 - 230 - WORKSPACE_GAP_PX
    );
    expect(workspaceHeight({ viewportHeight: 900, top: 230, gap: 0 })).toBe(
      670
    );
  });

  it("rounds down so the workspace never overflows by a fraction", () => {
    expect(workspaceHeight({ viewportHeight: 900, top: 230.6, gap: 0 })).toBe(
      669
    );
  });

  it("keeps a usable minimum on short screens", () => {
    expect(workspaceHeight({ viewportHeight: 500, top: 230 })).toBe(
      WORKSPACE_MIN_PX
    );
    expect(workspaceHeight({ viewportHeight: 500, top: 230, min: 100 })).toBe(
      500 - 230 - WORKSPACE_GAP_PX
    );
  });

  it("treats a missing or negative top as the top of the page", () => {
    expect(workspaceHeight({ viewportHeight: 900, gap: 0 })).toBe(900);
    expect(workspaceHeight({ viewportHeight: 900, top: -40, gap: 0 })).toBe(
      900
    );
  });

  it("returns null when the viewport height is unknown", () => {
    expect(workspaceHeight({ viewportHeight: undefined, top: 0 })).toBeNull();
    expect(workspaceHeight({ viewportHeight: 0, top: 0 })).toBeNull();
    expect(workspaceHeight({ viewportHeight: "abc", top: 0 })).toBeNull();
  });
});

describe("fitWorkspace", () => {
  function element(top) {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => ({ top });
    return el;
  }

  it("sets --od-workspace-height from the element's document position", () => {
    const el = element(200);
    const height = fitWorkspace(el, { innerHeight: 900, scrollY: 30 });
    expect(height).toBe(900 - 230 - WORKSPACE_GAP_PX);
    expect(el.style.getPropertyValue("--od-workspace-height")).toBe(
      `${height}px`
    );
  });

  it("returns null when the height is unchanged", () => {
    const el = element(200);
    fitWorkspace(el, { innerHeight: 900, scrollY: 0 });
    expect(fitWorkspace(el, { innerHeight: 900, scrollY: 0 })).toBeNull();
    expect(fitWorkspace(el, { innerHeight: 1000, scrollY: 0 })).toBe(
      1000 - 200 - WORKSPACE_GAP_PX
    );
  });

  it("does nothing without an element or a window", () => {
    expect(fitWorkspace(null, { innerHeight: 900 })).toBeNull();
    expect(fitWorkspace(element(0), null)).toBeNull();
    expect(fitWorkspace(element(0), { innerHeight: 0 })).toBeNull();
  });
});
