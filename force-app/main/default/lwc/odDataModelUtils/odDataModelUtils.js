/**
 * Shared words and icons for the Data Models tab (docs/design/prototype/datamodel.js):
 * the state chip, object tiles and counts.
 */

const TILES = {
  Opportunity: { icon: "utility:opportunity", tone: "gold" },
  Account: { icon: "utility:company", tone: "blue" },
  Contact: { icon: "utility:user", tone: "purple" },
  Case: { icon: "utility:case", tone: "green" }
};
const DEFAULT_TILE = { icon: "utility:database", tone: "blue" };

/** `1 node`, `3 nodes`; `zero` (when given) for 0. */
export function plural(n, word, zero) {
  if (n === 0 && zero) {
    return zero;
  }
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * The state chip for a model row or detail: `Live v3`, `Live v3, draft changes` or
 * `Not published`, and whether it is live (green).
 * @param {{activeVersionNumber?: number, hasDraft?: boolean}} m
 */
export function modelState(m) {
  const live = m && m.activeVersionNumber;
  if (!live) {
    return { label: "Not published", live: false };
  }
  return {
    label: `Live v${live}${m.hasDraft ? ", draft changes" : ""}`,
    live: true
  };
}

/** The tile for an object: a utility icon name and a CSS class. */
export function objectTile(objectApiName) {
  const t = TILES[objectApiName] || DEFAULT_TILE;
  return { icon: t.icon, className: `od-tile od-tile_${t.tone}` };
}

/** Lowercase text of a model for search: name, object and description. */
export function searchText(m) {
  return [m.name, m.rootObject, m.description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}
