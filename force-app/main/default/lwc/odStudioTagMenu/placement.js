/** Space kept between the menu and the caret, and between the menu and the viewport edge (px). */
export const GAP = 4;

/**
 * Where to draw the tag menu. `top` and `left` are viewport coordinates of the
 * bottom-left corner of the caret, `anchorHeight` is the caret's line height.
 * The menu opens below the caret; when it does not fit below and there is more
 * room above, it opens above the caret line instead. It is moved left so it
 * does not run past the right edge.
 * @returns {{ top: number, left: number, placement: "below" | "above" }}
 */
export function placeMenu({
  top,
  left,
  anchorHeight = 0,
  menuHeight = 0,
  menuWidth = 0,
  viewportHeight,
  viewportWidth
}) {
  const caretTop = top - anchorHeight;
  const roomBelow = viewportHeight - top - GAP * 2;
  const roomAbove = caretTop - GAP * 2;
  const above = menuHeight > roomBelow && roomAbove > roomBelow;
  const maxLeft = viewportWidth - menuWidth - GAP;
  return {
    top: above ? Math.max(GAP, caretTop - GAP - menuHeight) : top + GAP,
    left: Math.max(GAP, Math.min(left, maxLeft)),
    placement: above ? "above" : "below"
  };
}
