import { describe, expect, it, vi } from 'vitest';
import { HeaderModel, type ColumnNode } from '@ai-path/tb-core';
import {
  columnWidthPresets,
  computeColumnSizing,
  type ColumnSizingOptions,
  type ColumnWidthPreset,
} from './column-sizing.js';
import { buildTheme } from './theme.js';

const pair = [
  { field: 'x', headerName: 'A' },
  { field: 'y', headerName: 'B' },
];
const ten = (line: string) => line.length * 10;
const fit = (viewportWidth: number, options?: Omit<ColumnSizingOptions, 'viewportWidth'>) =>
  computeColumnSizing(pair, { viewportWidth, measure: ten, ...options });

describe('computeColumnSizing', () => {
  it('reserves row numbers and external rails once and distributes integer pixels in visual order', () => {
    expect(fit(360.75, {
      rowHeaderWidth: 48, pinnedLeftWidth: 35.5, pinnedRightWidth: 40,
      visibleColumns: [1, 0],
    })).toEqual({ widths: [119, 118], contentWidth: 237, availableWidth: 237, overflow: 0, unusedWidth: 0 });
    expect(fit(10, { visibleColumns: [], pinnedRightWidth: 35 })).toEqual({
      widths: [], contentWidth: 0, availableWidth: 0, overflow: 25, unusedWidth: 0,
    });
    expect(computeColumnSizing([], { viewportWidth: 300 }).unusedWidth).toBe(300);
  });

  it('protects measured minima even at zero width, then reaches the bases proportionally', () => {
    const rules = { x: { min: 30, basis: 90 }, y: { min: 40, basis: 60 } };
    expect(fit(0, { rules })).toEqual({
      widths: [30, 40], contentWidth: 70, availableWidth: 0, overflow: 70, unusedWidth: 0,
    });
    expect(fit(110, { rules }).widths).toEqual([60, 50]);
    expect(fit(150, { rules }).widths).toEqual([90, 60]);
    expect(fit(151, { rules }).widths).toEqual([91, 60]);
  });

  it('grows weighted columns up to each cap and leaves unassignable space unused', () => {
    const rules = { x: { weight: 1, max: 180 }, y: { weight: 3, max: 130 } };
    expect(fit(232, { rules }).widths).toEqual([108, 124]);
    expect(fit(239, { rules }).widths).toEqual([110, 129]);
    expect(fit(270, { rules }).widths).toEqual([140, 130]);
    expect(fit(401, { rules })).toMatchObject({ widths: [180, 130], unusedWidth: 91 });
    expect(fit(350, { rules: { x: { weight: 0 }, y: { weight: 0 } } }).unusedWidth).toBe(150);
    expect(fit(323, { rules: { x: { weight: Number.MAX_VALUE }, y: { weight: Number.MAX_VALUE } } }).widths)
      .toEqual([162, 161]);
  });

  it('keeps fractional shares when a different column reaches its maximum', () => {
    const columns = [...pair, { field: 'z', headerName: 'C' }];
    const rules = { x: { weight: 9 }, y: { weight: 21 }, z: { weight: 20, max: 102 } };
    // The five extra pixels have shares 0.9, 2.1, 2.0. After z reaches its
    // cap, the last pixel belongs to x, which has the largest remainder.
    expect(computeColumnSizing(columns, { viewportWidth: 305, rules }).widths).toEqual([101, 102, 102]);
  });

  it('breaks equal rational remainders by order even with floating-point noise', () => {
    const columns = [...pair, { field: 'z', headerName: 'C' }];
    const rules = { x: { weight: 1 }, y: { weight: 1 }, z: { weight: 4 } };
    // 10px gives 1⅔, 1⅔ and 6⅔. All three fractions are equal.
    expect(computeColumnSizing(columns, { viewportWidth: 310, rules }).widths).toEqual([102, 102, 106]);
  });

  it('honours user widths first, then fixed widths, then id and field defaults', () => {
    const columns = [
      { id: 'person', field: 'x', headerName: 'Name', width: 52 },
      { field: 'y', headerName: 'Day', width: 90 },
      { headerName: 'More', width: 73 },
      { headerName: 'Message', field: 'z', width: 130 },
    ];
    const options: ColumnSizingOptions = {
      viewportWidth: 430, measure: ten,
      rules: { x: { fixed: 28 }, person: { fixed: 84 }, y: 'date', z: { weight: 0 } },
    };
    expect(computeColumnSizing(columns, options).widths).toEqual([84, 104, 73, 130]);
    const manualWidths = new Map([[0, 55.6], [1, 80]]);
    expect(computeColumnSizing(columns, { ...options, manualWidths, visibleColumns: [1, 3, 0] }))
      .toMatchObject({ widths: [80, 130, 56], unusedWidth: 164 });
    expect(columns[0]!.width).toBe(52);
    expect(manualWidths.get(0)).toBe(55.6);
  });

  it('keeps physical widths stable under reordering and excludes hidden columns from groups', () => {
    const columns = [
      { headerName: 'Group', children: pair },
      { field: 'z', headerName: 'Z' },
    ];
    const measure = vi.fn(ten);
    const result = computeColumnSizing(columns, {
      viewportWidth: 40, measure, visibleColumns: [2, 0],
      manualWidths: new Map([[1, 500], [2, 30]]),
    });
    expect(result).toMatchObject({ widths: [30, 63], overflow: 53 });
    expect(measure.mock.calls.flat()).not.toContain('B');
    expect(computeColumnSizing(columns, {
      viewportWidth: 80, measure: ten, visibleColumns: [2, 1, 0], rules: { x: { fixed: 25 } },
    }).widths).toEqual([23, 38, 25]);
  });

  it('accounts for group titles, custom font, padding, units, explicit breaks and icon slots', () => {
    const theme = buildTheme({ fontFamily: 'Example', overrides: { fontSize: 16, cellPaddingX: 7 } });
    const measure = vi.fn((s: string, _font: string) => ten(s));
    const columns = [{
      headerName: '条件\n1234567890',
      children: [
        { headerName: 'A', children: [{ headerName: 'mg/L', field: 'x' }] },
        { headerName: 'B', children: [{ headerName: '', field: 'y' }] },
      ],
    }];
    // Leaf minima 55 and 25, then 35 more pixels to fit the spanning title.
    expect(computeColumnSizing(columns, { viewportWidth: 0, measure, theme }).widths).toEqual([73, 42]);
    expect(measure).toHaveBeenCalledWith('mg/L', '16px Example');
    expect(measure).toHaveBeenCalledWith('1234567890', '16px Example');
    expect(computeColumnSizing([{ headerName: '名\r\n番号' }], {
      viewportWidth: 0, measure, filterIcon: true, sortIcon: true,
    }).widths).toEqual([85]);
    expect(computeColumnSizing(columns, { viewportWidth: 0, theme, measure, rules: {
      x: { max: 40 }, y: { fixed: 25 },
    } }).widths).toEqual([40, 25]);
  });

  it('uses the current collapsed layout and keeps the original leaf identity', () => {
    const columns: ColumnNode[] = [{
      id: 'group', headerName: 'Stats', collapsible: true,
      children: [
        { headerName: 'A', showWhen: 'open' },
        { headerName: 'B', showWhen: 'closed' },
      ],
    }];
    const model = new HeaderModel(columns);
    const manualWidths = new Map([[0, 152]]);
    expect(computeColumnSizing(columns, { viewportWidth: 0, measure: ten, manualWidths }).widths).toEqual([152]);
    model.toggle('group');
    const opts = { viewportWidth: 0, measure: ten, layout: model.getLayout(), manualWidths };
    expect(computeColumnSizing(columns, opts).widths).toEqual([83]);
    expect(() => computeColumnSizing(pair, opts)).toThrow(/layout/);
  });

  it('scales all role presets with the font, without measuring data or option lists', () => {
    const ids = Object.keys(columnWidthPresets) as ColumnWidthPreset[];
    const rules = Object.fromEntries(ids.map(id => [id, id]));
    const columns = ids.map(id => ({ id, headerName: '', options: ['never measured'] }));
    const measure = vi.fn(ten);
    for (const fontSize of [12, 17]) {
      const theme = buildTheme({ overrides: { fontSize } });
      const expected = ids.map(id => parseFloat(columnWidthPresets[id].basis) * fontSize);
      const viewportWidth = expected.reduce((a, b) => a + b, 0);
      expect(computeColumnSizing(columns, { viewportWidth, rules, measure, theme }).widths).toEqual(expected);
    }
    expect(measure).toHaveBeenCalledTimes(ids.length * 2);
    expect(computeColumnSizing([{ headerName: 'A番号' }], { viewportWidth: 0 }).widths).toEqual([48]);
    expect(fit(500, { rules: { x: { preset: 'name', max: '8.5em' }, y: { min: '7.5em', weight: 0 } } }))
      .toMatchObject({ widths: [110, 100], unusedWidth: 290 });
  });

  it('rejects invalid geometry, malformed sizes and ambiguous visual mappings', () => {
    expect(() => fit(-1)).toThrow(RangeError);
    expect(() => fit(500, { rowHeaderWidth: Infinity })).toThrow(RangeError);
    expect(() => fit(500, { rules: { x: { weight: NaN } } })).toThrow(RangeError);
    expect(() => fit(500, { rules: { x: { min: 25, max: 20 } } })).toThrow(/max/);
    expect(() => fit(500, { rules: { x: { basis: '2px' as '2em' } } })).toThrow(/width/);
    expect(() => fit(500, { visibleColumns: [1, 1] })).toThrow(/duplicate/);
    expect(() => fit(500, { visibleColumns: [2] })).toThrow(/Invalid/);
    expect(() => fit(500, { visibleColumns: [0.5] })).toThrow(/Invalid/);
  });
});
