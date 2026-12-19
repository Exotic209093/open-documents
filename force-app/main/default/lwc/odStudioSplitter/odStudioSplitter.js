import { LightningElement, api } from "lwc";

/**
 * A vertical separator that resizes the pane after it (#200), such as the Studio's right
 * panel: `role="separator"` with its value (the pane's width in px), min and max. Drag it
 * with a pointer, or focus it and use Left and Right (1 step wider or narrower), Home
 * (narrowest) and End (widest). Presentational: it fires `resize` with
 * `{ width, done }` (`done` false while a drag moves, true when a drag or key ends) and
 * the owner sets `value`.
 */
export default class OdStudioSplitter extends LightningElement {
  @api value = 0;
  @api min = 0;
  @api max = 0;
  @api step = 16;
  @api label = "Resize";

  _drag = null;

  get valueNow() {
    return Math.round(Number(this.value) || 0);
  }

  get valueText() {
    return `${this.valueNow} pixels wide`;
  }

  get handleClass() {
    return `od-splitter${this._drag ? " od-splitter_dragging" : ""}`;
  }

  clamp(width) {
    return Math.round(Math.min(this.max, Math.max(this.min, width)));
  }

  fire(width, done) {
    this.dispatchEvent(
      new CustomEvent("resize", { detail: { width: this.clamp(width), done } })
    );
  }

  handleKeydown(event) {
    const value = this.valueNow;
    const step = Number(this.step) || 16;
    let width = null;
    // The pane is after the separator: moving it left (ArrowLeft) widens the pane.
    if (event.key === "ArrowLeft") {
      width = value + step;
    } else if (event.key === "ArrowRight") {
      width = value - step;
    } else if (event.key === "Home") {
      width = this.min;
    } else if (event.key === "End") {
      width = this.max;
    }
    if (width !== null) {
      event.preventDefault();
      this.fire(width, true);
    }
  }

  handlePointerDown(event) {
    if (event.button !== undefined && event.button !== 0) {
      return;
    }
    event.preventDefault();
    this._drag = { x: event.clientX, from: this.valueNow, id: event.pointerId };
    const target = event.currentTarget;
    if (target.setPointerCapture && event.pointerId !== undefined) {
      target.setPointerCapture(event.pointerId);
    }
    target.focus();
  }

  handlePointerMove(event) {
    if (!this._drag) {
      return;
    }
    this._last = this._drag.from + (this._drag.x - event.clientX);
    this.fire(this._last, false);
  }

  handlePointerUp(event) {
    if (!this._drag) {
      return;
    }
    const target = event.currentTarget;
    if (target.releasePointerCapture && this._drag.id !== undefined) {
      try {
        target.releasePointerCapture(this._drag.id);
      } catch {
        // Already released (pointer cancelled).
      }
    }
    const moved = this._last !== undefined;
    const width = moved
      ? this._last
      : this._drag.from + (this._drag.x - event.clientX);
    this._drag = null;
    this._last = undefined;
    this.fire(width, true);
  }
}
