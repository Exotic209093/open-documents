// Canvas operations for the editor. Browser only.
import {
  clamp,
  clampRect,
  clampRadius,
  dataUrlToBytes,
  resizeTarget,
  coverSource,
  MAX_SIDE
} from "./geometry.js";

export function newCanvas(width, height) {
  const c = document.createElement("canvas");
  c.width = clamp(Math.round(width), 1, MAX_SIDE);
  c.height = clamp(Math.round(height), 1, MAX_SIDE);
  return c;
}

/** Decode a data: URL, blob URL or http(s) URL into a canvas. */
export async function canvasFromSource(src) {
  let blob;
  if (src.startsWith("data:")) {
    const { mime, bytes } = dataUrlToBytes(src);
    blob = new Blob([bytes], { type: mime });
  } else {
    const res = await fetch(src, { credentials: "omit" });
    if (!res.ok)
      throw new Error(`Could not download the image (${res.status}).`);
    blob = await res.blob();
  }
  const bmp = await createImageBitmap(blob);
  const c = newCanvas(bmp.width, bmp.height);
  c.getContext("2d").drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

export function cloneCanvas(src) {
  const c = newCanvas(src.width, src.height);
  c.getContext("2d").drawImage(src, 0, 0);
  return c;
}

export function cropCanvas(src, rect) {
  const r = clampRect(rect, src.width, src.height);
  const c = newCanvas(r.width, r.height);
  c.getContext("2d").drawImage(
    src,
    r.x,
    r.y,
    r.width,
    r.height,
    0,
    0,
    r.width,
    r.height
  );
  return c;
}

/** mode: "fit" (keep aspect inside the box), "cover" (fill the box, centre crop), "exact" (stretch). */
export function resizeCanvas(src, boxW, boxH, mode = "fit") {
  if (mode === "cover") {
    const w = clamp(Math.round(boxW), 1, MAX_SIDE);
    const h = clamp(Math.round(boxH), 1, MAX_SIDE);
    const c = newCanvas(w, h);
    const s = coverSource(src.width, src.height, w, h);
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, s.x, s.y, s.width, s.height, 0, 0, w, h);
    return c;
  }
  const t = resizeTarget(src.width, src.height, boxW, boxH, mode);
  const c = newCanvas(t.width, t.height);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, t.width, t.height);
  return c;
}

function roundedPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (r <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Apply rounded corners and a border. Returns a new canvas of the same size.
 * Corners outside the radius stay transparent, so the PNG keeps its alpha channel.
 */
export function finishCanvas(
  src,
  { borderWidth = 0, borderColour = "#000000", radius = 0 } = {}
) {
  const w = src.width;
  const h = src.height;
  const bw = clamp(Math.round(borderWidth), 0, Math.floor(Math.min(w, h) / 2));
  const r = clampRadius(radius, w, h);
  if (bw === 0 && r === 0) return src;
  const c = newCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.save();
  roundedPath(ctx, 0, 0, w, h, r);
  ctx.clip();
  ctx.drawImage(src, 0, 0);
  ctx.restore();
  if (bw > 0) {
    ctx.save();
    roundedPath(ctx, 0, 0, w, h, r);
    ctx.clip();
    ctx.lineWidth = bw * 2; // clipped to the outline, so only the inner half shows
    ctx.strokeStyle = borderColour;
    roundedPath(ctx, 0, 0, w, h, r);
    ctx.stroke();
    ctx.restore();
  }
  return c;
}

export async function canvasToPngBytes(canvas) {
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not encode the PNG."))),
      "image/png"
    )
  );
  return new Uint8Array(await blob.arrayBuffer());
}
