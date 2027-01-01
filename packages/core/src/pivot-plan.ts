import type { CellValue } from './types.js';

export interface PivotAxisOptions {
  maxRowGroups?: number;
  maxColumnGroups?: number;
  maxCells?: number;
  /** Explicit opt-in. Ties use source order. Omitted groups share a separate bucket. */
  topRows?: number;
  topColumns?: number;
}
export type PivotBucket =
  | { kind: 'key'; key: CellValue; count: number }
  | { kind: 'other'; groups: number; count: number };

export interface PivotAxisPlan {
  rowGroups: number;
  columnGroups: number;
  intersections: number;
  projectedCells: number;
  exceeded: ('rows' | 'columns' | 'cells')[];
  rows: PivotBucket[];
  columns: PivotBucket[];
}

function increment(counts: Map<CellValue, number>, key: CellValue) {
  if (typeof key === 'number' && !Number.isFinite(key)) throw new TypeError('Invalid pivot key');
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function buckets(counts: Map<CellValue, number>, top?: number): PivotBucket[] {
  const all = [...counts];
  const limit = top ?? counts.size;
  if (limit < all.length) all.sort((a, b) => b[1] - a[1]);
  const values: PivotBucket[] = all.slice(0, limit).map(([key, count]) => ({ kind: 'key', key, count }));
  if (limit < all.length) {
    const count = all.slice(limit).reduce((total, [, n]) => total + n, 0);
    values.push({ kind: 'other', groups: all.length - limit, count });
  }
  return values;
}

/**
 * Count typed keys in O(distinct rows + distinct columns) space. No cell
 * matrix or record-index lists are created, even for a rejected plan.
 */
export function planPivotAxes<Row>(
  records: readonly Row[], row: (item: Row) => CellValue, column: (item: Row) => CellValue,
  options: PivotAxisOptions = {},
): PivotAxisPlan {
  const { maxRowGroups = 5000, maxColumnGroups = 256, maxCells = 100_000, topRows, topColumns } = options;
  for (const n of [maxRowGroups, maxColumnGroups, maxCells, topRows, topColumns]) {
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 1)) throw new RangeError('Invalid pivot axis limit');
  }
  const left = new Map<CellValue, number>(), right = new Map<CellValue, number>();
  for (const entry of records) {
    increment(left, row(entry));
    increment(right, column(entry));
  }
  const rowGroups = left.size, columnGroups = right.size;
  const height = Math.min(rowGroups, (topRows ?? rowGroups) + 1);
  const width = Math.min(columnGroups, (topColumns ?? columnGroups) + 1);
  const projectedCells = height * width;
  const exceeded: PivotAxisPlan['exceeded'] = [];
  if (height > maxRowGroups) exceeded.push('rows');
  if (width > maxColumnGroups) exceeded.push('columns');
  if (projectedCells > maxCells) exceeded.push('cells');
  return {
    rowGroups, columnGroups, intersections: rowGroups * columnGroups, projectedCells, exceeded,
    rows: exceeded.length ? [] : buckets(left, topRows),
    columns: exceeded.length ? [] : buckets(right, topColumns),
  };
}
