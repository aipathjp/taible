import { checkFields, checkedList, requireSetting } from './filter-settings.js';
import { queryRowIndices, type FieldViewQuery } from './field-view-query.js';
import type { RecordValue, StoredRecord } from './record-ledger.js';

export interface RecordReportScope {
  /** Must change on a workspace, actor, permission revision or accessible field change. */
  scope: string;
  connection: string;
  revision: number;
  fields: readonly string[];
  complete: boolean;
  /** A trusted adapter supplies records for this period and specifies the permitted aggregate. */
  period: string;
  row: string;
  column: string;
  measure: string;
  missing: 'zero' | 'omit';
  fingerprint: (canonical: string) => string;
}

export interface RecordPageRequest {
  query: FieldViewQuery;
  offset: number;
  limit: number;
}

export interface RecordSlice {
  row?: RecordValue;
  column?: RecordValue;
}

export interface RecordSummary extends RecordSlice {
  count: number;
  missing: number;
  sum: number;
}

export interface RecordPage {
  stamp: string;
  pageStamp: string;
  revision: number;
  complete: boolean;
  period: string;
  row: string;
  column: string;
  measure: string;
  missing: 'zero' | 'omit';
  request: RecordPageRequest;
  rows: StoredRecord[];
  page: RecordSummary;
  matched: RecordSummary;
  groups: RecordSummary[];
  /** Authorized axis values after applying all filters except the axis's own filter. */
  facets: Record<'row' | 'column', { value: RecordValue; count: number }[]>;
}

export interface RecordSelection {
  stamp: string;
  mode: 'page' | 'all';
  excluded: readonly string[];
}

export interface RecordTargets {
  rows: StoredRecord[];
  excluded: number;
  duplicates: number;
  locked: number;
}

/** Compute one immutable-in-time page from already authorized, single-version data.
 * Recreate this object with current permissions on every drill, export or action.
 * Return only page to the browser unless more records have been authorized.
 */
export function recordReport(
  input: readonly StoredRecord[], scope: RecordReportScope, request: RecordPageRequest,
) {
  checkFields(request, ['query', 'offset', 'limit']);
  const { query, offset, limit } = request;
  requireSetting(Number.isSafeInteger(offset) && offset >= 0 &&
    Number.isSafeInteger(limit) && limit >= 1 && limit <= 250);
  const { scope: identity, fields, revision, complete, period, row, column, measure, missing } = scope;
  requireSetting([row, column, measure].every(name => fields.includes(name)));
  const active = input.filter(item => item.deletedAt === null);
  const sourceValues = active.map(item => item.values);
  const indices = queryRowIndices(sourceValues, fields, query);
  const facet = (field: string) => {
    const axis = query.filters?.some(entry => entry.field === field)
      ? queryRowIndices(sourceValues, fields, { filters: query.filters.filter(entry => entry.field !== field) })
      : indices;
    const counts = new Map<RecordValue, number>();
    for (const i of axis) {
      const value = sourceValues[i]![field] ?? null;
      counts.set(value, (counts.get(value) ?? 0) + 1);
      requireSetting(counts.size <= 10_000);
    }
    return Array.from(counts, ([value, count]) => ({ value, count }));
  };
  const matched = indices.map(index => {
    const source = active[index]!;
    return { ...source, values: Object.fromEntries(Object.entries(source.values).filter(([key]) => fields.includes(key))) };
  });
  const keys = new Set(matched.map(item => item.key));
  requireSetting(keys.size === matched.length);
  const stamp = scope.fingerprint(JSON.stringify([
    identity, scope.connection, revision, fields, complete, period, row, column, measure, missing, query,
  ]));
  const pageStamp = stamp + ':' + offset + ':' + limit;
  const rows = matched.slice(offset, offset + limit);
  const total = (slice: RecordSlice = {}): RecordSummary => ({ ...slice, count: 0, missing: 0, sum: 0 });
  const add = (sum: RecordSummary, item: StoredRecord) => {
    const value = item.values[measure];
    if (value === null || value === undefined) {
      sum.missing++;
      if (missing === 'omit') return;
    } else {
      requireSetting(typeof value === 'number' && Number.isFinite(sum.sum + value));
      sum.sum += value;
    }
    sum.count++;
  };
  const page: RecordPage = {
    stamp, pageStamp, revision, complete, period, row, column, measure, missing,
    facets: { row: facet(row), column: facet(column) },
    request: structuredClone(request), rows: structuredClone(rows), page: total(), matched: total(), groups: [],
  };
  const groups = new Map<string, RecordSummary>();
  for (const item of matched) {
    const a = item.values[row] ?? null;
    const b = item.values[column] ?? null;
    add(page.matched, item);
    for (const slice of [{ row: a }, { column: b }, { row: a, column: b }]) {
      const key = JSON.stringify(slice);
      if (!groups.has(key)) {
        requireSetting(groups.size < 10_000);
        groups.set(key, total(slice));
      }
      add(groups.get(key)!, item);
    }
  }
  page.groups = [...groups.values()];
  for (const item of rows) add(page.page, item);

  return {
    page,
    /** Omit either axis to drill a subtotal or both to drill the overall total. */
    details(expected: string, slice: RecordSlice = {}): StoredRecord[] {
      checkFields(slice, ['row', 'column']);
      requireSetting(expected === stamp);
      return structuredClone(matched.filter(item =>
        (slice.row === undefined || (item.values[row] ?? null) === slice.row) &&
        (slice.column === undefined || (item.values[column] ?? null) === slice.column)));
    },
    /** Resolve from the authorized query, never from an unverified client list of targets. */
    targets(selection: RecordSelection, allowed: (row: StoredRecord) => boolean): RecordTargets {
      checkFields(selection, ['stamp', 'mode', 'excluded']);
      requireSetting(complete && (selection.mode === 'page' || selection.mode === 'all'));
      const all = selection.mode === 'all';
      requireSetting(selection.stamp === (all ? stamp : pageStamp));
      const exclusions = checkedList(selection.excluded, 10_000);
      const excluded = new Set(exclusions);
      const source = all ? matched : rows;
      const included = source.filter(item => !excluded.has(item.key));
      requireSetting(included.length + excluded.size === source.length);
      const targets = included.filter(item => allowed(item) === true);
      return {
        rows: structuredClone(targets), excluded: excluded.size,
        duplicates: exclusions.length - excluded.size, locked: included.length - targets.length,
      };
    },
  };
}
