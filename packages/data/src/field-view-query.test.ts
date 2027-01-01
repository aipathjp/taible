import { describe, expect, it, vi } from 'vitest';
import { queryRowIndices, resolveFieldViewQuery, type FieldViewQuery } from './index.js';

describe('named view conditions', () => {
  it('resolves exact names in an authorized order and detaches the complete data-only structure', () => {
    const values = ['B', 'C'];
    const customOrder = ['C', 'B'];
    const input: FieldViewQuery = {
      filters: [{ field: '種別', filter: { values } }, { field: 'amount', filter: null }],
      sort: [{ field: '種別', direction: 'asc', customOrder }],
      replaceFilters: false,
    };
    const result = resolveFieldViewQuery(input, [null, 'amount', '種別']);
    values.length = 0;
    customOrder.reverse();
    expect(result).toEqual({
      filters: [{ col: 2, filter: { values: ['B', 'C'] } }, { col: 1, filter: null }],
      sort: [{ col: 2, direction: 'asc', customOrder: ['C', 'B'] }],
      replaceFilters: false,
    });
    expect(resolveFieldViewQuery({}, [])).toEqual({});
  });

  it('rejects unknown, ambiguous and unsafe keys before reading a record or accessor', () => {
    const read = vi.fn();
    const row = Object.defineProperty({}, 'id', { enumerable: true, get: read });
    const sort = { field: 'id', direction: 'asc' } as const;
    const query = { sort: [sort] };
    for (const fields of [['ID'], ['id', 'id'], ['id', ' '], ['id', 'constructor'], ['prototype'],
      [null], Array<string>(2), Object.defineProperty(['id'], 0, { get: read })]) {
      expect(() => queryRowIndices([row, row], fields, query)).toThrow(TypeError);
    }
    const invalid: FieldViewQuery[] = [
      Object.defineProperty({}, 'sort', { enumerable: true, get: read }),
      { sort: [Object.defineProperty({ ...sort }, 'field', { get: read })] },
      { filters: [Object.defineProperty({ field: 'id', filter: null }, 'filter', { get: read })] },
      { filters: [{ field: 'missing', filter: null }] },
      { sort: [Object.assign({ ...sort }, { col: 0 })] },
      { sort: [Object.assign({ ...sort }, { comparator: read })] },
      { sort: [sort, sort] },
      { filters: [{ field: 'id', filter: { values: [NaN] } }] },
    ];
    for (const entry of invalid) expect(() => queryRowIndices([row, row], ['id'], entry)).toThrow(TypeError);
    for (const record of [row, { id: { toString: read } }]) {
      expect(() => queryRowIndices([record, record], ['id'], query)).toThrow(TypeError);
    }
    const accessors = Object.defineProperty([row, row], 0, { get: read });
    expect(() => queryRowIndices(accessors, ['id'], query)).toThrow(TypeError);
    expect(() => queryRowIndices(Array<object>(2), ['id'], query)).toThrow(TypeError);
    expect(read).not.toHaveBeenCalled();
  });

  it('preserves source order for ties, numeric types, blanks and unchanged input records', () => {
    const rows = Object.freeze([9, '9', 4, 4, 3, false, null, undefined].map(n => ({ n })));
    const rank: FieldViewQuery = {
      filters: [{ field: 'n', filter: { conditions: [{ kind: 'rank', position: 'top', count: 2 }] } }],
      sort: [{ field: 'n', direction: 'asc' }],
    };
    expect(queryRowIndices(rows, ['n'], rank)).toEqual([2, 3, 0]);
    expect(queryRowIndices([], ['n'], rank)).toEqual([]);
    expect(queryRowIndices(rows, ['n'], {
      filters: [{ field: 'n', filter: { conditions: [{ kind: 'average', position: 'above' }] } }],
    })).toEqual([0]);
    expect(queryRowIndices([...rows, {}], ['n'], {
      filters: [{ field: 'n', filter: { values: [null, false] } }],
    })).toEqual([5, 6, 7, 8]);
    expect(queryRowIndices(rows, ['n'], { filters: [{ field: 'n', filter: null }], sort: [] }))
      .toEqual(rows.map((_, i) => i));
  });

  it('checks leap days and date periods in the supplied calendar', () => {
    const rows = ['2024/03/01', '2023/2/29', '2024-02-29', '2024.02.28', '2024-03-02'].map(day => ({ day }));
    expect(queryRowIndices(rows, ['day'], {
      filters: [{ field: 'day', filter: { conditions: [
        { kind: 'date', op: 'between', value: '2024-02-29', end: '2024-03-01' },
      ] } }],
      sort: [{ field: 'day', direction: 'asc', mode: 'date' }],
    })).toEqual([2, 0]);
    expect(queryRowIndices(rows, ['day'], {
      filters: [{ field: 'day', filter: { conditions: [{ kind: 'period', period: 'yesterday' }] } }],
    }, { today: '2024-03-01' })).toEqual([2]);
  });

  it('supplies original coordinates to host display and color callbacks after filtering', () => {
    const rows = ['omit', 'ok', 'ok', 'ok'].map(status => ({ status, code: 1 }));
    const fields = ['status', 'code'];
    const sortRows: number[] = [];
    const ordered = queryRowIndices(rows, fields, {
      filters: [{ field: 'status', filter: { values: ['ok'] } }],
      sort: [
        { field: 'code', direction: 'asc', format: { kind: 'color', value: 'red' } },
        { field: 'code', direction: 'asc', mode: 'display' },
      ],
    }, {
      format: row => ({ color: row === 2 ? 'red' : 'blue' }),
      display: (row, col, value) => {
        expect([col, value]).toEqual([1, 1]);
        sortRows.push(row);
        return row === 3 ? 'A' : 'B';
      },
    });
    expect(ordered).toEqual([2, 3, 1]);
    expect(sortRows).toEqual([1, 3]);
  });
});
