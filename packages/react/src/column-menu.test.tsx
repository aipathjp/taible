import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GridController, TaibleGrid, jaJP } from './index.js';

afterEach(cleanup);

function sample() {
  const controller = new GridController({ rowCount: 6, colCount: 3 });
  controller.setData([
    ['North', 20, '2024-02-29'], ['West', 40, '2024-02-28'], ['South', 10, '2024-03-15'],
    ['North', 50, '2025-02-17'], ['South', 0, '2025-02-17'], [null, null, null],
  ]);
  return controller;
}

const grid = () => screen.getByTestId('lattica-grid');
const dialog = () => screen.getByRole('dialog');
const menu = (col = 0) => screen.getByTestId('lattica-filter-' + col);
const sort = (col = 0) => screen.getByTestId('lattica-sort-' + col);
const open = (col = 0) => fireEvent.click(menu(col));
const button = (name: string) => within(dialog()).getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const set = (name: string, value: string, root = dialog()) =>
  fireEvent.change(within(root).getByLabelText(name), { target: { value } });
const item = (name: string) => screen.getByTestId<HTMLInputElement>('lattica-filter-opt-' + name);
const group = (date: string) => screen.getByTestId<HTMLInputElement>('lattica-filter-date-' + date);
const format = () => fireEvent.click(dialog().querySelector('button.tb-f-format')!);
const apply = () => fireEvent.click(screen.getByTestId('lattica-filter-apply'));

describe('column menus', () => {
  it('opens by keyboard on the active cell and individual header controls, protecting IME and edits', () => {
    const c = sample();
    c.selection.setActive({ row: 0, col: 1 });
    const { rerender } = render(<TaibleGrid controller={c} locale={jaJP} nonce="style-rule" />);
    const shortcut = { key: 'ArrowDown', altKey: true };
    fireEvent.keyDown(sort(), { ...shortcut, isComposing: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fireEvent.keyDown(grid(), shortcut)).toBe(false);
    expect(dialog().getAttribute('aria-label')).toBe('2 列目の絞り込み');
    expect(dialog().querySelector('style')!.getAttribute('nonce')).toBe('style-rule');
    expect(menu(1).getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(dialog(), { key: 'Escape', keyCode: 229 });
    expect(dialog()).toBeTruthy();
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(document.activeElement).toBe(grid());
    fireEvent.keyDown(menu(2), shortcut);
    expect(dialog().getAttribute('aria-label')).toBe('3 列目の絞り込み');
    click('キャンセル');
    fireEvent.keyDown(sort(), shortcut);
    set('値を検索', 'ＮＯＲ');
    click('検索結果のみ');
    set('値を検索', 'West');
    click('すべて選択');
    fireEvent.keyDown(dialog(), { key: 'Enter', metaKey: true });
    expect(c.getRowCount()).toBe(3);
    expect(menu().title).toContain('値 2 件');
    expect(menu().querySelector('svg')).toBeTruthy();
    expect(menu().closest('[role=columnheader]')!.getAttribute('title')).toContain('絞り込み中');
    expect(document.activeElement).toBe(grid());
    act(() => c.beginEdit(0, 0));
    fireEvent.keyDown(grid(), shortcut);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => c.cancelEdit());
    rerender(<TaibleGrid controller={c} sortable={false} filterable={false} />);
    fireEvent.keyDown(grid(), shortcut);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<TaibleGrid controller={c} showFilterIcons={false} sortable={false} />);
    fireEvent.keyDown(grid(), shortcut);
    expect(screen.queryByText('Sort')).toBeNull();
    click('Reapply');
    expect(c.getRowCount()).toBe(3);
    act(() => c.setColCount(0));
    fireEvent.keyDown(grid(), shortcut);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps keyboard focus inside a modal when the browser drops focus after a click', () => {
    const c = sample();
    render(<TaibleGrid controller={c} />);
    open();
    const search = screen.getByRole('searchbox');
    set('Search values', 'North');
    search.blur();
    const only = button('Only matches');
    fireEvent.click(only);
    expect(document.activeElement).toBe(only);
    only.blur();
    fireEvent.click(dialog().querySelector('strong')!);
    expect(document.activeElement).toBe(dialog());
    fireEvent.keyDown(dialog(), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(button('Apply'));
    fireEvent.keyDown(button('Apply'), { key: 'Tab' });
    expect(document.activeElement).toBe(search);
    click('Conditions');
    click('Add condition');
    const remove = button('Remove condition 1');
    remove.focus();
    fireEvent.click(remove);
    expect(dialog().contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(grid());
    expect(c.getRowCount()).toBe(6);
  });

  it('groups dates across years, drills into days and updates partial and blank selections', () => {
    const c = sample();
    render(<TaibleGrid controller={c} />);
    open(2);
    click('Year / month / day');
    expect(group('2024').checked).toBe(true);
    fireEvent.click(group('2025'));
    click('Open 2024');
    fireEvent.click(group('2024-03'));
    click('Open 2024-02');
    fireEvent.click(group('2024-02-28'));
    click('← 2024-02');
    expect(group('2024-02').indeterminate).toBe(true);
    click('← 2024');
    expect(group('2024').indeterminate).toBe(true);
    fireEvent.click(item('(blank)'));
    click('List');
    expect(item('2024-02-29').checked).toBe(true);
    expect(item('2024-02-28').checked).toBe(false);
    apply();
    expect(c.getRowCount()).toBe(1);
    expect(c.getValue(0, 2)).toBe('2024-02-29');
    open(2);
    click('Year / month / day');
    click('Select all');
    apply();
    expect(c.hasColumnFilter(2)).toBe(false);
  });

  it('keeps value choices independent from the two range conditions and preserves other columns', () => {
    const c = sample();
    c.setColumnAutoFilter(0, { values: ['North', 'West'] });
    render(<TaibleGrid controller={c} />);
    open(1);
    fireEvent.click(item('50'));
    click('Conditions');
    click('Add condition');
    set('Comparison', 'between');
    set('Value', '25');
    set('Through', '20');
    apply();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(c.hasColumnFilter(1)).toBe(false);
    set('Value', '10');
    set('Through', '');
    apply();
    expect(screen.getByRole('alert')).toBeTruthy();
    set('Through', '20');
    click('Add condition');
    set('Match', 'or');
    const second = screen.getAllByRole('group')[1]!;
    set('Comparison', 'gte', second);
    set('Value', '40', second);
    apply();
    expect(c.getRowCount()).toBe(2);
    expect(c.getValue(0, 1)).toBe(20);
    expect(c.getValue(1, 1)).toBe(40);
    expect(menu(1).title).toContain('OR');
    open(1);
    click('Conditions');
    click('Remove condition 2');
    apply();
    expect(c.getRowCount()).toBe(1);
    open(1);
    click('Clear filter');
    expect(c.getRowCount()).toBe(3);
    open();
    click('Conditions');
    click('Clear all filters');
    expect(c.getRowCount()).toBe(6);
  });

  it('uses text, negated wildcard and empty conditions with explicit raw or displayed text', () => {
    const c = sample();
    render(<TaibleGrid controller={c} allowRawTextFilter />);
    open();
    click('Conditions');
    click('Add condition');
    set('Comparison', 'notStartsWith');
    set('Value', 'No?');
    set('Compare', 'raw');
    fireEvent.click(screen.getByLabelText('Match case'));
    apply();
    expect(c.getRowCount()).toBe(3);
    open();
    click('Conditions');
    set('Type', 'empty');
    apply();
    expect(c.getRowCount()).toBe(1);
    expect(menu().title).toContain('Blank');
    open();
    click('Conditions');
    set('Type', 'notEmpty');
    apply();
    expect(c.getRowCount()).toBe(5);
    open();
    click('Conditions');
    click('Remove condition 1');
    apply();
    expect(c.hasColumnFilter(0)).toBe(false);
  });

  it('edits date ranges, relative periods, months and quarters without losing the filter on cancel', () => {
    const c = sample();
    c.setColumnType(2, 'date');
    render(<TaibleGrid controller={c} />);
    open(2);
    click('Conditions');
    click('Add condition');
    set('Comparison', 'between');
    set('Value', '2024-02-28');
    set('Through', '2024-02-29');
    apply();
    expect(c.getRowCount()).toBe(2);
    open(2);
    click('Conditions');
    set('Comparison', 'notBetween');
    set('Through', '2024-03-15');
    apply();
    expect(c.getRowCount()).toBe(2);
    open(2);
    click('Conditions');
    set('Type', 'period');
    set('Relative date', 'thisQuarter');
    apply();
    expect(menu(2).title).toContain('This quarter');
    open(2);
    click('Conditions');
    set('Type', 'month');
    set('Value', '2');
    apply();
    expect(c.getRowCount()).toBe(4);
    open(2);
    click('Conditions');
    set('Type', 'quarter');
    set('Value', '2');
    click('Cancel');
    expect(c.getRowCount()).toBe(4);
  });

  it('allows top/bottom numbers and percentages and above/below average', () => {
    const c = sample();
    c.setColumnType(1, 'number');
    render(<TaibleGrid controller={c} />);
    open(1);
    click('Conditions');
    click('Add condition');
    set('Type', 'rank');
    set('Comparison', 'bottom');
    set('Value', '');
    set('Unit', '%');
    set('Value', '20');
    apply();
    expect(c.getValue(0, 1)).toBe(0);
    expect(c.getRowCount()).toBe(1);
    expect(menu(1).title).toContain('Bottom');
    open(1);
    click('Conditions');
    set('Type', 'average');
    set('Comparison', 'below');
    apply();
    expect(c.getRowCount()).toBe(3);
  });

  it('filters explicit fills and icons and permits removing the format alone', () => {
    const c = sample();
    c.setIconSet(1, 'traffic');
    render(<TaibleGrid controller={c} cellMeta={(row, col) => col === 0 && row === 0 ? { background: '#bee', color: '#224' } : null} />);
    open();
    click('Conditions');
    format();
    expect(dialog().querySelector('.tb-f-swatch')).toBeTruthy();
    apply();
    expect(c.getRowCount()).toBe(1);
    expect(menu().title).toContain('Fill');
    open();
    click('Conditions');
    click('Any format');
    apply();
    expect(c.getRowCount()).toBe(6);
    open(1);
    click('Conditions');
    format();
    expect(dialog().querySelector('.tb-f-icon')!.textContent).toBe('●');
    apply();
    expect(c.getColumnAutoFilter(1)?.format?.kind).toBe('icon');
  });
});

describe('custom sorting', () => {
  it('validates every level before applying pending changes and supports custom orders and reordering', () => {
    const c = sample();
    const columns = [{ headerName: 'Projects', children: [
      { headerName: 'Region' }, { headerName: 'Units' }, { headerName: '' },
    ] }];
    render(<TaibleGrid controller={c} columns={columns} />);
    open();
    expect(screen.getByText('Projects / Region')).toBeTruthy();
    fireEvent.click(item('West'));
    click('Sort');
    click('Ascending');
    set('Sort by', 'natural');
    set('Language', 'ja');
    const list = 'Custom order, one item per line';
    let updates = 0;
    const off = c.on('change', () => { updates++; });
    set(list, 'South\nsouth');
    apply();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(c.getRowCount()).toBe(6);
    expect(c.getSortConfigs()).toEqual([]);
    expect(updates).toBe(0);
    fireEvent.click(screen.getByLabelText('Match case'));
    set(list, '');
    set(list, 'South\nNorth\n');
    click('Add level');
    expect(screen.getByLabelText<HTMLSelectElement>('Column').value).toBe('1');
    set('Order', 'desc');
    set('Sort by', 'number');
    set('Column', '0');
    apply();
    expect(screen.getByRole('alert')).toBeTruthy();
    set('Column', '1');
    click('Move up');
    click('Move down');
    fireEvent.click(within(screen.getByRole('group', { name: 'Sort priority' })).getAllByRole('button')[0]!);
    set('Language', '');
    apply();
    off();
    expect(updates).toBe(1);
    expect(c.getRowCount()).toBe(5);
    expect(c.getValue(0, 0)).toBe('South');
    expect(c.getValue(0, 1)).toBe(10);
    expect(c.getValue(2, 1)).toBe(50);
    expect(c.getSortConfigs()).toEqual([
      { col: 0, direction: 'asc', mode: 'natural', caseSensitive: true, customOrder: ['South', 'North'] },
      { col: 1, direction: 'desc', mode: 'number' },
    ]);
    expect(sort().title).toContain('Sort level 1');
    expect(sort(1).textContent).toContain('2');
    expect(sort().closest('[role=columnheader]')?.getAttribute('aria-sort')).toBe('ascending');
    open(1);
    click('Sort');
    click('Delete');
    apply();
    expect(c.getSortConfigs()).toHaveLength(1);
    open();
    click('Sort');
    click('Clear sorting');
    expect(c.hasColumnFilter(0)).toBe(true);
    expect(c.getSortConfigs()).toEqual([]);
  });

  it('orders colors from the same column without serializing disabled custom lists', () => {
    const c = sample();
    render(<TaibleGrid controller={c} cellMeta={(row, col) =>
      col === 0 && row === 1 ? { background: '#fed' } : null} />);
    open();
    click('Sort');
    click('Descending');
    set('Custom order, one item per line', 'North');
    format();
    expect(screen.getByText('Matching last')).toBeTruthy();
    click('Add level');
    set('Column', '0');
    apply();
    expect(c.getSortConfigs()[0]).toEqual({
      col: 0, direction: 'desc', format: { kind: 'background', value: '#fed' },
    });
    expect(sort().closest('[role=columnheader]')?.getAttribute('aria-sort')).toBe('descending');
    expect(c.getValue(4, 0)).toBeNull();
    expect(c.getValue(5, 0)).toBe('West');
  });

  it('supports sorting-only grids and restores focus without exposing filtering commands', () => {
    const c = sample();
    render(<TaibleGrid controller={c} filterable={false} />);
    fireEvent.contextMenu(grid(), { clientX: 60, clientY: 8 });
    fireEvent.mouseDown(screen.getByText('Custom sort…'));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(document.activeElement).toBe(button('Ascending'));
    click('Add level');
    click('Add level');
    click('Add level');
    click('Add level');
    click('Delete');
    apply();
    expect(c.getSortConfigs()).toHaveLength(3);
    fireEvent.keyDown(grid(), { key: 'ArrowDown', altKey: true });
    expect(dialog()).toBeTruthy();
    expect(screen.queryByText('Conditions')).toBeNull();
    click('Clear sorting');
    expect(document.activeElement).toBe(grid());
  });

  it('honors moved, hidden and grouped column labels when editing the visual priority', () => {
    const c = sample();
    render(<TaibleGrid controller={c} columns={[
      { headerName: 'Name' }, { headerName: 'Units' }, { headerName: 'Due' },
    ]} />);
    act(() => {
      c.moveColumn(2, 0);
      c.hideColumn(2);
    });
    open();
    expect(within(dialog()).getByText('Due')).toBeTruthy();
    click('Sort');
    click('Descending');
    const options = within(screen.getByLabelText('Column')).getAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual(['1 · Due', '2 · Name']);
    apply();
    expect(c.getValue(0, 0)).toBe('2025-02-17');
    expect(c.getPhysicalCol(0)).toBe(2);
  });
});

describe('format and calendar choices', () => {
  it('shows bounded color pages, distinct marks and accessible descriptions for icons', () => {
    const c = new GridController({ rowCount: 15, colCount: 2 });
    c.setData(Array.from({ length: 15 }, (_, row) => [row, row]));
    c.setIconSet(1, 'ratings');
    c.conditionalFormat.addRule({ kind: 'gt', value: 10, style: { icon: 'High' } });
    render(<TaibleGrid controller={c} cellMeta={(row, col) => col ? null : { color: '#' + row.toString(16) + 'af' }} />);
    open();
    click('Conditions');
    expect(dialog().querySelectorAll('.tb-f-swatch')).toHaveLength(12);
    click('Next');
    expect(screen.getByText(/Icon · High/)).toBeTruthy();
    click('Previous');
    format();
    apply();
    expect(c.getRowCount()).toBe(1);
    expect(menu().title).toContain('Font color');
    open();
    click('Clear filter');
    open(1);
    click('Conditions');
    expect(dialog().querySelectorAll('.tb-f-icon')).toHaveLength(4);
    expect(dialog().querySelector('.tb-f-icon')!.textContent).toBe('▂');
  });

  it('groups Excel serials in date columns, including multiple times on the same day', () => {
    const c = new GridController({ rowCount: 4, colCount: 1 });
    c.setData([[1], [1.25], [2], [null]]);
    render(<TaibleGrid controller={c} columns={[{ headerName: 'Date', type: 'date' }]} />);
    open();
    click('Year / month / day');
    click('Open 1900');
    click('Open 1900-01');
    fireEvent.click(group('1900-01-01'));
    apply();
    expect(c.getRowCount()).toBe(2);
    expect(c.getValue(0, 0)).toBe(2);
  });

  it('preserves previously selected choices while editing a condition in a single column', () => {
    const c = sample();
    c.setColumnAutoFilter(0, { values: ['North', 'South'] });
    render(<TaibleGrid controller={c} />);
    open();
    click('Conditions');
    click('Add condition');
    set('Value', 'north');
    click('Values');
    fireEvent.keyDown(dialog(), { key: 'Enter', ctrlKey: true });
    expect(c.getRowCount()).toBe(2);
    expect(c.getColumnAutoFilter(0)?.values).toEqual(['North', 'South']);
    open();
    click('Conditions');
    click('Remove condition 1');
    apply();
    expect(c.getRowCount()).toBe(4);
  });
});

describe('comparison options in the column menu', () => {
  it('folds spelling only for comparisons and preserves the options when the menu reopens', () => {
    const c = new GridController({ rowCount: 4, colCount: 1 });
    c.setData([['Ａ　が'], ['aｶﾞ'], ['Aか'], ['Other']]);
    render(<TaibleGrid controller={c} />);
    open();
    click('Conditions');
    click('Add condition');
    set('Value', 'aガ');
    for (const label of ['Match full and half width', 'Match hiragana and katakana']) {
      fireEvent.click(screen.getByLabelText(label));
    }
    set('Whitespace', 'ignore');
    apply();
    expect(c.getRowCount()).toBe(2);
    expect(c.getDisplay(0, 0)).toBe('Ａ　が');
    open();
    click('Conditions');
    expect(screen.getByLabelText<HTMLSelectElement>('Whitespace').value).toBe('ignore');
    click('Sort');
    click('Ascending');
    set('Sort by', 'text');
    fireEvent.click(screen.getByLabelText('Match hiragana and katakana'));
    apply();
    expect(c.getSortConfigs()[0]!.normalize).toEqual({ kana: true });
  });

  it('stores civil date systems and the first fiscal month on the appropriate condition', () => {
    const c = sample();
    render(<TaibleGrid controller={c} />);
    open(2);
    click('Conditions');
    click('Add condition');
    set('Type', 'quarter');
    set('First month of fiscal year', '4');
    set('Value', '4');
    set('Date system', 'gregorian');
    apply();
    expect(c.getRowCount()).toBe(5);
    open(2);
    click('Sort');
    click('Ascending');
    set('Sort by', 'date');
    set('Date system', 'excel1904');
    apply();
    expect(c.getSortConfigs()[0]!.dateSystem).toBe('excel1904');
  });
});
