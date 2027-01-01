import type { CellValue } from '@ai-path/tb-core';
import { compileAutoFilter, type AutoFilter, type AutoFilterSource } from './auto-filter.js';
import { checkFields, checkedList, requireSetting } from './filter-settings.js';
import { maxSortLevels, sortOptionKeys } from './sort-keys.js';
import { sortPhysicalOrder, type SortConfig } from './sort.js';
import { validateViewQuery, type ViewQuery } from './view-query.js';

/** A data-only preset keyed by stable fields, independent of header labels. */
export interface FieldViewQuery {
  filters?: readonly { field: string; filter: AutoFilter | null }[];
  replaceFilters?: boolean;
  sort?: readonly (Omit<SortConfig, 'col'> & { field: string })[];
}

/** The host supplies the complete column order. A null slot cannot be named. */
export type ViewFields = readonly (string | null)[];

function resolve(input: FieldViewQuery, fields: ViewFields) {
  checkFields(input, ['filters', 'replaceFilters', 'sort']);
  const names = checkedList(fields, Number.MAX_SAFE_INTEGER);
  const indices = new Map<string, number>();
  names.forEach((name, col) => {
    if (name === null) return;
    requireSetting(typeof name === 'string' && !!name.trim() && !indices.has(name) &&
      name !== 'prototype' && !Object.hasOwn(Object.prototype, name));
    indices.set(name, col);
  });
  const column = (field: string) => {
    const col = indices.get(field);
    requireSetting(col !== undefined);
    return col;
  };
  const query: ViewQuery = {};
  if (input.replaceFilters !== undefined) query.replaceFilters = input.replaceFilters;
  if (input.filters !== undefined) {
    query.filters = checkedList(input.filters, indices.size).map(entry => {
      checkFields(entry, ['field', 'filter']);
      return { col: column(entry.field), filter: entry.filter };
    });
  }
  if (input.sort !== undefined) {
    query.sort = checkedList(input.sort, maxSortLevels).map(entry => {
      checkFields(entry, ['field', ...sortOptionKeys]);
      const { field, ...options } = entry;
      return { col: column(field), ...options };
    });
  }
  return { names, query: validateViewQuery(query, names.length) };
}

/** Resolve against an explicit order and reject the entire preset if any
 * field or condition is invalid. Never infer names from the first record. */
export function resolveFieldViewQuery(input: FieldViewQuery, fields: ViewFields): ViewQuery {
  return resolve(input, fields).query;
}

/** Return source indices without mutating records. Each call starts from all
 * supplied rows, so pass the already authorized subset for rank and average
 * calculations. Presentation functions and the reference date belong to the
 * host, outside the preset. Their coordinates always refer to the input. */
export function queryRowIndices(
  rows: readonly object[],
  fields: ViewFields,
  input: FieldViewQuery,
  options: Pick<AutoFilterSource, 'display' | 'format' | 'today'> = {},
): number[] {
  const { names, query: { filters = [], sort } } = resolve(input, fields);
  const rowCount = rows.length;
  const getValue = (row: number, col: number): CellValue => {
    const record = Object.getOwnPropertyDescriptor(rows, row);
    requireSetting(record !== undefined && 'value' in record && record.value !== null && typeof record.value === 'object');
    const item = Object.getOwnPropertyDescriptor(record.value, names[col]!);
    if (!item) return null;
    requireSetting('value' in item);
    const value = item.value;
    requireSetting(value === undefined || value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value));
    return value ?? null;
  };
  const tests = filters.flatMap(({ col, filter }) => filter && Object.keys(filter).length
    ? [compileAutoFilter(filter, { ...options, rowCount, col, getValue })] : []);
  const kept: number[] = [];
  for (let row = 0; row < rowCount; row++) {
    if (tests.every(matches => matches(row))) kept.push(row);
  }
  if (!sort?.length) return kept;
  const { display, format } = options;
  return sortPhysicalOrder(kept.length, (i, col) => getValue(kept[i]!, col), sort, undefined, {
    display: display && ((i, col, value) => display(kept[i]!, col, value)),
    format: format && ((i, col, value) => format(kept[i]!, col, value)),
  }).map(i => kept[i]!);
}
