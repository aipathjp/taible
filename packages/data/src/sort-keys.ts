import type { CellValue } from '@ai-path/tb-core';
import type { ColumnPresentation } from './auto-filter.js';
import { filterDateKey } from './filter-date.js';
import { textKey } from './filter-text.js';
import { checkDateSystem, checkedNormalization, checkFields, checkedFormat, checkedList, requireSetting } from './filter-settings.js';
import type { CellComparator, SortConfig } from './sort.js';

export const maxSortLevels = 64;
export const sortOptionKeys = ['direction', 'mode', 'caseSensitive', 'locale', 'customOrder', 'format', 'normalize', 'dateSystem'] as const;
const modes = ['auto', 'number', 'date', 'text', 'display', 'natural'];

/** Detach and validate the whole priority list before changing the active view.
 * One ordinary key plus distinct color/icon priorities are allowed per column. */
export function validateSortConfigs(input: readonly SortConfig[], columnCount = Number.MAX_SAFE_INTEGER): SortConfig[] {
  requireSetting(Number.isSafeInteger(columnCount) && columnCount >= 0);
  const seen = new Set<string>();
  return checkedList(input, maxSortLevels).map(config => {
    checkFields(config, ['col', ...sortOptionKeys]);
    const { col, direction, mode, caseSensitive, locale, customOrder, format } = config;
    requireSetting(Number.isSafeInteger(col) && col >= 0 && col < columnCount);
    requireSetting(direction === 'asc' || direction === 'desc');
    requireSetting(mode === undefined || modes.includes(mode));
    requireSetting(caseSensitive === undefined || typeof caseSensitive === 'boolean');
    requireSetting(locale === undefined || locale === 'en' || locale === 'ja');
    const result: SortConfig = { col, direction };
    if (mode !== undefined) result.mode = mode;
    if (config.normalize !== undefined) result.normalize = checkedNormalization(config.normalize);
    if (config.dateSystem !== undefined) {
      requireSetting(mode === 'date');
      checkDateSystem(config.dateSystem);
      result.dateSystem = config.dateSystem;
    }
    if (caseSensitive !== undefined) result.caseSensitive = caseSensitive;
    if (locale !== undefined) result.locale = locale;
    let key = String(col);
    if (format !== undefined) {
      requireSetting(customOrder === undefined);
      result.format = checkedFormat(format);
      key += ':' + result.format.kind + ':' + result.format.value;
    }
    if (customOrder !== undefined) {
      const values = checkedList(customOrder, 10_000);
      requireSetting(values.length > 0);
      const labels = new Set<string>();
      for (const value of values) {
        requireSetting(typeof value === 'string' && value.length > 0 && value.length <= 512);
        const label = textKey(value, caseSensitive, result.normalize);
        requireSetting(label.length > 0);
        labels.add(label);
      }
      requireSetting(labels.size === values.length);
      result.customOrder = Object.freeze(values);
    }
    requireSetting(!seen.has(key));
    seen.add(key);
    return result;
  });
}

/** Class order is independent of sort direction. Unparseable values trail
 * recognized ones. Blanks are last even when the key is descending. */
type SortKey = { row: number; group: number; key: unknown };
const custom = 0, normal = 1, invalid = 2, blank = 3;

function prepare(config: SortConfig, read: (row: number, col: number) => unknown, presentation: ColumnPresentation, compare?: CellComparator) {
  const { col, mode, format, customOrder, caseSensitive } = config;
  const ranks = new Map(customOrder?.map((value, i) => [textKey(value, caseSensitive, config.normalize), i]));
  return (row: number): SortKey => {
    const raw = read(row, col);
    // A blank cell can still carry a fill, font color or review icon.
    if (format) {
      const match = presentation.format?.(row, col, raw as CellValue)[format.kind] === format.value;
      return { row, group: normal, key: match ? 0 : 1 };
    }
    if (raw === null || raw === undefined || raw === '') return { row, group: blank, key: null };
    if (compare) return { row, group: normal, key: raw };
    let key = raw;
    if (mode === 'display' || customOrder) {
      const label = presentation.display?.(row, col, raw as CellValue) ?? String(raw);
      const rank = ranks.get(textKey(label, caseSensitive, config.normalize));
      if (rank !== undefined) return { row, group: custom, key: rank };
      if (mode === 'display') key = label;
    }
    if (mode === 'number') {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
      return { row, group: Number.isFinite(n) ? normal : invalid, key: n };
    }
    if (mode === 'date') {
      const date = filterDateKey(raw, config.dateSystem);
      return { row, group: date === null ? invalid : normal, key: date };
    }
    if (mode === 'natural' || mode === 'text') key = String(raw);
    if (typeof key === 'string') key = textKey(key, caseSensitive, config.normalize);
    return { row, group: key === '' ? blank : normal, key };
  };
}

function compareKeys(config: SortConfig, compare: CellComparator, customComparator?: CellComparator) {
  const { mode, direction, locale, caseSensitive } = config;
  const collator = locale !== undefined || mode === 'natural'
    ? new Intl.Collator(locale ?? 'ja', { numeric: mode === 'natural', sensitivity: caseSensitive ? 'variant' : 'accent' })
    : null;
  const sign = direction === 'asc' ? 1 : -1;
  return (a: SortKey, b: SortKey): number => {
    if (a.group !== b.group) return a.group - b.group;
    if (a.group >= invalid) return 0;
    const left = a.key, right = b.key;
    if (customComparator) return sign * customComparator(left, right);
    if (typeof left === 'string' && typeof right === 'string') {
      if (collator) return sign * collator.compare(left, right);
      return left < right ? -sign : left > right ? sign : 0;
    }
    return sign * compare(left, right);
  };
}

/** Refine only ties, one level at a time. Neither the source nor user
 * presentation callbacks run inside Array.sort. Discard prepared keys
 * between levels instead of building a rows × levels matrix. */
export function orderedRows(
  rowCount: number,
  getValue: (physicalRow: number, col: number) => unknown,
  configs: readonly SortConfig[],
  compare: CellComparator,
  comparatorFor: ((col: number) => CellComparator) | undefined,
  presentation: ColumnPresentation,
): number[] {
  requireSetting(Number.isSafeInteger(rowCount) && rowCount >= 0);
  const levels = validateSortConfigs(configs);
  const order = Array.from({ length: rowCount }, (_, i) => i);
  let ties = rowCount > 1 ? [0, rowCount] : [];
  for (const [level, config] of levels.entries()) {
    if (!ties.length) break;
    const comparator = config.format ? undefined : comparatorFor?.(config.col);
    const project = prepare(config, getValue, presentation, comparator);
    const cmp = compareKeys(config, compare, comparator);
    const next: number[] = [];
    for (let offset = 0; offset < ties.length; offset += 2) {
      const start = ties[offset]!, end = ties[offset + 1]!;
      const cells: SortKey[] = [];
      for (let i = start; i < end; i++) cells.push(project(order[i]!));
      cells.sort((a, b) => cmp(a, b) || a.row - b.row);
      let first = 0;
      for (let i = 0; i < cells.length; i++) {
        order[start + i] = cells[i]!.row;
        if (level + 1 < levels.length && (i + 1 === cells.length || cmp(cells[i]!, cells[i + 1]!) !== 0)) {
          if (first < i) next.push(start + first, start + i + 1);
          first = i + 1;
        }
      }
    }
    ties = next;
  }
  return order;
}
