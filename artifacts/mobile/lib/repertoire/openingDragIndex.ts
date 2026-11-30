/**
 * Resolve a sibling drop index from drag geometry.
 * Prefers measured row frames (pageY + height); falls back to a uniform estimate.
 */

export const OPENING_DRAG_ROW_FALLBACK = 72;

export type OpeningDragRowFrame = {
  /** Window/page Y of the row top. */
  pageY: number;
  height: number;
};

/**
 * Given the dragged item's sibling index and the drag translationY, return the
 * target sibling index (clamped). Heights are per sibling in current manual order.
 */
export function dropIndexFromTranslation(
  translationY: number,
  siblingIndex: number,
  siblingCount: number,
  siblingHeights?: readonly number[],
): number {
  if (siblingCount <= 1) return 0;
  const from = Math.max(0, Math.min(siblingIndex, siblingCount - 1));
  if (!Number.isFinite(translationY) || translationY === 0) return from;

  const heightAt = (index: number): number => {
    const measured = siblingHeights?.[index];
    if (typeof measured === 'number' && measured > 0) return measured;
    return OPENING_DRAG_ROW_FALLBACK;
  };

  let remaining = translationY;
  let index = from;

  if (remaining > 0) {
    while (index < siblingCount - 1) {
      const step = heightAt(index + 1);
      if (remaining < step / 2) break;
      remaining -= step;
      index += 1;
    }
  } else {
    while (index > 0) {
      const step = heightAt(index - 1);
      if (-remaining < step / 2) break;
      remaining += step;
      index -= 1;
    }
  }

  return index;
}

/**
 * Prefer absolute finger Y against measured sibling frames (handles uneven
 * heights and intervening expanded tree rows between siblings).
 * Falls back to translation-based estimate when frames are incomplete.
 */
export function dropIndexFromPointer(
  absoluteY: number,
  translationY: number,
  siblingIndex: number,
  siblingCount: number,
  frames?: readonly (OpeningDragRowFrame | null | undefined)[],
): number {
  if (siblingCount <= 1) return 0;
  const from = Math.max(0, Math.min(siblingIndex, siblingCount - 1));
  if (
    frames &&
    frames.length === siblingCount &&
    frames.every((frame) => frame && frame.height > 0 && Number.isFinite(frame.pageY))
  ) {
    let best = from;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < siblingCount; i += 1) {
      const frame = frames[i]!;
      const center = frame.pageY + frame.height / 2;
      const dist = Math.abs(absoluteY - center);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return best;
  }
  const heights = frames?.map((frame) => frame?.height ?? 0);
  return dropIndexFromTranslation(translationY, from, siblingCount, heights);
}
