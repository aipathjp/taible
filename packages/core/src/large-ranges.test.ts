import { describe, expect, it } from 'vitest';
import { aggregate } from './aggregate.js';
import { layoutChart } from './chart.js';
import { fillRegion } from './fill-region.js';
import { pivot } from './pivot.js';
import { computeSparkline } from './sparkline.js';
import { summarize, summarizeColumn } from './summary.js';

const count = 250_000;
const values = Array.from({ length: count }, (_, row) => row + 1);

describe('large ranges', () => {
  it('computes extrema and complete totals for large columns and a single pivot intersection', () => {
    expect(aggregate(values, 'min')).toBe(1);
    expect(aggregate(values, 'max')).toBe(count);
    expect(summarize(values, 'min')).toBe(1);
    expect(summarizeColumn(count, row => values[row]!, 'max')).toBe(count);
    const records = values.map(value => ({ item: 'A', value }));
    const result = pivot(records, { rows: ['item'], columns: [], value: 'value', agg: 'sum', maxCells: 1 });
    const total = count * (count + 1) / 2;
    expect(result.cells).toEqual([[total]]);
    expect(result.rowTotals).toEqual([total]);
    expect(result.colTotals).toEqual([total]);
    expect(result.grandTotal).toBe(total);
  });

  it('finds the width of a tall fill seed', () => {
    expect(fillRegion(values.map(n => [n]), 'down', 1)).toEqual([[count + 1]]);
  });

  it('finds the domain of a long chart series', () => {
    const layout = layoutChart({ kind: 'line', width: 300, height: 200, series: [{ name: 'A', values }] });
    expect(layout.lines[0]!.points.length).toBe(count);
    expect(layout.yTicks.at(-1)!.value).toBeGreaterThanOrEqual(count);
  });

  it('normalizes long line and bar sparklines', () => {
    expect(computeSparkline(values, 300, 80)?.points?.at(-1)?.y).toBe(2);
    expect(computeSparkline(values, 300, 80, 'bar')?.bars?.at(-1)?.height).toBe(76);
  });
});
