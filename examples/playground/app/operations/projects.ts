import { parseNumberInput, type ColumnDef, type ColumnNode } from '@ai-path/tb-core';
import { filterDateKey, GridController, type FieldViewQuery, type ColumnRole, type GridColumnSizing } from '@ai-path/tb-react';

export const stages = {
  制作: ['構成中', '制作中', '校正中', '完了'],
  施工: ['採寸中', '手配中', '施工中', '完了'],
  運営: ['企画中', '準備中', '開催中', '完了'],
} as const;
export type Category = keyof typeof stages;
export const categories = Object.keys(stages) as Category[];

export type Project = {
  id: string;
  name: string;
  reference: string;
  category: Category;
  stage: string;
  estimate: number;
  actual: number;
  due: string;
  rating: number | null;
};

const samples: Project[] = [
  { id: 'P-101', reference: '0123', name: '春の企画展ポスター', category: '制作', stage: '校正中', estimate: 180000, actual: 128000, due: '2027-01-10', rating: 5 },
  { id: 'P-102', reference: 'TRUE', name: 'エントランス装飾', category: '施工', stage: '手配中', estimate: 530000, actual: 312000, due: '2027-02-14', rating: 4 },
  { id: 'P-103', reference: '48%', name: '週末のワークショップ', category: '運営', stage: '準備中', estimate: 95000, actual: 38000, due: '2027-02-06', rating: 4 },
  { id: 'P-104', reference: '1,000', name: '会場案内マップ', category: '制作', stage: '完了', estimate: 120000, actual: 113500, due: '2026-12-19', rating: 5 },
  { id: 'P-105', reference: '=A1', name: '展示台の組み立て', category: '施工', stage: '施工中', estimate: 356000, actual: 362000, due: '2027-01-16', rating: 1 },
  { id: 'P-106', reference: '0810', name: 'ギャラリートーク', category: '運営', stage: '企画中', estimate: 72000, actual: 0, due: '2027-03-30', rating: 3 },
  { id: 'P-107', reference: '0405', name: '図録のレイアウト', category: '制作', stage: '制作中', estimate: 465000, actual: 185000, due: '2027-02-28', rating: 5 },
  { id: 'P-108', reference: '0230', name: '受付カウンター', category: '施工', stage: '採寸中', estimate: 218000, actual: 32000, due: '2027-02-03', rating: 2 },
  { id: 'P-109', reference: '0316', name: '開幕レセプション', category: '運営', stage: '完了', estimate: 280000, actual: 274500, due: '2026-12-25', rating: 4 },
  { id: 'P-110', reference: '0189', name: '映像ダイジェスト', category: '制作', stage: '構成中', estimate: 305000, actual: 56000, due: '2027-03-03', rating: 3 },
];

export const locked = new Set(['P-104', 'P-109']);
const money = { type: 'number', format: '#,##0', align: 'right' } as const;
const percent = { type: 'number', format: '0.0%', align: 'right' } as const;
const definitions = [
  { field: 'id', headerName: '番号', type: 'link', editable: false },
  { field: 'name', headerName: '案件名', type: 'text', preserveText: true, maxLength: 60 },
  { field: 'category', headerName: '区分', type: 'text', editable: false },
  { field: 'stage', headerName: '進捗', type: 'dropdown' },
  { field: 'estimate', headerName: '見積', ...money },
  { field: 'actual', headerName: '実績', ...money },
  { field: 'reference', headerName: '参照コード', type: 'text', preserveText: true, maxLength: 40 },
  { field: 'due', headerName: '期限日', type: 'date' },
  { field: 'rating', headerName: '評価', type: 'number', align: 'right' },
] satisfies (ColumnDef & { field: keyof Project })[];

const fields = definitions.map(d => d.field);
export const widthColumns = definitions.map(def => ({ column: def.field, label: def.headerName }));
export const projectColumns: ColumnNode[] = [
  { headerName: '案件情報', children: definitions.slice(0, 2) },
  { headerName: '作業状況', children: definitions.slice(2, 4) },
  { headerName: '費用（円）', children: definitions.slice(4, 6) },
  definitions[6]!,
  { headerName: '進行管理', children: definitions.slice(7) },
];

// Keep the identifier stable when switching the project name to a wider role.
const fixed = {
  id: { preset: 'code', min: '8em' }, reference: 'code', category: 'status', stage: 'status',
  due: { preset: 'date', min: '8em' }, rating: 'status',
} as const;
export const widths = {
  balanced: { rules: { ...fixed, name: 'name', estimate: 'amount', actual: 'amount' } },
  titles: { rules: { ...fixed, name: 'note', estimate: { preset: 'amount', weight: 0 }, actual: { preset: 'amount', weight: 0 } } },
  amounts: { rules: { ...fixed, name: { preset: 'name', weight: 0 }, estimate: 'amount', actual: 'amount' } },
} satisfies Record<string, GridColumnSizing>;

export function widthRoles(sizing: GridColumnSizing): ColumnRole[] {
  return Object.entries(sizing.rules ?? {}).flatMap(([column, rule]) => {
    const role = typeof rule === 'string' ? rule : rule.preset;
    return role ? [{ column, role }] : [];
  });
}

// Named views use stable fields, even if the user has moved a column.
export const projectViews: { label: string; hint: string; query: FieldViewQuery }[] = [
  {
    label: '未完了・30万円以上',
    hint: '未完了で見積が30万円以上の案件を、施工・制作・運営の順に、区分内では期限が近い順に表示しました。',
    query: {
      filters: [
        { field: 'stage', filter: { conditions: [{ kind: 'text', op: 'notEquals', text: '完了' }] } },
        { field: 'estimate', filter: { conditions: [{ kind: 'number', op: 'gte', value: 300000 }] } },
      ],
      sort: [
        { field: 'category', direction: 'asc', customOrder: ['施工', '制作', '運営'] },
        { field: 'due', direction: 'asc', mode: 'date' },
      ],
    },
  },
  {
    label: '2月の期限順',
    hint: '2月が期限の案件を、期限が近い順に表示しました。同じ期限では見積の高い順です。',
    query: {
      filters: [{ field: 'due', filter: { conditions: [{ kind: 'month', value: 2 }] } }],
      sort: [{ field: 'due', direction: 'asc', mode: 'date' }, { field: 'estimate', direction: 'desc', mode: 'number' }],
    },
  },
  {
    label: '見積上位3件',
    hint: '見積の高い上位3件を表示しました。境界の同額案件も含みます。',
    query: {
      filters: [{ field: 'estimate', filter: { conditions: [{ kind: 'rank', position: 'top', count: 3 }] } }],
      sort: [{ field: 'estimate', direction: 'desc', mode: 'number' }],
    },
  },
  {
    label: '評価の低い案件',
    hint: '評価の赤信号に絞り込み、期限が近い順に表示しました。信号は評価の最小値と最大値から自動で変わります。',
    query: {
      filters: [{ field: 'rating', filter: { format: { kind: 'icon', value: 'traffic:0:3' } } }],
      sort: [{ field: 'due', direction: 'asc', mode: 'date' }],
    },
  },
];

export function amount(text: string) {
  const n = parseNumberInput(text);
  return n !== null && Number.isSafeInteger(n) && n >= 0 && n <= 999999999 ? String(n) : null;
}

// Keep the editable sheet and its undo history alive across layout and theme changes.
export function createProjects() {
  const grid = new GridController({
    rowCount: samples.length, colCount: fields.length, formulaPolicy: 'literal',
  });
  grid.applyColumnDefs(definitions);
  grid.setRecords(samples, fields);
  for (const field of ['estimate', 'actual'] as const) {
    grid.setColumnInput(fields.indexOf(field), { commitTransform: amount });
  }
  grid.setColumnInput(fields.indexOf('due'), { commitTransform: text => text ? filterDateKey(text) : '' });
  const rating = fields.indexOf('rating');
  grid.setColumnInput(rating, { commitTransform: text => /^[1-5]?$/.test(text) ? text : null });
  grid.setIconSet(rating, 'traffic');
  return grid;
}

export function readProject(grid: GridController, row: number): Project {
  const value = (field: keyof Project) => grid.engine.getValue({ row, col: fields.indexOf(field) });
  return {
    id: String(value('id')), reference: String(value('reference') ?? ''), name: String(value('name') ?? ''),
    category: value('category') as Category, stage: String(value('stage') ?? ''),
    estimate: Number(value('estimate')), actual: Number(value('actual')),
    due: String(value('due') ?? ''), rating: value('rating') as number | null,
  };
}

// Use the same category colors in every theme so an active color filter remains meaningful.
const categoryColors = {
  制作: { background: '#dbebff', color: '#153e78' },
  施工: { background: '#ffedcc', color: '#763710' },
  運営: { background: '#d8f3e9', color: '#115745' },
} as const;

export function cellRules(grid: GridController, row: number, col: number) {
  const id = String(grid.engine.getContent({ row, col: 0 }));
  const readOnly = locked.has(id);
  if (fields[col] !== 'stage' && fields[col] !== 'category') return { readOnly };
  const category = grid.engine.getContent({ row, col: fields.indexOf('category') }) as Category;
  if (fields[col] === 'category') return { readOnly, ...categoryColors[category] };
  return { readOnly, options: stages[category] };
}

export function visibleProjects(grid: GridController) {
  const rows = Array.from({ length: grid.view.rows.length }, (_, i) => readProject(grid, i));
  return {
    keys: rows.map(row => row.id),
    visible: grid.view.rows.getVisibleIndexes().map(i => rows[i]!),
    current: grid.getRowCount() ? rows[grid.getPhysicalRow(grid.getActiveCell().row)] : undefined,
  };
}

// Resolve the key again when confirming a dialog. Row removal takes a physical
// index, whereas a cell edit uses the current visual row and column.
export function updateByKey(grid: GridController, key: string, next: Project | null) {
  const physical = Array.from({ length: grid.view.rows.length }, (_, row) => row)
    .find(row => grid.engine.getContent({ row, col: 0 }) === key);
  if (physical === undefined || locked.has(key)) return false;
  const row = grid.view.rows.getVisualIndex(physical);
  if (row < 0) return false;
  if (next === null) {
    grid.removeRow(physical);
  } else {
    const before = readProject(grid, physical);
    grid.undo.transaction(() => {
      for (const field of ['name', 'stage', 'estimate', 'actual', 'reference', 'due', 'rating'] as const) {
        if (next[field] === before[field]) continue;
        const col = grid.view.cols.getVisualIndex(fields.indexOf(field));
        grid.setCellText(row, col, String(next[field] ?? ''), { source: 'details' });
      }
    }, 'details');
  }
  return true;
}

export const detailColumns: ColumnDef[] = [
  { field: 'item', headerName: '内訳', editable: false },
  { field: 'cost', headerName: '金額（円）', editable: false, ...money },
  { field: 'share', headerName: '見積比', editable: false, ...percent },
];

export const summaryColumns: ColumnDef[] = [
  { field: 'category', headerName: '区分', editable: false },
  { field: 'count', headerName: '件数', editable: false, align: 'right' },
  { field: 'estimate', headerName: '見積', editable: false, ...money },
  { field: 'actual', headerName: '実績', editable: false, ...money },
  { field: 'balance', headerName: '残額', editable: false, ...money },
];

// Keep row-relative formulas in read-only projections so they are rebuilt
// from current keys after a source row is inserted, deleted or filtered out.
export function details(row?: Project) {
  return row ? [
    { item: '見積', cost: row.estimate, share: '=IF(B1=0,"",1)' },
    { item: '実績', cost: row.actual, share: '=IF(B1=0,"",B2/B1)' },
    { item: '残額', cost: '=B1-B2', share: '=IF(B1=0,"",B3/B1)' },
  ] : [];
}

export function compare(rows: Project[]) {
  return [...categories, '合計'].map((category, index) => {
    const group = category === '合計' ? rows : rows.filter(row => row.category === category);
    return {
      category, count: group.length,
      estimate: group.reduce((sum, row) => sum + row.estimate, 0),
      actual: group.reduce((sum, row) => sum + row.actual, 0),
      balance: '=C' + (index + 1) + '-D' + (index + 1),
    };
  });
}
