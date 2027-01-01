import { summaryBandHeight, type GridGeometry } from './geometry.js';

/**
 * Limit the data viewport, excluding headings, pinned summaries and outer controls.
 * Supply one or both positive integers. The smaller limit wins, with enough space
 * for all frozen rows and the first non-frozen row when present.
 */
export interface BodyScrollOptions {
  /** Size to the first N visible rows, counting frozen data rows and their actual heights. */
  maxVisibleRows?: number;
  /** Maximum data height in CSS pixels. */
  maxHeight?: number;
}

export function bodyScrollHeight(geom: GridGeometry, options?: BodyScrollOptions | false): number | undefined {
  if (options === undefined || options === false) return undefined;
  const { maxVisibleRows, maxHeight } = options;
  if (maxVisibleRows === undefined && maxHeight === undefined) {
    throw new RangeError('bodyScroll requires maxVisibleRows or maxHeight');
  }
  for (const limit of [maxVisibleRows, maxHeight]) {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
      throw new RangeError('bodyScroll limits must be positive safe integers');
    }
  }
  const { rowSizes, frozenRows } = geom;
  const count = rowSizes.getCount();
  // Sparse offsets cost the same regardless of how many rows are in the view.
  const rows = rowSizes.getOffset(Math.min(count, maxVisibleRows ?? count));
  const minimum = rowSizes.getOffset(Math.min(count, frozenRows + 1));
  return geom.colHeaderHeight + Math.max(minimum, Math.min(rows, maxHeight ?? Infinity)) + summaryBandHeight(geom);
}
