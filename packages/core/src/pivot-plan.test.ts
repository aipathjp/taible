import { expect, it } from 'vitest';
import { planPivotAxes } from './index.js';

it('does not construct a hundred million intersections to estimate a high cardinality pivot', () => {
  const records = Array.from({ length: 10_000 }, (_, i) => i);
  const plan = planPivotAxes(records, n => n, n => 'id-' + n);
  expect(plan).toEqual({
    rowGroups: 10_000, columnGroups: 10_000, intersections: 100_000_000, projectedCells: 100_000_000,
    exceeded: ['rows', 'columns', 'cells'], rows: [], columns: [],
  });
  const reduced = planPivotAxes(records, n => n, n => n, { topRows: 2, topColumns: 1, maxCells: 6 });
  expect(reduced.rows).toEqual([{ kind: 'key', key: 0, count: 1 }, { kind: 'key', key: 1, count: 1 },
    { kind: 'other', groups: 9998, count: 9998 }]);
  expect(reduced.projectedCells).toBe(6);
  expect(reduced.columns.at(-1)).toEqual({ kind: 'other', count: 9999, groups: 9999 });
});

it('uses typed keys and explicit frequency reduction without colliding with a real other label', () => {
  const data = [1, '1', '', null, 'other', '1', 'other', 'other'];
  expect(planPivotAxes(data, x => x, () => true).rowGroups).toBe(5);
  expect(planPivotAxes(data, x => x, () => true, { topRows: 2 }).rows).toEqual([
    { kind: 'key', key: 'other', count: 3 }, { kind: 'key', key: '1', count: 2 },
    { kind: 'other', count: 3, groups: 3 },
  ]);
  expect(planPivotAxes([], () => true, () => false).projectedCells).toBe(0);
  expect(() => planPivotAxes([1], () => NaN, () => null)).toThrow('pivot key');
  for (const maxCells of [0, 1.2, Infinity]) {
    expect(() => planPivotAxes([], () => null, () => null, { maxCells })).toThrow('axis limit');
  }
});
