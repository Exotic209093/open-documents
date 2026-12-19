import {
  WORKSPACE_GAP_PX,
  WORKSPACE_MIN_PX,
  fitWorkspace,
  viewFromUrl,
  viewUrlState,
  watchWorkspace,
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

describe("watchWorkspace", () => {
  function fakeWindow() {
    const observers = [];
    class IntersectionObserver {
      constructor(callback, options) {
        this.callback = callback;
        this.options = options;
        this.targets = [];
        this.disconnect = jest.fn();
        observers.push(this);
      }
      observe(target) {
        this.targets.push(target);
      }
    }
    return { IntersectionObserver, observers };
  }

  it("calls back when the workspace stops fitting the viewport", () => {
    const win = fakeWindow();
    const el = document.createElement("div");
    const onChange = jest.fn();
    const stop = watchWorkspace(el, onChange, win);
    const [observer] = win.observers;
    expect(observer.targets).toEqual([el]);
    expect(observer.options).toEqual({ threshold: [1] });
    observer.callback([{ intersectionRatio: 0.93 }]);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    expect(observer.disconnect).toHaveBeenCalled();
  });

  it("returns a no-op without IntersectionObserver or an element", () => {
    const onChange = jest.fn();
    expect(() =>
      watchWorkspace(document.createElement("div"), onChange, {})()
    ).not.toThrow();
    expect(() => watchWorkspace(null, onChange, fakeWindow())()).not.toThrow();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("view state in the URL", () => {
  it("reads the panel and view, with defaults for absent or unknown values", () => {
    expect(viewFromUrl({ c__panel: "history", c__mode: "css" })).toEqual({
      panel: "history",
      view: "css"
    });
    expect(viewFromUrl({ c__mode: "html" })).toEqual({
      panel: "preview",
      view: "code"
    });
    expect(viewFromUrl({ c__panel: "settings", c__mode: "code" })).toEqual({
      panel: "preview",
      view: "visual"
    });
    expect(viewFromUrl(undefined)).toEqual({
      panel: "preview",
      view: "visual"
    });
  });

  it("writes only non-default values, and nothing when the URL already matches", () => {
    expect(viewUrlState("preview", "visual", {})).toBeNull();
    expect(viewUrlState("details", "code", {})).toEqual({
      c__panel: "details",
      c__mode: "html"
    });
    expect(
      viewUrlState("details", "code", { c__panel: "details", c__mode: "html" })
    ).toBeNull();
    expect(viewUrlState("preview", "visual", { c__panel: "history" })).toEqual(
      {}
    );
  });
});
