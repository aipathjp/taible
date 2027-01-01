import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GridController, TaibleGrid, buildTheme, computeColumnSizing, jaJP } from './index.js';

afterEach(cleanup);

const columns = [
  { headerName: 'ID', filterable: false, sortable: false },
  { headerName: 'Region', sortable: false },
  { headerName: 'Value', filterable: false },
  { headerName: 'Item' },
  { headerName: 'Archive' },
];
function sample() {
  const c = new GridController({ rowCount: 3, colCount: columns.length });
  c.setData([['K1', 'East', 1, 'B', 1], ['K2', 'West', 4, 'C', 2], ['K3', 'East', 2, 'D', 3]]);
  return c;
}
const grid = () => screen.getByTestId('lattica-grid');
const hdr = (index: number) => screen.getAllByRole('columnheader')[index]!;
const menu = (col: number) => screen.getByTestId('lattica-filter-' + col);
const sort = (col: number) => screen.getByTestId('lattica-sort-' + col);
const dialog = () => screen.getByRole('dialog');
const click = (name: string) => fireEvent.click(within(dialog()).getByRole('button', { name }));
const shortcut = { key: 'ArrowDown', altKey: true };

describe('column interaction scope', () => {
  it('omits disabled actions from measurements, header buttons, menus and keyboard shortcuts', () => {
    const c = sample();
    const { rerender } = render(<TaibleGrid controller={c} columns={columns} />);
    expect(hdr(0).querySelector('button,[role=button]')).toBeNull();
    expect(screen.queryByTestId('lattica-sort-1')).toBeNull();
    expect(screen.queryByTestId('lattica-filter-2')).toBeNull();
    expect(hdr(0).style.paddingRight).toBe('0px');
    expect(hdr(1).style.paddingRight).toBe('4px');
    fireEvent.keyDown(grid(), shortcut);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(menu(1));
    expect(within(dialog()).queryByText('Sort')).toBeNull();
    click('Cancel');
    fireEvent.keyDown(sort(2), shortcut);
    expect(dialog().getAttribute('aria-label')).toBe('Sort');
    expect(screen.queryByRole('searchbox')).toBeNull();
    click('Ascending');
    const options = within(screen.getByLabelText('Column')).getAllByRole('option');
    expect(options.map(o => o.textContent)).toEqual(['3 · Value', '4 · Item', '5 · Archive']);
    click('Apply');
    expect(sort(2).textContent).toBe('▲');
    fireEvent.click(sort(3), { shiftKey: true });
    expect(sort(2).textContent).toBe('▲1');
    expect(sort(3).textContent).toBe('▲2');
    rerender(<TaibleGrid controller={c} columns={columns} showFilterIcons={false} showSortIcons={false} />);
    fireEvent.click(hdr(0));
    fireEvent.click(hdr(1));
    expect(c.getSortConfigs()).toHaveLength(2);
    fireEvent.click(hdr(2));
    expect(c.getSortConfigs()).toEqual([{ col: 2, direction: 'desc' }]);
    fireEvent.contextMenu(grid(), { clientX: 70, clientY: 8 });
    expect(screen.queryByText('Filter…')).toBeNull();
    expect(screen.queryByText('Custom sort…')).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.contextMenu(grid(), { clientX: 165, clientY: 8 });
    fireEvent.mouseDown(screen.getByText('Filter…'));
    expect(screen.queryByText('Sort')).toBeNull();
    click('Cancel');
    fireEvent.contextMenu(grid(), { clientX: 260, clientY: 8 });
    fireEvent.mouseDown(screen.getByText('Custom sort…'));
    expect(screen.queryByRole('searchbox')).toBeNull();
    click('Cancel');
    const measured = computeColumnSizing(columns.map(c => ({ ...c, headerName: 'A' })), {
      viewportWidth: 0, measure: () => 10, filterIcon: true, sortIcon: true,
    });
    expect(measured.widths).toEqual([23, 51, 51, 75, 75]);
    rerender(<TaibleGrid controller={c} columns={columns} filterable={false} sortable={false} />);
    expect(screen.queryByTestId('lattica-filter-3')).toBeNull();
    expect(screen.queryByTestId('lattica-sort-3')).toBeNull();
  });

  it('keeps locked keys and hidden conditions when reordering, toggling, or clearing editable columns', () => {
    const c = sample();
    c.applyViewQuery({
      filters: columns.map((_, col) => ({ col, filter: { conditions: [{ kind: 'notEmpty' }] } })),
      sort: [0, 2, 4, 3].map(col => ({ col, direction: 'asc' })),
    });
    c.hideColumn(4);
    const tree = [{ headerName: 'Data', children: columns }];
    render(<TaibleGrid controller={c} columns={tree} />);
    fireEvent.click(menu(3));
    click('Conditions');
    click('Clear all filters');
    expect([0, 1, 2, 3].map(col => c.hasColumnFilter(col))).toEqual([true, false, true, false]);
    fireEvent.click(menu(3));
    click('Sort');
    expect(screen.queryByText(/Data \/ ID/)).toBeNull();
    expect(screen.queryByText(/Data \/ Archive/)).toBeNull();
    click('Move up');
    click('Apply');
    expect(c.getSortConfigs().map(k => k.col)).toEqual([0, 3, 2]);
    expect(c.sortLevelCount).toBe(4);
    act(() => c.showColumn(4));
    expect(c.getSortConfigs().map(k => k.col)).toEqual([0, 3, 4, 2]);
    expect(c.hasColumnFilter(4)).toBe(true);
    act(() => c.hideColumn(4));
    fireEvent.click(sort(2));
    expect(c.getSortConfigs().map(k => k.col)).toEqual([0, 2]);
    fireEvent.click(menu(3));
    click('Sort');
    click('Clear sorting');
    act(() => c.showColumn(4));
    expect(c.getSortConfigs().map(k => k.col)).toEqual([0, 4]);
    expect(() => c.applyViewQuery({ sort: [{ col: 2, direction: 'asc' }] }, { sortColumns: [1] })).toThrow(RangeError);
    expect(c.getSortConfigs().map(k => k.col)).toEqual([0, 4]);
    act(() => c.applyViewQuery({ sort: [], replaceFilters: true }));
    expect(c.getSortConfigs()).toEqual([]);
    expect(c.hasColumnFilter(4)).toBe(false);
  });

  it('does not add a 65th key when hidden or disabled priorities reserve every slot', () => {
    const c = new GridController({ rowCount: 1, colCount: 65 });
    const columns = Array.from({ length: 65 }, (_, i) => ({ headerName: 'Col' + i, sortable: !i }));
    const keys = columns.slice(1).map((_, i) => ({ col: i + 1, direction: 'asc' as const }));
    c.setSortConfigs(keys);
    render(<TaibleGrid controller={c} columns={columns} />);
    fireEvent.click(sort(0));
    fireEvent.click(sort(0), { shiftKey: true });
    fireEvent.click(menu(0));
    click('Sort');
    expect(screen.getByText('All sorting levels are reserved.')).toBeTruthy();
    click('Clear sorting');
    expect(c.getSortConfigs()).toEqual(keys);
    act(() => c.setSortConfigs([{ col: 0, direction: 'asc' }, ...keys.slice(1)]));
    fireEvent.click(sort(0), { shiftKey: true });
    expect(c.getSortDirection(0)).toBe('desc');
    expect(c.sortLevelCount).toBe(64);
  });

  it('binds collapsed and moved labels to physical definitions, even with an omitted middle leaf', () => {
    const c = sample();
    const tree = [{ id: 'group', headerName: 'Report', collapsible: true, children: [
      columns[0]!, { ...columns[1]!, showWhen: 'open' as const },
      { ...columns[2]!, showWhen: 'closed' as const }, columns[3]!,
    ] }, columns[4]!];
    render(<TaibleGrid controller={c} columns={tree} width={750} />);
    expect(menu(1).closest('[role=columnheader]')?.textContent).toContain('Region');
    expect(menu(3).closest('[role=columnheader]')?.textContent).toContain('Item');
    expect(screen.queryByTestId('lattica-sort-2')).toBeNull();
    fireEvent.click(screen.getByText(/Report/));
    expect(screen.queryByTestId('lattica-filter-1')).toBeNull();
    expect(sort(2).closest('[role=columnheader]')?.textContent).toContain('Value');
    fireEvent.click(menu(3));
    click('Sort');
    click('Ascending');
    expect(within(screen.getByLabelText('Column')).getAllByRole('option').map(o => o.textContent)).toEqual([
      '3 · Report / Value', '4 · Report / Item', '5 · Archive',
    ]);
    click('Cancel');
    act(() => { c.moveColumn(3, 0); c.hideColumn(1); });
    expect(menu(0).closest('[role=columnheader]')?.textContent).toContain('Item');
    fireEvent.click(sort(2));
    expect(c.getPhysicalCol(2)).toBe(2);
    expect(c.getSortDirection(2)).toBe('asc');
    fireEvent.click(screen.getByText(/Report/));
    expect(menu(1).closest('[role=columnheader]')?.textContent).toContain('Region');
    fireEvent.click(menu(1));
    click('Conditions');
    expect(within(dialog()).getByText('Report / Region')).toBeTruthy();
  });

  it('keeps stored text out of the conditions UI unless the application enables it', () => {
    const c = new GridController({ rowCount: 2, colCount: 1 });
    c.setData([['2024-01-01'], ['2024-01-02']]);
    const display = (r: number) => r === 0 ? 'First' : 'Second';
    const { rerender } = render(<TaibleGrid controller={c} displayValue={display} />);
    fireEvent.click(menu(0));
    expect(dialog().textContent).not.toContain('2024');
    expect(within(dialog()).queryByText('Year / month / day')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '2024' } });
    expect(screen.getByText('No matching values')).toBeTruthy();
    click('Conditions');
    click('Add condition');
    expect(screen.queryByLabelText('Compare')).toBeNull();
    expect(screen.queryByText('Underlying value')).toBeNull();
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'First' } });
    click('Apply');
    expect(c.getRowCount()).toBe(1);
    expect(c.getValue(0, 0)).toBe('2024-01-01');
    act(() => c.setColumnAutoFilter(0, { conditions: [{ kind: 'text', op: 'equals', text: '2024-01-02', source: 'raw' }] }));
    fireEvent.click(menu(0));
    click('Conditions');
    expect(screen.getByText('This condition is set by the application.')).toBeTruthy();
    expect(dialog().textContent).not.toContain('2024');
    rerender(<TaibleGrid controller={c} displayValue={display} allowRawTextFilter />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(menu(0));
    click('Conditions');
    expect(screen.getByLabelText<HTMLSelectElement>('Compare').value).toBe('raw');
    expect(screen.getByLabelText<HTMLInputElement>('Value').value).toBe('2024-01-02');
    click('Apply');
    expect(c.getValue(0, 0)).toBe('2024-01-02');
  });

  it('uses an opaque dialog and visible controls above transparent grid themes', () => {
    const c = sample();
    const theme = buildTheme({ overrides: { background: 'rgba(0,0,0,0)', activeBorder: 'transparent', headerBackground: '#ffff0000' } });
    render(<TaibleGrid controller={c} theme={theme} locale={jaJP} />);
    fireEvent.click(menu(0));
    expect(dialog().style.getPropertyValue('--tb-f-field')).toBe('Canvas');
    expect(dialog().style.getPropertyValue('--tb-f-active')).toBe('CanvasText');
    expect(dialog().style.getPropertyValue('--tb-f-header')).toBe('Canvas');
    expect(dialog().style.getPropertyValue('--tb-f-label')).toBe('CanvasText');
  });
});
