// Colour helpers. Pure, no DOM. Used to turn the colour read from a Salesforce page into an accent.

/** The neutral accent used when the page offers no colour. A blue-grey, not a brand colour. */
export const NEUTRAL_ACCENT = "#5b6b7f";

/** Parse #rgb, #rrggbb, rgb(), rgba() into { r, g, b, a } or null. */
export function parseColour(value) {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) {
    const [r, g, b] = m[1].split("").map((h) => parseInt(h + h, 16));
    return { r, g, b, a: 1 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
  if (m) {
    return {
      r: parseInt(m[1].slice(0, 2), 16),
      g: parseInt(m[1].slice(2, 4), 16),
      b: parseInt(m[1].slice(4, 6), 16),
      a: m[2] ? parseInt(m[2], 16) / 255 : 1
    };
  }
  m =
    /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d*\.?\d+%?))?\s*\)$/.exec(
      v
    );
  if (m) {
    let a = 1;
    if (m[4] !== undefined)
      a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    const clamp = (n) => Math.max(0, Math.min(255, Math.round(parseFloat(n))));
    return { r: clamp(m[1]), g: clamp(m[2]), b: clamp(m[3]), a };
  }
  return null;
}

export function toHex({ r, g, b }) {
  return "#" + [r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("");
}

/** WCAG relative luminance, 0..1. */
export function luminance({ r, g, b }) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white text, whichever contrasts more with the background hex. */
export function readableTextOn(backgroundHex) {
  const bg = parseColour(backgroundHex) || parseColour(NEUTRAL_ACCENT);
  const white = { r: 255, g: 255, b: 255 };
  const black = { r: 0, g: 0, b: 0 };
  return contrastRatio(bg, white) >= contrastRatio(bg, black)
    ? "#ffffff"
    : "#000000";
}

/**
 * Choose the accent from candidate colour strings read off the page (in priority order).
 * Skips unparseable, transparent, and near-white/near-black values that are not an accent.
 * Returns a #rrggbb string.
 */
export function pickAccent(candidates) {
  for (const raw of candidates || []) {
    const c = parseColour(raw);
    if (!c || c.a < 0.9) continue;
    const l = luminance(c);
    if (l > 0.9 || l < 0.01) continue;
    return toHex(c);
  }
  return NEUTRAL_ACCENT;
}

/** CSS custom properties that may hold the org's brand colour, most specific first. */
export const BRAND_VARIABLES = [
  "--lwc-brandPrimary",
  "--lwc-brandAccessible",
  "--slds-g-color-brand-base-40",
  "--slds-g-color-brand-base-50",
  "--slds-g-color-accent-1",
  "--lwc-colorBackgroundButtonBrand",
  "--lwc-brandBackgroundPrimary"
];
