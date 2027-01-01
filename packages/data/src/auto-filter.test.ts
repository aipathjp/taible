import { describe, expect, it, vi } from 'vitest';
import type { CellValue } from '@ai-path/tb-core';
import {
  compileAutoFilter, filterDateKey, filteredHiddenRows, validateAutoFilter, FilterModel,
  type AutoFilter, type AutoFilterCondition, type DatePeriod,
} from './index.js';

const matches = (values: CellValue[], c: AutoFilterCondition, today?: string) => {
  const test = compileAutoFilter({ conditions: [c] }, { col: 0, rowCount: values.length, getValue: r => values[r]!, today });
  return values.filter((_, i) => test(i));
};

describe('typed filters', () => {
  it('keeps blank, zero, false, string and numeric identity distinct', () => {
    const values = ['', null, false, 0, '0', 4, '4', true, -1, 2, NaN];
    expect(matches(values, { kind: 'empty' })).toEqual(['', null]);
    expect(matches(values, { kind: 'notEmpty' })).toEqual(values.slice(2));
    const numeric = (op: Extract<AutoFilterCondition, { kind: 'number' }>['op'], end?: number) =>
      matches(values, { kind: 'number', value: 0, op, end });
    expect(numeric('equals')).toEqual([0]);
    expect(numeric('notEquals')).toEqual([4, -1, 2]);
    expect(numeric('gt')).toEqual([4, 2]);
    expect(numeric('gte')).toEqual([0, 4, 2]);
    expect(numeric('lt')).toEqual([-1]);
    expect(numeric('lte')).toEqual([0, -1]);
    expect(numeric('between', 2)).toEqual([0, 2]);
    expect(numeric('notBetween', 2)).toEqual([4, -1]);
    expect(filteredHiddenRows(5, r => values[r], [{ col: 0, conditions: [{ kind: 'gte', value: 0 }] }])).toEqual([0, 1, 2]);
  });

  it('combines selections, two comparisons and color without re-evaluating source cells', () => {
    const values = [1, 2, '2', null, true, 'off', 0];
    const getValue = vi.fn((row: number) => values[row]!);
    const format = vi.fn((row: number) => ({ background: row === 0 ? 'red' : 'blue' }));
    const display = vi.fn((_r: number, _c: number, value: CellValue) => 'Total ' + String(value));
    const settings: AutoFilter = {
      values: [1, 2, false, null, 'off'],
      conditions: [{ kind: 'text', op: 'startsWith', text: 'total' }, { kind: 'text', op: 'endsWith', text: '2' }],
      conjunction: 'and', format: { kind: 'background', value: 'blue' },
    };
    const test = compileAutoFilter(settings, { rowCount: 7, col: 0, getValue, format, display });
    expect(values.filter((_, i) => test(i))).toEqual([2]);
    expect(getValue).toHaveBeenCalledTimes(7);
    expect(display).toHaveBeenCalledTimes(2);
    expect(format).toHaveBeenCalledTimes(4);
    const alternatives: AutoFilter = { conditions: [{ kind: 'empty' }, { kind: 'text', op: 'equals', text: 'off' }], conjunction: 'or' };
    expect(filteredHiddenRows(7, getValue, [{ col: 0, conditions: [], auto: alternatives }])).toEqual([0, 1, 2, 4, 6]);
    expect(filteredHiddenRows(7, getValue, [{ col: 0, conditions: [{ kind: 'notEmpty' }], auto: alternatives }])).toEqual([0, 1, 2, 3, 4, 6]);
    expect(filteredHiddenRows(7, getValue, [{ col: 0, conditions: [], auto: { values: ['2'] } }])).toEqual([0, 1, 3, 4, 5, 6]);
    expect(filteredHiddenRows(1, getValue, [{ col: 0, conditions: [], auto: { format: { kind: 'icon', value: 'traffic:0:3' } } }])).toEqual([0]);
  });

  it('uses all finite source numbers for rank and average, preserving boundary ties', () => {
    const input = [1, 2, 2, 3, 4, 4, 7, null, '98', '', false, Infinity, NaN];
    expect(matches(input, { kind: 'rank', position: 'top', count: 2 })).toEqual([4, 4, 7]);
    expect(matches(input, { kind: 'rank', position: 'bottom', count: 20, percent: true })).toEqual([1, 2, 2]);
    expect(matches(input, { kind: 'rank', position: 'top', count: 30 })).toEqual([1, 2, 2, 3, 4, 4, 7]);
    expect(matches(input, { kind: 'average', position: 'above' })).toEqual([4, 4, 7]);
    expect(matches(input, { kind: 'average', position: 'below' })).toEqual([1, 2, 2, 3]);
    expect(matches([Number.MAX_VALUE, Number.MAX_VALUE, 0], { kind: 'average', position: 'below' })).toEqual([0]);
    expect(matches([null, '23'], { kind: 'rank', position: 'top', count: 2 })).toEqual([]);
    expect(matches([1, 1], { kind: 'average', position: 'above' })).toEqual([]);
    const get = vi.fn((r: number, c: number) => c === 0 ? input[r] : r === 0);
    const hidden = filteredHiddenRows(input.length, get, [
      { col: 1, conditions: [{ kind: 'equals', value: true }] },
      { col: 0, conditions: [], auto: { conditions: [{ kind: 'rank', position: 'top', count: 1 }] } },
    ]);
    expect(hidden).toHaveLength(input.length);
  });

  it('reads a quarter million original cells once even with two population tests', () => {
    const rowCount = 250_000;
    let reads = 0;
    const test = compileAutoFilter({ conditions: [
      { kind: 'rank', position: 'top', count: 1, percent: true },
      { kind: 'average', position: 'above' },
    ] }, { rowCount, col: 0, getValue(r) { reads++; return r; } });
    let selected = 0;
    for (let r = 0; r < rowCount; r++) if (test(r)) selected++;
    expect(selected).toBe(2500);
    expect(reads).toBe(rowCount);
  });

  it('matches literal strings and bounded Unicode wildcards, including negations and escapes', () => {
    type Text = Extract<AutoFilterCondition, { kind: 'text' }>;
    const find = (op: Text['op'], text: string, caseSensitive = false) => matches(
      ['Abc', 'abc', 'abc?', 'abc*', '~', '😀a', 'A?b', 'aaabbb', '', null, '.*', 'a~b'],
      { kind: 'text', op, text, caseSensitive, source: 'raw' },
    );
    expect(find('equals', 'abc')).toEqual(['Abc', 'abc']);
    expect(find('equals', 'abc', true)).toEqual(['abc']);
    expect(find('notEquals', 'abc')).not.toContain('Abc');
    expect(find('contains', 'bc')).toEqual(['Abc', 'abc', 'abc?', 'abc*']);
    expect(find('notContains', 'bc')).not.toContain('abc?');
    expect(find('startsWith', 'A')).toContain('Abc');
    expect(find('notStartsWith', 'A')).not.toContain('Abc');
    expect(find('endsWith', 'bb')).toEqual(['aaabbb']);
    expect(find('notEndsWith', 'bb')).not.toContain('aaabbb');
    expect(find('equals', 'abc~?')).toEqual(['abc?']);
    expect(find('equals', 'abc~*')).toEqual(['abc*']);
    expect(find('equals', '~~')).toEqual(['~']);
    expect(find('equals', 'a~b')).toEqual(['a~b']);
    expect(find('equals', '?a')).toEqual(['😀a']);
    expect(find('contains', '*~?*')).toEqual(['abc?', 'A?b']);
    expect(find('equals', 'a***b?b')).toEqual(['aaabbb']);
    expect(find('startsWith', '.~*')).toEqual(['.*']);
    expect(find('notEndsWith', '*c')).not.toContain('Abc');
    expect(find('equals', 'a'.repeat(110) + '*')).toEqual([]);
    expect(find('equals', '^A.+$')).toEqual([]);
  });
});

describe('civil dates', () => {
  it('validates leap years, separators and 1900 date serials', () => {
    for (const bad of [null, true, -1, '1900-02-29', '2024-02-30', '2024-13-1', '2024-1/2',
      60, Infinity, NaN, 2_958_466, '01/02/2024', '2022-01-01x']) {
      expect(filterDateKey(bad)).toBeNull();
    }
    expect(filterDateKey(0)).toBe('1899-12-31');
    expect(filterDateKey(59)).toBe('1900-02-28');
    expect(filterDateKey(61.75)).toBe('1900-03-01');
    expect(filterDateKey(2_958_465)).toBe('9999-12-31');
    expect(filterDateKey('2024/2/29')).toBe('2024-02-29');
    expect(filterDateKey('2024.2.9')).toBe('2024-02-09');
  });

  it('applies inclusive ranges and date parts across years', () => {
    const values = ['2023-02-10', '2024-02-29', '2024-03-01', '2025-04-01', null, 'error'];
    const test = (op: Extract<AutoFilterCondition, { kind: 'date' }>['op'], end?: string) =>
      matches(values, { kind: 'date', op, value: '2024-02-29', end });
    expect(test('equals')).toEqual(values.slice(1, 2));
    expect(test('notEquals')).toEqual([values[0], values[2], values[3]]);
    expect(test('before')).toEqual(values.slice(0, 1));
    expect(test('after')).toEqual(values.slice(2, 4));
    expect(test('onOrAfter')).toEqual(values.slice(1, 4));
    expect(test('onOrBefore')).toEqual(values.slice(0, 2));
    expect(test('between', '2024-03-01')).toEqual(values.slice(1, 3));
    expect(test('notBetween', '2024-03-01')).toEqual([values[0], values[3]]);
    expect(matches(values, { kind: 'month', value: 2 })).toEqual(values.slice(0, 2));
    expect(matches(values, { kind: 'quarter', value: 1 })).toEqual(values.slice(0, 3));
  });

  it('uses local today, Monday weeks, calendar periods and inclusive year-to-date', () => {
    const values = ['2023-01-01','2023-10-01','2023-12-25','2023-12-31','2024-01-01','2024-01-02',
      '2024-01-07','2024-01-08','2024-02-29','2024-03-01','2024-04-01','2024-12-31','2025-01-01',null];
    const collect = (period: DatePeriod, today = '2024-01-01') => matches(values, { kind: 'period', period }, today);
    const samples: [DatePeriod, number, number][] = [
      ['today',4,5],['yesterday',3,4],['tomorrow',5,6],['lastWeek',2,4],['thisWeek',4,7],['nextWeek',7,8],
      ['lastMonth',2,4],['thisMonth',4,8],['nextMonth',8,9],['lastQuarter',1,4],['thisQuarter',4,10],
      ['nextQuarter',10,11],['lastYear',0,4],['thisYear',4,12],['nextYear',12,13],['yearToDate',4,5],
    ];
    for (const [period, start, end] of samples) expect(collect(period)).toEqual(values.slice(start, end));
    expect(collect('yearToDate', '2024-02-29')).toEqual(values.slice(4, 9));
    expect(collect('thisWeek', '2023-12-31')).toEqual(values.slice(2, 4));
    expect(() => collect('today', 'bad')).toThrow();
    expect(matches([], { kind: 'period', period: 'today' })).toEqual([]);
  });
});

describe('filter settings', () => {
  it('detaches accepted settings and refuses untyped, sparse or dangerous input', () => {
    const values: CellValue[] = [1, null, 'A', false];
    const original: AutoFilter = { values, conditions: [], conjunction: 'or', format: { kind: 'color', value: '#f00' } };
    const output = validateAutoFilter(original);
    const model = new FilterModel();
    expect(model.get(0)).toBeUndefined();
    model.set({ col: 0, conditions: [], auto: output });
    expect(model.get(0)?.auto).toEqual(output);
    values.push(2);
    original.format!.value = '#000';
    expect(output).toEqual({ values: [1, null, 'A', false], format: { kind: 'color', value: '#f00' } });
    expect(Object.isFrozen(output)).toBe(true);
    const read = vi.fn();
    for (const bad of [
      [], null, 4, { extra: true }, { conjunction: 'not' }, { values: ['ok', Infinity] },
      { values: new Array(2) }, { values: new Array(1_048_577) }, { values: [() => 1] },
      { format: { kind: 'invalid' } }, { format: { kind: 'background', value: '' } },
      { conditions: Array(3).fill({ kind: 'empty' }) }, Object.create({ conditions: [] }),
      { [Symbol()]: 1 }, Object.defineProperty({}, 'values', { get: read }),
      Object.defineProperty({}, 'format', { enumerable: true, get: read }),
      ...[
        { kind: 'unknown' }, { kind: 'empty', value: 1 }, { kind: 'quarter', value: 5 },
        { kind: 'month', value: 0 }, { kind: 'month', value: 1.5 }, { kind: 'average', position: 'all' },
        { kind: 'period', period: 'any' }, { kind: 'date', op: 'after', value: null },
        { kind: 'date', op: 'equals', value: '2023-02-29' },
        { kind: 'date', op: 'between', value: '2024-01-01' }, { kind: 'date', op: 'unknown' },
        { kind: 'number', op: 'between', value: 3, end: 1 }, { kind: 'number', op: 'unknown' },
        { kind: 'number', op: 'between', value: 1, end: Infinity }, { kind: 'number', op: 'gt', value: 3, end: 1 },
        { kind: 'rank', position: 'first' }, { kind: 'rank', position: 'top', count: -1 },
        { kind: 'rank', position: 'top', count: 101, percent: true }, { kind: 'rank', position: 'top', count: 5, percent: 1 },
        { kind: 'text', op: 'equals', text: 'x', source: 'formula' }, { kind: 'text', op: 'contains', text: 'x', caseSensitive: 1 },
        { kind: 'text', op: 'regex', text: 'x' }, { kind: 'text', op: 'equals', text: 'x'.repeat(513) },
      ].map(item => ({ conditions: [item] })),
    ]) expect(() => validateAutoFilter(bad as AutoFilter)).toThrow(TypeError);
    expect(read).not.toHaveBeenCalled();
    for (const [rowCount, col] of [[1, -1], [2, .5], [-1, 0], [NaN, 0]]) {
      expect(() => compileAutoFilter({}, { rowCount: rowCount!, col: col!, getValue: () => null })).toThrow(TypeError);
    }
  });
});
