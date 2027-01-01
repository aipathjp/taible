import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { toClipboardText, type ColumnDef } from '@ai-path/tb-core';
import { GridController, TaibleGrid } from './index.js';

afterEach(cleanup);

const code = { headerName: 'Code', field: 'code', preserveText: true } satisfies ColumnDef;
const price = { headerName: 'Price', field: 'price', type: 'number', format: '#,##0' } satisfies ColumnDef;
const labels = ['0123', 'TRUE', 'FALSE', '48%', '1,000', '0', ' 004 ', '=1+1', '=SEQUENCE(3)'];
const grid = () => new GridController({ rowCount: 0, colCount: 0, formulaPolicy: 'literal' });

describe('text-preserving columns', () => {
  it('loads physical columns, including typed values, blanks and zero, without changing the other column', () => {
    const c = grid();
    const input = [...labels, true, false, 0, 25.5, '', null];
    c.applyColumnDefs([code, price]);
    c.setData(input.map(value => [value, value]));
    expect(input.map((_, row) => c.getValue(row, 0))).toEqual(input.map(v => v === '' ? null : v));
    expect(input.map((_, row) => c.getValue(row, 1))).toEqual([
      123, true, false, .48, 1000, 0, 4, '=1+1', '=SEQUENCE(3)', true, false, 0, 25.5, null, null,
    ]);
    c.setCellText(0, 0, '');
    expect(c.getValue(0, 0)).toBeNull();
    c.setCellText(0, 0, '0');
    expect(c.getValue(0, 0)).toBe('0');
    c.undoLast();
    expect(c.getValue(0, 0)).toBeNull();
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('0123');
    c.redoLast();
    c.redoLast();
    expect(c.getValue(0, 0)).toBe('0');
    c.applyColumnDefs([{ ...code, preserveText: false }, price]);
    c.setCellText(0, 0, '0123');
    expect(c.getValue(0, 0)).toBe(123);
  });

  it('uses the physical column after sorting, hiding and moving for edit, paste, replace, patch and undo', async () => {
    const c = grid();
    c.setRecords([{ code: 'a', price: 50 }, { code: 'b', price: 10 }], [code, price]);
    c.toggleSort(1);
    c.moveColumn(1, 0);
    c.beginEdit(0, 1, '0012');
    c.commitEdit();
    expect(c.engine.getContent({ row: 1, col: 0 })).toBe('0012');
    c.hideColumn(0);
    expect(c.replaceAll('12', '01')).toBe(1);
    expect(c.getValue(0, 0)).toBe('0001');
    c.paste([['48%'], ['TRUE']]);
    expect(c.getValue(0, 0)).toBe('48%');
    expect(c.getValue(1, 0)).toBe('TRUE');
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('0001');
    expect(c.getValue(1, 0)).toBe('a');
    c.redoLast();
    c.paste([['1,000']], 'edit');
    expect(c.getValue(0, 0)).toBe('1,000');
    await expect(c.applyCellPatches([{ row: 0, col: 0, text: '=1+1' }])).resolves.toMatchObject({ applied: 1 });
    expect(c.getDisplay(0, 0)).toBe('=1+1');
    c.setCellReadOnly(0, 0, true);
    c.paste([['=changed']]);
    expect(c.getValue(0, 0)).toBe('=1+1');
  });

  it('supports empty imports, insertion by field or position, undo, removal and reload', () => {
    const c = grid();
    c.setRecords([], [code, price]);
    expect(c.getColCount()).toBe(2);
    c.insertRow(0, { code: '0123', price: '1,234' });
    c.insertRow(1, ['TRUE', '48%']);
    expect(c.getValue(0, 0)).toBe('0123');
    expect(c.getValue(0, 1)).toBe(1234);
    expect(c.getValue(1, 0)).toBe('TRUE');
    expect(c.getValue(1, 1)).toBe(.48);
    c.removeRow(0);
    expect(c.getValue(0, 0)).toBe('TRUE');
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('0123');
    c.setRecords([{ code: '1,000', price: '1,000' }], ['code', 'price']);
    expect(c.getValue(0, 0)).toBe('1,000');
    expect(c.getValue(0, 1)).toBe(1000);
    c.setRecords([], [code, price], { resize: false });
    expect(c.getRowCount()).toBe(1);
    c.setRecords([{ code: '0123' }], [{ field: 'code' }]);
    expect(c.getValue(0, 0)).toBe(123);
  });

  it('keeps labels distinct from calculation permission and applies the active options to literal choices', async () => {
    const trusted = new GridController({ rowCount: 1, colCount: 1 });
    trusted.applyColumnDefs([code]);
    trusted.setCellText(0, 0, '=1+2');
    expect(trusted.getValue(0, 0)).toBe(3);
    trusted.paste([['=5+5']]);
    expect(trusted.getEditText(0, 0)).toBe('=1+2');
    const c = grid();
    c.setRecords([{ code: '001' }], [code]);
    c.setColumnOptions(0, ['=A1', '=A2']);
    c.setColumnPasteParser(0, text => text === 'First' ? '=A1' : text);
    c.paste([['First']]);
    expect(c.getValue(0, 0)).toBe('=A1');
    expect(await c.validation.validate(0, 0, '=A1')).toBe(true);
    expect(await c.validation.validate(0, 0, '=A3')).toBe(false);
    c.paste([['=A3']]);
    expect(c.getValue(0, 0)).toBe('=A1');
    c.beginEdit(0, 0, '=A2');
    c.commitEdit();
    expect(c.getValue(0, 0)).toBe('=A2');
    expect(toClipboardText(c.copySelection())).toBe("'=A2");
    c.paste([["'=A2"]]);
    expect(c.getValue(0, 0)).toBe('=A2');
  });

  it('uses the incoming definitions on the very first controlled render and on every reload', () => {
    const c = grid();
    const columns = [{ headerName: 'Details', children: [price, code, { headerName: 'Unused' }] }];
    const view = render(<TaibleGrid controller={c} rows={[{ code: '0123', price: '4,600' }]} columns={columns} />);
    expect(c.getValue(0, 1)).toBe('0123');
    expect(c.getValue(0, 2)).toBeNull();
    expect(c.getDisplay(0, 0)).toBe('4,600');
    const root = screen.getByTestId('lattica-grid');
    act(() => c.selection.setActive({ row: 0, col: 1 }));
    const clipboardData = new DataTransfer();
    for (const label of labels) {
      clipboardData.setData('text/plain', label);
      fireEvent.paste(root, { clipboardData });
      expect(c.getValue(0, 1)).toBe(label);
      fireEvent.copy(root, { clipboardData });
      expect(clipboardData.getData('text/plain')).toBe(label.startsWith('=') ? "'" + label : label);
    }
    view.rerender(<TaibleGrid controller={c} columns={[code, price]} rows={[{ code: 'TRUE', price: '48%' }]} />);
    expect(c.getValue(0, 0)).toBe('TRUE');
    expect(c.getValue(0, 1)).toBe(.48);
    view.rerender(<TaibleGrid controller={c} columns={[price, code]} rows={[{ code: '0', price: '1,000' }]} />);
    expect(c.getValue(0, 0)).toBe(1000);
    expect(c.getValue(0, 1)).toBe('0');
  });
});
