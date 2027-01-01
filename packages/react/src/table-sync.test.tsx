import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ColumnDef } from '@ai-path/tb-core';
import { GridController, TableSync, TaibleGrid } from './index.js';

afterEach(cleanup);

const columns: ColumnDef[] = [
  { field: 'job', headerName: 'Item' }, { id: 'day', headerName: 'Date' },
  { field: 'part', headerName: 'Part' },
];
const keys = ['one', 'two', 'three'];
function port(id: string, defs = columns) {
  const controller = new GridController({ rowCount: keys.length, colCount: defs.length });
  controller.setData([['B', 1, 'x'], ['Z', 3, 'y'], ['A', 2, 'y']]);
  return {
    id, controller, keys,
    columns: new Map(defs.map((def, i) => [i, def])),
    scroll: vi.fn((left: number) => left),
    period: vi.fn(() => true),
  };
}

it('relays named dimensions and row keys, respects sort and ignores unspecified state', () => {
  const group = new TableSync({ widths: ['day'], selection: true, filters: ['part'], horizontal: true });
  const a = port('first');
  const b = port('second');
  b.controller.toggleSort(0);
  b.controller.moveColumn(1, 0);
  const off = group.connect(a);
  group.connect(b);
  expect(() => group.connect(a)).toThrow(/identifier/);
  expect(() => group.connect({ ...a, id: ' ' })).toThrow(/identifier/);
  a.controller.selection.setActive({ row: 0, col: 0 });
  expect(b.controller.getActiveCell()).toEqual({ row: 1, col: 1 });
  a.controller.resizeCol(0, 128);
  a.controller.resizeCol(1, 168);
  expect(b.controller.getColumnWidths()).toEqual([168, 100, 100]);
  group.horizontal('first', 137);
  expect(b.scroll).toHaveBeenCalledWith(9);
  group.horizontal('second', 9);
  expect(a.scroll).not.toHaveBeenCalled();
  a.controller.setColumnAutoFilter(2, { values: ['y'] });
  expect(b.controller.getRowCount()).toBe(2);
  expect(b.controller.getDisplay(0, 1)).toBe('A');
  b.controller.setColumnAutoFilter(2, null);
  expect(a.controller.getRowCount()).toBe(3);
  a.controller.setColumnFilter(2, [{ kind: 'contains', text: 'x' }]);
  const update = vi.spyOn(b.controller, 'applyViewQuery');
  a.controller.selection.setActive({ row: 0, col: 1 });
  expect(update).not.toHaveBeenCalled();
  off();
  a.controller.resizeCol(1, 180);
  expect(b.controller.getColumnWidth(0)).toBe(168);
});

it('reports unavailable projections and editing peers, never echoing a relayed period', () => {
  const onSkip = vi.fn();
  const group = new TableSync({
    widths: ['job', 'day'], filters: ['part', 'day'], selection: true, periods: ['current'], horizontal: true, onSkip,
  });
  const a = port('a');
  const b = port('b', [columns[0]!, columns[1]!, { ...columns[2]!, filterable: false }]);
  b.controller.hideColumn(0);
  group.connect(a);
  group.connect(b);
  a.controller.resizeCol(0, 172);
  expect(onSkip).toHaveBeenCalledWith({ source: 'a', target: 'b', reason: 'column', revision: 1 });
  a.controller.selection.setActive({ row: 0, col: 0 });
  expect(onSkip).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'column' }));
  group.horizontal('a', 36);
  expect(b.scroll).not.toHaveBeenCalled();
  a.controller.setColumnAutoFilter(2, { values: ['x'] });
  expect(onSkip).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'filter' }));
  b.controller.setColumnAutoFilter(0, { values: [1] });
  a.controller.setColumnFilter(1, Array.from({ length: 3 }, () => ({ kind: 'gt' as const, value: 0 })));
  expect(b.controller.getColumnAutoFilter(0)).toEqual({ values: [1] });
  b.controller.beginEdit(0, 0);
  group.period('a', 'current');
  a.controller.setColumnAutoFilter(2, null);
  a.controller.selection.setActive({ row: 0, col: 1 });
  expect(onSkip.mock.calls.slice(-3).map(([issue]) => issue.reason)).toEqual(['editing', 'editing', 'editing']);
  b.controller.cancelEdit();
  group.period('a', 'unknown');
  expect(onSkip).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'period' }));
  b.period.mockImplementation(() => { group.period('b', 'current'); return true; });
  group.period('a', 'current');
  expect(b.period).toHaveBeenCalledOnce();
  expect(a.period).not.toHaveBeenCalled();
  a.controller.selection.setActive({ row: 2, col: 1 });
  expect(onSkip).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'row' }));
});

it('leaves peers independent by default and fails closed on ambiguous, masked or missing identities', () => {
  const onSkip = vi.fn();
  const group = new TableSync({});
  const a = port('a');
  const b = port('b');
  const off = group.connect(a);
  group.connect(b);
  a.controller.resizeCol(0, 130);
  a.controller.selection.setActive({ row: 1, col: 1 });
  group.period('a', 'current');
  group.horizontal('a', 50);
  expect(b.controller.getColumnWidth(0)).toBe(100);
  expect(b.controller.getActiveRef()).toBe('A1');
  expect(b.scroll).not.toHaveBeenCalled();
  expect(b.period).not.toHaveBeenCalled();
  off();
  const link = new TableSync({ selection: true, filters: ['job'], widths: ['job'], horizontal: true, onSkip });
  const c = port('c', [columns[0]!, columns[0]!, { headerName: 'No field' }]);
  link.connect(a);
  link.connect(c);
  link.horizontal('c', 205);
  expect(onSkip).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'column' }));
  a.controller.applyColumnDefs([{ ...columns[0]!, copyPolicy: 'deny' }]);
  link.horizontal('a', 20);
  expect(c.scroll).not.toHaveBeenCalled();
  c.controller.selection.setActive({ row: 1, col: 1 });
  expect(a.controller.getActiveRef()).toBe('B2');
  link.connect({ ...b, keys: undefined });
  b.controller.selection.setActive({ row: 1, col: 1 });
  expect(onSkip).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'row' }));
});

it('binds scroll clamping and period adapters to mounted grids and disconnects them independently', () => {
  const onSkip = vi.fn();
  const group = new TableSync({ horizontal: true, periods: ['current'], onSkip });
  const a = port('a');
  const b = port('b');
  const change = vi.fn();
  const ui = render(<>
    <TaibleGrid controller={a.controller} columns={columns} width={212} sync={{ group, id: 'a' }} />
    <TaibleGrid controller={b.controller} columns={columns} width={220} sync={{ group, id: 'b', onPeriodChange: change }} />
  </>);
  group.period('a', 'current');
  expect(change).toHaveBeenCalledWith('current', { source: 'a', revision: 1 });
  group.period('b', 'current');
  expect(onSkip).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'period' }));
  const first = screen.getAllByRole('grid')[0]!;
  fireEvent.wheel(first, { deltaX: 80 });
  const bars = screen.getAllByRole('scrollbar').filter(bar => bar.getAttribute('aria-orientation') === 'horizontal');
  expect(bars[1]!.getAttribute('aria-valuenow')).toBe('80');
  act(() => group.horizontal('a', 250));
  expect(bars[1]!.getAttribute('aria-valuenow')).toBe(bars[1]!.getAttribute('aria-valuemax'));
  ui.unmount();
  group.period('a', 'current');
  expect(change).toHaveBeenCalledOnce();
});

it('holds the previous selection until both row key sets match the current record counts', () => {
  const onSkip = vi.fn();
  const group = new TableSync({ selection: true, onSkip });
  const a = port('first');
  const b = port('second');
  group.connect(a);
  group.connect(b);
  a.controller.insertRow(0, ['New', 4, 'z']);
  a.controller.selection.setActive({ row: 2, col: 0 });
  expect(b.controller.getActiveRef()).toBe('A1');
  b.controller.selection.setActive({ row: 0, col: 1 });
  expect(a.controller.getActiveRef()).toBe('A3');
  expect(onSkip.mock.calls.slice(-2).map(([issue]) => issue.reason)).toEqual(['row', 'row']);
});
