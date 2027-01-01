import { describe, expect, it } from 'vitest';
import { computeHeaderLayout, migrateHeaderMatrix } from './index.js';

const defs = ['a', 'b', 'c'].map(field => ({ field, headerName: field, width: 85 }));

describe('header matrix migration', () => {
  it('keeps the source order, metadata and literal text for nested and absorbed labels', () => {
    const result = migrateHeaderMatrix(defs, [
      [{ label: '<Items>', colspan: 2 }, 'Product'],
      ['Left', { id: 'b', label: 'Right' }, ''],
    ]);
    if (!result.ok) throw Error('Invalid header');
    const layout = computeHeaderLayout(result.columns);
    expect(layout.rows[0]![0]!.label).toBe('<Items>');
    expect(layout.leaves.map(leaf => [leaf.def.field, leaf.def.width])).toEqual([['a', 85], ['b', 85], ['c', 85]]);
    expect(defs[1]!.headerName).toBe('b');
  });
  it('reports bad definitions, widths, labels and misplaced leaf identifiers', () => {
    expect(migrateHeaderMatrix([], [])).toEqual({ ok: false, issues: [{ code: 'missing', row: 0, column: 0 }] });
    expect(migrateHeaderMatrix([], [['extra']])).toMatchObject({ ok: false });
    expect(migrateHeaderMatrix([{ headerName: '' }, { id: 'b', headerName: '' }, defs[1]!], [
      [null!, { label: 'X', colspan: 0 }, { label: 'x', colspan: 1.5 }, { label: 'y', colspan: 2 },
        { id: 'b', label: 'Wrong' }, { id: 'b', label: 'Duplicate' }],
    ])).toEqual({ ok: false, issues: [
      { code: 'missing', row: -1, column: 0 }, { code: 'duplicate', row: -1, column: 2 },
      { code: 'label', row: 0, column: 0 }, ...Array(3).fill({ code: 'span', row: 0, column: 0 }),
      { code: 'order', row: 0, column: 0 }, { code: 'duplicate', row: 0, column: 1 },
      { code: 'missing', row: 0, column: 2 },
    ] });
  });
  it('rejects crossing spans, gaps and extra labels instead of truncating the input', () => {
    const result = migrateHeaderMatrix(defs, [
      ['A', { label: 'BC', colspan: 2 }], [{ label: 'AB', colspan: 2 }, 'C'], ['a', 'b', 'c', 'd'],
    ]);
    expect(result).toEqual({ ok: false, issues: [
      { code: 'crossing', row: 1, column: 0 }, { code: 'crossing', row: 2, column: 0 },
      { code: 'crossing', row: 2, column: 1 }, { code: 'extra', row: 2, column: 3 },
    ] });
    expect(migrateHeaderMatrix(defs, [['A'], ['a', 'b', 'c']])).toMatchObject({ ok: false });
  });
});
