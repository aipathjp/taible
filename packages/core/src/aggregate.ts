/**
 * Column / range aggregation primitives, shared by group-summary rows, the
 * status bar's selection summary, and any consumer that needs sum / average /
 * min / max / median / count over a set of cell values. Pure and value-typed
 * so it is trivially unit-testable.
 */

import type { CellValue } from './types.js';

/** Supported aggregation functions. */
export type AggregateFn = 'sum' | 'avg' | 'count' | 'min' | 'max' | 'median';

/** Coerce a cell value to a finite number, or null when not numeric. */
function toNumber(value: CellValue): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'string') {
    const t = value.trim();
    if (t === '') {
      return null;
    }
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Is the value "present" for COUNTA-style counting (not null / empty string)? */
function isPresent(value: CellValue): boolean {
  return value !== null && value !== '';
}

// Reuse the same coercion and empty-set semantics for pivot cells and totals.
// Only an exact median needs to retain individual numbers.
export class AggregateAccumulator {
  private count = 0;
  private result = 0;
  private readonly values?: number[];

  constructor(private readonly fn: AggregateFn) {
    if (fn === 'median') this.values = [];
    if (fn === 'min') this.result = Infinity;
    if (fn === 'max') this.result = -Infinity;
  }

  add(value: CellValue): void {
    if (this.fn === 'count') {
      if (isPresent(value)) this.count++;
      return;
    }
    const n = toNumber(value);
    if (n === null) return;
    this.count++;
    switch (this.fn) {
      case 'min': this.result = Math.min(this.result, n); break;
      case 'max': this.result = Math.max(this.result, n); break;
      case 'median': this.values!.push(n); break;
      case 'sum':
      case 'avg': this.result += n; break;
    }
  }

  value(): number | null {
    if (this.fn === 'count') return this.count;
    if (this.count === 0) return null;
    if (this.fn === 'avg') return this.result / this.count;
    if (this.values) {
      const sorted = this.values.sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
    }
    return this.result;
  }
}

/**
 * Aggregate `values` with `fn`. `count` returns the number of non-empty cells.
 * Every other function operates on the numeric subset and returns `null` when
 * there are no numeric values.
 */
export function aggregate(values: readonly CellValue[], fn: AggregateFn): number | null {
  const acc = new AggregateAccumulator(fn);
  for (const value of values) acc.add(value);
  return acc.value();
}

/** Distinct cell values with display labels, sorted by label (for set filters). */
export function distinctValues(
  values: readonly CellValue[],
  label: (v: CellValue) => string,
): { value: CellValue; label: string }[] {
  const seen = new Map<string, CellValue>();
  for (const v of values) {
    const l = label(v);
    if (!seen.has(l)) {
      seen.set(l, v);
    }
  }
  return [...seen.entries()]
    .map(([l, value]) => ({ value, label: l }))
    // Labels are unique (deduped above), so a strict < / >= split suffices.
    .sort((a, b) => (a.label < b.label ? -1 : 1));
}
