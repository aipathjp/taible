import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTheme, GridController, LatticaGrid, type CellCommitEvent } from './index.js';

afterEach(cleanup);

const controller = (rowCount = 3, colCount = 2) => new GridController({ rowCount, colCount });
const filter = (col = 0) => screen.getByTestId('lattica-filter-' + col);
const apply = () => fireEvent.click(screen.getByTestId('lattica-filter-apply'));
const choice = (label: string) => screen.getByTestId<HTMLInputElement>('lattica-filter-opt-' + label);

describe('cell-specific option lists', () => {
  it('resolves physical metadata after sorting and moving, with explicit empty and inherited lists', async () => {
    const c = controller();
    c.setData([[3, 'initial'], [1, 'initial'], [2, 'initial']]);
    c.applyColumnDefs([{ headerName: 'Order' }, { headerName: 'Code', type: 'dropdown', options: ['column'] }]);
    c.setCellMetaProvider((row, col) => {
      if (col === 0 || row === 0) return null;
      return { options: row === 1 ? ['001', '002'] : [] };
    });
    c.toggleSort(0);
    c.moveColumn(1, 0);
    expect(c.getCellOptions(0, 0)).toEqual(['001', '002']);
    expect(c.getCellOptions(1, 0)).toEqual([]);
    expect(c.getCellOptions(2, 0)).toEqual(['column']);
    expect(c.getCellOptions(0, 1)).toBeUndefined();
    c.beginEdit(0, 0, '001');
    c.commitEdit();
    expect(c.getValue(0, 0)).toBe('001');
    expect(await c.validation.validate(1, 1, '001')).toBe(true);
    expect(await c.validation.validate(1, 1, 'column')).toBe(false);
    expect(await c.validation.validate(2, 1, null)).toBe(true);
    c.beginEdit(1, 0, 'column');
    c.commitEdit();
    expect(c.getValue(1, 0)).toBe('initial');
    expect(c.isInvalid(1, 0)).toBe(true);
    c.beginEdit(1, 0, '');
    c.commitEdit();
    expect(c.getValue(1, 0)).toBeNull();
    expect(c.isInvalid(1, 0)).toBe(false);
    c.applyColumnDefs([{ headerName: 'Order' }, { headerName: 'Code' }]);
    expect(c.getCellOptions(2, 0)).toBeUndefined();
    c.setColumnOptions(1, ['configured']);
    expect(c.getColumnOptions(0)).toEqual(['configured']);
    expect(c.getCellOptions(2, 0)).toEqual(['configured']);
  });

  it('checks the current list at commit and refuses unlisted or formula options without a write', () => {
    const c = controller(1, 1);
    c.setData([['original']]);
    let choices: string[] = ['old'];
    c.setCellMetaProvider(() => ({ options: choices }));
    const rejected = vi.fn();
    const committed = vi.fn();
    c.on('inputreject', rejected);
    c.on('cellcommit', committed);
    c.beginEdit(0, 0, 'old');
    choices = ['next', '=1+1'];
    c.refreshCellMeta();
    c.commitEdit();
    expect(c.getEdit()).toBeNull();
    expect(rejected).toHaveBeenCalledWith({ row: 0, col: 0, raw: 'old', reason: 'option' });
    c.paste([['=1+1']], 'edit');
    c.paste([['outside']]);
    expect(rejected).toHaveBeenCalledTimes(3);
    expect(c.getValue(0, 0)).toBe('original');
    expect(c.undo.canUndo()).toBe(false);
    expect(committed).not.toHaveBeenCalled();
    c.paste([['next']]);
    expect(c.getValue(0, 0)).toBe('next');
    expect(c.isInvalid(0, 0)).toBe(false);
    expect(committed).toHaveBeenCalledOnce();
  });

  it('checks converted labels per row and never transforms or notifies for protected targets', () => {
    const c = controller(3, 1);
    c.setData([['x'], ['y'], ['z']]);
    c.setCellMetaProvider((row) => ({ readOnly: row === 2, options: row === 0 ? ['0001'] : [] }));
    const parse = vi.fn((value: string) => value === 'First' ? '0001' : '0002');
    c.setColumnPasteParser(0, parse);
    const rejected = vi.fn();
    const committed = vi.fn<(event: CellCommitEvent) => void>();
    c.on('inputreject', rejected);
    c.on('cellcommit', committed);
    c.paste([['First'], ['Other'], ['First']]);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(c.getValue(0, 0)).toBe('0001');
    expect(c.getValue(1, 0)).toBe('y');
    expect(c.getValue(2, 0)).toBe('z');
    expect(rejected).toHaveBeenCalledExactlyOnceWith({ row: 1, col: 0, raw: 'Other', converted: '0002', reason: 'option' });
    expect(committed).toHaveBeenCalledExactlyOnceWith({
      source: 'paste',
      changes: [{ row: 0, col: 0, physicalRow: 0, physicalCol: 0, prev: 'x', next: '0001', input: 'First' }],
    });
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('x');
  });

  it('uses the same list for selection, paste and an autocomplete edit', () => {
    const c = controller();
    const onInputReject = vi.fn();
    render(<LatticaGrid
      controller={c}
      columns={[
        { headerName: 'State', type: 'dropdown', options: ['common'] },
        { headerName: 'City', type: 'autocomplete', options: ['common'] },
      ]}
      cellMeta={(row, col) => row === 0 ? { options: col === 0 ? ['here'] : ['known'] } : null}
      onInputReject={onInputReject}
    />);
    act(() => c.beginEdit(0, 0));
    const select = screen.getByTestId<HTMLSelectElement>('lattica-editor-select');
    expect([...select.options].map((o) => o.value)).toEqual(['', 'here']);
    fireEvent.change(select, { target: { value: 'here' } });
    expect(c.getValue(0, 0)).toBe('here');
    act(() => c.beginEdit(0, 1));
    const input = screen.getByTestId('lattica-editor-autocomplete');
    expect(screen.getByTestId('lattica-editor-datalist').querySelector('option')?.value).toBe('known');
    fireEvent.change(input, { target: { value: 'common' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(c.getValue(0, 1)).toBeNull();
    expect(onInputReject).toHaveBeenCalledWith({ reason: 'option', row: 0, col: 1, raw: 'common' });
    act(() => c.paste([['common']]));
    expect(c.getValue(1, 0)).toBe('common');
  });

  it('isolates the datalist for each grid and bounds searchable dropdown suggestions', () => {
    const a = controller(1, 1);
    const b = controller(1, 1);
    a.setColumnType(0, 'autocomplete');
    b.setColumnType(0, 'dropdown');
    a.setColumnOptions(0, ['Only here']);
    b.setColumnOptions(0, Array.from({ length: 1000 }, (_, i) => 'Code ' + i));
    render(<><LatticaGrid controller={a} /><LatticaGrid controller={b} /></>);
    act(() => a.beginEdit(0, 0));
    const firstId = screen.getByTestId('lattica-editor-datalist').id;
    expect(screen.getByTestId('lattica-editor-autocomplete').getAttribute('list')).toBe(firstId);
    act(() => b.beginEdit(0, 0));
    const list = screen.getByTestId('lattica-editor-datalist');
    expect(list.id).not.toBe(firstId);
    expect(list.querySelectorAll('option')).toHaveLength(100);
    const input = screen.getByTestId('lattica-editor-select');
    expect(input.getAttribute('list')).toBe(list.id);
    fireEvent.change(input, { target: { value: 'ＣＯＤＥ 999' } });
    expect(list.querySelectorAll('option')).toHaveLength(1);
    fireEvent.change(input, { target: { value: 'Code 999' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(b.getValue(0, 0)).toBe('Code 999');
    expect(a.getValue(0, 0)).toBeNull();
  });
});

describe('typed, cross-filtered facets', () => {
  it('uses the other filters and collapsed rows, but retains choices excluded by the current condition', () => {
    const c = controller(5, 2);
    c.setData([['A', 1.234], ['A', 4], ['A', 1.234], ['B', 8], ['A', 2]]);
    c.setColumnFormat(1, '0.00');
    c.setDisplayOverride((row, col, text) => row === 4 && col === 1 ? 'Value ' + text : null);
    c.setRowTree([{ row: 0, children: [{ row: 1 }] }]);
    c.toggleRowGroup(0);
    c.setColumnSetFilter(0, ['A']);
    c.setColumnFilter(1, [{ kind: 'gt', value: 1.5 }]);
    expect(c.columnFacets(1)).toEqual([
      { value: 1.234, label: '1.23', count: 2, selected: false },
      { value: 2, label: 'Value 2.00', count: 1, selected: true },
    ]);
    c.moveColumn(1, 0);
    expect(c.hasColumnFilter(0)).toBe(true);
    expect(c.columnFacets(0).map((f) => f.label)).toEqual(['1.23', 'Value 2.00']);
  });

  it('keeps matching labels distinct by value and type while restoring applied choices', () => {
    const c = controller(3, 1);
    c.setData([[1], [1], [1]]);
    c.engine.setContent({ row: 1, col: 0 }, '1');
    c.setColumnFacetSelection(0, ['1']);
    render(<LatticaGrid controller={c} />);
    fireEvent.click(filter());
    const duplicate = screen.getAllByTestId<HTMLInputElement>('lattica-filter-opt-1');
    expect(duplicate.map((box) => box.checked)).toEqual([false, true]);
    expect(within(duplicate[0]!.parentElement!).getByText('2')).toBeTruthy();
    expect(screen.getByText('#2')).toBeTruthy();
    fireEvent.click(duplicate[1]!);
    fireEvent.click(duplicate[0]!);
    apply();
    expect(c.getRowCount()).toBe(2);
    expect(c.getValue(0, 0)).toBe(1);
    fireEvent.click(filter());
    expect(screen.getAllByTestId<HTMLInputElement>('lattica-filter-opt-1').map((box) => box.checked))
      .toEqual([true, false]);
    fireEvent.click(screen.getByText('Select all'));
    apply();
    expect(c.hasColumnFilter(0)).toBe(false);
  });

  it('shows zero rows and restores them while keeping legacy empty arrays as a clear', () => {
    const c = controller(2, 1);
    c.setData([['yes'], ['no']]);
    render(<LatticaGrid controller={c} autoSize="content" />);
    fireEvent.click(filter());
    fireEvent.click(screen.getByText('Select none'));
    apply();
    expect(c.getRowCount()).toBe(0);
    expect(filter().getAttribute('aria-pressed')).toBe('true');
    expect(c.columnFacets(0).every((f) => !f.selected)).toBe(true);
    fireEvent.click(filter());
    expect(choice('yes').checked).toBe(false);
    fireEvent.click(choice('yes'));
    apply();
    expect(c.getRowCount()).toBe(1);
    expect(c.getValue(0, 0)).toBe('yes');
    act(() => c.setColumnFacetSelection(0, []));
    expect(c.getRowCount()).toBe(0);
    act(() => c.setColumnSetFilter(0, []));
    expect(c.getRowCount()).toBe(2);
    expect(c.hasColumnFilter(0)).toBe(false);
  });

  it('searches all pages, limits DOM nodes and changes just the matching choices', () => {
    const c = controller(1000, 1);
    c.setData(Array.from({ length: 1000 }, (_, i) => ['Item ' + String(i).padStart(3, '0')]));
    const theme = buildTheme({ palette: 'dark' });
    render(<LatticaGrid controller={c} width={140} height={80} theme={theme} />);
    fireEvent.mouseDown(filter());
    fireEvent.keyDown(filter(), { key: 'ArrowDown' });
    fireEvent.click(filter());
    const panel = screen.getByTestId('lattica-filter-panel');
    expect(screen.getByTestId('lattica-grid').contains(panel)).toBe(false);
    expect(panel.style.color).not.toBe('');
    expect(within(panel).getAllByRole('checkbox')).toHaveLength(50);
    fireEvent.click(within(panel).getByText('Next'));
    expect(choice('Item 050')).toBeTruthy();
    fireEvent.click(within(panel).getByText('Previous'));
    expect(choice('Item 000')).toBeTruthy();
    const search = within(panel).getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'absent' } });
    expect(screen.getByText('No matching values')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'ｉｔｅｍ 999' } });
    expect(within(panel).getAllByRole('checkbox')).toHaveLength(1);
    expect(choice('Item 999').checked).toBe(true);
    fireEvent.click(within(panel).getByText('Select none'));
    apply();
    expect(c.getRowCount()).toBe(999);
    expect(c.getValue(998, 0)).toBe('Item 998');
  });

  it('isolates panel keys and pointer events from the grid and discards drafts on external changes', () => {
    const c = controller();
    c.setData([['kept', 1], ['other', 2], ['last', 3]]);
    c.setColumnFilter(1, [{ kind: 'gt', value: 1 }]);
    const { unmount } = render(<LatticaGrid controller={c} displayValue={(_, __, base) => base} />);
    fireEvent.click(filter(1));
    const search = screen.getByRole('searchbox');
    fireEvent.mouseDown(search);
    fireEvent.doubleClick(search);
    fireEvent.mouseMove(search);
    fireEvent.wheel(search, { deltaY: 200 });
    fireEvent.contextMenu(search);
    fireEvent.keyDown(search, { key: 'Delete' });
    expect(c.getValue(0, 0)).toBe('other');
    expect(c.getEdit()).toBeNull();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(filter(1));
    fireEvent.click(screen.getByText('Cancel'));
    expect(c.getRowCount()).toBe(2);
    fireEvent.click(filter(1));
    apply();
    expect(c.hasColumnFilter(1)).toBe(true);
    fireEvent.click(filter(1));
    act(() => c.moveColumn(1, 0));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(filter(0));
    expect(unmount).not.toThrow();
  });
});

it('protects option lists during fill and reports a successful editor conversion', () => {
  const c = controller(2, 1);
  c.setData([['src'], ['keep']]);
  c.setCellMetaProvider((row) => row === 1 ? { options: ['001'] } : null);
  const reject = vi.fn();
  const commit = vi.fn();
  c.on('inputreject', reject);
  c.on('cellcommit', commit);
  c.fillTo(1, 0);
  expect(c.getValue(1, 0)).toBe('keep');
  expect(reject).toHaveBeenCalledExactlyOnceWith({ row: 1, col: 0, raw: 'src', reason: 'option' });
  c.setColumnInput(0, { commitTransform: () => '001' });
  c.beginEdit(1, 0, 'First');
  c.commitEdit();
  expect(c.getValue(1, 0)).toBe('001');
  expect(commit).toHaveBeenCalledExactlyOnceWith({
    source: 'edit',
    changes: [{ row: 1, col: 0, physicalRow: 1, physicalCol: 0, prev: 'keep', next: '001', input: 'First' }],
  });
});
