import { describe, expect, it, vi } from 'vitest';
import { GridController, validateViewQuery, type ViewQuery } from './index.js';

function table() {
  const c = new GridController({ rowCount: 0, colCount: 0 });
  c.setData([['C', 40, 1], ['B', 20, 2], ['A', 20, 2], ['A', 10, 1], ['B', null, 2], ['C', 30, 2]]);
  return c;
}

function order(c: GridController) {
  return Array.from({ length: c.getRowCount() }, (_, i) => c.getPhysicalRow(i));
}

const view: ViewQuery = {
  filters: [{ col: 2, filter: { values: [2] } }, { col: 1, filter: { conditions: [{ kind: 'number', op: 'gte', value: 20 }] } }],
  sort: [{ col: 1, direction: 'desc' }, { col: 0, direction: 'asc' }],
};

describe('compound view changes', () => {
  it('notifies only after every column and sort is applied and the displayed clipboard matches', () => {
    const c = table();
    const state = vi.fn();
    const events: number[][] = [];
    c.on('viewstate', state);
    c.on('change', () => events.push(order(c)));
    c.applyViewQuery({});
    c.applyViewQuery({ filters: [], replaceFilters: false });
    expect(events).toEqual([]);
    c.applyViewQuery(validateViewQuery(view, c.getColCount()));
    expect(events).toEqual([[5, 2, 1]]);
    expect(c.getSortConfigs()).toEqual(view.sort);
    expect(c.getColumnAutoFilter(2)).toEqual({ values: [2] });
    expect(state).toHaveBeenCalledTimes(1);
    c.applyViewQuery({ filters: [{ col: 0, filter: { values: ['A'] } }] });
    expect(order(c)).toEqual([2]);
    expect(state).toHaveBeenCalledTimes(1);
    c.applyViewQuery({ filters: [{ col: 0, filter: null }, { col: 1, filter: {} }] });
    expect(order(c)).toEqual([5, 2, 1, 4]);
    c.selection.selectAll();
    expect(c.copySelection()).toEqual([['C', '30', '2'], ['A', '20', '2'], ['B', '20', '2'], ['B', '', '2']]);
    c.applyViewQuery({ sort: [] });
    expect(order(c)).toEqual([1, 2, 4, 5]);
    c.applyViewQuery({ replaceFilters: true });
    expect(order(c)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('preserves legacy and hidden filters until replacement and maps all visual indices together', () => {
    const c = table();
    c.setColumnFilter(2, [{ kind: 'equals', value: 2 }]);
    c.hideColumn(2);
    c.moveColumn(1, 0);
    c.applyViewQuery({ filters: [{ col: 0, filter: { values: [10, 20] } }], sort: [{ col: 1, direction: 'asc' }] });
    expect(order(c)).toEqual([2, 1]);
    expect(() => c.applyViewQuery({ filters: [{ col: 2, filter: null }] })).toThrow(TypeError);
    c.applyViewQuery({ replaceFilters: true, filters: [{ col: 1, filter: { values: ['B', 'A'] } }] });
    expect(order(c)).toEqual([2, 3, 1, 4]);
    c.showColumn(2);
    expect(c.getColumnAutoFilter(2)).toBeNull();
    expect(c.getColumnAutoFilter(0)).toBeNull();
    c.setData([['B', 0, 0], ['A', 1, 1], ['C', 2, 2]]);
    expect(order(c)).toEqual([1, 0]);
  });

  it('rejects the entire query before reads and keeps previous filters and sort on later evaluation failure', () => {
    const c = table();
    c.applyViewQuery(view);
    c.setDisplayOverride(() => { throw new Error('unavailable'); });
    const changed = vi.fn();
    c.on('change', changed);
    c.on('viewstate', changed);
    const read = vi.spyOn(c.engine, 'getValue');
    const clear = { replaceFilters: true, filters: [{ col: 1, filter: null }] };
    expect(() => c.applyViewQuery({ ...clear, sort: [{ col: 3, direction: 'desc' }] })).toThrow(TypeError);
    expect(() => c.applyViewQuery({ ...clear, filters: [{ col: 1, filter: { values: [Infinity] } }], sort: [] })).toThrow(TypeError);
    expect(read).not.toHaveBeenCalled();
    expect(() => c.applyViewQuery({ ...clear, sort: [{ col: 0, direction: 'asc', mode: 'display' }] })).toThrow('unavailable');
    expect(changed).not.toHaveBeenCalled();
    expect(order(c)).toEqual([5, 2, 1]);
    expect(c.getSortConfigs()).toEqual(view.sort);
    expect(c.getColumnAutoFilter(2)).toEqual({ values: [2] });
    expect(c.getColumnAutoFilter(1)).toEqual(view.filters![1]!.filter);
  });

  it('groups every matching fill including empty cells, with blanks last only within value ties', () => {
    const c = table();
    c.setCellMetaProvider(row => ({ background: [0, 2, 3, 4].includes(row) ? '#f00' : '#eee' }));
    const format = { kind: 'background', value: '#f00' } as const;
    c.applyViewQuery({ filters: [{ col: 1, filter: { format } }] });
    const matching = order(c);
    expect(matching).toEqual([0, 2, 3, 4]);
    c.applyViewQuery({ replaceFilters: true, sort: [{ col: 1, direction: 'asc', format }] });
    expect(order(c)).toEqual([...matching, 1, 5]);
    c.applyViewQuery({ sort: [{ col: 1, direction: 'desc', format }] });
    expect(order(c)).toEqual([1, 5, ...matching]);
    c.applyViewQuery({ sort: [{ col: 1, direction: 'asc', format }, { col: 1, direction: 'asc' }] });
    expect(order(c)).toEqual([3, 2, 0, 4, 1, 5]);
    c.setSortConfigs([{ col: 1, direction: 'desc' }]);
    expect(order(c)).toEqual([0, 5, 1, 2, 3, 4]);
  });

  it('matches separate changes on a large table with one read per overlapping cell and a single visible result', () => {
    const c = table();
    const n = 12_000;
    c.setData(Array.from({ length: n }, (_, row) => [row % 13, row % 41, row % 3]));
    for (const entry of view.filters!) c.setColumnAutoFilter(entry.col, entry.filter);
    c.setSortConfigs(view.sort!);
    const expected = order(c);
    c.clearView();
    const changed = vi.fn();
    c.on('change', changed);
    const read = vi.spyOn(c.engine, 'getValue');
    c.applyViewQuery(view);
    expect(order(c)).toEqual(expected);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(read.mock.calls.filter(([p]) => p.col === 1)).toHaveLength(n);
  });
});
