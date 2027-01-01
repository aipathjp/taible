import { describe, expect, it } from 'vitest';
import {
  filterDateKey, queryRowIndices, textKey, validateAutoFilter, validateSortConfigs, type AutoFilterCondition,
} from './index.js';

describe('comparison keys', () => {
  it('normalizes only requested features and leaves code points, wildcard literals and leading zeros distinct', () => {
    const normalize = { width: true, kana: true, spaces: 'ignore' } as const;
    expect(textKey(' a \t\nＡ  ００３ ', false, { spaces: 'collapse', width: true })).toBe('a a 003');
    expect(textKey(' a \t\nＡ  ００３ ', true, { spaces: 'trim' })).toBe('a \t\nＡ  ００３');
    expect(textKey('ガｶﾞが　①00Ａ', true, normalize)).toBe('ガガガ①00A');
    expect(textKey('ひらがな')).toBe('ひらがな');
    const records = ['00aが*', '００Ａ ｶﾞ＊', '0aガx', '00Aがx'].map(code => ({ code }));
    const conditions = [{ kind: 'text', op: 'equals', text: '００ａ?＊', normalize }] as const;
    const filters = [{ field: 'code', filter: { conditions } }];
    expect(queryRowIndices(records, ['code'], { filters })).toEqual([0, 1]);
    expect(records[1]!.code).toBe('００Ａ ｶﾞ＊');
    const checked = validateAutoFilter({ conditions }).conditions![0]!;
    expect(checked.kind === 'text' && Object.isFrozen(checked.normalize)).toBe(true);
    expect(() => validateAutoFilter({ conditions: [{ ...conditions[0], text: '　 ' }] })).toThrow();
    expect(() => validateAutoFilter({ conditions: [{ ...conditions[0], normalize: JSON.parse('{"spaces":"none"}') }] })).toThrow();
  });

  it('uses a supplied reading field and checks normalized custom-order conflicts before sorting', () => {
    const rows = [{ city: '福井', reading: 'ﾌｸｲ' }, { city: '大阪', reading: 'おおさか' }, { city: '福井', reading: 'ふくい' }];
    const normalize = { width: true, kana: true };
    const sort = { field: 'reading', direction: 'asc', mode: 'text', normalize } as const;
    expect(queryRowIndices(rows, ['city', 'reading'], { sort: [sort] })).toEqual([1, 0, 2]);
    expect(queryRowIndices(rows, ['city', 'reading'], { sort: [{ ...sort, customOrder: ['フクイ'] }] })).toEqual([0, 2, 1]);
    expect(() => queryRowIndices(rows, ['city'], { sort: [sort] })).toThrow();
    expect(() => queryRowIndices(rows, ['reading'], { sort: [{ ...sort, customOrder: ['フクイ', 'ﾌｸｲ'] }] })).toThrow();
    expect(() => validateSortConfigs([{ col: 0, direction: 'asc', dateSystem: 'excel1904' }])).toThrow();
    expect(() => validateSortConfigs([{ col: 0, direction: 'asc', normalize: { spaces: 'trim' }, customOrder: [' '] }])).toThrow();
  });
});

describe('fiscal dates and spreadsheet serials', () => {
  const rows = ['2023-04-30', '2024-02-29', '2024-03-31', '2024-04-01', '2024-03-01T00:00:00+09:00', 0, 60].map(date => ({ date }));
  const filtered = (condition: AutoFilterCondition) => queryRowIndices(rows, ['date'],
    { filters: [{ field: 'date', filter: { conditions: [condition] } }] }, { today: '2024-02-29' });

  it('compares whole civil dates including the ends of fiscal quarters, the year and year to date', () => {
    expect(filtered({ kind: 'period', period: 'thisYear', fiscalStart: 4 })).toEqual([0, 1, 2]);
    expect(filtered({ kind: 'period', period: 'yearToDate', fiscalStart: 4 })).toEqual([0, 1]);
    expect(filtered({ kind: 'period', period: 'nextQuarter', fiscalStart: 4 })).toEqual([3]);
    expect(filtered({ kind: 'quarter', value: 4, fiscalStart: 4, dateSystem: 'gregorian' })).toEqual([1, 2]);
    expect(() => filtered({ kind: 'period', period: 'today', fiscalStart: 13 })).toThrow();
    expect(() => filtered({ kind: 'month', value: 12, fiscalStart: 2 })).toThrow();
  });

  it('keeps serial 60 invalid in the 1900 system only and sorts on the same calendar as the filter', () => {
    expect(filterDateKey(60)).toBeNull();
    expect(filterDateKey(0, 'excel1904')).toBe('1904-01-01');
    expect(filterDateKey(60.8, 'excel1904')).toBe('1904-03-01');
    expect(filterDateKey(2957003, 'excel1904')).toBe('9999-12-31');
    for (const serial of [-1, 2957004, NaN]) expect(filterDateKey(serial, 'excel1904')).toBeNull();
    expect(filtered({ kind: 'date', dateSystem: 'excel1904', op: 'before', value: '1910-01-01' })).toEqual([5, 6]);
    expect(queryRowIndices(rows, ['date'], { sort: [{ field: 'date', mode: 'date', direction: 'asc', dateSystem: 'excel1904' }] }))
      .toEqual([5, 6, 0, 1, 2, 3, 4]);
    expect(() => filtered({ kind: 'date', dateSystem: JSON.parse('"unknown"'), op: 'equals', value: '2024-01-01' })).toThrow();
  });
});
