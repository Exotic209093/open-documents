// Pure geometry for the image editor. No DOM.

export const PRESETS = {
  logo: { width: 512, height: 512 },
  banner: { width: 1600, height: 400 },
  a4header: { width: 2480, height: 600 },
  square: { width: 1024, height: 1024 }
};

/** Largest allowed side. Keeps canvases inside browser limits and uploads inside the REST limit. */
export const MAX_SIDE = 4096;

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** Clamp a crop rectangle to an image. Returns integers, at least 1×1. */
export function clampRect(rect, imgW, imgH) {
  let x = Math.round(rect.x);
  let y = Math.round(rect.y);
  let w = Math.round(rect.width);
  let h = Math.round(rect.height);
  if (w < 0) {
    x += w;
    w = -w;
  }
  if (h < 0) {
    y += h;
    h = -h;
  }
  x = clamp(x, 0, Math.max(0, imgW - 1));
  y = clamp(y, 0, Math.max(0, imgH - 1));
  w = clamp(w, 1, imgW - x);
  h = clamp(h, 1, imgH - y);
  return { x, y, width: w, height: h };
}

/**
 * Rectangle selected in CSS pixels on the page, mapped into captured-screenshot pixels.
 * `scale` is screenshot pixels per CSS pixel (window.devicePixelRatio, or imageWidth / viewportWidth,
 * which also absorbs rounding). The result is clamped so the crop never leaves the image.
 */
export function pageRectToImageRect(rect, scale, imgW, imgH) {
  return clampRect(
    {
      x: rect.x * scale,
      y: rect.y * scale,
      width: rect.width * scale,
      height: rect.height * scale
    },
    imgW,
    imgH
  );
}

/** Map a pointer position inside a displayed canvas to image pixels. */
export function displayToImage(point, displayW, displayH, imgW, imgH) {
  return {
    x: clamp((point.x / displayW) * imgW, 0, imgW),
    y: clamp((point.y / displayH) * imgH, 0, imgH)
  };
}

/** Size to resize to. mode "exact" keeps the given size; "fit" keeps aspect inside a box; "cover" fills the box. */
export function resizeTarget(srcW, srcH, boxW, boxH, mode = "fit") {
  const w = clamp(Math.round(boxW), 1, MAX_SIDE);
  const h = clamp(Math.round(boxH), 1, MAX_SIDE);
  if (mode === "exact") return { width: w, height: h, scale: 1 };
  const sx = w / srcW;
  const sy = h / srcH;
  const scale = mode === "cover" ? Math.max(sx, sy) : Math.min(sx, sy);
  return {
    width: clamp(Math.round(srcW * scale), 1, MAX_SIDE),
    height: clamp(Math.round(srcH * scale), 1, MAX_SIDE),
    scale
  };
}

/** Keep aspect ratio when one side is edited. */
export function linkedSize(srcW, srcH, changed, value) {
  const v = clamp(Math.round(value), 1, MAX_SIDE);
  if (changed === "width")
    return {
      width: v,
      height: clamp(Math.round((v * srcH) / srcW), 1, MAX_SIDE)
    };
  return {
    width: clamp(Math.round((v * srcW) / srcH), 1, MAX_SIDE),
    height: v
  };
}

/** Source rectangle that "cover" draws into a target box (centre crop). */
export function coverSource(srcW, srcH, boxW, boxH) {
  const scale = Math.max(boxW / srcW, boxH / srcH);
  const w = boxW / scale;
  const h = boxH / scale;
  return { x: (srcW - w) / 2, y: (srcH - h) / 2, width: w, height: h };
}

/** Radius cannot exceed half the shorter side. */
export function clampRadius(radius, width, height) {
  return clamp(Math.round(radius), 0, Math.floor(Math.min(width, height) / 2));
}

/** Bounding box of non-transparent pixels in RGBA data, or null when fully transparent. */
export function opaqueBounds(data, width, height, alphaThreshold = 8) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Decode a data: URL to bytes without fetch. */
export function dataUrlToBytes(dataUrl) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error("Not a data URL");
  const mime = m[1] || "application/octet-stream";
  if (m[2]) {
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime, bytes };
  }
  return { mime, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
