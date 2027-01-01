import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { TaibleTable, GridController, buildTheme, jaJP, type LatticaGridHandle, type RowKey, type RowControls } from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const header = () => screen.getByLabelText<HTMLInputElement>('Select all matching rows');
const check = (n: number) => screen.getByLabelText<HTMLInputElement>(`Select row ${n}`);
const grid = () => screen.getByTestId('lattica-grid');
const outer = () => screen.getByTestId('taible-table');
const left = () => screen.getByTestId('taible-row-selection');
const right = () => screen.getByTestId('taible-row-actions');
const summary = () => screen.getByRole('status').textContent;
const keys = ['a', 'b', 'c'];
const show = { id: 'show', label: 'Open', onRequest: vi.fn() };
const selection = () => ({ selectedKeys: new Set<RowKey>(), onChange: vi.fn() });

function basic() {
  const c = new GridController({ rowCount: 3, colCount: 1 });
  c.setData([[30], [10], [20]]);
  return c;
}

describe('TaibleTable controlled selection', () => {
  it('selects all matching unlocked keys, preserves outside keys and updates mixed state', () => {
    const c = basic();
    function Example() {
      const [selectedKeys, onChange] = useState<Set<RowKey>>(new Set(['a', 'page-2']));
      return <TaibleTable controller={c} rowControls={{
        keys, selection: { selectedKeys, onChange, isSelectable: t => t.key !== 'b' },
      }} />;
    }
    render(<Example />);
    expect(header().indeterminate).toBe(true);
    expect(check(1).checked).toBe(true);
    expect(check(2).disabled).toBe(true);
    expect(summary()).toBe('3 visible · 1 of 2 eligible rows selected · 1 unavailable · 1 selected outside view');
    fireEvent.click(header());
    expect(header().indeterminate).toBe(false);
    expect(header().checked).toBe(true);
    expect(check(2).checked).toBe(false);
    act(() => c.toggleSort(0));
    expect(check(1).disabled).toBe(true);
    fireEvent.click(check(2));
    expect(summary()).toBe('3 visible · 1 of 2 eligible rows selected · 1 unavailable · 1 selected outside view');
    act(() => c.setColumnFilter(0, [{ kind: 'equals', value: 20 }]));
    expect(summary()).toBe('0 of 1 selected · 2 outside view');
    fireEvent.click(header());
    fireEvent.click(header());
    act(() => c.clearView());
    expect(check(1).checked).toBe(true);
    expect(check(3).checked).toBe(false);
    expect(summary()).toBe('3 visible · 1 of 2 eligible rows selected · 1 unavailable · 1 selected outside view');
    act(() => c.setColumnFilter(0, [{ kind: 'equals', value: 10 }]));
    expect(header().disabled).toBe(true);
    expect(header().checked).toBe(false);
    expect(summary()).toBe('1 visible · 0 of 0 eligible rows selected · 1 unavailable · 2 selected outside view');
  });

  it('refreshes availability after an in-place edit without a new key list', () => {
    const c = basic();
    const controls: RowControls = {
      keys, selection: { ...selection(), isSelectable: t => c.getValue(t.row, 0) === 30 },
    };
    render(<TaibleTable controller={c} rowControls={controls} />);
    expect(header().disabled).toBe(false);
    act(() => c.setCellText(0, 0, '10'));
    expect(check(1).disabled).toBe(true);
    expect(header().disabled).toBe(true);
    expect(summary()).toBe('3 visible · 0 of 0 eligible rows selected · 3 unavailable · 0 selected outside view');
  });

  it('distinguishes unavailable and hidden selections after permissions change, including localized summaries', () => {
    const c = basic();
    const selectedKeys = new Set(['a', 'b', 'other-page']);
    const onChange = vi.fn();
    const props = { width: 180, controller: c, theme: buildTheme({ density: 'spacious' }) };
    const controls: RowControls = { keys, selection: { selectedKeys, onChange } };
    const { rerender } = render(<TaibleTable {...props} rowControls={controls} />);
    expect(summary()).toBe('2 of 3 selected · 1 outside view');
    const restricted: RowControls = { keys, selection: { selectedKeys, onChange, isSelectable: t => t.key !== 'a' } };
    rerender(<TaibleTable {...props} rowControls={restricted} />);
    expect(summary()).toBe('3 visible · 1 of 2 eligible rows selected · 1 unavailable (1 selected) · 1 selected outside view');
    expect(check(1).checked).toBe(true);
    expect(check(1).disabled).toBe(true);
    expect(header().indeterminate).toBe(true);
    rerender(<TaibleTable {...props} rowControls={restricted} locale={jaJP} />);
    const status = screen.getByRole('status');
    expect(summary()).toBe('表示中 3 件・選択可能 2 件中 1 件を選択・対象外 1 件（うち選択済み 1 件）・表示外の選択 1 件');
    expect(status.title).toBe(summary());
    expect(status.style.overflowWrap).toBe('anywhere');
    expect(left().style.width).toBe('40px');
    act(() => c.setColumnFilter(0, [{ kind: 'lt', value: 30 }]));
    expect(summary()).toBe('2 件中 1 件を選択・表示外 2 件');
    act(() => c.clearView());
    rerender(<TaibleTable {...props} rowControls={controls} locale={jaJP} />);
    expect(summary()).toBe('3 件中 2 件を選択・表示外 1 件');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not retarget pending requests, or allow controls to alter the underlying records', () => {
    const c = basic();
    const select = selection();
    let allowed = true;
    const controls: RowControls = { keys, selection: { ...select, isSelectable: () => allowed } };
    const { rerender } = render(<TaibleTable controller={c} rowControls={controls} />);
    allowed = false;
    fireEvent.click(check(1));
    expect(select.onChange).not.toHaveBeenCalled();
    rerender(<TaibleTable controller={c} rowControls={{ ...controls, keys: [] }} />);
    expect(header().disabled).toBe(true);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(c.getRowCount()).toBe(3);
  });

  it('uses physical keys after sorting and still supports localized labels and table-specific controls', () => {
    const c = basic();
    const select = selection();
    const onRequestAdd = vi.fn();
    const open = { ...show, onRequest: vi.fn() };
    const labels: RowControls['labels'] = {
      selectAll: '全選択', selectRow: t => `選択 ${t.key}`, add: '追加',
      actions: t => `操作 ${t.key}`, summary: s => `${s.selectedCount}件`,
    };
    render(<TaibleTable controller={c} rowControls={{ keys, selection: { ...select, width: 52 },
      labels, actions: [open], onRequestAdd, actionWidth: 128 }} width={740} height={260} />);
    expect(grid().style.width).toBe('560px');
    expect(grid().style.height).toBe('235px');
    expect(left().style.width).toBe('52px');
    expect(right().style.width).toBe('128px');
    expect(screen.getByLabelText('全選択')).toBeTruthy();
    expect(summary()).toBe('0件');
    fireEvent.click(screen.getByLabelText('追加'));
    expect(onRequestAdd).toHaveBeenCalledWith();
    act(() => c.toggleSort(0));
    fireEvent.click(screen.getByLabelText('選択 b'));
    expect(select.onChange).toHaveBeenCalledWith(new Set(['b']));
    fireEvent.click(within(screen.getByLabelText('操作 b')).getByText('Open'));
    expect(open.onRequest).toHaveBeenCalledWith({ row: 0, physicalRow: 1, key: 'b' });
  });
});

describe('TaibleTable actions', () => {
  it('requests operations on primary activation, rechecking disabled reasons and visibility', () => {
    const c = basic();
    const onRequest = vi.fn();
    const add = vi.fn();
    let locked = false;
    const remove = {
      id: 'delete', label: 'Delete', onRequest,
      visible: (t: { key: RowKey }) => t.key !== 'b',
      disabledReason: (t: { key: RowKey }) => locked || t.key === 'c' ? 'Locked' : null,
    };
    render(<TaibleTable controller={c} rowControls={{ keys, actions: [remove], onRequestAdd: add }} />);
    const buttons = screen.getAllByText<HTMLButtonElement>('Delete');
    expect(buttons).toHaveLength(2);
    expect(buttons[1]!.disabled).toBe(true);
    expect(buttons[1]!.title).toBe('Locked');
    fireEvent.mouseDown(buttons[0]!);
    fireEvent.click(buttons[0]!, { ctrlKey: true });
    fireEvent.click(screen.getByText('Add row'), { button: 2 });
    expect(add).not.toHaveBeenCalled();
    expect(onRequest).not.toHaveBeenCalled();
    locked = true;
    fireEvent.click(buttons[0]!);
    expect(onRequest).not.toHaveBeenCalled();
    locked = false;
    fireEvent.click(buttons[0]!);
    expect(onRequest).toHaveBeenCalledWith({ key: 'a', row: 0, physicalRow: 0 });
    expect(c.getRowCount()).toBe(3);
    act(() => c.toggleSort(0));
    expect(buttons[0]!.isConnected).toBe(false);
  });

  it('uses a native chooser in narrow layouts, retaining it through ordinary rerenders', () => {
    const c = basic();
    const onRequest = vi.fn();
    const controls: RowControls = {
      keys, actions: [{ ...show, onRequest },
        { id: 'archive', label: 'Archive', disabledReason: () => 'Pending', onRequest }], onRequestAdd: vi.fn(),
    };
    const { rerender } = render(<TaibleTable controller={c} width={260} rowControls={controls} />);
    const chooser = screen.getByLabelText('Actions for row 2');
    expect(right().style.width).toBe('44px');
    expect(screen.getByLabelText('Add row').textContent).toBe('+');
    expect(within(chooser).getByText<HTMLOptionElement>('Archive — Pending').disabled).toBe(true);
    expect(within(chooser).getByText<HTMLOptionElement>('Open').disabled).toBe(false);
    rerender(<TaibleTable controller={c} width={260} rowControls={{ ...controls }} />);
    expect(screen.getByLabelText('Actions for row 2')).toBe(chooser);
    fireEvent.change(chooser, { target: { value: 'show' } });
    expect(onRequest).toHaveBeenCalledWith({ key: 'b', physicalRow: 1, row: 1 });
    fireEvent.change(chooser, { target: { value: 'archive' } });
    expect(onRequest).toHaveBeenCalledTimes(1);
    rerender(<TaibleTable controller={c} width={780} rowControls={{ ...controls, actionWidth: 40 }} />);
    expect(right().style.width).toBe('40px');
    expect(screen.getAllByRole('combobox')).toHaveLength(3);
  });

  it('supports adding to an empty grid and rejects invalid action widths', () => {
    const c = basic();
    c.setData([]);
    const onRequestAdd = vi.fn();
    const props = { controller: c, rowControls: { keys: [], selection: selection(), onRequestAdd } };
    const { rerender } = render(<TaibleTable {...props} autoHeight />);
    expect(header().disabled).toBe(true);
    expect(grid().style.height).toBe('24px');
    fireEvent.click(screen.getByText('Add row'));
    expect(onRequestAdd).toHaveBeenCalledOnce();
    expect(c.getRowCount()).toBe(0);
    for (const actionWidth of [0, Infinity]) {
      expect(() => rerender(<TaibleTable {...props} rowControls={{ keys: [], actionWidth }} />)).toThrow(RangeError);
    }
  });
});

describe('TaibleTable layout and interaction', () => {
  it('paints only visible rows, keeping both rails clear of frozen, detail and summary regions', () => {
    const c = new GridController({ rowCount: 20, colCount: 10, frozenRows: 1 });
    c.resizeRow(0, 30);
    c.resizeRow(1, 40);
    c.setDetailHeight(60);
    const onScrollChange = vi.fn();
    const ref = createRef<LatticaGridHandle>();
    const controls = { keys: Array.from({ length: 20 }, (_, i) => i), selection: selection(), actions: [show] };
    render(<TaibleTable ref={ref} controller={c} width={420} height={169} rowControls={controls}
      summaryRows={[{ cells: { 1: 'sum' } }]} onScrollChange={onScrollChange} />);
    expect(grid().style.height).toBe('144px');
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
    expect(check(1).parentElement!.style.top).toBe('24px');
    expect(check(2).parentElement!.style.height).toBe('40px');
    expect(screen.queryByLabelText('Select row 4')).toBeNull(); // 2px above the summary band
    fireEvent.wheel(left(), { deltaY: 20 });
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 20 });
    expect(check(2).parentElement!.style.top).toBe('54px');
    expect(check(2).parentElement!.style.height).toBe('20px');
    expect(screen.getByLabelText('Actions for row 2').parentElement!.style.top).toBe('54px');
    const pinch = new WheelEvent('wheel', { bubbles: true, deltaY: 12 });
    Object.defineProperty(pinch, 'ctrlKey', { value: true }); // happy-dom does not copy this modifier
    fireEvent(right(), pinch);
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 20 });
    fireEvent.wheel(grid(), { deltaX: 50 });
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 50, top: 20 });
    expect(check(1).parentElement!.style.top).toBe('24px');
    act(() => c.toggleDetail(1));
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.wheel(right(), { deltaY: 30 });
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.queryByLabelText('Select row 2')).toBeNull();
    act(() => ref.current!.scrollCellIntoView(19, 0));
    expect(check(20)).toBeTruthy();
    act(() => c.setColumnFilter(0, [{ kind: 'equals', value: 99 }]));
    expect(header().disabled).toBe(true);
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 0, top: 0 });
  });

  it('does not scan all rows for a wheel-only update and can select off-screen rows', () => {
    const c = new GridController({ rowCount: 1000, colCount: 2 });
    const keys = Array.from({ length: 1000 }, (_, i) => i);
    const isSelectable = vi.fn(() => true);
    const select = { ...selection(), isSelectable };
    const { rerender } = render(<TaibleTable controller={c} height={125} rowControls={{ keys, selection: select }} />);
    isSelectable.mockClear();
    fireEvent.wheel(grid(), { deltaY: 256 });
    expect(isSelectable.mock.calls.length).toBeLessThan(10);
    isSelectable.mockClear();
    act(() => c.selection.setActive({ row: 15, col: 0 }));
    expect(isSelectable.mock.calls.length).toBeLessThan(10);
    isSelectable.mockClear();
    rerender(<TaibleTable controller={c} height={125} rowControls={{ keys, selection: { ...select } }} />);
    expect(isSelectable.mock.calls.length).toBeLessThan(10);
    fireEvent.click(header());
    expect(select.onChange).toHaveBeenCalledWith(new Set(keys));
  });

  it('tracks the content size of controlled records across column and font changes', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    const columns = [{ headerName: 'A\nB', field: 'n', width: 150 }];
    const rows = keys.map(n => ({ n }));
    const controls = { keys, selection: selection() };
    const props = { controller: c, columns, rows, rowControls: controls, autoSize: 'content' as const };
    const { rerender } = render(<TaibleTable {...props} />);
    expect(grid().style.width).toBe('198px');
    expect(grid().style.height).toBe('110px');
    expect(outer().style.height).toBe('135px');
    expect(check(1).parentElement!.style.top).toBe('38px');
    const theme = buildTheme({ palette: 'dark', density: 'spacious', overrides: {
      headerLineHeight: 20, summaryRowBackground: '#f0f0f0', summaryRowTextColor: '#111111',
    } });
    rerender(<TaibleTable {...props} showRowNumbers={false} theme={theme} />);
    expect(grid().style.width).toBe('150px');
    expect(left().style.background).toBe(theme.background);
    expect(check(1).parentElement!.style.top).toBe('46px');
    expect(outer().style.fontSize).toBe('14px');
    rerender(<TaibleTable {...props} maxWidth={130} maxHeight={100} />);
    expect(grid().style.width).toBe('90px');
    expect(grid().style.height).toBe('75px');
  });

  it('uses a positive fallback in hidden containers and recomputes the central grid on resize', () => {
    let resize: ResizeObserverCallback;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) { resize = cb; }
      observe() {}
      disconnect = disconnect;
    });
    const measure = (width: number, height: number) =>
      act(() => resize([{ contentRect: { width, height } }] as ResizeObserverEntry[], {} as ResizeObserver));
    const c = basic();
    const controls = { keys, selection: selection() };
    const { rerender, unmount } = render(<TaibleTable controller={c} fill rowControls={controls} />);
    expect(outer().style.width).toBe('100%');
    expect(outer().style.height).toBe('100%');
    measure(0, 0);
    expect(grid().style.height).toBe('375px');
    measure(720, 0);
    expect(grid().style.width).toBe('680px');
    expect(grid().style.height).toBe('375px');
    measure(600, 190);
    expect(grid().style.height).toBe('165px');
    rerender(<TaibleTable controller={c} fill autoHeight rowControls={controls} />);
    expect(grid().style.height).toBe('96px');
    expect(outer().style.height).toBe('121px');
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    vi.stubGlobal('ResizeObserver', undefined);
    render(<TaibleTable controller={c} fill width={500} height={300} rowControls={{ keys }} />);
    expect(grid().style.width).toBe('500px');
    expect(grid().style.height).toBe('300px');
  });
});
