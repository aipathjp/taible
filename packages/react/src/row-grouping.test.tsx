import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GridController, TaibleGrid, type RowGrouping } from './index.js';
import { buildScene } from './scene.js';

afterEach(cleanup);

const rowGroupKey = (row: number, grid: GridController) =>
  grid.engine.getContent({ row, col: 0 }) as string | null;
const grouping: RowGrouping = { columns: [0], rowGroupKey };

it('merges only adjacent members after insertion, deletion, edits, undo, filtering, moving and sorting', () => {
  const grid = new GridController({ rowCount: 5, colCount: 2 });
  grid.setData([['A', 1], ['A', 3], ['B', 2], ['A', 4], [null, 5]]);
  const keys = vi.fn(rowGroupKey);
  grid.setRowGrouping({ ...grouping, rowGroupKey: keys });
  expect(grid.getMerge(-1, 0)).toBeNull();
  expect(grid.getMerge(5, 0)).toBeNull();
  expect(keys).not.toHaveBeenCalled();
  expect(grid.getMerge(1, 0)).toMatchObject({ row: 0, rowspan: 2 });
  keys.mockClear();
  expect(grid.getMerge(0, 0)).toMatchObject({ row: 0, rowspan: 2 });
  expect(keys).not.toHaveBeenCalled();
  expect(grid.getMerge(2, 0)).toBeNull();
  expect(grid.getMerge(4, 0)).toBeNull();
  expect(grid.getMerge(0, 1)).toBeNull();
  grid.insertRow(1, ['C', 7]);
  expect(grid.getMerge(0, 0)).toBeNull();
  grid.undoLast();
  expect(grid.getMerge(0, 0)).toMatchObject({ rowspan: 2 });
  grid.removeRow(2);
  expect(grid.getMerge(0, 0)).toMatchObject({ rowspan: 3 });
  grid.undoLast();
  grid.toggleSort(1);
  expect(grid.getMerge(0, 0)).toBeNull();
  expect(grid.getMerge(3, 0)).toMatchObject({ row: 2, rowspan: 2 });
  grid.setColumnAutoFilter(0, { values: ['A'] });
  expect(grid.getMerge(0, 0)).toMatchObject({ rowspan: 3 });
  grid.clearView();
  grid.setCellText(2, 0, 'A');
  expect(grid.getMerge(0, 0)).toMatchObject({ rowspan: 4 });
  grid.moveColumn(1, 0);
  expect(grid.getMerge(0, 0)).toBeNull();
  expect(grid.getMerge(0, 1)).toMatchObject({ rowspan: 4, col: 1 });
  grid.applyColumnDefs([{ headerName: 'Team', copyPolicy: 'redact' }]);
  expect(grid.getMerge(0, 1)).toBeNull();
});

it('never crosses a pinned boundary or an explicitly merged range and keeps an offscreen anchor readable', () => {
  const grid = new GridController({ rowCount: 100, colCount: 2, frozenRows: 2 });
  grid.setData(Array.from({ length: 100 }, () => ['A', 1]));
  grid.setRowGrouping(grouping);
  expect(grid.getMerge(0, 0)).toMatchObject({ rowspan: 2 });
  expect(grid.getMerge(3, 0)).toMatchObject({ row: 2, rowspan: 98 });
  grid.merges.add({ row: 5, col: 0, rowspan: 1, colspan: 2 });
  expect(grid.getMerge(5, 0)).toMatchObject({ colspan: 2 });
  expect(grid.getMerge(4, 0)).toMatchObject({ row: 2, rowspan: 3 });
  expect(grid.getMerge(6, 0)).toMatchObject({ row: 6, rowspan: 94 });
  expect(buildScene({
    geom: grid.geometry(), scrollLeft: 0, scrollTop: 140, clientWidth: 290, clientHeight: 144,
    selection: grid.selection, getDisplay: (r, c) => grid.getDisplay(r, c), getMerge: (r, c) => grid.getMerge(r, c),
  }).cells[0]!.rect.height).toBe(48);
  grid.merges.clear();
  grid.frozenRows = 1;
  expect(grid.getMerge(2, 0)).toMatchObject({ row: 1, rowspan: 99 });
  const view = () => buildScene({
    geom: grid.geometry(), scrollLeft: 0, scrollTop: 350,
    clientHeight: 150, clientWidth: 300, selection: grid.selection,
    getDisplay: (r, c) => grid.getDisplay(r, c), getMerge: (r, c) => grid.getMerge(r, c),
  });
  grid.selection.setActive({ row: 18, col: 0 });
  expect(view().activeRect).toMatchObject({ y: 48, height: 102 });
  grid.selection.setActive({ row: 18, col: 1 });
  expect(view().cells.filter(cell => cell.col === 0).map(cell => cell.text)).toEqual(['A', 'A']);
  grid.selection.setActive({ row: 0, col: 0 });
  expect(view().activeRect).toMatchObject({ height: 24 });
});

it('attaches to a single rendered grid, including its accessible cell, and detaches on unmount', () => {
  const grid = new GridController({ rowCount: 10, colCount: 2, overscan: 0 });
  grid.setData(Array.from({ length: 10 }, () => ['A', 1]));
  const ui = render(<TaibleGrid controller={grid} rowGrouping={grouping} height={128} />);
  const body = screen.getByRole('grid');
  fireEvent.focus(body);
  act(() => grid.selection.setActive({ row: 1, col: 0 }));
  expect(screen.getByRole('gridcell').textContent).toBe('A');
  expect(grid.getMerge(1, 0)).toMatchObject({ rowspan: 10 });
  ui.unmount();
  expect(grid.getMerge(1, 0)).toBeNull();
});
