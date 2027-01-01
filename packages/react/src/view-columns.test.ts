import { describe, expect, it, vi } from 'vitest';
import { GridController } from './controller.js';
import type { FormatMatch } from './index.js';

function table() {
  const c = new GridController({ rowCount: 0, colCount: 0 });
  c.setData([
    ['A', 0, '2024-01-10'], ['B', 30, '2024-03-28'], ['A', 30, '2024-02-29'],
    ['B', 60, '2024-02-01'], ['C', null, null], ['C', 90, '2025-01-01'],
  ]);
  return c;
}

const visible = (c: GridController) => Array.from({ length: c.getRowCount() }, (_, row) => c.getPhysicalRow(row));

describe('controller auto filters', () => {
  it('intersects typed values with conditions and keeps checkboxes independent', () => {
    const c = table();
    expect(c.getColumnAutoFilter(0)).toBeNull();
    const selected = [0, 30, 90];
    c.setColumnAutoFilter(1, { values: selected, conditions: [{ kind: 'number', op: 'gte', value: 30 }] });
    selected.push(60);
    expect(visible(c)).toEqual([1, 2, 5]);
    expect(c.getColumnAutoFilter(1)?.values).toEqual([0, 30, 90]);
    expect(c.columnFacets(1).filter(choice => choice.selected).map(choice => choice.value)).toEqual([0, 30, 90]);
    c.setColumnAutoFilter(2, { conditions: [{ kind: 'month', value: 2 }] });
    expect(visible(c)).toEqual([2]);
    expect(c.columnFacets(1)).toEqual([
      { value: 30, label: '30', selected: true, count: 1 },
      { value: 60, label: '60', selected: false, count: 1 },
    ]);
    expect(c.columnFacets(2).every(choice => choice.selected)).toBe(true);
    c.moveColumn(1, 0);
    c.hideColumn(1);
    expect(c.getColumnAutoFilter(0)?.values).toEqual([0, 30, 90]);
    c.setColumnAutoFilter(0, null);
    expect(visible(c)).toEqual([2, 3]);
    c.setColumnAutoFilter(1, {});
    expect(c.hasColumnFilter(1)).toBe(false);
    expect(c.getRowCount()).toBe(6);
  });

  it('reads physical display labels, keeps values typed and does not persist filter text', () => {
    const c = table();
    c.setDisplayOverride((r, col) => col === 1 && r < 4 ? 'Private*' : null);
    c.setColumnAutoFilter(1, { conditions: [{ kind: 'text', op: 'equals', text: 'Private~*' }] });
    expect(visible(c)).toEqual([0, 1, 2, 3]);
    const choices = c.columnFacets(1).filter(item => item.label === 'Private*');
    expect(choices.map(item => [item.value, item.count])).toEqual([[0, 1], [30, 2], [60, 1]]);
    expect(JSON.stringify(c.captureViewState())).not.toContain('Private');
    c.setColumnFacetSelection(1, [30]);
    expect(c.getColumnAutoFilter(1)).toEqual({ values: [30] });
    expect(visible(c)).toEqual([1, 2]);
    c.selection.selectAll();
    expect(c.copySelection()).toEqual([['B','Private*','2024-03-28'],['A','Private*','2024-02-29']]);
    c.setColumnFacetSelection(1, null);
    expect(c.getColumnAutoFilter(1)).toBeNull();
    c.setColumnAutoFilter(1, { values: [] });
    expect(c.getRowCount()).toBe(0);
    c.clearFilters();
    expect(c.getRowCount()).toBe(6);
  });

  it('ranks the original population, re-evaluates edits and clears filters separately from sort', () => {
    const c = table();
    c.setColumnSetFilter(0, ['A']);
    c.setColumnAutoFilter(1, { conditions: [{ kind: 'rank', position: 'top', count: 2 }] });
    expect(c.getRowCount()).toBe(0);
    expect(c.columnFacets(0).map(item => item.value)).toEqual(['B', 'C']);
    c.setColumnAutoFilter(0, null);
    c.toggleSort(1);
    expect(visible(c)).toEqual([3, 5]);
    c.setCellText(0, 1, '5');
    c.reapplyView();
    expect(visible(c)).toEqual([1, 2, 5]);
    expect(c.aggregateColumn(1, 'sum')).toBe(150);
    c.clearFilters();
    expect(c.getSortDirection(1)).toBe('asc');
    expect(c.getRowCount()).toBe(6);
  });

  it('offers formats from the other-filter population and checks physical cell styles once per row', () => {
    const c = table();
    c.setIconSet(1, 'traffic');
    const meta = vi.fn((row: number, col: number) => col === 1 && row < 2 ? { color: '#fff', background: '#333' } : null);
    c.setCellMetaProvider(meta);
    c.conditionalFormat.addRule({ kind: 'gt', value: 20, style: { color: '#f00', icon: 'high' } });
    c.setColumnSetFilter(0, ['A', 'C']);
    const get = vi.spyOn(c.engine, 'getValue');
    const facets = c.columnFormatFacets(1);
    expect(get.mock.calls.filter(([p]) => p.col === 1)).toHaveLength(6);
    expect(meta).toHaveBeenCalledTimes(4);
    expect(facets).toEqual([
      { kind: 'background', value: '#333', count: 1 },
      { kind: 'color', value: '#fff', count: 1 },
      { kind: 'icon', value: 'traffic:0:3', count: 1 },
      { kind: 'color', value: '#f00', count: 2 },
      { kind: 'icon', value: 'traffic:1:3', count: 1 },
      { kind: 'icon', value: 'traffic:2:3', count: 1 },
    ]);
    const select = (format: FormatMatch) => c.setColumnAutoFilter(1, { format });
    select({ kind: 'icon', value: 'traffic:1:3' });
    expect(visible(c)).toEqual([2]);
    select({ kind: 'background', value: '#333' });
    expect(visible(c)).toEqual([0]);
    select({ kind: 'color', value: '#f00' });
    expect(visible(c)).toEqual([2, 5]);
    c.setDataBar(1, '#000');
    expect(c.columnFormatFacets(1)).toContainEqual({ kind: 'icon', value: 'high', count: 2 });
    c.setColorScale(1, ['#000000', '#ffffff']);
    c.conditionalFormat.clear();
    c.conditionalFormat.addRule({ kind: 'eq', value: 30, style: { background: '#aa0' } });
    expect(c.columnFormatFacets(1)).toContainEqual({ kind: 'background', value: '#aa0', count: 1 });
    c.clearColumnVisual(1);
    c.setCellMetaProvider(null);
    c.conditionalFormat.clear();
    c.runSearch('30');
    expect(c.columnFormatFacets(1)).toEqual([]);
  });

  it('returns legacy editor conditions without modifying the active comparison', () => {
    const c = table();
    c.setColumnFilter(0, [{ kind: 'in', values: ['A'] }]);
    expect(c.getColumnAutoFilter(0)).toEqual({ values: ['A'] });
    expect(visible(c)).toEqual([0, 2]);
    for (const kind of ['gt', 'gte', 'lt', 'lte'] as const) {
      c.setColumnFilter(1, [{ kind, value: 30 }]);
      expect(c.getColumnAutoFilter(1)?.conditions).toEqual([{ kind: 'number', op: kind, value: 30 }]);
    }
    c.setColumnFilter(0, [{ kind: 'notContains', text: 'x' }]);
    expect(c.getColumnAutoFilter(0)?.conditions).toEqual([{ kind: 'text', op: 'notContains', text: 'x', source: 'raw' }]);
    c.setColumnFilter(1, [{ kind: 'between', min: 0, max: 30 }, { kind: 'gte', value: 60 }], 'or');
    expect(c.getColumnAutoFilter(1)).toEqual({
      conditions: [{ kind: 'number', op: 'between', value: 0, end: 30 }, { kind: 'number', op: 'gte', value: 60 }],
      conjunction: 'or',
    });
    c.setColumnFilter(1, [{ kind: 'empty' }, { kind: 'notEmpty' }]);
    expect(c.getColumnAutoFilter(1)?.conditions).toEqual([{ kind: 'empty' }, { kind: 'notEmpty' }]);
    c.setColumnFilter(1, [{ kind: 'equals', value: 30 }]);
    expect(c.getColumnAutoFilter(1)?.conditions).toEqual([{ kind: 'number', op: 'equals', value: 30 }]);
    c.setColumnFilter(0, [{ kind: 'notEquals', value: '*' }, { kind: 'contains', text: '~?' }]);
    expect(c.getColumnAutoFilter(0)?.conditions).toEqual([
      { kind: 'text', op: 'notEquals', text: '~*', caseSensitive: true, source: 'raw' },
      { kind: 'text', op: 'contains', text: '~~~?', source: 'raw' },
    ]);
    c.setColumnFilter(0, [{ kind: 'equals', value: true }]);
    expect(c.getColumnAutoFilter(0)).toBeNull();
    c.setColumnFilter(0, [{ kind: 'in', values: ['A'] }, { kind: 'empty' }]);
    expect(c.getColumnAutoFilter(0)).toBeNull();
    c.setColumnFilter(0, [{ kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }]);
    expect(c.getColumnAutoFilter(0)).toBeNull();
    expect(c.hasColumnFilter(0)).toBe(true);
    c.setColumnAutoFilter(0, null);
    expect(visible(c)).toEqual([1, 2]);
  });

  it('validates a replacement before applying and never retargets pending drafts', () => {
    const c = table();
    c.beginEdit(0, 1, '500');
    c.setColumnAutoFilter(0, { values: ['B'] });
    expect(c.getEdit()).toBeNull();
    c.commitEdit();
    expect(visible(c)).toEqual([1, 3]);
    expect(c.getValue(0, 1)).toBe(30);
    const before = c.getColumnAutoFilter(0);
    for (const col of [-1, 3, 0.25, NaN]) expect(() => c.setColumnAutoFilter(col, null)).toThrow(RangeError);
    expect(() => c.setColumnAutoFilter(0, { conditions: [{ kind: 'rank', position: 'top', count: 0 }] })).toThrow();
    c.setDisplayOverride(() => { throw Error('format error'); });
    expect(() => c.setColumnAutoFilter(0, { conditions: [{ kind: 'text', op: 'equals', text: 'x' }] })).toThrow('format error');
    expect(c.getColumnAutoFilter(0)).toEqual(before);
    expect(visible(c)).toEqual([1, 3]);
    c.beginEdit(1, 1, '700');
    c.reapplyView();
    expect(c.getEdit()?.draft).toBe('700');
  });
});
