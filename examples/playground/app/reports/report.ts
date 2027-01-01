import { migrateHeaderMatrix, type ColumnDef, type SummaryRowSpec } from '@ai-path/tb-core';
import { GridController, SessionSaveError, type SessionChange, type PrintReport, type RowGrouping } from '@ai-path/tb-react';

const units = { type: 'number', align: 'right', format: '#,##0', width: 106 } as const;
const fields: ColumnDef[] = [
  { headerName: '製造班', field: 'team', editable: false, width: 108 },
  { headerName: '指図番号', field: 'job', editable: false, type: 'link', width: 126 },
  { headerName: '品目', field: 'name', editable: false, width: 188 },
  { headerName: '計画', field: 'plan', editable: false, ...units },
  { headerName: '実績', field: 'actual', ...units },
  { headerName: '差異', field: 'variance', editable: false, ...units },
  { headerName: '引継ぎ', field: 'note', type: 'text', width: 280, preserveText: true, maxLength: 160 },
  { headerName: '稼働日', field: 'day', editable: false, type: 'date', width: 142, filterable: false },
];
export const fieldNames = fields.map(field => field.field!);

function reportColumns(readOnly: boolean) {
  const definitions = readOnly
    ? fields.map(def => ({ ...def, editable: false, type: def.type === 'link' ? 'text' : def.type }))
    : fields;
  const result = migrateHeaderMatrix(definitions, [
    ['製造班', { label: '作業記録', colspan: 2 }, { label: '生産数（個）', colspan: 3 }, '引継ぎ', '稼働日'],
    definitions.map(({ field, headerName }) => ({
      id: field, label: ['team', 'note', 'day'].includes(field!) ? '' : headerName,
    })),
  ]);
  if (!result.ok) {
    const issue = result.issues[0]!;
    throw new Error('見出しの不整合 ' + (issue.row + 1) + '段 ' + (issue.column + 1) + '列 ' + issue.code);
  }
  return result.columns;
}

export const columns = reportColumns(false);
export const referenceColumns = reportColumns(true);
export const grouping: RowGrouping = {
  columns: [0],
  rowGroupKey: (row, grid) => String(grid.engine.getContent({ row, col: 0 })),
};

export const dates = [
  ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'],
  ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'],
];

export const periods = { all: '全日', first: '月〜水', second: '木〜日' };
export function applyPeriod(grid: GridController, week: number, period: string) {
  const col = grid.view.cols.getVisualIndex(fieldNames.indexOf('day'));
  if (col < 0 || grid.getEdit()) return false;
  const days = dates[week]!;
  const [start, end] = period === 'first' ? [0, 2] : [3, 6];
  grid.setColumnAutoFilter(col, period === 'all' ? null : {
    conditions: [{ kind: 'date', op: 'between', value: days[start!]!, end: days[end!]! }],
  });
  return true;
}

export const noteColumn = 6;
export const actualColumn = 4;
export const totals: SummaryRowSpec[] = [
  { label: '合計', cells: { plan: 'sum', actual: 'sum', variance: 'sum' } },
];

export function records(week: number) {
  return Array.from({ length: 32 }, (_, index) => {
    const plan = 420 + (index * 50) % 320;
    return {
      team: ['裁断班', '成形班', '組立班', '検査班'][Math.floor(index / 8)]!,
      job: 'S-' + (101 + index),
      name: ['薄板パネル', '取付金具', '固定フレーム', '丸形キャップ'][index % 4]! + ' ' + (index + 1),
      day: dates[week]![index % 7]!,
      plan,
      actual: plan + (index * 7 + week * 5) % 33 - 12,
      variance: '=E' + (index + 1) + '-D' + (index + 1),
      note: ['午後に再検査', '出荷準備済み', '', '段取り変更あり'][index % 4]!,
    };
  });
}

export type Report = ReturnType<typeof records>;
export const current = records(0);
export const previous = records(1);
export const keys = current.map(record => record.job);

export function createReport(data: Report, readOnly = false) {
  const grid = new GridController({
    rowCount: data.length, colCount: fields.length, formulaPolicy: 'literal',
    formulaAccess: { columns: [5], ranges: [{ top: 0, left: 3, bottom: data.length - 1, right: 4 }] },
  });
  grid.setRecords(data, fieldNames);
  if (readOnly) {
    grid.setColumnEditable(actualColumn, false);
    grid.setColumnEditable(noteColumn, false);
  }
  return grid;
}

/** Validate the final value per key and field, then replace the whole in-memory snapshot. */
export function checkpoint(data: Report, changes: readonly SessionChange[]): Report {
  const values = new Map<string, SessionChange>();
  for (const change of changes) values.set(change.rowKey + ':' + change.physicalCol, change);
  const next = data.map(record => ({ ...record }));
  for (const change of values.values()) {
    const { rowKey, physicalCol, value } = change;
    const row = next.find(record => record.job === rowKey);
    if (!row) throw new SessionSaveError(change);
    if (physicalCol === actualColumn && typeof value === 'number' &&
      Number.isInteger(value) && value >= 0 && value <= 9999) row.actual = value;
    else if (physicalCol === noteColumn && (value === null || typeof value === 'string')) row.note = value ?? '';
    else throw new SessionSaveError(change);
  }
  return next;
}

export const printReport: PrintReport = {
  columns: fieldNames.filter(name => name !== 'note'),
  units: { plan: '個', actual: '個', variance: '個' },
  rowsPerPage: 12,
  omitted: count => '表示上限により ' + count + ' 件を省略。合計は絞り込み後の全件です。',
};
export const currentPrint: PrintReport = {
  ...printReport,
  legend: '実績の変更　初期値 → 現在値',
  before: ({ id, physicalRow }) => id === 'actual' ? current[physicalRow]!.actual.toLocaleString('ja-JP') : undefined,
};
