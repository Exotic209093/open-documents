// Injected on demand (never declared as an always-on content script).
// Lets the user drag a rectangle on the page and reports it to the extension. Nothing is read from the page.
(() => {
  if (window.__odRegionActive) return;
  window.__odRegionActive = true;

  const host = document.createElement("div");
  host.setAttribute("data-open-documents-overlay", "");
  // Inline style via CSSOM only: page CSP can block <style> elements, not property assignments.
  Object.assign(host.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483647",
    cursor: "crosshair",
    background: "rgba(0, 0, 0, 0.30)",
    userSelect: "none",
    touchAction: "none"
  });
  host.tabIndex = -1;

  const box = document.createElement("div");
  Object.assign(box.style, {
    position: "fixed",
    display: "none",
    border: "2px solid #ffffff",
    outline: "1px solid rgba(0, 0, 0, 0.6)",
    background: "rgba(255, 255, 255, 0.12)",
    pointerEvents: "none"
  });

  const hint = document.createElement("div");
  hint.textContent = "Drag to select an area. Press Esc to cancel.";
  hint.setAttribute("role", "status");
  Object.assign(hint.style, {
    position: "fixed",
    top: "12px",
    left: "50%",
    transform: "translateX(-50%)",
    padding: "6px 12px",
    font: "13px system-ui, sans-serif",
    color: "#ffffff",
    background: "rgba(0, 0, 0, 0.75)",
    borderRadius: "4px",
    pointerEvents: "none"
  });

  host.append(box, hint);
  document.documentElement.appendChild(host);
  host.focus({ preventScroll: true });

  let start = null;
  let rect = null;

  const cleanup = () => {
    window.removeEventListener("keydown", onKey, true);
    host.remove();
    window.__odRegionActive = false;
  };

  const cancel = () => {
    cleanup();
    chrome.runtime.sendMessage({ type: "od:region-cancelled" }).catch(() => {});
  };

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };
  window.addEventListener("keydown", onKey, true);

  const update = (x, y) => {
    const left = Math.min(start.x, x);
    const top = Math.min(start.y, y);
    rect = {
      x: left,
      y: top,
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y)
    };
    Object.assign(box.style, {
      display: "block",
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`
    });
  };

  host.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    host.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY };
    update(e.clientX, e.clientY);
  });
  host.addEventListener("pointermove", (e) => {
    if (start) update(e.clientX, e.clientY);
  });
  host.addEventListener("pointerup", (e) => {
    if (!start) return;
    update(e.clientX, e.clientY);
    const chosen = rect;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    if (!chosen || chosen.width < 4 || chosen.height < 4) {
      start = null;
      box.style.display = "none";
      return;
    }
    cleanup();
    // Two frames so the overlay is gone from the screenshot.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        chrome.runtime
          .sendMessage({
            type: "od:region",
            rect: chosen,
            viewport,
            dpr: window.devicePixelRatio
          })
          .catch(() => {})
      )
    );
  });
})();
