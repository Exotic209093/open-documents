import {
  PANEL_MAX_PX,
  PANEL_MIN_PX,
  WORKSPACE_GAP_PX,
  WORKSPACE_MIN_PX,
  clampPanelWidth,
  defaultPanelWidth,
  fitWorkspace,
  loadPanelLayout,
  panelBounds,
  savePanelLayout,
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
    expect(viewFromUrl({ c__mode: "test" })).toEqual({
      panel: "preview",
      view: "test"
    });
    expect(viewUrlState("preview", "test", {})).toEqual({ c__mode: "test" });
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

describe("right panel width (#200)", () => {
  it("matches the stylesheet's default width", () => {
    expect(defaultPanelWidth(1024)).toBe(244);
    expect(defaultPanelWidth(1200)).toBe(244);
    expect(defaultPanelWidth(1300)).toBe(273);
    expect(defaultPanelWidth(1440)).toBe(302);
    expect(defaultPanelWidth(2000)).toBe(324);
  });

  it("keeps the width between 240 px and the smaller of 60 rem and half the viewport", () => {
    expect(panelBounds(1024)).toEqual({ min: PANEL_MIN_PX, max: 512 });
    expect(panelBounds(2560)).toEqual({ min: PANEL_MIN_PX, max: PANEL_MAX_PX });
    expect(clampPanelWidth(100, panelBounds(1440))).toBe(240);
    expect(clampPanelWidth(900.4, panelBounds(1440))).toBe(720);
    expect(clampPanelWidth(400.4, panelBounds(1440))).toBe(400);
  });

  it("remembers open and width, and survives storage that fails", () => {
    const store = {};
    const storage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        store[k] = v;
      }
    };
    expect(loadPanelLayout(storage)).toEqual({ open: true, width: null });
    savePanelLayout({ open: false, width: 420 }, storage);
    expect(loadPanelLayout(storage)).toEqual({ open: false, width: 420 });
    store["od.studio.panel"] = "{not json";
    expect(loadPanelLayout(storage)).toEqual({ open: true, width: null });
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      }
    };
    expect(loadPanelLayout(broken)).toEqual({ open: true, width: null });
    expect(() => savePanelLayout({ open: true }, broken)).not.toThrow();
  });
});
