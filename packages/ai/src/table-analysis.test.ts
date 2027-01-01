import { describe, expect, it, vi } from 'vitest';
import { analyzeTable, type TableAnalysisLimits, type TableAnalysisPlan } from './index.js';

const scope = {
  columns: ['region', 'period', 'net'],
  analysis: {
    dimensions: ['region', 'period'], measures: ['net'],
    aggregates: ['sum', 'count', 'avg', 'median', 'min', 'max'],
  },
} as const;
const plan = { rows: ['region'], columns: ['period'], value: 'net', agg: 'sum' } as const;
const records = [
  { region: 'East', period: 'Q1', net: 4 },
  { region: 'East', period: 'Q1', net: 6 },
  { region: 'East', period: 'Q2', net: 3 },
  { region: 'West', period: 'Q2', net: 2 },
];

describe('analyzeTable', () => {
  it('computes cross-tab cells and resolves original contributors for every level', () => {
    const report = analyzeTable(records, plan, scope);
    expect(report.pivot.rowKeys).toEqual([['East'], ['West']]);
    expect(report.pivot.colKeys).toEqual([['Q1'], ['Q2']]);
    expect(report.pivot.cells).toEqual([[10, 3], [null, 2]]);
    expect(report.pivot.rowTotals).toEqual([13, 2]);
    expect(report.pivot.colTotals).toEqual([10, 5]);
    expect(report.pivot.grandTotal).toBe(15);
    expect(report.details(1, 0)).toEqual([]);
    expect(report.details(0, 0)).toEqual([0, 1]);
    expect(report.details(0)).toEqual([0, 1, 2]);
    expect(report.details(undefined, 1)).toEqual([2, 3]);
    expect(report.details()).toEqual([0, 1, 2, 3]);
    for (const index of [-1, 1.2, 2]) {
      expect(() => report.details(index)).toThrow(RangeError);
      expect(() => report.details(undefined, index)).toThrow(RangeError);
    }
  });

  it('uses the authorized record order and only reads approved fields', () => {
    const read = vi.fn();
    const authorized = [records[3]!, records[0]!].map(row => Object.defineProperty(
      { ...row }, 'internal', { get: read, enumerable: true },
    ));
    const result = analyzeTable(authorized, { ...plan, agg: 'avg' }, scope);
    expect(result.pivot.grandTotal).toBe(3);
    expect(result.details(0, 0)).toEqual([1]);
    authorized[1]!.region = 'changed';
    result.details(0, 0).splice(0);
    expect(result.details(0, 0)).toEqual([1]);
    expect(read).not.toHaveBeenCalled();
    const forbidden = Object.defineProperty({ ...records[0] }, 'net', { get: read, enumerable: true });
    expect(() => analyzeTable([forbidden], plan, scope)).toThrow();
    expect(read).not.toHaveBeenCalled();
  });

  it('distinguishes numbers, strings and boolean keys and keeps compound tuples intact', () => {
    const mixed = [
      { region: '1', period: false, net: 10 },
      { region: 1, period: 'false', net: 20 },
      { region: 1, period: false, net: 2 },
    ];
    const report = analyzeTable(mixed, plan, scope);
    expect(report.rowKeys).toEqual([['1'], [1]]);
    expect(report.colKeys).toEqual([['false'], [false]]);
    expect(report.pivot.rowKeys).toEqual([['"1"'], ['1']]);
    expect(report.pivot.cells).toEqual([[null, 10], [20, 2]]);
    expect(report.details(1, 0)).toEqual([1]);
    const compound = [
      { region: 'x\u001fy', period: 'z', net: 4 },
      { region: 'x', period: 'y\u001fz', net: 5 },
    ];
    const grouped = analyzeTable(compound, { ...plan, rows: ['region', 'period'], columns: [] }, scope);
    expect(grouped.pivot.cells).toEqual([[5], [4]]);
    expect(grouped.details(1, 0)).toEqual([0]);
  });

  it('supports totals without dimensions, counts non-numeric values and handles empty results', () => {
    const total = { ...plan, rows: [], columns: [] };
    const count = analyzeTable([{ net: false }, { net: 'a' }], { ...total, agg: 'count' }, scope);
    expect(count.pivot.cells).toEqual([[2]]);
    expect(count.details(0, 0)).toEqual([0, 1]);
    const empty = analyzeTable([], plan, scope);
    expect(empty.pivot.grandTotal).toBeNull();
    expect(empty.details()).toEqual([]);
    expect(analyzeTable(records, { ...total, agg: 'median' }, scope).pivot.grandTotal).toBe(3.5);
  });

  it('rejects missing or non-scalar inputs, mixed measure types, and arithmetic overflow', () => {
    for (const row of [
      null, 1, [], {}, { ...records[0], region: ' ' }, { ...records[0], period: null },
      { ...records[0], net: Infinity }, { ...records[0], net: '6' }, { ...records[0], net: false },
      { ...records[0], region: 'a'.repeat(513) }, { ...records[0], net: () => 10 },
    ]) expect(() => analyzeTable([row] as typeof records, plan, scope)).toThrow();
    expect(() => analyzeTable(null as unknown as typeof records, plan, scope)).toThrow();
    expect(() => analyzeTable(new Array(2), plan, scope)).toThrow();
    const huge = { region: 'A', period: 'B', net: Number.MAX_VALUE };
    expect(() => analyzeTable([huge, huge], plan, scope)).toThrow('overflow');
  });

  it('bounds records and dense output using only caller budgets', () => {
    for (const limits of [
      { maxRows: 3 }, { maxRowGroups: 1 }, { maxColumnGroups: 1 }, { maxCells: 3 },
      { maxRows: Infinity }, { maxRows: 0 }, { maxCells: 1.5 }, { maxCells: '100' },
      { maxRows: 250_001 }, { maxColumnGroups: 257 },
    ]) expect(() => analyzeTable(records, plan, scope, limits as TableAnalysisLimits)).toThrow(RangeError);
    const bounded = analyzeTable(records, plan, scope, { maxRows: 4, maxCells: 4 });
    expect(bounded.pivot.grandTotal).toBe(15);
    expect(() => analyzeTable(new Array(250_001), plan, scope)).toThrow('maxRows');
    expect(() => analyzeTable(records, { ...plan, value: 'other' }, scope)).toThrow();
    expect(() => analyzeTable(records, { ...plan, maxCells: 5 } as TableAnalysisPlan, scope)).toThrow();
  });
});
