import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  GridController, LatticaGrid, TaibleGroup, buildDesignTheme, buildTheme, type GridDesign,
  type TaibleGridHandle, type TaibleGroupItem, type TaibleGroupLayout,
} from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const controller = (rows = 3, cols = 2) => new GridController({ rowCount: rows, colCount: cols });
const makeTables = (): TaibleGroupItem[] => [
  { id: 'a', title: 'Alpha', controller: controller(), width: 420, height: 175 },
  { id: 'b', title: 'Beta', controller: controller(5), autoHeight: true },
  { id: 'c', title: 'Gamma', controller: controller(2), autoSize: 'content', showRowNumbers: false },
];

describe('TaibleGroup', () => {
  it('forwards independent handles for bounded tables with and without row controls', () => {
    const primary = createRef<TaibleGridHandle>();
    const secondary = createRef<TaibleGridHandle>();
    const a = controller(10);
    const b = controller(6);
    const tables: TaibleGroupItem[] = [
      { id: 'a', title: 'A', controller: a, gridRef: primary, rowControls: { keys: Array.from({ length: 10 }, (_, i) => i) } },
      { id: 'b', title: 'B', controller: b, gridRef: secondary },
    ];
    const { unmount } = render(<TaibleGroup title="Review" tables={tables} bodyScroll={{ maxVisibleRows: 3 }} />);
    const rows = (ref: typeof primary) => ref.current!.getRowClientRects().map(r => r.row);
    expect(rows(primary)).toEqual([0, 1, 2]);
    act(() => primary.current!.scrollCellIntoView(9, 0));
    expect(rows(primary)).toEqual([7, 8, 9]);
    expect(rows(secondary)).toEqual([0, 1, 2]);
    act(() => a.beginEdit(9, 0, 'submitted'));
    act(() => { expect(primary.current!.commitEditing()).toBe(true); });
    act(() => b.beginEdit(1, 0, 'discarded'));
    act(() => { expect(secondary.current!.cancelEditing()).toBe(true); });
    expect(a.getDisplay(9, 0)).toBe('submitted');
    expect(b.getDisplay(1, 0)).toBe('');
    unmount();
    expect(primary.current).toBeNull();
    expect(secondary.current).toBeNull();
  });

  it('keeps grids and their user state mounted across tab, layout and order changes', () => {
    const tables = makeTables();
    const a = tables[0]!.controller;
    const b = tables[1]!.controller;
    const view = (layout: TaibleGroupLayout, items = tables) =>
      <TaibleGroup title="Measurements" layout={layout} tables={items} />;
    const { rerender } = render(view('tabs'));
    const first = screen.getByRole('grid', { name: 'Alpha' });
    const tabs = screen.getAllByRole('tab');
    const selected = (name: string) => screen.getByRole('tab', { selected: true, name });
    expect(selected('Alpha').tabIndex).toBe(0);
    expect(first.parentElement!.style.height).toBe('175px');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tabs[0]!.id);
    expect(tabs[0]!.getAttribute('aria-controls')).toBe(screen.getByRole('tabpanel').id);
    act(() => {
      a.selection.setActive({ row: 2, col: 1 });
      a.setCellText(2, 1, 'value');
      a.setColumnWidth(1, 156);
    });
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowLeft' });
    expect(selected('Gamma')).toBe(document.activeElement);
    fireEvent.keyDown(tabs[2]!, { key: 'ArrowRight' });
    expect(selected('Alpha')).toBe(document.activeElement);
    fireEvent.keyDown(tabs[0]!, { key: 'End' });
    expect(selected('Gamma')).toBe(document.activeElement);
    fireEvent.keyDown(tabs[2]!, { key: 'Home' });
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowDown' });
    expect(selected('Alpha')).toBe(document.activeElement);
    fireEvent.click(tabs[1]!);
    expect(selected('Beta')).toBe(tabs[1]);
    expect(screen.getAllByTestId('lattica-grid')).toHaveLength(3);
    act(() => b.hideColumn(1));
    rerender(view('joined', [tables[1]!, tables[0]!, tables[2]!]));
    expect(screen.getByRole('grid', { name: 'Alpha' })).toBe(first);
    expect(first.closest<HTMLElement>('.tb-group-panel')!.style.flex).toContain('420px');
    expect(a.getActiveCell()).toEqual({ row: 2, col: 1 });
    expect(a.getColumnWidths()).toEqual([100, 156]);
    expect(a.getDisplay(2, 1)).toBe('value');
    expect(a.undo.canUndo()).toBe(true);
    expect(b.getColCount()).toBe(1);
    expect(b.getDisplay(0, 0)).toBe('');
    rerender(view('stack'));
    expect(screen.getAllByRole('grid')).toHaveLength(3);
    rerender(view('tabs'));
    expect(selected('Beta')).toBeTruthy();
    rerender(view('tabs', [tables[0]!]));
    expect(selected('Alpha')).toBeTruthy();
  });

  it('links titles to their own grids even with repeated table IDs across groups', () => {
    const { container } = render(<>
      <TaibleGroup title="North" tables={makeTables()} />
      <TaibleGroup title="South" tables={makeTables()} />
      <TaibleGroup title="Empty" layout="tabs" tables={[]} />
    </>);
    const ids = [...container.querySelectorAll('[id]')].map(el => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(screen.queryByRole('tablist')).toBeNull();
    for (const name of ['North', 'South']) {
      const group = screen.getByRole('region', { name });
      expect(within(group).getAllByRole('grid')).toHaveLength(3);
      expect(within(group).getByRole('grid', { name: 'Beta' })).toBeTruthy();
      expect(group.querySelector('.tb-group-track')?.getAttribute('data-layout')).toBe('wrap');
    }
  });

  it('rejects missing titles, repeated keys or controllers and invalid print limits', () => {
    const [a, b] = makeTables() as [TaibleGroupItem, TaibleGroupItem];
    const mount = (tables: TaibleGroupItem[], title = 'Group', max = 25) =>
      render(<TaibleGroup title={title} tables={tables} printMaxRows={max} />);
    expect(() => mount([a], ' ')).toThrow(/title/);
    expect(() => mount([a], 'Group', -1)).toThrow(/limit/);
    expect(() => mount([a], 'Group', Infinity)).toThrow(/limit/);
    expect(() => mount([{ ...a, id: '' }])).toThrow(/ID/);
    expect(() => mount([{ ...a, title: '  ' }])).toThrow(/title/);
    expect(() => mount([a, { ...b, id: a.id }])).toThrow(/ID/);
    expect(() => mount([a, { ...b, controller: a.controller }])).toThrow(/controller/);
  });

  it('prints the current visible values from every tab only on demand and shows omissions', () => {
    const c = controller();
    const tables = makeTables();
    tables[0] = {
      ...tables[0]!, controller: c, columns: [
        { headerName: 'Group', children: [{ headerName: 'Name', field: 'name' }, { headerName: 'Code', field: 'code' }] },
      ], rows: [{ name: 'One', code: 'A' }, { name: 'Two', code: 'B' }, { name: 'Three', code: 'C' }],
      displayValue: (row, col) => row === 0 && col === 0 ? 'Formatted' : null,
    };
    const { unmount } = render(<TaibleGroup title="Results" layout="tabs" tables={tables} printMaxRows={2} />);
    act(() => {
      c.hideColumn(1);
      c.setCellText(1, 0, 'Updated');
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Gamma' }));
    expect(screen.queryByTestId('lattica-static-table')).toBeNull();
    fireEvent(window, new Event('beforeprint'));
    const printed = screen.getAllByTestId('lattica-static-table');
    expect(printed).toHaveLength(3);
    expect(printed[0]!.textContent).toContain('Formatted');
    expect(printed[0]!.textContent).toContain('Updated');
    expect(printed[0]!.textContent).not.toContain('One');
    expect(printed[0]!.textContent).not.toContain('Code');
    expect(printed[0]!.textContent).toContain('+1 more rows');
    expect(printed[0]!.textContent).toContain('#');
    expect(printed[2]!.textContent).not.toContain('#');
    fireEvent(window, new Event('afterprint'));
    expect(screen.queryByTestId('lattica-static-table')).toBeNull();
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Gamma');
    unmount();
    fireEvent(window, new Event('beforeprint'));
    expect(screen.queryByTestId('lattica-static-table')).toBeNull();
  });

  it('also follows media changes and works when matchMedia is absent', () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('matchMedia', () => media);
    const item = { ...makeTables()[0]!, ariaLabelledBy: 'my-id' };
    const { unmount } = render(<TaibleGroup title="Group" tables={[item]} />);
    expect(screen.getByTestId('lattica-static-table')).toBeTruthy();
    expect(screen.getByRole('grid').getAttribute('aria-labelledby')).toBe('my-id');
    act(() => {
      media.matches = false;
      media.dispatchEvent(new Event('change'));
    });
    expect(screen.queryByTestId('lattica-static-table')).toBeNull();
    unmount();
    vi.stubGlobal('matchMedia', undefined);
    render(<TaibleGroup title="Group" tables={[item]} />);
    expect(screen.queryByTestId('lattica-static-table')).toBeNull();
  });
});

describe('design geometry', () => {
  it('measures styled headers, fits role presets and keeps manual widths and data separate', () => {
    const c = controller();
    const measure = vi.fn((text: string, _font: string) => text.length * 8);
    const tables: TaibleGroupItem[] = [{
      id: 'items', title: 'Items', controller: c, width: 680, showRowNumbers: false,
      columnSizing: { measure, rules: { code: 'code', name: 'name' } },
      columns: [{
        headerName: 'Items\nDetails', children: [
          { headerName: 'Code', field: 'code', editable: false },
          { headerName: 'Name', field: 'name' },
        ],
      }],
      rows: [{ code: 'A', name: 'Desk' }, { code: 'B', name: 'Chair' }],
    }];
    const show = (fontSize: number) => (
      <TaibleGroup title="Group" tables={tables} design={{
        template: 'factory', fontSize, headerLevels: [
          { background: '#246789', color: '#FFFFFF', fontWeight: 700, align: 'center' },
          { fontWeight: 500, align: 'right' },
        ],
      }} theme={{ fontFamily: 'Example' }} />
    );
    const { rerender } = render(show(15));
    const headers = screen.getAllByRole('columnheader');
    expect(headers[0]!.style.fontWeight).toBe('700');
    expect(headers[0]!.style.backgroundColor).toBe('#246789');
    expect(headers[0]!.querySelector('span')!.style.textAlign).toBe('center');
    expect(headers[1]!.querySelector('span')!.style.textAlign).toBe('right');
    expect(measure).toHaveBeenCalledWith('Details', '700 15px Example');
    expect(measure).toHaveBeenCalledWith('Code', '500 15px Example');
    expect(c.getColumnWidths()).toEqual([120, 560]);
    expect(c.getHeaderHeight()).toBe(2 * 21 + 4 + 21 + 4);
    expect(c.isCellEditable(0, 0)).toBe(false);
    expect(c.isCellEditable(0, 1)).toBe(true);
    act(() => {
      c.setColumnWidth(1, 330);
      c.selection.setActive({ row: 1, col: 1 });
    });
    rerender(show(25));
    expect(c.getColumnWidths()).toEqual([200, 330]);
    expect(c.captureViewState().columnWidths).toEqual({ 1: 330 });
    expect(c.getActiveCell()).toEqual({ row: 1, col: 1 });
    expect(c.getDisplay(1, 1)).toBe('Chair');
    expect(c.isCellEditable(0, 0)).toBe(false);
    expect(c.undo.canUndo()).toBe(false);
  });

  it('fits large editors without recording responsive heights, then restores the original geometry', () => {
    const c = controller();
    c.resizeRow(0, 10);
    c.resizeRow(1, 80);
    c.setDetailHeight(60);
    c.toggleDetail(2);
    const before = c.captureViewState();
    const view = (design: GridDesign) => <LatticaGrid controller={c} theme={buildDesignTheme(design)} autoHeight />;
    const { rerender, unmount } = render(view({ template: 'night', fontSize: 32, density: 'compact' }));
    expect(c.getRowHeight(0)).toBe(49);
    expect(c.getRowHeight(1)).toBe(80);
    expect(c.getRowHeight(2)).toBe(109);
    expect(c.getHeaderHeight()).toBe(49);
    expect(c.geometry().summaryRowHeight).toBe(49);
    expect(c.geometry().rowHeaderWidth).toBe(96);
    act(() => c.beginEdit(0, 0, 'Edit'));
    const editor = screen.getByTestId('lattica-editor');
    expect(editor.style.height).toBe('49px');
    expect(editor.style.lineHeight).toBe('45px');
    expect(editor.style.backgroundColor).toBe('#0b202d');
    expect(editor.style.color).toBe('#f4f7fc');
    act(() => c.cancelEdit());
    rerender(view({ template: 'factory' }));
    expect(c.getRowHeight(2)).toBe(81);
    expect(c.captureViewState()).toEqual(before);
    rerender(<LatticaGrid controller={c} theme={buildTheme({ palette: 'dark' })} />);
    expect(c.getHeaderHeight()).toBe(24);
    expect(c.getRowHeight(0)).toBe(10);
    expect(c.getRowHeight(2)).toBe(84);
    expect(c.geometry().rowHeaderWidth).toBe(48);
    unmount();
  });

  it('follows real row heights with both rails after horizontal and vertical scrolling', () => {
    const c = controller(25, 12);
    const keys = Array.from({ length: 25 }, (_, i) => 'key-' + i);
    const columns = Array.from({ length: 12 }, (_, i) => ({ headerName: 'Value ' + i, width: 180 }));
    const onChange = vi.fn();
    const onRequest = vi.fn();
    const onScrollChange = vi.fn();
    const tables: TaibleGroupItem[] = [{
      id: 'actions', title: 'Actions', controller: c, columns, onScrollChange, width: 620, height: 310,
      rowControls: { keys, selection: { selectedKeys: new Set(), onChange }, actions: [{ id: 'a', label: 'Go', onRequest }] },
    }];
    const { rerender } = render(<TaibleGroup title="Group" tables={tables} design={{ template: 'accessible' }} />);
    const height = c.getRowHeight(0);
    expect(height).toBeGreaterThan(24);
    fireEvent.wheel(screen.getByRole('grid'), { deltaX: 630, deltaY: height * 7 });
    expect(onScrollChange).toHaveBeenLastCalledWith({ left: 630, top: height * 7 });
    const left = screen.getByLabelText('Select row 8');
    const right = screen.getByRole('group', { name: 'Actions for row 8' });
    for (const node of [left, right]) {
      expect(node.parentElement!.style.top).toBe(c.getHeaderHeight() + 'px');
      expect(node.parentElement!.style.height).toBe(height + 'px');
    }
    fireEvent.click(left);
    fireEvent.click(within(right).getByRole('button'));
    expect(onChange).toHaveBeenCalledWith(new Set(['key-7']));
    expect(onRequest).toHaveBeenCalledWith({ row: 7, physicalRow: 7, key: 'key-7' });
    rerender(<TaibleGroup title="Group" tables={tables} design={{ template: 'factory' }} />);
    fireEvent.wheel(screen.getByTestId('taible-row-actions'), { deltaY: -1000 });
    const first = screen.getByLabelText('Select row 1').parentElement!;
    expect(first.style.height).toBe('21px');
    expect(first.style.top).toBe(c.getHeaderHeight() + 'px');
  });
});
