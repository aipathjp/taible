import { describe, expect, it, vi } from 'vitest';
import { validateViewQuery, type ViewQuery } from './index.js';

describe('view query validation', () => {
  it('checks all visual columns and detaches nested filter and order lists', () => {
    const values = ['A', 'B'];
    const keys = ['B', 'A'];
    const input: ViewQuery = {
      filters: [{ col: 1, filter: { values } }, { col: 0, filter: null }],
      replaceFilters: false,
      sort: [{ col: 1, direction: 'asc', customOrder: keys }],
    };
    const validated = validateViewQuery(input, 2);
    values.length = 0;
    keys.reverse();
    expect(validated.filters).toEqual([{ col: 1, filter: { values: ['A', 'B'] } }, { col: 0, filter: null }]);
    expect(validated.sort?.[0]?.customOrder).toEqual(['B', 'A']);
    expect(validateViewQuery({}, 0)).toEqual({});
    expect(validateViewQuery({ filters: [], sort: [], replaceFilters: true }, 0)).toEqual({
      filters: [], sort: [], replaceFilters: true,
    });
  });

  it('rejects callbacks, sparse lists, unknown fields, duplicates and invalid columns without invoking accessors', () => {
    const getter = vi.fn();
    const first = { col: 0, filter: null };
    const invalid: unknown[] = [
      null, { filters: null }, { sort: null }, { replaceFilters: 1 }, { extension: getter },
      Object.defineProperty({}, 'filters', { enumerable: true, get: getter }),
      { filters: Object.assign([first], { run: getter }) },
      { sort: Object.setPrototypeOf([], { run: getter }) },
      { filters: [{ ...first, filter: { values: Object.assign([], { run: getter }) } }] },
      { filters: [first, first] }, { filters: [first, { col: 1, filter: {} }, { col: 2, filter: null }] },
      { filters: [Object.defineProperty({}, 'filter', { enumerable: true, get: getter })] },
      { filters: [{ col: 1 }] }, { filters: [{ ...first, extension: getter }] },
      ...[-1, NaN, 1.5, 2].map(col => ({ filters: [{ col, filter: null }] })),
      { filters: [{ col: 0, filter: { conditions: [{ kind: 'unknown' }] } }] },
      { filters: [first], sort: [{ col: 2, direction: 'asc' }] },
    ];
    for (const value of invalid) expect(() => validateViewQuery(value as ViewQuery, 2)).toThrow(TypeError);
    for (const count of [-1, NaN]) expect(() => validateViewQuery({}, count)).toThrow(TypeError);
    expect(getter).not.toHaveBeenCalled();
  });
});
