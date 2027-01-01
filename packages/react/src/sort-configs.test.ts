import { describe, expect, it, vi } from 'vitest';
import { deserializeState, serializeState } from '@ai-path/tb-core';
import { GridController } from './controller.js';
import type { SortConfig } from './index.js';

function table() {
  const c = new GridController({ rowCount: 0, colCount: 0 });
  c.setData([
    ['B', 30, '2024-01-11'], ['A', 10, '2024-03-28'], ['B', 10, '2024-02-29'],
    ['B', 60, '2024-02-01'], ['A', null, null], ['A', 30, '2025-01-01'],
  ]);
  return c;
}

const visible = (c: GridController) => Array.from({ length: c.getRowCount() }, (_, row) => c.getPhysicalRow(row));
const primary: SortConfig = { col: 0, direction: 'asc' };
const secondary: SortConfig = { col: 1, direction: 'desc', mode: 'number' };

describe('controller sort keys', () => {
  it('resolves visual priorities and preserves the underlying order when columns move or hide', () => {
    const c = table();
    expect(c.getSortConfigs()).toEqual([]);
    expect(c.getSortPriority(0)).toBeNull();
    c.setSortConfigs([primary, secondary]);
    expect(visible(c)).toEqual([5, 1, 4, 3, 0, 2]);
    expect(c.getSortPriority(0)).toBe(1);
    expect(c.getSortPriority(1)).toBe(2);
    c.moveColumn(1, 0);
    expect(c.getSortConfigs()).toEqual([{ ...primary, col: 1 }, { ...secondary, col: 0 }]);
    expect(c.getSortDirection(0)).toBe('desc');
    c.hideColumn(1);
    expect(c.getSortPriority(0)).toBe(1);
    expect(c.getSortConfigs()).toEqual([{ ...secondary, col: 0 }]);
    c.reapplyView();
    expect(visible(c)).toEqual([5, 1, 4, 3, 0, 2]);
    c.showColumn(0);
    c.setSortConfigs([primary, { col: 2, direction: 'desc', mode: 'date' }]);
    expect(visible(c)).toEqual([1, 2, 5, 0, 3, 4]);
    expect(c.getSortPriority(1)).toBeNull();
  });

  it('clears sort and filters independently, reapplies after edits and copies in visual order', () => {
    const c = table();
    c.setColumnAutoFilter(0, { values: ['B'] });
    c.setSortConfigs([secondary]);
    expect(visible(c)).toEqual([3, 0, 2]);
    c.selection.setActive({ row: 0, col: 1 });
    c.selection.extendTo({ row: 2, col: 1 });
    expect(c.copySelection()).toEqual([['60'], ['30'], ['10']]);
    c.setCellText(2, 1, '90');
    c.reapplyView();
    expect(visible(c)).toEqual([2, 3, 0]);
    c.clearSort();
    expect(visible(c)).toEqual([0, 2, 3]);
    c.setSortConfigs([secondary]);
    c.clearFilters();
    expect(visible(c)).toEqual([2, 3, 0, 5, 1, 4]);
    c.toggleSort(1, true);
    expect(visible(c)).toEqual([0, 1, 2, 3, 4, 5]);
    c.setSortConfigs([{ ...primary, customOrder: ['B', 'A'] }]);
    c.toggleSort(1, true);
    expect(visible(c)).toEqual([0, 3, 2, 1, 5, 4]);
    c.toggleSort(0, true);
    expect(visible(c)).toEqual([1, 5, 4, 0, 3, 2]);
    expect(c.getSortConfigs()[0]?.customOrder).toEqual(['B', 'A']);
    c.toggleSort(0, true);
    expect(c.getSortConfigs()).toEqual([{ col: 1, direction: 'asc' }]);
  });

  it('shares cell reads across repeated color priorities and intersects them with an active format filter', () => {
    const c = table();
    const colors = ['#fff', '#00f', '#f00', '#00f', '#fff', '#f00'];
    const meta = vi.fn((row: number) => ({ background: colors[row], color: '#123' }));
    c.setCellMetaProvider(meta);
    const red: SortConfig = { ...primary, format: { kind: 'background', value: '#f00' } };
    const blue: SortConfig = { ...primary, format: { kind: 'background', value: '#00f' } };
    c.setColumnAutoFilter(0, { format: { kind: 'color', value: '#123' } });
    meta.mockClear();
    const read = vi.spyOn(c.engine, 'getValue');
    c.setSortConfigs([red, blue, { col: 1, direction: 'asc' }]);
    expect(visible(c)).toEqual([2, 5, 1, 3, 0, 4]);
    expect(meta).toHaveBeenCalledTimes(6);
    expect(read.mock.calls.filter(([p]) => p.col === 0)).toHaveLength(6);
    c.toggleSort(0, true);
    expect(visible(c)).toEqual([1, 3, 0, 4, 2, 5]);
    c.toggleSort(0, true);
    expect(c.getSortConfigs()).toEqual([{ col: 1, direction: 'asc' }]);
    c.setSortConfigs([red, blue]);
    meta.mockClear();
    c.reapplyView();
    expect(meta).toHaveBeenCalledTimes(6);
  });

  it('reads display labels once per row for an overlapping filter and sort', () => {
    const c = table();
    const label = vi.fn((row: number) => ['a5', 'a4', 'b3', 'a2', 'b1', 'b0'][row]!);
    c.setDisplayOverride(label);
    c.setColumnAutoFilter(0, { conditions: [{ kind: 'text', op: 'startsWith', text: 'a' }] });
    label.mockClear();
    const read = vi.spyOn(c.engine, 'getValue');
    c.setSortConfigs([{ ...primary, mode: 'display' }]);
    expect(visible(c)).toEqual([3, 1, 0]);
    expect(label).toHaveBeenCalledTimes(6);
    expect(read).toHaveBeenCalledTimes(6);
    label.mockClear();
    c.reapplyView();
    expect(label).toHaveBeenCalledTimes(6);
  });

  it('keeps the previous model and order when validation or a projection fails', () => {
    const c = table();
    c.setSortConfigs([secondary]);
    const original = visible(c);
    const emit = vi.fn();
    c.on('viewstate', emit);
    expect(() => c.setSortConfigs([primary, { col: 3, direction: 'asc' }])).toThrow(TypeError);
    expect(() => c.toggleSort(-1)).toThrow(RangeError);
    c.setDisplayOverride(() => { throw new Error('display failed'); });
    expect(() => c.setSortConfigs([{ ...primary, mode: 'display' }])).toThrow('display failed');
    expect(visible(c)).toEqual(original);
    expect(c.getSortConfigs()).toEqual([secondary]);
    expect(emit).not.toHaveBeenCalled();
  });

  it('saves only complete simple orders, without custom labels or format criteria in v1 snapshots or events', () => {
    const c = table();
    const output: string[] = [];
    c.on('viewstate', snapshot => output.push(serializeState(snapshot)));
    c.setSortConfigs([primary, { col: 1, direction: 'desc' }]);
    const restored = table();
    restored.applyViewState(deserializeState(output[0]!));
    expect(visible(restored)).toEqual(visible(c));
    const labels = ['private priority'];
    c.setSortConfigs([primary, { col: 1, direction: 'desc', customOrder: labels }]);
    labels.push('other');
    expect(c.getSortConfigs()[1]?.customOrder).toEqual(['private priority']);
    expect(c.captureViewState().sort).toEqual([]);
    restored.applyViewState(deserializeState(output[1]!));
    expect(restored.getSortConfigs()).toEqual([]);
    expect(visible(restored)).toEqual([0, 1, 2, 3, 4, 5]);
    c.setSortConfigs([{ ...primary, format: { kind: 'color', value: '#f00' } }]);
    expect(c.captureViewState().sort).toEqual([]);
    c.setSortConfigs([secondary]);
    expect(c.captureViewState().sort).toEqual([]);
    c.clearSort();
    expect(c.captureViewState().sort).toBeUndefined();
    expect(output.join('')).not.toMatch(/private priority|customOrder|#f00|format|mode/);
  });

  it('drops only missing columns on resize and never filters against discarded engine content', () => {
    const c = table();
    c.setColumnAutoFilter(0, { values: ['B'] });
    c.setColumnAutoFilter(2, { conditions: [{ kind: 'month', value: 2 }] });
    c.setSortConfigs([secondary, { col: 2, direction: 'asc' }]);
    expect(visible(c)).toEqual([3, 2]);
    c.setColCount(2);
    expect(c.getSortConfigs()).toEqual([secondary]);
    expect(visible(c)).toEqual([3, 0, 2]);
    c.setRowCount(8);
    expect(visible(c)).toEqual([3, 0, 2]);
    c.setColCount(1);
    expect(visible(c)).toEqual([0, 2, 3]);
    c.setColCount(3);
    expect(c.getSortConfigs()).toEqual([]);
    expect(c.getColumnAutoFilter(2)).toBeNull();
    c.setSortConfigs([secondary]);
    c.setData([['B', 0], ['A', 1], ['B', 9]]);
    expect(visible(c)).toEqual([2, 0]);
    c.setData([['B'], ['B']]);
    expect(c.getSortConfigs()).toEqual([]);
    expect(visible(c)).toEqual([0, 1]);
  });
});
