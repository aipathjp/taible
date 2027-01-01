import { filterDateKey, periodTest, type DateSystem } from './filter-date.js';
import { requireSetting, validateAutoFilter } from './filter-settings.js';
import { textTest, type TextNormalization } from './filter-text.js';
import type { CellValue } from '@ai-path/tb-core';

export type DatePeriod = 'today' | 'yesterday' | 'tomorrow' | 'yearToDate'
  | `${'last' | 'this' | 'next'}${'Week' | 'Month' | 'Quarter' | 'Year'}`;

export type AutoFilterCondition =
  | { kind: 'empty' | 'notEmpty' }
  | {
      kind: 'number';
      op: 'equals' | 'notEquals' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'notBetween';
      value: number;
      end?: number;
    }
  | { kind: 'rank'; position: 'top' | 'bottom'; count: number; percent?: boolean }
  | { kind: 'average'; position: 'above' | 'below' }
  | {
      kind: 'text';
      op: 'equals' | 'notEquals' | 'contains' | 'notContains'
        | 'startsWith' | 'notStartsWith' | 'endsWith' | 'notEndsWith';
      text: string;
      caseSensitive?: boolean;
      normalize?: TextNormalization;
      source?: 'raw' | 'display';
    }
  | {
      kind: 'date';
      dateSystem?: DateSystem;
      op: 'equals' | 'notEquals' | 'before' | 'after' | 'onOrBefore' | 'onOrAfter' | 'between' | 'notBetween';
      value: string;
      end?: string;
    }
  | { kind: 'period'; period: DatePeriod; fiscalStart?: number; dateSystem?: DateSystem }
  | { kind: 'month' | 'quarter'; value: number; dateSystem?: DateSystem; fiscalStart?: number };

export interface FormatMatch {
  kind: 'background' | 'color' | 'icon';
  value: string;
}

export interface FormatFacet extends FormatMatch {
  count: number;
}

/** Values, condition group and format are intersected. An empty list of
 * values matches nothing. Omit the property to select all values. */
export interface AutoFilter {
  values?: readonly CellValue[];
  conditions?: readonly AutoFilterCondition[];
  conjunction?: 'and' | 'or';
  format?: FormatMatch;
}

/** Optional presentation metadata, addressed in physical coordinates. */
export interface ColumnPresentation {
  display?: (row: number, col: number, value: CellValue) => string;
  format?: (row: number, col: number, value: CellValue) => Partial<Record<FormatMatch['kind'], string>>;
}

export interface AutoFilterSource extends ColumnPresentation {
  rowCount: number;
  col: number;
  getValue: (row: number, col: number) => CellValue;
  /** Local YYYY-MM-DD reference for relative periods. Weeks start Monday. */
  today?: string;
}

interface Population {
  ordered: number[];
  mean: number;
}

function population(values: CellValue[], rank: boolean): Population {
  const ordered: number[] = [];
  let sum = 0;
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      ordered.push(value);
      sum += value;
    }
  }
  if (rank) ordered.sort((a, b) => a - b);
  // Avoid overflowing the numerator when averaging very large finite values.
  const mean = Number.isFinite(sum) ? sum / ordered.length
    : ordered.reduce((total, value) => total + value / ordered.length, 0);
  return { ordered, mean };
}

type RowTest = (value: CellValue, display: () => string) => boolean;
type Comparison = Extract<AutoFilterCondition, { kind: 'number' | 'date' }>;

function compare(value: number | string, c: Comparison): boolean {
  switch (c.op) {
    case 'equals': return value === c.value;
    case 'notEquals': return value !== c.value;
    case 'gt': case 'after': return value > c.value;
    case 'gte': case 'onOrAfter': return value >= c.value;
    case 'lt': case 'before': return value < c.value;
    case 'lte': case 'onOrBefore': return value <= c.value;
    case 'between': return value >= c.value && value <= c.end!;
    case 'notBetween': return value < c.value || value > c.end!;
  }
}

function predicate(c: AutoFilterCondition, stats: Population | undefined, today?: string): RowTest {
  switch (c.kind) {
    case 'empty': return value => value === null || value === '';
    case 'notEmpty': return value => value !== null && value !== '';
    case 'number': return value => typeof value === 'number' && Number.isFinite(value) && compare(value, c);
    case 'rank': {
      const { ordered } = stats!;
      const count = c.percent ? Math.ceil(ordered.length * c.count / 100) : Math.min(ordered.length, c.count);
      const top = c.position === 'top';
      const threshold = ordered[top ? ordered.length - count : count - 1]!;
      return value => typeof value === 'number' && Number.isFinite(value) && (top ? value >= threshold : value <= threshold);
    }
    case 'average': {
      const { mean } = stats!;
      return value => typeof value === 'number' && Number.isFinite(value) && (c.position === 'above' ? value > mean : value < mean);
    }
    case 'text': {
      const match = textTest(c.op, c.text, c.caseSensitive, c.normalize);
      return (value, display) => value !== null && value !== '' && match(c.source === 'raw' ? String(value) : display());
    }
    case 'date': {
      return value => {
        const key = filterDateKey(value, c.dateSystem);
        return key !== null && compare(key, c);
      };
    }
    case 'period': {
      const match = periodTest(c.period, today, c.fiscalStart);
      return value => {
        const key = filterDateKey(value, c.dateSystem);
        return key !== null && match(key);
      };
    }
    case 'month':
    case 'quarter':
      return value => {
        const date = filterDateKey(value, c.dateSystem);
        if (!date) return false;
        const month = Number(date.slice(5, 7));
        return (c.kind === 'month' ? month : 1 + Math.floor(((month - (c.fiscalStart ?? 1) + 12) % 12) / 3)) === c.value;
      };
  }
}

/**
 * Build a reusable physical-row predicate. Ranks and averages see all finite
 * numbers in the original column, before any other filter, including ties.
 * The two conditions share a single read of each source value and label.
 */
export function compileAutoFilter(input: AutoFilter, source: AutoFilterSource): (row: number) => boolean {
  const { values, conditions = [], conjunction, format } = validateAutoFilter(input);
  const { col, rowCount, getValue, today } = source;
  requireSetting(Number.isSafeInteger(col) && col >= 0 && Number.isSafeInteger(rowCount) && rowCount >= 0);
  const selected = values === undefined ? undefined : new Set(values);
  const needsRank = conditions.some(c => c.kind === 'rank');
  const column = needsRank || conditions.some(c => c.kind === 'average')
    ? Array.from({ length: rowCount }, (_, row) => getValue(row, col)) : undefined;
  const stats = column && population(column, needsRank);
  const tests = conditions.map(c => predicate(c, stats, today));
  return row => {
    const value = column ? column[row]! : getValue(row, col);
    if (selected && !selected.has(value)) return false;
    if (format && source.format?.(row, col, value)[format.kind] !== format.value) return false;
    if (!tests.length) return true;
    let label: string | undefined;
    const display = () => label ??= source.display?.(row, col, value) ?? String(value);
    return conjunction === 'or'
      ? tests.some(matches => matches(value, display))
      : tests.every(matches => matches(value, display));
  };
}
