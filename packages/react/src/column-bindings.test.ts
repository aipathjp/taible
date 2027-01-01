import { describe, expect, it } from 'vitest';
import { GridController } from './controller.js';

function grid() {
  return new GridController({ rowCount: 0, colCount: 0 });
}

function row(c: GridController, index: number) {
  return Array.from({ length: c.getColCount() }, (_, col) => c.getValue(index, col));
}

describe('replacing physical field bindings', () => {
  it('does not aggregate or accept row values by an old name after setRecords', () => {
    const c = grid();
    c.setRecords([{ amount: 300 }], ['amount']);
    c.setSummaryRows([{ cells: { amount: 'sum', total: 'sum' } }, { cells: { amount: 'sum' } }]);
    expect(c.getSummaryDisplay(1, 0)).toBe('300');
    c.setRecords([{ total: 901 }], ['total']);
    expect(c.getSummaryDisplay(1, 0)).toBe('');
    expect(c.getSummaryDisplay(0, 0)).toBe('901');
    c.insertRow(1, { amount: 789 });
    c.insertRow(2, { total: 444 });
    expect(row(c, 1)).toEqual([null]);
    expect(row(c, 2)).toEqual([444]);
    expect(c.getSummaryDisplay(0, 0)).toBe('1345');
    c.setRecords([{ amount: 3 }], ['amount']);
    c.insertRow(1, { amount: 4, total: 999 });
    expect(c.getSummaryDisplay(1, 0)).toBe('7');
  });

  it('replaces the complete field list for column definitions, including unnamed and omitted slots', () => {
    const c = grid();
    c.setData([[1, 2, 3]]);
    c.applyColumnDefs(['a', 'b', 'c'].map(field => ({ field, headerName: field })));
    c.setSummaryRows([{ cells: { a: 'sum', b: 'sum', c: 'sum' } }]);
    expect(c.getSummaryDisplay(0, 1)).toBe('2');
    c.applyColumnDefs([{ field: 'next', headerName: 'a' }, { headerName: 'b' }]);
    for (const col of [0, 1, 2]) expect(c.getSummaryDisplay(0, col)).toBe('');
    c.insertRow(1, { next: 7, a: 5, b: 6, c: 10 });
    expect(row(c, 1)).toEqual([7, null, null]);
    c.applyColumnDefs([]);
    c.insertRow(2, { next: 8 });
    expect(row(c, 2)).toEqual([null, null, null]);
  });

  it('forgets removed names on shrink without discarding stored data or unaffected columns', () => {
    const c = grid();
    c.setRecords([{ a: 1, b: 2, c: 3 }], ['a', 'b', 'c']);
    c.setSummaryRows([{ cells: { a: 'sum', b: 'sum', c: 'sum' } }, { cells: { 1: 'sum' } }]);
    c.setColCount(1);
    c.setColCount(3);
    expect(row(c, 0)).toEqual([1, 2, 3]);
    expect(c.getSummaryDisplay(0, 0)).toBe('1');
    expect(c.getSummaryDisplay(0, 1)).toBe('');
    expect(c.getSummaryDisplay(0, 2)).toBe('');
    expect(c.getSummaryDisplay(1, 1)).toBe('2');
    c.insertRow(1, { a: 4, b: 5, c: 6 });
    expect(row(c, 1)).toEqual([4, null, null]);
    c.setColCount(0);
    c.setColCount(1);
    c.insertRow(2, { a: 7 });
    expect(row(c, 2)).toEqual([null]);
  });

  it('never registers an out-of-range descriptor or retains missing names when resizing is disabled', () => {
    const c = grid();
    c.setRecords([{ a: 1, b: 2 }], ['a', 'b']);
    c.setRecords([{ a: 3 }], ['a'], { resize: false });
    c.insertRow(1, { a: 4, b: 5 });
    expect(row(c, 1)).toEqual([4, null]);
    c.setRecords([{ a: 6, b: 7 }], ['a', 'b', 'extra'], { resize: false });
    c.setColCount(3);
    c.insertRow(2, { a: 1, b: 2, extra: 3 });
    expect(row(c, 2)).toEqual([1, 2, null]);
    c.setCellText(0, 2, '5');
    c.setSummaryRows([{ cells: { extra: 'max' } }]);
    expect(c.getSummaryDisplay(0, 2)).toBe('');
    expect(() => c.applyFieldViewQuery({ sort: [{ field: 'extra', direction: 'asc' }] })).toThrow();
  });

  it('keeps named columns usable when the incoming record omits their values', () => {
    const c = grid();
    c.setRecords([{ qty: 7, note: 'old' }], ['qty', 'note']);
    c.setRecords([{ qty: null }, { note: 'pending' }], ['qty', 'note']);
    expect(row(c, 0)).toEqual([null, null]);
    expect(row(c, 1)).toEqual([null, 'pending']);
    c.insertRow(2, { qty: 8, note: 'ready' });
    expect(row(c, 2)).toEqual([8, 'ready']);
  });

  it('keeps the schema of an empty import for the first insertion and treats empty slots as unassigned', () => {
    const c = grid();
    c.setRecords([{ old: 2 }], ['old']);
    c.setRecords([], ['total', '']);
    expect([c.getRowCount(), c.getColCount()]).toEqual([0, 2]);
    c.insertRow(0, { total: 3, old: 9, '': 5 });
    expect(row(c, 0)).toEqual([3, null]);
    c.setRecords([{ '': 123, code: '003' }], [{}, { field: 'code', preserveText: true }]);
    expect(row(c, 0)).toEqual([null, '003']);
    c.insertRow(1, { code: '004', total: 99 });
    expect(row(c, 1)).toEqual([null, '004']);
    c.setRecords([], []);
    expect([c.getRowCount(), c.getColCount()]).toEqual([0, 0]);
  });

  it('does not guess among duplicate names, even after hiding one, and resolves the surviving slot after removal', () => {
    const c = grid();
    c.setRecords([{ qty: 3 }], ['qty', 'qty', 'qty']);
    c.setSummaryRows([{ cells: { qty: 'sum' } }, { cells: { 2: 'sum' } }]);
    for (const col of [0, 1, 2]) expect(c.getSummaryDisplay(0, col)).toBe('');
    expect(c.getSummaryDisplay(1, 2)).toBe('3');
    c.insertRow(1, { qty: 42 });
    expect(row(c, 1)).toEqual([null, null, null]);
    c.applyColumnDefs([{ headerName: 'First', field: 'qty' }, { headerName: 'Second', field: 'qty' }]);
    c.hideColumn(1);
    expect(c.getSummaryDisplay(0, 0)).toBe('');
    c.insertRow(2, [7, 8, 9]);
    c.showAllColumns();
    expect(row(c, 2)).toEqual([7, 8, 9]);
    c.setColCount(1);
    expect(c.getSummaryDisplay(0, 0)).toBe('10');
    c.insertRow(3, { qty: 4 });
    expect(row(c, 3)).toEqual([4]);
    c.setColCount(3);
    expect(c.getSummaryDisplay(0, 0)).toBe('14');
  });

  it('keeps numeric summary keys physical and record keys named after a move and a hide', () => {
    const c = grid();
    c.setRecords([{ '0': 20, total: 4 }], ['total', '0']);
    c.setSummaryRows([{ cells: { '0': 'sum', 1: 'max' } }, { cells: { total: 'sum' } }]);
    c.moveColumn(0, 2);
    expect(c.getSummaryDisplay(0, 0)).toBe('20');
    expect(c.getSummaryDisplay(0, 1)).toBe('4');
    c.hideColumn(1);
    c.insertRow(1, { total: 8, '0': 21 });
    c.showAllColumns();
    expect(row(c, 1)).toEqual([21, 8]);
    expect(c.getSummaryDisplay(1, 1)).toBe('12');
  });

  it('keeps current masks and edit restrictions and never seeds the replacement through an old field', () => {
    const c = grid();
    c.setRecords([{ amount: 300 }], ['amount']);
    c.setSummaryRows([{ cells: { amount: 'sum' } }, { cells: { total: 'sum' } }]);
    c.applyColumnDefs([{ headerName: 'Total', field: 'total', editable: false, copyPolicy: 'deny' }]);
    c.setRecords([{ total: 901 }], ['total']);
    expect(c.getSummaryDisplay(1, 0)).toBe('');
    expect(c.getValue(0, 0)).toBeNull();
    c.insertRow(1, { amount: 789 });
    expect(c.engine.getContent({ row: 1, col: 0 })).toBeNull();
    c.applyColumnDefs([{ headerName: 'Total', field: 'total', editable: false }]);
    expect(c.isCellEditable(0, 0)).toBe(false);
    expect(c.getSummaryDisplay(0, 0)).toBe('');
    expect(c.getSummaryDisplay(1, 0)).toBe('901');
  });

  it('leaves old bindings intact when reading a replacement record or field fails', () => {
    const c = grid();
    c.setRecords([{ qty: 12 }], ['qty']);
    c.setSummaryRows([{ cells: { qty: 'sum' } }, { cells: { other: 'sum' } }]);
    const invalid = { get other(): number { throw new Error('Cannot read field'); } };
    expect(() => c.setRecords([invalid], ['other'])).toThrow('Cannot read field');
    expect(c.getSummaryDisplay(0, 0)).toBe('12');
    expect(c.getSummaryDisplay(1, 0)).toBe('');
    c.applyColumnDefs([{ field: 'qty', headerName: 'Q', copyPolicy: 'redact' }]);
    expect(() => c.applyColumnDefs([{
      headerName: 'Other', get field(): string { throw new Error('Cannot read name'); },
    }])).toThrow('Cannot read name');
    expect(c.getDisplay(0, 0)).toBe('•••');
  });

  it('does not return a summary if its rule accessor changes the active field or its visibility', () => {
    const c = grid();
    c.setRecords([{ a: 2, b: 3 }], ['a', 'b']);
    c.setSummaryRows([{ get cells() {
      c.hideColumn(0);
      return { a: 'sum' } as const;
    } }]);
    expect(c.getSummaryDisplay(0, 0)).toBe('');
    c.showAllColumns();
    c.setSummaryRows([{ get cells() {
      c.applyColumnDefs([{ headerName: 'A', field: 'a', copyPolicy: 'deny' }]);
      return { a: 'sum' } as const;
    } }]);
    expect(c.getSummaryDisplay(0, 0)).toBe('');
  });
});
