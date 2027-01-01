import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GridController, TaibleGrid } from './index.js';

afterEach(cleanup);

const grid = () => screen.getByTestId('lattica-grid');
const sort = (col: number) => screen.getByTestId('lattica-sort-' + col);
const filter = (col: number) => screen.getByTestId('lattica-filter-' + col);
const scrollToEnd = () => fireEvent.wheel(grid(), { deltaX: 1_000_000 });

describe('column controls in a scrolled window', () => {
  it('renders only frozen, visible and overscan columns and keeps their visual numbers', () => {
    const count = 1_250;
    const columns = Array.from({ length: count }, (_, col) => ({ headerName: 'Field ' + col }));
    const c = new GridController({ rowCount: 2, colCount: count, frozenCols: 2 });
    c.setCellText(0, count - 1, 'Z');
    c.setCellText(1, count - 1, 'A');
    render(<TaibleGrid controller={c} columns={columns} overscan={1} width={448} height={164} />);
    const mapping = vi.spyOn(c.view.cols, 'getVisualIndex');
    scrollToEnd();
    expect(mapping).not.toHaveBeenCalled();
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    expect(screen.queryByTestId('lattica-filter-600')).toBeNull();
    expect(screen.queryByTestId('lattica-sort-600')).toBeNull();
    expect(filter(0).tabIndex).toBe(0);
    expect(sort(1).tabIndex).toBe(0);
    expect(filter(count - 3).tabIndex).toBe(-1);
    expect(sort(count - 3).tabIndex).toBe(-1);
    expect(sort(count - 1).tabIndex).toBe(0);
    fireEvent.keyDown(sort(count - 1), { key: 'Enter' });
    expect(c.getSortDirection(count - 1)).toBe('asc');
    expect(c.getPhysicalRow(0)).toBe(1);
    expect(c.getSortDirection(0)).toBeNull();
  });

  it.each(['solid', 'glass'] as const)('layers the frozen group above the clipped %s titles', material => {
    const groups = ['Pinned', 'Middle', 'Last'].map(headerName => ({
      headerName, children: Array.from({ length: 4 }, (_, i) => ({ headerName: headerName + i })),
    }));
    const c = new GridController({ rowCount: 1, colCount: 12, frozenCols: 2 });
    render(<TaibleGrid controller={c} columns={groups} theme={{ material }} width={448} height={140} />);
    scrollToEnd();
    const all = screen.getAllByRole('columnheader');
    const pinned = screen.getByRole('columnheader', { name: 'Pinned' });
    const last = screen.getByRole('columnheader', { name: 'Last' });
    expect(screen.queryByText('Middle')).toBeNull();
    expect(all.indexOf(pinned)).toBeGreaterThan(all.indexOf(last));
    expect(pinned.style.width).toBe('200px');
    expect(pinned.style.clipPath).toBe('');
    expect(last.style.clipPath).toContain('200px');
  });

  it('filters the intended physical field after collapse, move and hide', () => {
    const columns = [
      ...Array.from({ length: 8 }, (_, col) => ({ headerName: 'Field ' + col })),
      { headerName: 'End', collapsible: true, children: [
        { headerName: 'Detail', showWhen: 'open' as const },
        { headerName: 'Total', showWhen: 'closed' as const },
        { headerName: 'Code' },
      ] },
    ];
    const c = new GridController({ rowCount: 2, colCount: 11, frozenCols: 1 });
    c.setCellText(0, 9, 'North');
    c.setCellText(1, 9, 'South');
    render(<TaibleGrid controller={c} columns={columns} width={448} height={140} />);
    scrollToEnd();
    expect(filter(8).closest('[role=columnheader]')?.textContent).toContain('Detail');
    expect(screen.queryByTestId('lattica-filter-9')).toBeNull();
    fireEvent.click(screen.getByText(/End/));
    expect(screen.queryByTestId('lattica-filter-8')).toBeNull();
    expect(filter(9).closest('[role=columnheader]')?.textContent).toContain('Total');
    act(() => {
      c.moveColumn(10, 0);
      c.hideColumn(2);
    });
    expect(sort(0).closest('[role=columnheader]')?.textContent).toContain('Code');
    expect(c.getPhysicalCol(9)).toBe(9);
    fireEvent.keyDown(filter(9), { key: 'ArrowDown', altKey: true });
    fireEvent.click(screen.getByTestId('lattica-filter-opt-South'));
    fireEvent.click(screen.getByTestId('lattica-filter-apply'));
    expect(c.getRowCount()).toBe(1);
    expect(c.getDisplay(0, 9)).toBe('North');
    expect(c.hasColumnFilter(9)).toBe(true);
    expect(c.hasColumnFilter(0)).toBe(false);
  });
});
