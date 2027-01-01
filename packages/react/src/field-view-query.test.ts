import { describe, expect, it, vi } from 'vitest';
import { GridController, queryRowIndices, type FieldViewQuery } from './index.js';

const fields = ['name', 'price', 'area'];
const records = [
  { name: 'Oranges', price: 400, area: 'West' },
  { name: 'Pears', price: 300, area: 'East' },
  { name: 'Apples', price: 300, area: 'East' },
  { name: 'Grapes', price: 600, area: 'East' },
];
const preset: FieldViewQuery = {
  filters: [{ field: 'price', filter: { conditions: [{ kind: 'number', op: 'gte', value: 300 }] } }],
  sort: [{ field: 'price', direction: 'desc' }, { field: 'name', direction: 'asc' }],
};
const make = () => new GridController({ rowCount: 0, colCount: 0 });
const order = (grid: GridController) => Array.from({ length: grid.getRowCount() }, (_, i) => grid.getPhysicalRow(i));

describe('field presets on a grid', () => {
  it('applies once after movement, retains a hidden filter and copies the displayed order', () => {
    const grid = make();
    grid.setRecords(records, fields);
    grid.applyColumnDefs(fields.map(field => ({ headerName: 'Same caption', field })));
    grid.setColumnFormat(1, '#,##0.00');
    grid.setColumnSetFilter(2, ['East']);
    grid.hideColumn(2);
    grid.moveColumn(1, 0);
    const changed = vi.fn();
    grid.on('change', changed);
    grid.applyFieldViewQuery(preset);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(order(grid)).toEqual([3, 2, 1]);
    expect(grid.getSortConfigs()).toEqual([{ col: 0, direction: 'desc' }, { col: 1, direction: 'asc' }]);
    grid.selection.selectAll();
    expect(grid.copySelection()).toEqual([['600.00', 'Grapes'], ['300.00', 'Apples'], ['300.00', 'Pears']]);
    grid.applyFieldViewQuery({ sort: [], replaceFilters: true });
    expect(order(grid)).toEqual([0, 1, 2, 3]);
    expect(grid.getColumnAutoFilter(0)).toBeNull();
  });

  it('refuses stale names, hidden or excluded fields and incomplete host lists before a partial reset', () => {
    const grid = make();
    grid.setRecords(records, fields);
    grid.setColumnSetFilter(2, ['East']);
    grid.hideColumn(2);
    grid.applyFieldViewQuery(preset);
    const changed = vi.fn();
    grid.on('change', changed);
    const get = vi.spyOn(grid.engine, 'getValue');
    for (const field of ['area', 'Price', 'missing']) {
      expect(() => grid.applyFieldViewQuery({
        replaceFilters: true, sort: [{ field, direction: 'asc' }],
      })).toThrow(TypeError);
      expect(() => grid.applyFieldViewQuery({ filters: [{ field, filter: null }] })).toThrow(TypeError);
    }
    for (const explicit of [['name', 'price'], ['price', 'name', 'area'], ['name', null, 'area']]) {
      expect(() => grid.applyFieldViewQuery(preset, explicit)).toThrow(TypeError);
    }
    expect(get).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(order(grid)).toEqual([3, 2, 1]);
  });

  it('never remembers a removed or duplicate field and accepts explicit matrix columns', () => {
    const grid = make();
    grid.setRecords(records, fields);
    grid.setRecords(records, ['area', 'name', 'area']);
    expect(() => grid.applyFieldViewQuery({ sort: [{ field: 'area', direction: 'asc' }] })).toThrow(TypeError);
    grid.setRecords(records, ['name', 'price', '']);
    expect(() => grid.applyFieldViewQuery({ sort: [{ field: 'area', direction: 'asc' }] })).toThrow(TypeError);
    grid.applyColumnDefs([{ headerName: 'N', field: 'name' }, { headerName: 'P', field: 'price' }, { headerName: '' }]);
    grid.setColCount(1);
    grid.setColCount(3);
    expect(() => grid.applyFieldViewQuery(preset)).toThrow(TypeError);
    const matrix = make();
    matrix.setData(records.map(record => [record.name, record.price, record.area]));
    matrix.moveColumn(2, 0);
    matrix.applyFieldViewQuery(preset, ['name', 'price', null]);
    expect(order(matrix)).toEqual(queryRowIndices(records, fields, preset));
  });
});
