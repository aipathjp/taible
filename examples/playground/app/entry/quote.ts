import type { ColumnDef } from '@ai-path/tb-core';
import { GridController } from '@ai-path/tb-react';

export const items = [
  { key: 'paper-small', label: '上質紙', detail: 'A4' },
  { key: 'paper-large', label: '上質紙', detail: 'A3' },
  { key: 'card', label: '厚紙', detail: 'A4' },
  { key: 'film', label: '透明シート', detail: 'A3' },
];

export const columns: ColumnDef[] = [
  {
    headerName: '品目', field: 'item', type: 'text', copyPolicy: 'display',
    codec: {
      format: key => items.find(item => item.key === key)?.label ?? '',
      parse: text => {
        const matches = items.filter(item => item.label === text);
        if (!matches.length) return { kind: 'invalid' };
        if (matches.length === 1) return { kind: 'value', value: matches[0]!.key };
        return {
          kind: 'choose',
          choices: matches.map(item => ({ value: item.key, label: item.label + ' ' + item.detail })),
        };
      },
    },
  },
  {
    headerName: '数量', field: 'units', type: 'number', align: 'right', emptyValue: 0,
    review: {
      mode: 'block',
      async validate(value, _, signal) {
        const { validQuantity } = await import('./rules');
        return !signal.aborted && validQuantity(value);
      },
    },
  },
  {
    headerName: '単価', field: 'price', type: 'number', format: '#,##0', align: 'right', copyPolicy: 'plainValue',
    emptyValue: null, review: { mode: 'warn', validate: price => price === null || Number(price) <= 5000 },
  },
  { headerName: '小計', field: 'total', type: 'number', format: '#,##0', align: 'right', copyPolicy: 'formula' },
  { headerName: '備考', field: 'note', type: 'text', preserveText: true, emptyValue: '' },
  { headerName: '処理番号', field: 'ticket', editable: false, copyPolicy: 'noCopy' },
  { headerName: '確認欄', field: 'review', copyPolicy: 'redact' },
  { headerName: '制限欄', field: 'private', copyPolicy: 'deny' },
];
export const sizing = { rules: {
  item: 'name', units: 'status', price: 'amount', total: 'amount', note: 'name',
  ticket: 'code', review: 'status', private: 'status',
} } as const;

export function makeQuote() {
  const c = new GridController({
    rowCount: 4, colCount: columns.length, formulaPolicy: 'literal',
    clipboardLimits: { maxRows: 12, maxColumns: 8, maxCells: 64, maxCellChars: 200, maxInputBytes: 4096, maxBytes: 2048 },
    formulaAccess: { columns: [3], ranges: [{ top: 0, left: 1, bottom: 3, right: 2 }] },
  });
  c.applyColumnDefs(columns);
  c.setSummaryRows([{ label: '合計', cells: { total: 'sum' } }]);
  c.setData([
    ['paper-small', 2, 1250, '=B1*C1', '0123', 'Q-301', 18, 'x1'],
    ['card', 3, 890, '=B2*C2', '=A1', 'Q-302', 12, 'x2'],
    ['film', 5, 2380, '=B3*C3', '', 'Q-303', 19, 'x3'],
    ['paper-large', 1, 1810, '=B4*C4', '手配中', 'Q-304', 32, 'x4'],
  ]);
  c.setColumnValidator(2, value => value === null || Number(value) >= 0);
  return c;
}
