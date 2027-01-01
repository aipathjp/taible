import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  GridController, TaibleGrid, TaibleTable, computeColumnSizing, defaultTheme,
  isCellTextClipped, renderStaticTable, resolveTheme, TOOLTIP_DELAY_MS, wrapLineHeight,
  type CellTextLayout,
} from './index.js';
import { textAlignment, textBlock } from './cell-layout.js';
import { createMockContext } from './test-utils.js';
import { paintScene } from './painter.js';
import type { CellPaint } from './scene.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const measure = (text: string) => text.length * 7;
const insets: CellTextLayout = { left: 4, right: 16, top: 3, bottom: 7, verticalAlign: 'top' };
const rect = { x: 20, y: 10, width: 120, height: 70 };
const cell = { row: 0, col: 0, rect, text: 'ab', selected: false, active: false };
const lineHeight = wrapLineHeight(defaultTheme.fontSize);

function paint(overrides: Partial<CellPaint>) {
  const ctx = createMockContext();
  paintScene(ctx, {
    cells: [{ ...cell, textLayout: insets, ...overrides }], activeRect: null, visibleCols: [0], visibleRows: [0],
  }, defaultTheme, { width: 300, height: 200 });
  return (method: string) => ctx.calls.filter(c => c.method === method).map(c => c.args);
}

describe('inset text blocks', () => {
  it('saturates oversized sides and top-aligns oversized blocks within the available space', () => {
    expect(textBlock(rect, { ...insets, top: 256, left: 256 }, lineHeight)).toEqual({
      x: 140, y: 80, width: 0, height: 0,
    });
    expect(textBlock(rect, { ...insets, verticalAlign: 'bottom' }, 90)).toEqual({
      x: 24, y: 13, width: 100, height: 60,
    });
    expect(textAlignment('numeric', undefined)).toBe('right');
    expect(textAlignment('number', 'center')).toBe('center');
    expect(textAlignment('text', undefined)).toBe('left');
  });

  it('paints text, numbers, links, placeholders and wrapped lines in the same padded coordinates', () => {
    const top = paint({});
    expect(top('rect')).toContainEqual([24, 13, 100, 18]);
    expect(top('fillText')).toEqual([['ab', 24, 22]]);
    const middle = { ...insets, verticalAlign: 'middle' } as const;
    const bottom = { ...insets, verticalAlign: 'bottom' } as const;
    expect(paint({ type: 'number', textLayout: bottom })('fillText')).toEqual([['ab', 124, 64]]);
    expect(paint({ type: 'number', align: 'left' })('fillText')).toEqual([['ab', 24, 22]]);
    expect(paint({ align: 'center', textLayout: middle })('fillText')).toEqual([['ab', 74, 43]]);
    const link = paint({ align: 'right', textLayout: bottom, type: 'link' });
    expect(link('moveTo')).toContainEqual([110, 70.5]);
    expect(link('lineTo')).toContainEqual([124, 70.5]);
    expect(paint({ text: '', placeholder: 'hint' })('fillText')).toEqual([['hint', 24, 22]]);
    const wrapped = paint({ lines: ['ab', 'cd'], textLayout: bottom, align: 'center' });
    expect(wrapped('fillText')).toEqual([['ab', 74, 46], ['cd', 74, 64]]);
    expect(wrapped('rect')).toContainEqual([24, 37, 100, 36]);
    const empty = paint({ textLayout: { ...insets, left: 256 } });
    expect(empty('rect')).toContainEqual([140, 13, 0, 18]);
  });

  it('checks the unoccupied width and height for every alignment and wrap mode', () => {
    const fit = { text: 'a b', width: 41, height: 28, textLayout: insets, paddingX: 0, font: 'x', measure };
    expect(isCellTextClipped({ ...fit, lineHeight })).toBe(false);
    expect(isCellTextClipped({ ...fit, width: 40, align: 'center' })).toBe(true);
    expect(isCellTextClipped({ ...fit, height: 27, lineHeight })).toBe(true);
    expect(isCellTextClipped({ ...fit, width: 10 })).toBe(true);
    expect(isCellTextClipped({ ...fit, width: 40, wrap: { lineHeight } })).toBe(true);
    expect(isCellTextClipped({ ...fit, width: 40, height: 46, wrap: { lineHeight } })).toBe(false);
  });

  it('accounts for column padding in fitted widths without expanding explicit overrides or caps', () => {
    const options = { viewportWidth: 1, theme: resolveTheme({ cellPadding: { left: 21 } }) };
    const columns = [{ headerName: '', cellPadding: { right: 20 } }, { headerName: '', width: 12 }];
    expect(computeColumnSizing(columns, options).widths).toEqual([54, 12]);
    expect(computeColumnSizing(columns, { ...options, manualWidths: new Map([[0, 18]]) }).widths).toEqual([18, 12]);
    expect(computeColumnSizing([{ ...columns[0]!, field: 'x' }], {
      ...options, rules: { x: { max: 38 } },
    }).widths).toEqual([38]);
  });

  it('sizes only the requested rows with metadata, bold text, and merged width and height', () => {
    const c = new GridController({ rowCount: 4, colCount: 2, defaultColWidth: 30 });
    c.setData([['one two', 'a'], ['three', 'b'], ['four', 'c'], ['five', 'd']]);
    c.setColumnWrap(0, true);
    c.merges.add({ row: 0, col: 0, rowspan: 2, colspan: 2 });
    const measureBold = vi.fn(measure);
    c.setCellMetaProvider((r, col) =>
      r === 0 ? { fontWeight: 'bold', cellPadding: { left: 10, right: 10, top: 14, bottom: 12 } }
        : r === 2 && col === 1 ? { cellPadding: { top: 25, bottom: 25 } } : null);
    c.autoSizeRows({ measure: measureBold, lineHeight: 20, font: 'x', rows: [0, 1, 2] });
    expect(measureBold).toHaveBeenCalledWith('one two', 'bold x');
    expect(c.getRowHeight(0)).toBe(42); // Two lines + 26px, less the second row.
    expect(c.getRowHeight(1)).toBe(24);
    expect(c.getRowHeight(2)).toBe(70);
    expect(c.getRowHeight(3)).toBe(24);
    c.setCellMetaProvider(null);
    c.autoSizeRows({ measure, lineHeight, font: 'x', rows: [3], theme: resolveTheme({ cellPadding: { top: 26 } }) });
    expect(c.getRowHeight(3)).toBe(44);
  });

  it('ignores unstyled metadata and keeps large insets inside a one-pixel editor', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    c.setCellMetaProvider(() => ({ color: '#222' }));
    c.resizeRow(0, 48);
    c.autoSizeRows({ measure, font: 'x', lineHeight });
    expect(c.getRowHeight(0)).toBe(48);
    render(<TaibleGrid controller={c} columns={[{
      headerName: 'N', width: 1, cellPadding: { left: 256, right: 256 },
    }]} />);
    act(() => c.beginEdit(0, 0));
    const editor = screen.getByTestId('lattica-editor');
    expect(editor.style.width).toBe('1px');
    expect(editor.style.paddingLeft).toBe('1px');
    expect(editor.style.paddingRight).toBe('0px');
    expect(editor.style.paddingTop).toBe('15px');
  });

  it('retains the minimum height across rails, hidden columns and summary rows', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    const columns = [{ headerName: 'A' }, { headerName: 'B', cellPadding: { top: 12, bottom: 19 } }];
    const { rerender } = render(<TaibleTable controller={c} columns={columns} rowControls={{
      keys: [1, 2], selection: { selectedKeys: new Set(), onChange: vi.fn() },
    }} summaryRows={[{ label: 'Total', cells: {} }]} />);
    expect(c.getRowHeight(0)).toBe(49);
    expect(c.geometry().summaryRowHeight).toBe(49);
    expect(screen.getByLabelText('Select row 1').parentElement!.style.height).toBe('49px');
    act(() => c.hideColumn(1));
    expect(c.getRowHeight(0)).toBe(24);
    act(() => c.showAllColumns());
    expect(c.getRowHeight(0)).toBe(49);
    rerender(<TaibleTable controller={c} columns={[{ headerName: 'A' }, { headerName: 'B' }]}
      rowControls={{ keys: [1, 2] }} />);
    expect(c.getRowHeight(0)).toBe(24);
  });

  it('limits metadata work to painted cells and explicitly measured rows on a large sheet', () => {
    const c = new GridController({ rowCount: 100_000, colCount: 25 });
    const meta = vi.fn((row: number) => row % 2 ? { cellPadding: { bottom: 18 } } : null);
    render(<TaibleGrid controller={c} width={335} height={180} overscan={0}
      theme={{ cellPadding: { top: 10 } }} cellMeta={meta} />);
    expect(meta.mock.calls.length).toBeLessThan(400);
    expect(meta.mock.calls.every(([row]) => row < 10)).toBe(true);
    meta.mockClear();
    act(() => c.autoSizeRows({
      measure, font: 'x', lineHeight, rows: [99_999], theme: resolveTheme({ cellPadding: { top: 10 } }),
    }));
    expect(c.getRowHeight(99_999)).toBe(46);
    expect(meta.mock.calls.filter(([row]) => row === 99_999)).toHaveLength(25);
    expect(meta.mock.calls.length).toBeLessThan(400);
  });

  it('positions a merged editor using the same measured wrapped block as the canvas', () => {
    const c = new GridController({ rowCount: 2, colCount: 2, defaultColWidth: 30 });
    c.setData([['one two', 'hidden'], ['covered', 'covered']]);
    c.merges.add({ row: 0, col: 0, rowspan: 2, colspan: 2 });
    const ctx = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    render(<TaibleGrid controller={c} theme={{ cellPadding: { left: 10, top: 2, right: 10 }, verticalAlign: 'bottom' }}
      columns={[{ headerName: 'Words', wrap: true, align: 'center' }, { headerName: 'Value' }]}
      cellMeta={() => ({ fontWeight: 'bold', cellPadding: { bottom: 3 } })} />);
    act(() => c.beginEdit(0, 0));
    const editor = screen.getByTestId('lattica-editor');
    expect(editor.style.width).toBe('60px');
    expect(editor.style.height).toBe('48px');
    expect(editor.style.textAlign).toBe('center');
    expect(editor.style.padding).toBe('9px 10px 3px');
    expect(editor.style.font).toContain('bold');
    const lines = ctx.calls.filter(call => call.method === 'fillText');
    expect(lines.map(call => call.args)).toContainEqual(['one', 78, c.getHeaderHeight() + 18]);
    expect(lines.map(call => call.args)).toContainEqual(['two', 78, c.getHeaderHeight() + 36]);
  });

  it('shows the full value on hover and applies the resolved padding to an edited number', () => {
    vi.useFakeTimers();
    const c = new GridController({ rowCount: 1, colCount: 1, defaultColWidth: 62 });
    c.setData([[123456]]);
    render(<TaibleGrid controller={c} columns={[{ headerName: 'Qty', type: 'number' }]}
      cellMeta={() => ({ fontWeight: 'bold', cellPadding: { right: 17, left: 10 }, verticalAlign: 'top' })}
      overflowTooltip />);
    fireEvent.mouseMove(screen.getByRole('grid'), { clientX: 60, clientY: 35 });
    act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 1); });
    expect(screen.getByTestId('lattica-tooltip').textContent).toBe('123456');
    act(() => c.beginEdit(0, 0));
    const editor = screen.getByTestId('lattica-editor');
    expect(editor.style.textAlign).toBe('right');
    expect(editor.style.paddingRight).toBe('17px');
    expect(editor.style.paddingTop).toBe('0px');
  });

  it('preserves body placement and merge spans in print while trimming hidden rows', () => {
    const c = new GridController({ rowCount: 3, colCount: 3 });
    c.setData([[12, 34, 'hidden'], [56, 78, 'hidden'], [90, 12, 'hidden']]);
    c.merges.add({ row: 0, col: 1, rowspan: 3, colspan: 2 });
    c.setCellMetaProvider((row, col) => row === 0 && col === 0 ? { cellPadding: { top: 0 } } : null);
    const columns = [
      { headerName: 'N', type: 'number', cellPadding: { left: 2 } },
      { headerName: 'Other', verticalAlign: 'bottom' as const },
      { headerName: 'Hidden' },
    ];
    render(renderStaticTable(c, columns, {
      maxRows: 2, theme: { cellPadding: { top: 6, right: 4, bottom: 7 }, verticalAlign: 'middle' },
    }));
    const cells = screen.getByRole<HTMLTableElement>('table').querySelectorAll<HTMLTableCellElement>('tbody td');
    expect(cells).toHaveLength(3);
    expect(cells[0]!.style.textAlign).toBe('right');
    expect(cells[0]!.style.padding).toBe('0px 4px 7px 2px');
    expect(cells[1]!.style.verticalAlign).toBe('bottom');
    expect(cells[1]!.colSpan).toBe(2);
    expect(cells[1]!.rowSpan).toBe(2);
    expect(cells[2]!.style.paddingTop).toBe('6px');
    expect(screen.queryByText('hidden')).toBeNull();
  });
});
