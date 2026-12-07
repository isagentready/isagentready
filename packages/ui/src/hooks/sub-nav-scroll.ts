/** The scroll rules of the breadcrumb bar: it tucks away on a scroll down and returns on a scroll up. */

/** Near the top of the page, the bar always shows. */
export const topZone = 80;

/** A smaller scroll does not change the state. */
const minDelta = 8;

export type ScrollState = { readonly anchorY: number; readonly tucked: boolean };

export const nextScrollState = ({
  anchorY,
  y,
  tucked,
}: ScrollState & { readonly y: number }): ScrollState => {
  if (y < topZone) {
    return { anchorY: y, tucked: false };
  }
  const delta = y - anchorY;
  return Math.abs(delta) < minDelta ? { anchorY, tucked } : { anchorY: y, tucked: delta > 0 };
};
