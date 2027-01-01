import { filterDateKey, queryRowIndices, type DateSystem, type FieldViewQuery, type TextNormalization } from '@ai-path/tb-data';
import { prepareSpreadsheetText } from '@ai-path/tb-io';

export const revision = 'receipts-2024-04';
const names = [
  ['東商店', 'あずま しょうてん'], ['東商店', 'ヒガシ ショウテン'], ['Ａ青果', 'Ａセイカ'],
  ['a青果', 'aせいか'], ['あおい　工房', 'あおい こうぼう'], ['ｱｵｲ工房', 'ｱｵｲｺｳﾎﾞｳ'],
] as const;
const dates = ['2023-04-01', '2023-12-31', '2024-02-29', '2024-03-31', '2024-04-01', 0, 60, 45382] as const;
const source = dates.flatMap((date, month) => names.map(([name, reading], index) => ({
  code: String(1 + month * names.length + index).padStart(5, '0'), name, reading, date,
  state: ['入金済', '確認中', ''][index % 3]!,
  amount: (index - 1) * (1200 + month * 125),
})));
const fields = ['code', 'name', 'reading', 'date', 'state', 'amount'];

export interface Query {
  text: string;
  target: 'code' | 'name' | 'reading';
  order: 'name' | 'reading' | 'date' | 'code';
  width: boolean;
  kana: boolean;
  spaces: NonNullable<TextNormalization['spaces']>;
  sensitive: boolean;
  fiscalStart: number;
  calendar: DateSystem;
  period: 'all' | 'thisYear' | 'thisQuarter';
}

export const defaults: Query = {
  text: '', target: 'name', order: 'reading', width: true, kana: true, spaces: 'ignore',
  sensitive: false, fiscalStart: 4, calendar: 'excel1900', period: 'all',
};

export function validQuery(input: unknown): input is Query {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== Object.keys(defaults).length) return false;
  const q = input as Query;
  return typeof q.text === 'string' && q.text.length <= 64 &&
    ['code', 'name', 'reading'].includes(q.target) && ['name', 'reading', 'code', 'date'].includes(q.order) &&
    ['preserve', 'trim', 'collapse', 'ignore'].includes(q.spaces) &&
    [q.width, q.kana, q.sensitive].every(value => typeof value === 'boolean') &&
    ['excel1900', 'excel1904', 'gregorian'].includes(q.calendar) &&
    Number.isInteger(q.fiscalStart) && q.fiscalStart >= 1 && q.fiscalStart <= 12 &&
    ['all', 'thisYear', 'thisQuarter'].includes(q.period);
}

export function report(q: Query) {
  const normalize = { width: q.width, kana: q.kana, spaces: q.spaces };
  const filters: NonNullable<FieldViewQuery['filters']>[number][] = [];
  if (q.text) filters.push({ field: q.target, filter: { conditions: [{
    kind: 'text', text: q.text, op: 'contains', source: 'raw', normalize, caseSensitive: q.sensitive,
  }] } });
  if (q.period !== 'all') filters.push({ field: 'date', filter: { conditions: [{
    kind: 'period', period: q.period, fiscalStart: q.fiscalStart, dateSystem: q.calendar,
  }] } });
  const query: FieldViewQuery = {
    filters,
    sort: q.order === 'date'
      ? [{ field: 'date', direction: 'asc', mode: 'date', dateSystem: q.calendar }]
      : [{ field: q.order, direction: 'asc', mode: 'text', caseSensitive: q.sensitive, normalize }],
  };
  const indices = queryRowIndices(source, fields, query, { today: '2024-03-31' });
  const rows = indices.map(index => {
    const row = source[index]!;
    return { ...row, rawDate: String(row.date), day: filterDateKey(row.date, q.calendar) ?? '対象外' };
  });
  const states = [...new Set(rows.map(row => row.state))].map(state => {
    const matches = rows.filter(row => row.state === state);
    return { state: state || '（空欄）', count: matches.length, amount: matches.reduce((sum, row) => sum + row.amount, 0) };
  });
  const total = states.reduce((sum, item) => sum + item.amount, 0);
  const lines = [['伝票番号', '取引先', 'ふりがな', '原文', '暦日', '状態', '金額（円）'],
    ...rows.map(row => [row.code, row.name, row.reading, row.rawDate, row.day, row.state, row.amount.toLocaleString('ja-JP')])];
  const csv = prepareSpreadsheetText(lines, { destination: 'excel' }).text!;
  return { revision, rows, states, total, csv };
}
