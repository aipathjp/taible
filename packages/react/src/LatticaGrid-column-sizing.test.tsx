import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GridController, LatticaColumnSettings, LatticaGrid, type GridColumnSizing } from './index.js';
import { TOOLTIP_DELAY_MS } from './LatticaGrid.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pair = [{ headerName: 'Name', field: 'name' }, { headerName: 'Qty', field: 'qty' }];
const grid = () => new GridController({ rowCount: 3, colCount: 2 });
const root = () => screen.getByTestId('lattica-grid');

describe('responsive column sizing', () => {
  it('fits without dirtying user settings, data, selection or undo history', () => {
    const controller = grid();
    const onViewStateChange = vi.fn();
    const onColumnResize = vi.fn();
    const onCellCommit = vi.fn();
    const measure = vi.fn((text: string) => text.length * 6);
    const props = {
      controller, columns: pair, columnSizing: { measure },
      onViewStateChange, onColumnResize, onCellCommit,
    };
    const { rerender, unmount } = render(<LatticaGrid {...props} width={448} />);
    expect(controller.getColumnWidths()).toEqual([200, 200]);
    expect(screen.getAllByRole('columnheader')[0]!.style.width).toBe('200px');
    const calls = measure.mock.calls.length;
    act(() => controller.selection.setActive({ row: 2, col: 1 }));
    act(() => controller.selection.extendTo({ row: 0, col: 0 }));
    expect(measure).toHaveBeenCalledTimes(calls);
    const selection = controller.selection.getState();

    rerender(<LatticaGrid {...props} width={452} showRowNumbers={false} />);
    expect(controller.getColumnWidths()).toEqual([226, 226]);
    expect(controller.selection.getState()).toEqual(selection);
    expect(controller.captureViewState()).toEqual({ version: 1 });
    expect(controller.undo.canUndo()).toBe(false);
    expect(onViewStateChange).not.toHaveBeenCalled();
    expect(onColumnResize).not.toHaveBeenCalled();
    expect(onCellCommit).not.toHaveBeenCalled();
    const changes = vi.fn();
    controller.on('change', changes);
    rerender(<LatticaGrid {...props} width={452} showRowNumbers={false} columnSizing={{ rules: {} }} />);
    expect(changes).not.toHaveBeenCalled();
    unmount();
    expect(controller.getColumnWidths()).toEqual([100, 100]);
  });

  it('keeps dragged and restored widths by physical index through reorder and hide, then resets', () => {
    const controller = grid();
    const onColumnResize = vi.fn();
    const columnSizing: GridColumnSizing = { rules: { qty: { fixed: 132 } } };
    const props = { controller, columns: pair, columnSizing, onColumnResize };
    const { rerender } = render(<LatticaGrid {...props} width={448} />);
    expect(controller.getColumnWidths()).toEqual([268, 132]);
    fireEvent.mouseDown(root(), { clientX: 316, clientY: 10 });
    fireEvent.mouseMove(root(), { buttons: 1, clientX: 296, clientY: 10 });
    fireEvent.mouseUp(root());
    expect(onColumnResize).toHaveBeenCalledWith({ col: 0, physicalCol: 0, width: 248 });
    expect(controller.captureViewState().columnWidths).toEqual({ 0: 248 });
    rerender(<LatticaGrid {...props} width={548} />);
    expect(controller.getColumnWidths()).toEqual([248, 132]);
    act(() => controller.moveColumn(1, 0));
    expect(controller.getColumnWidths()).toEqual([132, 248]);
    act(() => controller.hideColumn(0));
    expect(controller.getColumnWidths()).toEqual([248]);
    act(() => controller.setColumnWidth(1, 96));
    act(() => controller.showAllColumns());
    expect(controller.getColumnWidths()).toEqual([96, 248]);
    act(() => controller.applyViewState({ version: 1, columnWidths: { 1: 140 } }));
    expect(controller.getColumnWidths()).toEqual([140, 360]);
    act(() => controller.hideColumn(0));
    expect(controller.getColumnWidths()).toEqual([500]);
    act(() => controller.hideColumn(0));
    expect(controller.getColumnWidths()).toEqual([]);
    act(() => controller.showAllColumns());
    act(() => controller.resetColumnWidths());
    expect(controller.getColumnWidths()).toEqual([132, 368]);
    expect(controller.captureViewState().columnWidths).toBeUndefined();
    expect(onColumnResize).toHaveBeenCalledTimes(1);
  });

  it('shows fitted widths in settings and does not turn a plain blur into a manual override', () => {
    const controller = grid();
    const columnSizing = { rules: { name: { fixed: 160 } } };
    const view = (width: number) => <>
      <LatticaGrid controller={controller} columns={pair} columnSizing={columnSizing} width={width} />
      <LatticaColumnSettings controller={controller} showWidths />
    </>;
    const { rerender } = render(view(448));
    const qty = screen.getByTestId('lattica-colsettings-width-1') as HTMLInputElement;
    expect(qty.value).toBe('240');
    fireEvent.blur(qty);
    expect(controller.captureViewState().columnWidths).toBeUndefined();
    rerender(view(548));
    expect(qty.value).toBe('340');
    act(() => controller.moveColumn(1, 0));
    fireEvent.change(qty, { target: { value: '250' } });
    expect(controller.getColumnWidths()).toEqual([250, 160]);
    expect(controller.captureViewState().columnWidths).toEqual({ 1: 250 });
    fireEvent.click(screen.getByTestId('lattica-colsettings-vis-1'));
    expect(qty.value).toBe('250');
    fireEvent.click(screen.getByTestId('lattica-colsettings-resetwidths'));
    expect(qty.value).toBe('100');
    fireEvent.click(screen.getByTestId('lattica-colsettings-vis-1'));
    expect(controller.getColumnWidths()).toEqual([340, 160]);
    expect(qty.value).toBe('340');
    expect(controller.captureViewState().columnWidths).toBeUndefined();
  });

  it('distinguishes legacy definition widths from user overrides when enabling sizing', () => {
    const controller = grid();
    const columns = [{ ...pair[0]!, width: 50 }, { ...pair[1]!, width: 60 }];
    const props = { controller, columns, width: 448 };
    const { rerender } = render(<LatticaGrid {...props} />);
    expect(controller.getColumnWidths()).toEqual([50, 60]);
    act(() => controller.setColumnWidth(1, 120));
    const columnSizing: GridColumnSizing = { rules: { name: 'name', qty: 'amount' } };
    rerender(<LatticaGrid {...props} columnSizing={columnSizing} />);
    expect(controller.getColumnWidths()).toEqual([280, 120]);
    expect(controller.captureViewState().columnWidths).toEqual({ 1: 120 });
    act(() => controller.resetColumnWidths());
    rerender(<LatticaGrid {...props} columnSizing={{}} />);
    expect(controller.getColumnWidths()).toEqual([50, 60]);
    expect(controller.captureViewState().columnWidths).toBeUndefined();
    rerender(<LatticaGrid {...props} columnSizing={columnSizing} autoSize="content" />);
    expect(root().style.width).toBe('158px');
    expect(controller.getColumnWidths()).toEqual([50, 60]);
    rerender(<LatticaGrid controller={controller} columnSizing={columnSizing} width={600} />);
    expect(controller.getColumnWidths()).toEqual([50, 60]);
  });

  it('measures the current tree and visible icons, including after controlled column count changes', () => {
    const controller = grid();
    const rows = [{ name: 'Value', qty: 2, region: 'East' }];
    const props = { controller, rows, columnSizing: {}, width: 82 };
    const { rerender } = render(<LatticaGrid {...props} columns={pair} />);
    // Canvas text width = 7 per character. Padding + border = 13, two 24px controls and a 4px resize strip.
    expect(controller.getColumnWidths()).toEqual([93, 86]);
    rerender(<LatticaGrid {...props} columns={pair} filterable={false} showSortIcons={false} />);
    expect(controller.getColumnWidths()).toEqual([41, 34]);
    const group = [{
      headerName: 'Quarterly Report\nRegion',
      children: [{ headerName: 'A', field: 'name' }, { headerName: 'B', field: 'qty' }],
    }, { headerName: 'Region', field: 'region' }];
    rerender(<LatticaGrid {...props} columns={group} showFilterIcons={false} sortable={false} />);
    expect(controller.getColumnWidths()).toEqual([63, 62, 55]);
    expect(controller.getHeaderHeight()).toBe(66);
    expect(controller.getDisplay(0, 2)).toBe('East');
    rerender(<LatticaGrid {...props} columns={[{ headerName: 'Unit', field: 'qty' }]} />);
    expect(controller.getColumnWidths()).toEqual([93]);
    expect(controller.getDisplay(0, 0)).toBe('2');
  });

  it('updates after a web font loads and raises row, summary and multi-line header heights temporarily', () => {
    const controller = grid();
    controller.resizeRow(0, 18);
    controller.resizeRow(1, 75);
    controller.setSummaryRows([{ label: 'Sum', cells: { qty: 'sum' } }]);
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    try {
      let unit = 5;
      const measure = vi.fn((text: string, _font: string) => unit * text.length);
      const columns = [{ headerName: 'Group', children: [
        { headerName: 'ABC\nXYZ' }, { headerName: 'Total' },
      ] }];
      const props = { controller, columns, columnSizing: { measure }, width: 80, autoHeight: true };
      const { rerender, unmount } = render(<LatticaGrid {...props} />);
      expect(controller.getColumnWidths()).toEqual([80, 90]);
      unit = 8;
      act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
      expect(controller.getColumnWidths()).toEqual([89, 105]);
      rerender(<LatticaGrid {...props} theme={{ fontSize: 30, fontFamily: 'Example' }} />);
      expect(measure).toHaveBeenCalledWith('XYZ', '30px Example');
      expect(controller.getHeaderHeight()).toBe(48 + 90);
      expect(controller.getRowHeight(0)).toBe(42);
      expect(controller.getRowHeight(1)).toBe(75);
      expect(controller.geometry().summaryRowHeight).toBe(42);
      expect(root().style.height).toBe('339px');
      expect(controller.captureViewState().rowHeights).toEqual({ 0: 18, 1: 75 });
      act(() => controller.applyViewState({ version: 1, hiddenRows: [1] }));
      expect(controller.getRowHeight(1)).toBe(42);
      unmount();
      measure.mockClear();
      fonts.dispatchEvent(new Event('loadingdone'));
      expect(measure).not.toHaveBeenCalled();
      expect(controller.getRowHeight(0)).toBe(18);
    } finally {
      Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('follows a measured parent through zero width, auto height and fractional resize notifications', () => {
    const controller = grid();
    const onScrollChange = vi.fn();
    let resize: (width: number, height?: number) => void;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(handler: (entries: { contentRect: { width: number; height: number } }[]) => void) {
        resize = (width, height = 120) => act(() => handler([{ contentRect: { width, height } }]));
      }
      observe() {}
      disconnect = disconnect;
    });
    const measure = vi.fn((text: string) => text.length * 5);
    const columnSizing = { measure, rules: { qty: { min: 110 }, name: { min: 160 } } };
    const props = { controller, columns: pair, fill: true, columnSizing, onScrollChange };
    const { rerender, unmount } = render(<LatticaGrid {...props} autoHeight />);
    resize!(0, 0);
    expect(controller.getColumnWidths()).toEqual([160, 110]);
    resize!(150.9);
    fireEvent.wheel(root(), { deltaX: 200 });
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 168, top: 0 });
    resize!(448.25);
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 0 });
    expect(controller.getColumnWidths()).toEqual([225, 175]);
    expect(root().style.height).toBe('96px');
    expect(root().querySelector('canvas')!.style.width).toBe('448px');
    measure.mockClear();
    resize!(448.9);
    resize!(448.25, 160);
    expect(measure).not.toHaveBeenCalled();
    rerender(<LatticaGrid {...props} />);
    expect(root().querySelector('canvas')!.style.height).toBe('160px');
    resize!(0, 0);
    resize!(548);
    expect(controller.getColumnWidths()).toEqual([275, 225]);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('keeps narrow headings readable on hover and allows explicit opt-out', () => {
    vi.useFakeTimers();
    const controller = grid();
    const columnSizing = { rules: { name: { max: 40 } } };
    const props = { controller, columns: pair, columnSizing };
    const { rerender } = render(<LatticaGrid {...props} />);
    const hover = () => {
      fireEvent.mouseMove(root(), { clientX: 60, clientY: 10 });
      act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS); });
    };
    hover();
    expect(screen.getByTestId('lattica-tooltip').textContent).toBe('Name');
    fireEvent.mouseLeave(root());
    rerender(<LatticaGrid {...props} overflowTooltip={false} />);
    hover();
    expect(screen.queryByTestId('lattica-tooltip')).toBeNull();
  });
});
