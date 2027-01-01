import type { CellValue } from '@ai-path/tb-core';
import type { AutoFilter, AutoFilterCondition, FormatMatch } from './auto-filter.js';
import { textKey, type TextNormalization } from './filter-text.js';
import { filterDateKey, type DateSystem } from './filter-date.js';

export function requireSetting(valid: boolean): asserts valid {
  if (!valid) throw new TypeError('Invalid filter or sort setting');
}

/** Inspect plain data only. In particular, never read values via a getter,
 * execute a comparator or turn an input string into a regular expression. */
export function checkFields(value: unknown, keys: readonly string[]): void {
  requireSetting(value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    requireSetting(typeof key === 'string' && keys.includes(key) && descriptor?.enumerable === true && 'value' in descriptor);
  }
}

export function checkedList<T>(list: readonly T[], limit: number): T[] {
  requireSetting(Array.isArray(list) && list.length <= limit);
  requireSetting(Object.getPrototypeOf(list) === Array.prototype && Reflect.ownKeys(list).length === list.length + 1);
  const copy: T[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = Object.getOwnPropertyDescriptor(list, i);
    requireSetting(item?.enumerable === true && 'value' in item);
    copy.push(item.value);
  }
  return copy;
}

export function checkedFormat(match: FormatMatch): FormatMatch {
  checkFields(match, ['kind', 'value']);
  requireSetting(['background', 'color', 'icon'].includes(match.kind));
  requireSetting(typeof match.value === 'string' && match.value.length > 0 && match.value.length <= 128);
  return Object.freeze({ ...match });
}

const datePeriods = new Set([
  'today', 'yesterday', 'tomorrow', 'yearToDate',
  ...['Week', 'Month', 'Quarter', 'Year'].flatMap(unit => ['last', 'this', 'next'].map(prefix => prefix + unit)),
]);

function canonicalDate(date: string): boolean {
  return typeof date === 'string' && filterDateKey(date) === date;
}

export function checkDateSystem(value: DateSystem | undefined) {
  requireSetting(value === undefined || ['excel1900', 'excel1904', 'gregorian'].includes(value));
}

export function checkedNormalization(input: TextNormalization): TextNormalization {
  checkFields(input, ['width', 'kana', 'spaces']);
  requireSetting(input.width === undefined || typeof input.width === 'boolean');
  requireSetting(input.kana === undefined || typeof input.kana === 'boolean');
  requireSetting(input.spaces === undefined || ['preserve', 'trim', 'collapse', 'ignore'].includes(input.spaces));
  return Object.freeze({ ...input });
}

function condition(c: AutoFilterCondition): AutoFilterCondition {
  checkFields(c, ['kind', 'op', 'value', 'end', 'text', 'caseSensitive', 'source', 'period', 'position', 'count', 'percent',
    'normalize', 'dateSystem', 'fiscalStart']);
  if ('dateSystem' in c) checkDateSystem(c.dateSystem);
  if ('fiscalStart' in c) {
    requireSetting(c.kind !== 'month' && Number.isInteger(c.fiscalStart) && c.fiscalStart! >= 1 && c.fiscalStart! <= 12);
  }
  switch (c.kind) {
    case 'number':
    case 'date': {
      checkFields(c, c.kind === 'date' ? ['kind', 'op', 'value', 'end', 'dateSystem'] : ['kind', 'op', 'value', 'end']);
      const range = c.op === 'between' || c.op === 'notBetween';
      if (c.kind === 'number') {
        requireSetting(range || ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte'].includes(c.op));
        requireSetting(Number.isFinite(c.value) && (!range || Number.isFinite(c.end)));
      } else {
        requireSetting(range || ['equals', 'notEquals', 'before', 'after', 'onOrBefore', 'onOrAfter'].includes(c.op));
        requireSetting(canonicalDate(c.value) && (!range || canonicalDate(c.end!)));
      }
      requireSetting(range ? c.value <= c.end! : c.end === undefined);
      break;
    }
    case 'rank':
      checkFields(c, ['kind', 'position', 'count', 'percent']);
      requireSetting(c.position === 'top' || c.position === 'bottom');
      requireSetting(c.percent === undefined || typeof c.percent === 'boolean');
      requireSetting(Number.isSafeInteger(c.count) && c.count > 0 && (!c.percent || c.count <= 100));
      break;
    case 'average':
      checkFields(c, ['kind', 'position']);
      requireSetting(c.position === 'above' || c.position === 'below');
      break;
    case 'text':
      checkFields(c, ['kind', 'op', 'text', 'caseSensitive', 'source', 'normalize']);
      requireSetting(['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'notStartsWith', 'endsWith', 'notEndsWith'].includes(c.op));
      requireSetting(typeof c.text === 'string' && c.text.length > 0 && c.text.length <= 512);
      requireSetting(c.source === undefined || c.source === 'raw' || c.source === 'display');
      requireSetting(c.caseSensitive === undefined || typeof c.caseSensitive === 'boolean');
      if (c.normalize !== undefined) {
        const normalize = checkedNormalization(c.normalize);
        requireSetting(textKey(c.text, c.caseSensitive, normalize).length > 0);
        return Object.freeze({ ...c, normalize });
      }
      break;
    case 'period':
      checkFields(c, ['kind', 'period', 'dateSystem', 'fiscalStart']);
      requireSetting(datePeriods.has(c.period));
      break;
    case 'month':
    case 'quarter':
      checkFields(c, ['kind', 'value', 'dateSystem', 'fiscalStart']);
      requireSetting(Number.isInteger(c.value) && c.value >= 1 && c.value <= (c.kind === 'month' ? 12 : 4));
      break;
    case 'empty':
    case 'notEmpty':
      checkFields(c, ['kind']);
      break;
    default:
      throw new TypeError('Unknown filter condition');
  }
  return Object.freeze({ ...c });
}

/** A frozen, detached snapshot suitable for a complete column replacement. */
export function validateAutoFilter(filter: AutoFilter): AutoFilter {
  checkFields(filter, ['values', 'conditions', 'conjunction', 'format']);
  const { values, conditions, conjunction, format } = filter;
  const result: AutoFilter = {};
  if (values !== undefined) {
    const selected = checkedList<CellValue>(values, 1_048_576);
    for (const v of selected) {
      requireSetting(v === null || typeof v === 'boolean' || typeof v === 'string' || Number.isFinite(v));
    }
    result.values = Object.freeze(selected);
  }
  if (conditions !== undefined) {
    const items = checkedList<AutoFilterCondition>(conditions, 2).map(condition);
    if (items.length) result.conditions = Object.freeze(items);
  }
  if (conjunction !== undefined) {
    requireSetting(conjunction === 'and' || conjunction === 'or');
    if (result.conditions) result.conjunction = conjunction;
  }
  if (format !== undefined) result.format = checkedFormat(format);
  return Object.freeze(result);
}
