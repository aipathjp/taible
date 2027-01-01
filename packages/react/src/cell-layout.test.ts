import { describe, expect, it, vi } from 'vitest';
import {
  GridController, buildDesignTheme, buildTheme, deserializeDesign, resolveTheme, serializeDesign,
  type CellPadding, type CellTextLayout, type GridDesign, type VerticalAlign,
} from './index.js';

describe('cell text placement', () => {
  it('round-trips explicit zeros, partial sides, fractional pixels and all three placements', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    expect(c.getCellTextLayout(0, 0)).toBeUndefined();
    expect(c.getColumnTextLayout(0)).toBeUndefined();
    for (const verticalAlign of ['top', 'middle', 'bottom'] as const) {
      const design: GridDesign = { template: 'ledger', cellPadding: { right: 0, bottom: 2.5 }, verticalAlign };
      const restored = deserializeDesign(serializeDesign(design));
      expect(restored).toEqual(design);
      const theme = buildDesignTheme(restored);
      expect(c.getCellTextLayout(0, 0, theme)).toEqual({
        top: 0, right: 0, bottom: 2.5, left: theme.cellPaddingX, verticalAlign,
      });
    }
    expect(c.getCellTextLayout(0, 0, buildTheme({ overrides: { cellPadding: { left: 1 } } }))).toEqual({
      left: 1, right: 6, bottom: 0, top: 0, verticalAlign: 'middle',
    });
  });

  it('resolves each side and alignment independently by physical identity, without changing values', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    c.setData([[2, 'beta'], [1, 'alpha']]);
    const group = resolveTheme({ cellPadding: { top: 4, left: 5, bottom: 3 }, verticalAlign: 'top' });
    const table = resolveTheme({ cellPadding: { top: 0, right: 8 } }, group);
    expect(table.cellPadding).toEqual({ top: 0, left: 5, right: 8, bottom: 3 });
    expect(group.cellPadding!.top).toBe(4);
    c.applyColumnDefs([
      { headerName: 'Order', verticalAlign: 'middle' },
      { headerName: 'Text', cellPadding: { left: 11, top: 2 }, verticalAlign: 'bottom' },
    ]);
    c.setCellMetaProvider((row, col) => row === 1 && col === 1
      ? { cellPadding: { left: 0, bottom: 1 }, verticalAlign: 'top' } : null);
    const expected: CellTextLayout = { top: 2, right: 8, bottom: 1, left: 0, verticalAlign: 'top' };
    expect(c.getCellTextLayout(1, 1, table)).toEqual(expected);
    expect(c.getColumnTextLayout(0, table)?.verticalAlign).toBe('middle');
    expect(c.getCellTextLayout(0, 1, table)).toEqual({
      top: 2, right: 8, bottom: 3, left: 11, verticalAlign: 'bottom',
    });
    c.toggleSort(0);
    c.moveColumn(1, 0);
    expect(c.getCellTextLayout(0, 0, table)).toEqual(expected);
    c.hideColumn(1);
    expect(c.getCellTextLayout(0, 0, table)).toEqual(expected);
    expect(c.getDisplay(0, 0)).toBe('alpha');
    c.setCellMetaProvider(null);
    c.applyColumnDefs([{ headerName: 'Order' }, { headerName: 'Text' }]);
    expect(c.getCellTextLayout(0, 0)).toBeUndefined();
    expect(c.undo.canUndo()).toBe(false);
  });

  it('rejects malformed layouts at design, theme, column and metadata boundaries', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    const read = vi.fn();
    const getter = Object.defineProperty({}, 'left', { get: read, enumerable: true });
    for (const bad of [
      null, 1, [], Object.create(null), { z: 1 }, { [Symbol()]: 0 }, { right: -1 }, { top: 257 },
      { left: '4' }, { top: Infinity }, { bottom: NaN }, Object.defineProperty({}, 'left', { value: 1 }), getter,
    ]) {
      const cellPadding = bad as CellPadding;
      expect(() => serializeDesign({ template: 'factory', cellPadding })).toThrow();
      expect(() => buildTheme({ overrides: { cellPadding } })).toThrow(/padding/);
      expect(() => resolveTheme({ cellPadding })).toThrow(/padding/);
      expect(() => c.applyColumnDefs([{ headerName: 'A', cellPadding }])).toThrow(/padding/);
      c.setCellMetaProvider(() => ({ cellPadding }));
      expect(() => c.getCellTextLayout(0, 0)).toThrow(/padding/);
    }
    expect(read).not.toHaveBeenCalled();
    const verticalAlign = 'baseline' as VerticalAlign;
    expect(() => buildDesignTheme({ template: 'night', verticalAlign })).toThrow();
    expect(() => c.applyColumnDefs([{ headerName: 'A', verticalAlign }])).toThrow(/alignment/);
    expect(() => deserializeDesign('{"version":1,"template":"night","cellPadding":{"top":0,"top":1}}')).toThrow();
    expect(() => deserializeDesign('{"version":1,"template":"night","cellPadding":{"__proto__":{}}}')).toThrow();
    expect(() => serializeDesign({ template: 'sales', cellPadding: { top: 256 } })).not.toThrow();
  });
});
