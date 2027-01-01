import type { AutoFilter } from './auto-filter.js';
import { checkFields, checkedList, requireSetting, validateAutoFilter } from './filter-settings.js';
import { validateSortConfigs } from './sort-keys.js';
import type { SortConfig } from './sort.js';

/** A single change to the current view. Columns are zero-based visual
 * indices, resolved against the current grid when the query is applied. */
export interface ViewQuery {
  /** Each column may appear once. A null or empty filter clears it. */
  filters?: readonly { col: number; filter: AutoFilter | null }[];
  /** Clear unspecified filters too, including filters on hidden columns. */
  replaceFilters?: boolean;
  /** Omit to retain the order, or supply [] to restore physical order. */
  sort?: readonly SortConfig[];
}

/** Validate and detach the complete query before reading any row data. */
export function validateViewQuery(input: ViewQuery, columnCount: number): ViewQuery {
  checkFields(input, ['filters', 'replaceFilters', 'sort']);
  requireSetting(Number.isSafeInteger(columnCount) && columnCount >= 0);
  const { filters, replaceFilters, sort } = input;
  const result: ViewQuery = {};
  if (replaceFilters !== undefined) {
    requireSetting(typeof replaceFilters === 'boolean');
    result.replaceFilters = replaceFilters;
  }
  if (filters !== undefined) {
    const seen = new Set<number>();
    result.filters = checkedList(filters, columnCount).map(entry => {
      checkFields(entry, ['col', 'filter']);
      const { col, filter } = entry;
      requireSetting(Number.isSafeInteger(col) && col >= 0 && col < columnCount && !seen.has(col));
      seen.add(col);
      return { col, filter: filter === null ? null : validateAutoFilter(filter) };
    });
  }
  if (sort !== undefined) result.sort = validateSortConfigs(sort, columnCount);
  return result;
}
