import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EditorRegistry, GridController, TaibleGrid, jaJP } from './index.js';

afterEach(cleanup);

describe('accessible grid editors', () => {
  it.each([
    ['text', 0, 'lattica-editor', 'TEXTAREA'],
    ['number', 0, 'lattica-editor', 'TEXTAREA'],
    ['date', 0, 'lattica-editor-date', 'INPUT'],
    ['dropdown', 2, 'lattica-editor-select', 'SELECT'],
    ['dropdown', 101, 'lattica-editor-select', 'INPUT'],
    ['autocomplete', 2, 'lattica-editor-autocomplete', 'INPUT'],
  ] as const)('names the focused %s control with %i options and restores the cell on Escape', (type, count, id, tag) => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    c.setColumnType(1, type);
    if (count) c.setColumnOptions(1, Array.from({ length: count }, (_, i) => String(i)));
    render(<TaibleGrid controller={c} columns={[{ headerName: 'Name' }, { headerName: 'Item' }]} />);
    const grid = screen.getByRole('grid');
    act(() => grid.focus());
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    const cellId = within(grid).getByRole('gridcell').id;
    fireEvent.keyDown(grid, { key: 'F2' });
    const editor = within(grid).getByTestId(id);
    expect(editor.tagName).toBe(tag);
    expect(document.activeElement).toBe(editor);
    expect(editor.getAttribute('aria-label')).toBe('Edit row 1, column 2, Item');
    expect(grid.hasAttribute('aria-activedescendant')).toBe(false);
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(document.activeElement).toBe(grid);
    expect(grid.getAttribute('aria-activedescendant')).toBe(cellId);
  });

  it('uses the visible position and moved header path, excluding values, hidden columns and drafts', () => {
    const c = new GridController({ rowCount: 2, colCount: 3 });
    c.setData([['private', 'plan', 'saved'], ['sensitive', 'target', 'earlier']]);
    const columns = [
      { headerName: '内部' },
      ...['予定', '実績'].map(headerName => ({ headerName, children: [{ headerName: '数量\n(個)' }] })),
    ];
    const displayValue = () => '非公開';
    const { rerender } = render(<TaibleGrid controller={c} columns={columns} locale={jaJP} displayValue={displayValue} />);
    const grid = screen.getByRole('grid');
    act(() => {
      c.moveColumn(2, 0);
      c.hideColumn(1);
      c.toggleSort(0);
      grid.focus();
    });
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'F2' });
    const name = '2 行目、1 列目、実績 / 数量 (個)の編集';
    const editor = within(grid).getByRole('textbox', { name });
    expect(c.getEdit()?.draft).toBe('saved');
    fireEvent.change(editor, { target: { value: 'draft' } });
    expect(editor.getAttribute('aria-label')).toBe(name);
    const locale = { ...jaJP, messages: { 'grid.editor': '{heading} ({row}, {col})' } };
    rerender(<TaibleGrid controller={c} columns={columns} locale={locale} displayValue={displayValue} />);
    expect(document.activeElement).toBe(editor);
    expect(editor.getAttribute('aria-label')).toBe('実績 / 数量 (個) (2, 1)');
    expect(c.getEdit()?.draft).toBe('draft');
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(within(grid).getByRole('gridcell').textContent).toBe('非公開');
  });

  it('reports range selection capability independently of current selection and sibling grids', () => {
    const first = new GridController({ rowCount: 2, colCount: 2, selectionDisabled: true });
    const second = new GridController({ rowCount: 2, colCount: 2 });
    const view = (disabled: boolean) => <>
      <h2 id="first-title">Orders</h2>
      <TaibleGrid controller={first} selectionDisabled={disabled} ariaLabelledBy="first-title" />
      <h2 id="second-title">Stock</h2>
      <TaibleGrid controller={second} selectionDisabled={!disabled} ariaLabelledBy="second-title" />
    </>;
    const { rerender } = render(view(false));
    const orders = screen.getByRole('grid', { name: 'Orders' });
    const stock = screen.getByRole('grid', { name: 'Stock' });
    expect(orders.getAttribute('aria-multiselectable')).toBe('true');
    expect(stock.getAttribute('aria-multiselectable')).toBe('false');
    act(() => orders.focus());
    fireEvent.keyDown(orders, { key: 'ArrowRight', shiftKey: true });
    expect(within(orders).getByRole('gridcell').getAttribute('aria-description')).toBe('Selected A1 through B1');
    expect(orders.getAttribute('aria-multiselectable')).toBe('true');
    act(() => stock.focus());
    fireEvent.keyDown(stock, { key: 'F2' });
    expect(within(stock).queryByRole('textbox')).toBeNull();
    rerender(view(true));
    expect(orders.getAttribute('aria-multiselectable')).toBe('false');
    expect(stock.getAttribute('aria-multiselectable')).toBe('true');
    fireEvent.keyDown(stock, { key: 'F2' });
    expect(within(stock).getByRole('textbox', { name: 'Edit row 1, column 1, A' })).toBe(document.activeElement);
    expect(within(orders).queryByRole('textbox')).toBeNull();
  });

  it('names the editor after composition while keeping the IME surface distinct', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    render(<TaibleGrid controller={c} imeSafeInput locale={jaJP} />);
    const ime = screen.getByTestId('lattica-ime-surface');
    expect(ime.getAttribute('aria-label')).toBe('表の入力');
    fireEvent.compositionStart(ime);
    fireEvent.compositionEnd(ime, { target: { value: '下書き' } });
    const editor = screen.getByRole('textbox', { name: '1 行目、1 列目、Aの編集' });
    expect(document.activeElement).toBe(editor);
    expect(screen.queryByTestId('lattica-ime-surface')).toBeNull();
    expect(screen.getByRole('grid').hasAttribute('aria-activedescendant')).toBe(false);
    fireEvent.keyDown(editor, { key: 'Escape' });
    const restored = screen.getByTestId('lattica-ime-surface');
    expect(document.activeElement).toBe(restored);
    expect(restored.getAttribute('aria-activedescendant')).toBe(screen.getByRole('gridcell').id);
  });

  it('leaves a registered editor in charge of its own label and focus', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    const editors = new EditorRegistry();
    editors.registerEditor('custom', ({ container }) => {
      const input = document.createElement('input');
      input.setAttribute('aria-label', 'Custom entry');
      container.append(input);
      return { focus: () => input.focus(), destroy: () => input.remove() };
    });
    c.setColumnEditor(0, 'custom');
    render(<TaibleGrid controller={c} editors={editors} />);
    const grid = screen.getByRole('grid');
    act(() => grid.focus());
    fireEvent.keyDown(grid, { key: 'F2' });
    expect(screen.getByRole('textbox', { name: 'Custom entry' })).toBe(document.activeElement);
    expect(screen.queryByTestId('lattica-editor')).toBeNull();
  });
});
