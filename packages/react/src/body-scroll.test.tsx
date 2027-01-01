import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  GridController, TaibleGrid, TaibleGroup, TaibleTable,
  type BodyScrollOptions, type TaibleGridHandle, type TaibleGroupItem,
} from './index.js';

afterEach(cleanup);

const grid = () => screen.getByTestId('lattica-grid');
const make = (rowCount = 12) => new GridController({ rowCount, colCount: 4 });
const wheel = (target: HTMLElement, deltaY: number) => fireEvent.wheel(target, { cancelable: true, deltaY });

describe('bodyScroll', () => {
  it.each<BodyScrollOptions>([
    {}, { maxVisibleRows: 0 }, { maxHeight: -1 }, { maxHeight: Infinity },
    { maxVisibleRows: 1.5, maxHeight: 30 }, { maxHeight: Number.MAX_SAFE_INTEGER + 1 },
  ])('rejects missing or invalid limits %o', bodyScroll => {
    expect(() => render(<TaibleGrid controller={make()} bodyScroll={bodyScroll} />)).toThrow(RangeError);
  });

  it('counts frozen and resized rows, keeping room for at least the next row below grouped headers', () => {
    const controller = new GridController({ rowCount: 12, colCount: 2, frozenRows: 2 });
    const ref = createRef<TaibleGridHandle>();
    const view = (bodyScroll: BodyScrollOptions) => <TaibleGrid ref={ref} controller={controller}
      columns={[{ headerName: 'Readings', children: [{ headerName: 'Mass\nkg' }, { headerName: 'Note' }] }]}
      bodyScroll={bodyScroll} height={51} autoHeight summaryRows={[{ label: 'Total', cells: { 0: 'sum' } }]} />;
    const { rerender } = render(view({ maxVisibleRows: 1, maxHeight: 1 }));
    const header = controller.getHeaderHeight();
    expect(header).toBeGreaterThan(24);
    expect(grid().style.height).toBe(header + 4 * 24 + 'px');
    expect(ref.current!.getRowClientRects().map(r => r.row)).toEqual([0, 1, 2]);
    expect(ref.current!.getCellClientRect(3, 0)).toBeNull();
    act(() => controller.resizeRow(1, 42));
    expect(grid().style.height).toBe(header + 4 * 24 + 18 + 'px');
    act(() => ref.current!.scrollCellIntoView(11, 0));
    expect(ref.current!.getRowClientRects().map(r => r.row)).toEqual([0, 1, 11]);
    expect(ref.current!.getRowClientRect(10)).toBeNull();
    expect(ref.current!.getCellClientRect(10, 0)).toBeNull();
    expect(ref.current!.getRowClientRect(0)!.top).toBe(header);
    act(() => ref.current!.scrollCellIntoView(2, 0));
    expect(ref.current!.getCellClientRect(2, 0)!.top).toBe(header + 66);
    rerender(view({ maxVisibleRows: 6, maxHeight: 99 }));
    expect(grid().style.height).toBe(header + 99 + 24 + 'px');
    rerender(view({ maxVisibleRows: 4, maxHeight: 200 }));
    expect(grid().style.height).toBe(header + 4 * 24 + 18 + 24 + 'px');
  });

  it('preserves content width, resets stale offsets when growing and shrinks for few or no matches', () => {
    const c = make();
    c.setCellText(0, 0, 'one');
    const onScrollChange = vi.fn();
    const view = (maxHeight: number) => <TaibleGrid controller={c} autoSize="content" maxWidth={193} maxHeight={39}
      bodyScroll={{ maxHeight }} onScrollChange={onScrollChange} />;
    const { rerender } = render(view(72));
    expect(grid().style.width).toBe('193px');
    expect(grid().style.height).toBe('96px');
    expect(wheel(grid(), 1000)).toBe(false);
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 216 });
    rerender(view(120));
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 168 });
    act(() => c.setColumnFilter(0, [{ kind: 'equals', value: 'one' }]));
    expect(grid().style.height).toBe('48px');
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 0 });
    act(() => c.setColumnFilter(0, [{ kind: 'equals', value: 'absent' }]));
    expect(grid().style.height).toBe('24px');
    expect(wheel(grid(), 900)).toBe(true);
    act(() => c.clearView());
    expect(grid().style.height).toBe('144px');
    act(() => c.setRowCount(2));
    expect(grid().style.height).toBe('72px');
    act(() => c.setRowCount(6));
    expect(grid().style.height).toBe('144px');
  });

  it('keeps pinned columns visible while excluding scrolled cells covered by their band', () => {
    const c = new GridController({ rowCount: 30, colCount: 4, frozenCols: 1 });
    const ref = createRef<TaibleGridHandle>();
    render(<TaibleGrid controller={c} ref={ref} width={248} bodyScroll={{ maxVisibleRows: 2 }} />);
    act(() => ref.current!.scrollCellIntoView(29, 3));
    expect(ref.current!.getCellClientRect(29, 0)?.left).toBe(48);
    expect(ref.current!.getCellClientRect(29, 2)).toBeNull();
    expect(ref.current!.getCellClientRect(29, 3)?.left).toBe(148);
  });

  it('preserves fill width and adds frame padding outside the body, also after disabling the limit', () => {
    const c = make();
    const view = (bodyScroll: BodyScrollOptions | false) => <TaibleGrid controller={c}
      theme={{ borderRadius: 10 }} fill bodyScroll={bodyScroll} height={400} />;
    const { rerender } = render(view({ maxVisibleRows: 2 }));
    expect(grid().style.height).toBe('72px');
    expect(grid().parentElement!.style.height).toBe('78px');
    expect(grid().style.width).toBe('100%');
    expect(wheel(grid(), 300)).toBe(false);
    rerender(view(false));
    expect(grid().parentElement!.style.height).toBe('100%');
    expect(wheel(grid(), -200)).toBe(true);
  });

  it('moves one table through either rail, releasing each edge and keeping controls above summaries', () => {
    const c = new GridController({ rowCount: 8, colCount: 1, frozenRows: 1 });
    const onRequest = vi.fn();
    const onScrollChange = vi.fn();
    const keys = Array.from({ length: 8 }, (_, i) => 'r' + i);
    render(<TaibleTable controller={c} fill height={600} theme={{ borderRadius: 10 }}
      summaryRows={[{ cells: {} }, { cells: {} }]} bodyScroll={{ maxVisibleRows: 3 }} onScrollChange={onScrollChange}
      rowControls={{ keys, selection: { selectedKeys: new Set(), onChange: vi.fn() },
        actions: [{ id: 'open', label: 'Open', onRequest }] }} />);
    const table = screen.getByTestId('taible-table');
    expect(table.style.width).toBe('100%');
    expect(table.style.height).toBe('175px');
    expect(grid().style.height).toBe('144px');
    const left = screen.getByTestId('taible-row-selection');
    const right = screen.getByTestId('taible-row-actions');
    expect(wheel(right, -10)).toBe(true);
    expect(wheel(screen.getByLabelText('Select row 2'), 24)).toBe(false);
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 24 });
    expect(wheel(right, 300)).toBe(false);
    expect(wheel(left, 24)).toBe(true);
    expect(wheel(grid(), 24)).toBe(true);
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 120 });
    expect(screen.getByLabelText('Select row 1').parentElement!.style.top).toBe('24px');
    expect(screen.getByLabelText('Select row 8').parentElement!.style.top).toBe('72px');
    fireEvent.click(within(screen.getByLabelText('Actions for row 8')).getByRole('button'));
    expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ key: 'r7', row: 7 }));
    expect(wheel(grid(), -1000)).toBe(false);
    expect(wheel(grid(), -24)).toBe(true);
  });

  it('lets groups share, replace or explicitly disable limits without sharing a scroll position', () => {
    const first = vi.fn();
    const second = vi.fn();
    const tables: TaibleGroupItem[] = [
      { id: 'a', title: 'Alpha', controller: make(), height: 401, onScrollChange: first },
      { id: 'b', title: 'Beta', controller: make(), bodyScroll: { maxHeight: 75 }, onScrollChange: second,
        rowControls: { keys: Array.from({ length: 12 }, (_, i) => i) } },
      { id: 'c', title: 'Gamma', controller: make(), bodyScroll: false, height: 149 },
    ];
    render(<TaibleGroup title="Activity" tables={tables} bodyScroll={{ maxVisibleRows: 2 }} />);
    const a = screen.getByRole('grid', { name: 'Alpha' });
    const b = screen.getByRole('grid', { name: 'Beta' });
    const c = screen.getByRole('grid', { name: 'Gamma' });
    expect(a.style.height).toBe(tables[0]!.controller.getHeaderHeight() + 48 + 'px');
    expect(a.parentElement!.style.height).toBe('');
    expect(b.style.height).toBe(tables[1]!.controller.getHeaderHeight() + 75 + 'px');
    expect(c.parentElement!.style.height).toBe('149px');
    expect(wheel(a, 66)).toBe(false);
    expect(first).toHaveBeenLastCalledWith({ left: 0, top: 66 });
    expect(second).toHaveBeenLastCalledWith({ left: 0, top: 0 });
  });

  it('virtualizes a large dataset even when autoHeight would normally paint every row', () => {
    const c = make(100_000);
    const ref = createRef<TaibleGridHandle>();
    const display = vi.spyOn(c, 'getDisplay');
    render(<TaibleGrid controller={c} ref={ref} autoHeight bodyScroll={{ maxVisibleRows: 5 }} overscan={0} />);
    expect(wheel(grid(), 10_000_000)).toBe(false);
    expect(ref.current!.getRowClientRects().map(r => r.row)).toEqual([99995, 99996, 99997, 99998, 99999]);
    expect(display.mock.calls.length).toBeLessThan(300);
  });
});
