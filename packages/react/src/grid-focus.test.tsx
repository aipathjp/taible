import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GridController, TaibleGrid, jaJP, type TaibleGridHandle } from './index.js';

afterEach(cleanup);

function current(grid: HTMLElement) {
  const cell = within(grid).getByRole('gridcell');
  expect(grid.getAttribute('aria-activedescendant')).toBe(cell.id);
  expect(document.getElementById(cell.id)).toBe(cell);
  return cell;
}

function inactive(grid: HTMLElement) {
  expect(grid.hasAttribute('aria-activedescendant')).toBe(false);
  expect(grid.querySelector('[role="gridcell"]')).toBeNull();
}

describe('focused canvas cell', () => {
  it('follows visual positions and physical headings without exposing hidden or unformatted values', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    c.setData([[1234.5, 'private'], [5, 'hidden-value']]);
    const columns = ['東', '西'].map(headerName => ({
      headerName, children: [{ headerName: '在庫\n量', children: [{ headerName: 'kg', format: '#,##0.00' }] }],
    }));
    render(<TaibleGrid controller={c} columns={columns} locale={jaJP}
      displayValue={(_, col) => col === 1 ? '保護中' : null}
      cellMeta={(_, col) => col === 1 ? { readOnly: true } : null} />);
    const grid = screen.getByRole('grid');
    inactive(grid);
    act(() => grid.focus());
    expect(current(grid).textContent).toBe('1,234.50');
    expect(current(grid).getAttribute('aria-label')).toBe('1 行目、1 列目、東 / 在庫 量 / kg、1,234.50');
    expect(current(grid).getAttribute('aria-readonly')).toBe('false');
    expect(current(grid).getAttribute('aria-selected')).toBe('true');
    const id = current(grid).id;
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(current(grid).id).not.toBe(id);
    expect(current(grid).getAttribute('aria-label')).toBe('1 行目、2 列目、西 / 在庫 量 / kg、保護中');
    expect(current(grid).getAttribute('aria-colindex')).toBe('2');
    expect(current(grid).getAttribute('aria-readonly')).toBe('true');
    expect(grid.innerHTML).not.toMatch(/private|hidden-value|1234\.5/);
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    act(() => c.toggleSort(0));
    expect(current(grid).textContent).toBe('5.00');
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(current(grid).getAttribute('aria-rowindex')).toBe('2');
    expect(current(grid).parentElement?.getAttribute('aria-rowindex')).toBe('2');
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    act(() => c.moveColumn(1, 0));
    expect(current(grid).getAttribute('aria-label')).toContain('西 / 在庫 量 / kg、保護中');
    act(() => c.hideColumn(0));
    expect(current(grid).getAttribute('aria-label')).toContain('東 / 在庫 量 / kg、5.00');
    act(() => c.setColumnFilter(0, [{ kind: 'equals', value: 99 }]));
    expect(grid.getAttribute('aria-rowcount')).toBe('0');
    inactive(grid);
    act(() => c.clearView());
    expect(current(grid).textContent).toBe('1,234.50');
  });

  it('keeps one owned cell across grids and removes it when a dialog takes focus', () => {
    const a = new GridController({ rowCount: 3, colCount: 2 });
    const b = new GridController({ rowCount: 2, colCount: 1 });
    const close = createRef<HTMLButtonElement>();
    render(<>
      <TaibleGrid controller={a} onCellClick={() => close.current?.focus()} />
      <TaibleGrid controller={b} />
      <div role="dialog"><button ref={close}>Close</button></div>
    </>);
    const [first, second] = screen.getAllByRole('grid');
    act(() => first!.focus());
    const firstId = current(first!).id;
    expect(current(first!).getAttribute('aria-label')).toBe('Row 1, column 1, A, (blank)');
    expect(first!.style.outline).toContain('solid');
    act(() => second!.focus());
    expect(current(second!).id).not.toBe(firstId);
    inactive(first!);
    act(() => first!.focus());
    fireEvent.mouseDown(first!, { clientX: 165, clientY: 58 });
    expect(document.activeElement).toBe(close.current);
    inactive(first!);
    expect(first!.style.outline).not.toContain('solid');
    expect(first!.querySelector('[aria-live]')).toBeNull();
    act(() => first!.focus());
    expect(current(first!).getAttribute('aria-label')).toBe('Row 2, column 2, B, (blank)');
  });

  it('excludes offscreen overscan, disabled selection and empty dimensions with constant DOM size', () => {
    const c = new GridController({ rowCount: 100000, colCount: 5 });
    const ref = createRef<TaibleGridHandle>();
    const { rerender } = render(<TaibleGrid width={200} height={96} controller={c} ref={ref} />);
    const grid = screen.getByRole('grid');
    act(() => grid.focus());
    expect(current(grid).getAttribute('aria-rowindex')).toBe('1');
    fireEvent.wheel(grid, { deltaY: 25 });
    inactive(grid);
    act(() => {
      c.selection.setActive({ row: 99999, col: 4 });
      ref.current?.scrollCellIntoView(99999, 4);
    });
    expect(current(grid).getAttribute('aria-label')).toBe('Row 100000, column 5, E, (blank)');
    expect(within(grid).getAllByRole('row')).toHaveLength(1);
    rerender(<TaibleGrid width={200} height={96} controller={c} selectionDisabled />);
    inactive(grid);
    expect(grid.getAttribute('aria-readonly')).toBe('true');
    rerender(<TaibleGrid width={200} height={96} controller={c} />);
    act(() => c.setColCount(0));
    inactive(grid);
  });

  it('uses the painted merge anchor and widget labels, never covered text or bar metadata', () => {
    const c = new GridController({ rowCount: 3, colCount: 4 });
    c.setData([['shown', 'covered', true, '{"label":"Done","ratio":0.6}'],
      ['', '', false, '{"ratio":0.7}'], ['', '', null, '{broken']]);
    c.setColumnType(2, 'checkbox');
    c.setColumnType(3, 'bar');
    c.selection.extendTo({ row: 0, col: 1 });
    c.mergeSelection();
    c.selection.setActive({ row: 0, col: 1 });
    render(<TaibleGrid controller={c} columns={[
      { headerName: 'Title' }, { headerName: 'Other' }, { headerName: 'Flag' },
      { headerName: 'Group', children: [{ headerName: 'Progress' }] },
    ]} />);
    const grid = screen.getByRole('grid');
    act(() => grid.focus());
    expect(current(grid).getAttribute('aria-label')).toBe('Row 1, column 1, Title, shown');
    const announce = (row: number, col: number) => {
      act(() => c.selection.setActive({ row, col }));
      return current(grid).textContent;
    };
    expect(announce(0, 2)).toBe('Checked');
    expect(announce(1, 2)).toBe('Unchecked');
    expect(announce(2, 2)).toBe('Unchecked');
    expect(announce(0, 3)).toBe('Done');
    expect(current(grid).outerHTML).not.toContain('ratio');
    expect(announce(1, 3)).toBe('');
    expect(announce(2, 3)).toBe('{broken');
  });

  it('drops the old reference when a theme replaces the focused grid element', () => {
    const controller = new GridController({ rowCount: 2, colCount: 2 });
    const { rerender } = render(<TaibleGrid controller={controller} />);
    const grid = screen.getByRole('grid');
    act(() => grid.focus());
    expect(current(grid).id).toBeTruthy();
    rerender(<TaibleGrid controller={controller} theme={{ borderRadius: 4 }} />);
    const replacement = screen.getByRole('grid');
    expect(replacement).not.toBe(grid);
    inactive(replacement);
    act(() => replacement.focus());
    expect(current(replacement).id).toBeTruthy();
  });

  it('hands focus from the IME surface to the editor without announcing drafts', () => {
    const c = new GridController({ rowCount: 2, colCount: 3 });
    c.setCellText(0, 0, 'saved');
    render(<TaibleGrid controller={c} imeSafeInput />);
    const grid = screen.getByRole('grid');
    const ime = screen.getByTestId('lattica-ime-surface');
    expect(ime.getAttribute('aria-controls')).toBe(grid.id);
    expect(ime.getAttribute('aria-activedescendant')).toBe(current(grid).id);
    fireEvent.compositionStart(ime);
    fireEvent.input(ime, { target: { value: 'あ' } });
    fireEvent.keyDown(ime, { key: 'ArrowRight' });
    expect(current(grid).textContent).toBe('saved');
    fireEvent.compositionEnd(ime, { target: { value: '案' } });
    inactive(grid);
    fireEvent.keyDown(screen.getByTestId('lattica-editor'), { key: 'Escape' });
    expect(current(grid).textContent).toBe('saved');
  });
});
