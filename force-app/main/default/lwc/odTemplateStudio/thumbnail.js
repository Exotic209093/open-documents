/** Width in CSS pixels of the template gallery thumbnail. */
export const THUMBNAIL_WIDTH = 480;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("The page image could not be read."));
    image.src = src;
  });
}

/**
 * Downscales a rendered page image (the preview's PNG data URL) to `width` pixels wide, keeping
 * its proportions, and returns it as base64 PNG without the data URL prefix. It never enlarges a
 * smaller image. Returns null where a canvas is unavailable or the image is empty.
 * @param {string} src
 * @param {number} [width]
 * @returns {Promise<string|null>}
 */
export async function pageThumbnail(src, width = THUMBNAIL_WIDTH) {
  if (!src || typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  let context = null;
  try {
    context = canvas.getContext ? canvas.getContext("2d") : null;
  } catch {
    context = null;
  }
  if (!context) {
    return null;
  }
  const image = await loadImage(src);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (!naturalWidth || !naturalHeight) {
    return null;
  }
  const w = Math.min(width, naturalWidth);
  const h = Math.max(1, Math.round((naturalHeight * w) / naturalWidth));
  canvas.width = w;
  canvas.height = h;
  // Setting the size resets the context, so the smoothing settings come after it.
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, w, h);
  const url = canvas.toDataURL("image/png");
  const prefix = "data:image/png;base64,";
  return url && url.startsWith(prefix) ? url.slice(prefix.length) : null;
}
