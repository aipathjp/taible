/**
 * Pure column-summary aggregation.
 *
 * Computes a single numeric statistic over a sequence of {@link CellValue}s.
 * {@link toNumberOrNull} defines the coercion contract used by every numeric
 * aggregate: numbers pass through, numeric strings parse, booleans map to 1/0,
 * and everything else (text, blanks, `null`) is non-numeric. {@link summarize}
 * works over a materialized array; {@link summarizeColumn} adapts a lazy
 * row-accessor to the same logic without building an intermediate array.
 */

import type { CellValue } from './types.js';

/** The supported aggregation kinds. */
export type SummaryFn = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'countNumbers';

/**
 * Coerce a cell value to a number, or `null` when it is not numeric.
 *
 * - `number`: returned as-is (including `NaN`/`Infinity`, which the caller may
 *   produce intentionally — they remain "numeric").
 * - `string`: parsed as a number; blank or non-numeric strings yield `null`.
 * - `boolean`: `true` → 1, `false` → 0.
 * - `null`: `null`.
 */
export function toNumberOrNull(value: CellValue): number | null {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return null;
    }
    const n = Number(trimmed);
    return Number.isNaN(n) ? null : n;
  }
  // value is null here.
  return null;
}

/** Is a cell value non-empty (i.e. not `null` and not a blank/whitespace string)? */
function isNonEmpty(value: CellValue): boolean {
  if (value === null) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim() !== '';
  }
  return true;
}

/**
 * Aggregate a list of cell values.
 *
 * - `count`: number of non-empty cells.
 * - `countNumbers`: number of numeric cells (per {@link toNumberOrNull}).
 * - `sum`/`avg`/`min`/`max`: over numeric cells only. With no numeric cells,
 *   `sum` is 0, `avg` is 0, and `min`/`max` are 0.
 */
export function summarize(values: readonly CellValue[], fn: SummaryFn): number {
  return summarizeColumn(values.length, (row) => values[row]!, fn);
}

/** Compute a statistic in a single pass over a lazy column, without materializing it. */
export function summarizeColumn(
  rowCount: number,
  getValue: (row: number) => CellValue,
  fn: SummaryFn,
): number {
  let count = 0;
  let result = fn === 'min' ? Infinity : fn === 'max' ? -Infinity : 0;
  for (let row = 0; row < rowCount; row++) {
    const value = getValue(row);
    if (fn === 'count') {
      if (isNonEmpty(value)) count++;
      continue;
    }
    const n = toNumberOrNull(value);
    if (n === null) continue;
    count++;
    switch (fn) {
      case 'min': result = Math.min(result, n); break;
      case 'max': result = Math.max(result, n); break;
      case 'sum':
      case 'avg': result += n; break;
    }
  }
  if (fn === 'count' || fn === 'countNumbers' || count === 0) return count;
  return fn === 'avg' ? result / count : result;
}
