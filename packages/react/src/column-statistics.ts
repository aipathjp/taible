import { aggregate, toNumberOrNull, type AggregateFn, type CellValue } from '@ai-path/tb-core';
import type { DataView } from '@ai-path/tb-data';
import type { SheetEngine } from '@ai-path/tb-formula';

// Keep only scalar results for a bounded set of physical columns in one view.
// A hit must not reorder the map for every painted cell.
const MAX_COLUMNS = 256;

interface Bounds {
  min: number;
  max: number;
}

interface Statistics extends Bounds {
  count: number;
  numericCount: number;
  sum: number;
  median?: number | null;
  domain: Bounds;
  includesHidden: boolean;
}

// Unlike summaries, visual rules do not coerce booleans or numeric text.
function extendDomain(domain: Bounds, value: unknown): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < domain.min) domain.min = value;
    if (value > domain.max) domain.max = value;
  }
}

export class ColumnStatistics {
  private readonly entries = new Map<number, Statistics>();
  private revision = 0;

  constructor(private readonly engine: SheetEngine, private readonly rows: DataView['rows']) {}

  /** Consume the engine's physical row,column keys, including dependencies
   * and spill changes. Stop as soon as no cached column remains. */
  invalidate(changed: ReadonlySet<string>): boolean {
    this.revision++;
    for (const key of changed) {
      this.entries.delete(Number(key.slice(key.indexOf(',') + 1)));
      if (this.entries.size === 0) return false;
    }
    return true;
  }

  private collect(col: number, withMedian: boolean): Statistics {
    const cached = this.entries.get(col);
    if (cached && (!withMedian || cached.median !== undefined)) return cached;

    const revision = this.revision;
    const visible = this.rows.visibleCount;
    const stats: Statistics = {
      min: Infinity, max: -Infinity, count: 0, numericCount: 0, sum: 0,
      domain: { min: Infinity, max: -Infinity }, includesHidden: visible === this.rows.length,
    };
    // Only an exact median needs individual values, and only during this call.
    const samples: CellValue[] | undefined = withMedian ? [] : undefined;
    // Use visual order even for commutative aggregates: floating-point sums
    // depend on the order of addition. Match the core aggregate's coercion.
    for (let i = 0; i < visible; i++) {
      const value = this.engine.getValue({ row: this.rows.getPhysicalIndex(i), col }) as CellValue;
      samples?.push(value);
      extendDomain(stats.domain, value);
      if (value !== null && value !== '') stats.count++;
      const n = toNumberOrNull(value);
      if (n === null || !Number.isFinite(n)) continue;
      stats.numericCount++;
      stats.sum += n;
      stats.min = Math.min(stats.min, n);
      stats.max = Math.max(stats.max, n);
    }
    if (samples) stats.median = aggregate(samples, 'median');

    // A write triggered during a read supersedes this scan.
    if (this.revision !== revision) return stats;
    if (!cached && this.entries.size === MAX_COLUMNS) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(col, stats);
    return stats;
  }

  result(col: number, fn: AggregateFn): number | null {
    const stats = this.collect(col, fn === 'median');
    if (fn === 'count') return stats.count;
    if (stats.numericCount === 0) return null;
    switch (fn) {
      case 'sum': return stats.sum;
      case 'avg': return stats.sum / stats.numericCount;
      case 'min': return stats.min;
      case 'max': return stats.max;
      case 'median': return stats.median!;
    }
  }

  domain(col: number): Bounds {
    const stats = this.collect(col, false);
    // A summary alone must not read hidden rows. Extend its numeric domain
    // only for a visual rule, without sorting or retaining hidden row IDs.
    if (!stats.includesHidden) {
      for (let row = 0; row < this.rows.length; row++) {
        if (this.rows.isHidden(row)) extendDomain(stats.domain, this.engine.getValue({ row, col }));
      }
      stats.includesHidden = true;
    }
    return stats.domain;
  }
}
