/**
 * Pure scroll math: given the current scroll offset and a target cell, compute
 * the minimal new scroll offset that brings the cell fully into the body
 * viewport (frozen leading cells are always visible, so they never force a
 * scroll). Clamped to the valid scroll range.
 */

import { maxScroll, summaryBandHeight, type GridGeometry, type Rect } from './geometry.js';

export interface ScrollOffset {
  left: number;
  top: number;
}

function axis(
  offset: number,
  size: number,
  scroll: number,
  viewport: number,
  frozenExtent: number,
  max: number,
): number {
  // Frozen leading cells (offset within the frozen band) need no scrolling.
  if (offset < frozenExtent) {
    return Math.min(scroll, max);
  }
  const visibleStart = scroll + frozenExtent;
  const visibleEnd = scroll + viewport;
  let next = scroll;
  if (offset < visibleStart) {
    next = offset - frozenExtent;
  } else if (offset + size > visibleEnd) {
    next = offset + size - viewport;
  }
  return Math.max(0, Math.min(next, max));
}

export function scrollToCell(
  geom: GridGeometry,
  scroll: ScrollOffset,
  clientWidth: number,
  clientHeight: number,
  row: number,
  col: number,
): ScrollOffset {
  return scrollToTarget(geom, scroll, clientWidth, clientHeight, row, col);
}

/** @internal Editors can span multiple cells. Keep the leading edge visible
 * when the field is wider or taller than the unfrozen viewport. */
export function scrollToTarget(
  geom: GridGeometry,
  scroll: ScrollOffset,
  clientWidth: number,
  clientHeight: number,
  row: number,
  col: number,
  editor?: Pick<Rect, 'width' | 'height'>,
): ScrollOffset {
  const { maxLeft, maxTop } = maxScroll(geom, clientWidth, clientHeight);
  const frozenW = geom.colSizes.getOffset(Math.min(geom.frozenCols, geom.colSizes.getCount()));
  const frozenH = geom.rowSizes.getOffset(Math.min(geom.frozenRows, geom.rowSizes.getCount()));
  const width = clientWidth - geom.rowHeaderWidth;
  // The summary band covers the bottom edge of the body.
  const height = clientHeight - geom.colHeaderHeight - summaryBandHeight(geom);
  return {
    left: axis(
      geom.colSizes.getOffset(col),
      editor ? Math.min(editor.width, Math.max(0, width - frozenW)) : geom.colSizes.getSize(col),
      scroll.left,
      width,
      frozenW,
      maxLeft,
    ),
    top: axis(
      geom.rowSizes.getOffset(row),
      editor ? Math.min(editor.height, Math.max(0, height - frozenH)) : geom.rowSizes.getSize(row),
      scroll.top,
      height,
      frozenH,
      maxTop,
    ),
  };
}

/** Clamp a desired scroll offset to the valid range. */
export function clampScroll(
  geom: GridGeometry,
  desired: ScrollOffset,
  clientWidth: number,
  clientHeight: number,
): ScrollOffset {
  const { maxLeft, maxTop } = maxScroll(geom, clientWidth, clientHeight);
  return {
    left: Math.max(0, Math.min(desired.left, maxLeft)),
    top: Math.max(0, Math.min(desired.top, maxTop)),
  };
}
