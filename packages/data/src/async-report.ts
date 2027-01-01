import { checkFields, checkedList } from './filter-settings.js';
import type { RowBlock } from './async-rows.js';

/** A server-issued version and the exact authorized query identity.
 * Change the model when filters, order, permissions or dataset change. */
export interface AsyncReportScope {
  readonly scope: string;
  readonly version: string;
}

/** A single partition of the complete matched result, in server order. */
export interface AsyncMatchSummary {
  readonly count: number;
  readonly sum: number;
  readonly facets: readonly { readonly value: string; readonly count: number }[];
}

export interface AsyncPageReport extends AsyncReportScope {
  readonly offset: number;
  /** Explicit null means the page is available without a complete aggregate. */
  readonly matched: AsyncMatchSummary | null;
}

function verify(ok: boolean): asserts ok {
  if (!ok) throw new TypeError('Inconsistent page or summary');
}

function identity(value: string) {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024;
}

/** Pin the same totals across concurrent, independently completed pages.
 * A rejected read retires the report until the owner invalidates the cache. */
export class ReportGuard {
  private readonly expected: AsyncReportScope;
  private report?: { total: number; matched: AsyncMatchSummary | null };
  private failed = false;

  constructor(expected: AsyncReportScope) {
    checkFields(expected, ['scope', 'version']);
    verify(identity(expected.scope) && identity(expected.version));
    this.expected = { ...expected };
  }

  accept<R>(block: RowBlock<R>, offset: number, limit: number): void {
    const { report, rows, total } = block;
    checkFields(report, ['scope', 'version', 'offset', 'matched']);
    verify(report!.scope === this.expected.scope && report!.version === this.expected.version &&
      report!.offset === offset && rows.length === Math.max(0, Math.min(limit, total - offset)));
    const { matched } = report!;
    if (this.report) {
      verify(this.report.total === total && (matched === null) === (this.report.matched === null));
    }
    if (matched === null) {
      this.report = { total, matched };
      return;
    }
    checkFields(matched, ['count', 'sum', 'facets']);
    verify(matched.count === total && Number.isFinite(matched.sum) && (total > 0 || matched.sum === 0));
    const counts = new Map<string, number>();
    let partition = 0;
    const facets = checkedList(matched.facets, 10_000).map(facet => {
      checkFields(facet, ['value', 'count']);
      const { value, count } = facet;
      verify(identity(value) && !counts.has(value) && Number.isSafeInteger(count) && count > 0);
      counts.set(value, count);
      partition += count;
      return Object.freeze({ value, count });
    });
    verify(partition === total);
    const previous = this.report?.matched;
    if (previous) {
      verify(previous.sum === matched.sum && previous.facets.every(facet => counts.get(facet.value) === facet.count));
    } else {
      this.report = {
        total, matched: Object.freeze({ count: total, sum: matched.sum, facets: Object.freeze(facets) }),
      };
    }
  }

  reject(): void { this.failed = true; }

  clear(): void {
    this.report = undefined;
    this.failed = false;
  }

  summary(): AsyncMatchSummary | null {
    return this.failed ? null : this.report?.matched ?? null;
  }
}
