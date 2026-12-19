/**
 * Layout helpers for the Template Studio workspace. Plain JS so they can be
 * tested without a DOM.
 */

/** Space Lightning keeps under page content, so the workspace's bottom edge stays visible. */
export const WORKSPACE_GAP_PX = 12;

/** Below this the regions get too short to use; the page scrolls instead. */
export const WORKSPACE_MIN_PX = 480;

/**
 * The workspace height: the viewport below the workspace's top edge, less the gap.
 * `top` is the workspace's distance from the top of the document (its client top
 * plus the page scroll), so a scrolled page measures the same as an unscrolled one.
 * Returns null when the viewport height is unknown.
 */
export function workspaceHeight({
  viewportHeight,
  top,
  gap = WORKSPACE_GAP_PX,
  min = WORKSPACE_MIN_PX
}) {
  const viewport = Number(viewportHeight);
  if (!Number.isFinite(viewport) || viewport <= 0) {
    return null;
  }
  const offset = Number(top);
  const above = Number.isFinite(offset) && offset > 0 ? offset : 0;
  return Math.max(min, Math.floor(viewport - above - gap));
}

/**
 * Sets `--od-workspace-height` on the element from its current position.
 * Returns the height set, or null when nothing changed or nothing could be measured.
 */
export function fitWorkspace(element, win = globalThis.window) {
  if (!element || !win || typeof element.getBoundingClientRect !== "function") {
    return null;
  }
  const height = workspaceHeight({
    viewportHeight: win.innerHeight,
    top: element.getBoundingClientRect().top + (win.scrollY || 0)
  });
  if (height === null) {
    return null;
  }
  const value = `${height}px`;
  if (element.style.getPropertyValue("--od-workspace-height") === value) {
    return null;
  }
  element.style.setProperty("--od-workspace-height", value);
  return height;
}

/**
 * Calls `onChange` whenever the workspace stops (or starts) fitting the viewport.
 * Content above it can arrive after the first measurement (an org banner, a page
 * header), pushing the status bar out of view; resize events do not report that.
 * Returns a function that stops watching.
 */
export function watchWorkspace(element, onChange, win = globalThis.window) {
  if (!element || !win || typeof win.IntersectionObserver !== "function") {
    return () => {};
  }
  const observer = new win.IntersectionObserver(() => onChange(), {
    threshold: [1]
  });
  observer.observe(element);
  return () => observer.disconnect();
}

/** Right panel tabs (#142); the first is the default. */
export const PANELS = ["preview", "details", "history"];

/** Editor views ("code" is the HTML) and their c__mode URL values; the first is the default. */
const VIEW_PARAMS = { visual: "visual", code: "html", css: "css" };

/**
 * The panel and editor view a page reference's state asks for (c__panel, c__mode),
 * falling back to Preview and Visual for absent or unknown values.
 */
export function viewFromUrl(state) {
  const s = state || {};
  const view = Object.keys(VIEW_PARAMS).find(
    (key) => VIEW_PARAMS[key] === s.c__mode
  );
  return {
    panel: PANELS.includes(s.c__panel) ? s.c__panel : PANELS[0],
    view: view || "visual"
  };
}

/**
 * The c__panel and c__mode state for a panel and view; defaults are left out so plain
 * links stay plain. Returns null when `current` (the page state) already says the same.
 */
export function viewUrlState(panel, view, current) {
  const state = {};
  if (panel !== PANELS[0]) {
    state.c__panel = panel;
  }
  if (view !== "visual") {
    state.c__mode = VIEW_PARAMS[view];
  }
  const now = current || {};
  return now.c__panel === state.c__panel && now.c__mode === state.c__mode
    ? null
    : state;
}
