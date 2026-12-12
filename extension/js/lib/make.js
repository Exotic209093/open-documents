// Local, no-AI image makers. Browser only (canvas).
import { encodeQr } from "./qr.js";
import { newCanvas } from "./imageops.js";
import { readableTextOn, NEUTRAL_ACCENT } from "./colour.js";
import { clamp, opaqueBounds } from "./geometry.js";

const FONT_STACK =
  'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** Shrink the font until the text fits `maxWidth`. Returns the font size used. */
function fitText(ctx, text, maxWidth, startSize, weight = "600", minSize = 8) {
  let size = startSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${FONT_STACK}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  return size;
}

/** A banner in the org's colour with text. */
export function renderTextBanner({
  width,
  height,
  text,
  subtitle = "",
  background = NEUTRAL_ACCENT,
  foreground,
  align = "left"
}) {
  const c = newCanvas(width, height);
  const ctx = c.getContext("2d");
  const fg = foreground || readableTextOn(background);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, c.width, c.height);
  const pad = Math.round(Math.min(c.width, c.height) * 0.12);
  const x =
    align === "center" ? c.width / 2 : align === "right" ? c.width - pad : pad;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillStyle = fg;
  const innerW = c.width - pad * 2;
  const hasSub = subtitle.trim().length > 0;
  const titleSize = fitText(
    ctx,
    text,
    innerW,
    Math.round(c.height * (hasSub ? 0.34 : 0.42))
  );
  const titleY = hasSub ? c.height * 0.42 : c.height / 2;
  ctx.fillText(text, x, titleY);
  if (hasSub) {
    fitText(ctx, subtitle, innerW, Math.round(titleSize * 0.55), "400");
    ctx.globalAlpha = 0.85;
    ctx.fillText(subtitle, x, c.height * 0.42 + titleSize * 0.85);
    ctx.globalAlpha = 1;
  }
  return c;
}

/** A QR code, drawn with whole-pixel modules where possible. */
export function renderQr({
  text,
  ecLevel = "M",
  size = 512,
  margin = 4,
  foreground = "#000000",
  background = "#ffffff",
  transparent = false
}) {
  const qr = encodeQr(text, { ecLevel });
  const side = clamp(Math.round(size), 64, 2048);
  const c = newCanvas(side, side);
  const ctx = c.getContext("2d");
  const cells = qr.size + margin * 2;
  const cell = side / cells;
  if (!transparent) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, side, side);
  }
  ctx.fillStyle = foreground;
  for (let r = 0; r < qr.size; r++) {
    for (let col = 0; col < qr.size; col++) {
      if (!qr.modules[r][col]) continue;
      const x0 = Math.round((col + margin) * cell);
      const y0 = Math.round((r + margin) * cell);
      const x1 = Math.round((col + margin + 1) * cell);
      const y1 = Math.round((r + margin + 1) * cell);
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  }
  return { canvas: c, version: qr.version, modules: qr.size };
}

/** A neutral placeholder for a product photo. */
export function renderPlaceholder({
  width,
  height,
  label = "Product image",
  background = "#e6e9ee",
  foreground = "#6b7585"
}) {
  const c = newCanvas(width, height);
  const ctx = c.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
  grad.addColorStop(0, background);
  grad.addColorStop(1, shade(background, -0.08));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  // A simple isometric box.
  const s = Math.min(c.width, c.height) * 0.26;
  const cx = c.width / 2;
  const cy = c.height * (label ? 0.44 : 0.5);
  const dx = s * 0.866;
  const dy = s * 0.5;
  const poly = (pts, fill) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  poly(
    [
      [cx, cy - s],
      [cx + dx, cy - dy],
      [cx, cy],
      [cx - dx, cy - dy]
    ],
    shade(foreground, 0.25)
  );
  poly(
    [
      [cx - dx, cy - dy],
      [cx, cy],
      [cx, cy + s],
      [cx - dx, cy + dy]
    ],
    shade(foreground, 0)
  );
  poly(
    [
      [cx + dx, cy - dy],
      [cx, cy],
      [cx, cy + s],
      [cx + dx, cy + dy]
    ],
    shade(foreground, -0.18)
  );

  if (label) {
    ctx.fillStyle = foreground;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, label, c.width * 0.8, Math.round(c.height * 0.09), "500");
    ctx.fillText(label, cx, c.height * 0.88);
  }
  return c;
}

function shade(hex, amount) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (shift) => {
    const v = (n >> shift) & 255;
    const t = amount < 0 ? 0 : 255;
    return Math.round(v + (t - v) * Math.abs(amount));
  };
  return (
    "#" + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("")
  );
}

/** Crop a canvas to its drawn pixels plus padding. Returns null when nothing is drawn. */
export function trimTransparent(src, padding = 12) {
  const ctx = src.getContext("2d");
  const { data } = ctx.getImageData(0, 0, src.width, src.height);
  const b = opaqueBounds(data, src.width, src.height);
  if (!b) return null;
  const x = Math.max(0, b.x - padding);
  const y = Math.max(0, b.y - padding);
  const w = Math.min(src.width - x, b.width + padding * 2);
  const h = Math.min(src.height - y, b.height + padding * 2);
  const out = newCanvas(w, h);
  out.getContext("2d").drawImage(src, x, y, w, h, 0, 0, w, h);
  return out;
}

/** A typed signature in a script font, on a transparent canvas. */
export function renderTypedSignature({
  text,
  colour = "#1a1a1a",
  fontFamily = '"Segoe Script", "Brush Script MT", "Snell Roundhand", cursive'
}) {
  const c = newCanvas(1400, 400);
  const ctx = c.getContext("2d");
  ctx.fillStyle = colour;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  let size = 200;
  do {
    ctx.font = `italic ${size}px ${fontFamily}`;
    size -= 8;
  } while (ctx.measureText(text).width > c.width - 80 && size > 24);
  ctx.fillText(text, c.width / 2, c.height / 2);
  return trimTransparent(c, 16);
}

/**
 * A drawing surface that records strokes and redraws them smoothly.
 * Mouse, touch and pen all work through pointer events. Strokes are kept as point lists so Undo is exact.
 */
export class SignaturePad {
  constructor(
    canvas,
    { colour = "#1a1a1a", lineWidth = 5, onChange = () => {} } = {}
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.colour = colour;
    this.lineWidth = lineWidth;
    this.onChange = onChange;
    this.strokes = [];
    this.active = null;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", (e) => this.#down(e));
    canvas.addEventListener("pointermove", (e) => this.#move(e));
    canvas.addEventListener("pointerup", (e) => this.#up(e));
    canvas.addEventListener("pointercancel", (e) => this.#up(e));
  }

  #point(e) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * this.canvas.width,
      y: ((e.clientY - r.top) / r.height) * this.canvas.height
    };
  }

  #down(e) {
    if (e.button !== undefined && e.button > 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.active = [this.#point(e)];
    this.strokes.push(this.active);
    this.redraw();
    e.preventDefault();
  }

  #move(e) {
    if (!this.active) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e])
      this.active.push(this.#point(ev));
    this.redraw();
  }

  #up() {
    if (!this.active) return;
    this.active = null;
    this.onChange(this.isEmpty());
  }

  setColour(colour) {
    this.colour = colour;
    this.redraw();
  }

  isEmpty() {
    return this.strokes.length === 0;
  }

  undo() {
    this.strokes.pop();
    this.redraw();
    this.onChange(this.isEmpty());
  }

  clear() {
    this.strokes = [];
    this.redraw();
    this.onChange(true);
  }

  redraw() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.strokeStyle = this.colour;
    ctx.fillStyle = this.colour;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = this.lineWidth * (this.canvas.width / 700);
    for (const s of this.strokes) {
      if (s.length === 1) {
        ctx.beginPath();
        ctx.arc(s[0].x, s[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length - 1; i++) {
        const mx = (s[i].x + s[i + 1].x) / 2;
        const my = (s[i].y + s[i + 1].y) / 2;
        ctx.quadraticCurveTo(s[i].x, s[i].y, mx, my);
      }
      ctx.lineTo(s[s.length - 1].x, s[s.length - 1].y);
      ctx.stroke();
    }
  }

  /** The signature on a transparent canvas, trimmed. Null when empty. */
  toCanvas() {
    return this.isEmpty() ? null : trimTransparent(this.canvas, 16);
  }
}
