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
const VIEW_PARAMS = {
  visual: "visual",
  code: "html",
  css: "css",
  test: "test"
};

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

// ---------- right panel width and layout (#200) ----------

/** Narrowest panel a drag or key can make: the 1024 px default is 244 px (odTemplateStudio.css). */
export const PANEL_MIN_PX = 240;
/** Widest panel: 60 rem, and never more than half the viewport, so the canvas stays usable. */
export const PANEL_MAX_PX = 960;
/** Arrow key step: 1 rem. */
export const PANEL_STEP_PX = 16;
/** Width presets in the panel's layout menu: a single-pointer alternative to dragging. */
export const PANEL_PRESETS = { narrow: 320, wide: 640 };

/**
 * The panel's default width at a viewport width, matching `--od-panel-width` in
 * odTemplateStudio.css: clamp(260px, 21vw, 324px), and 244 px up to 1200 px.
 */
export function defaultPanelWidth(viewportWidth) {
  const vw = Number(viewportWidth) || 1440;
  if (vw <= 1200) {
    return 244;
  }
  return Math.round(Math.min(324, Math.max(260, vw * 0.21)));
}

/** `{ min, max }` for the panel at a viewport width. */
export function panelBounds(viewportWidth) {
  const vw = Number(viewportWidth) || 1440;
  return {
    min: PANEL_MIN_PX,
    max: Math.max(PANEL_MIN_PX, Math.min(PANEL_MAX_PX, Math.round(vw / 2)))
  };
}

/** A width kept inside `{ min, max }`, rounded to whole pixels. */
export function clampPanelWidth(width, bounds) {
  return Math.round(Math.min(bounds.max, Math.max(bounds.min, Number(width))));
}

const PANEL_KEY = "od.studio.panel";

/**
 * The panel layout this browser remembers: `{ open, width }`, width in px or null for the
 * default. Open at the default width when nothing is stored or storage is unavailable.
 */
export function loadPanelLayout(
  storage = globalThis.window && window.localStorage
) {
  try {
    const saved = JSON.parse(storage.getItem(PANEL_KEY));
    if (saved) {
      const width = Number(saved.width);
      return {
        open: saved.open !== false,
        width: Number.isFinite(width) && width > 0 ? width : null
      };
    }
  } catch {
    // Storage blocked or unreadable: use the default.
  }
  return { open: true, width: null };
}

/** Remembers `{ open, width }`; ignores storage that is unavailable. */
export function savePanelLayout(
  layout,
  storage = globalThis.window && window.localStorage
) {
  try {
    storage.setItem(
      PANEL_KEY,
      JSON.stringify({ open: !!layout.open, width: layout.width || null })
    );
  } catch {
    // Not remembered; the layout still works.
  }
}
