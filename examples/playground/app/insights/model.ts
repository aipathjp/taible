import {
  analyzeTable, validateTableProposal,
  type TableAnalysisPlan, type TableProposalScope, type TableSettings,
} from '@ai-path/tb-ai';
import { designTemplates, queryRowIndices, type FieldViewQuery } from '@ai-path/tb-react';

const teas = ['煎茶', 'ほうじ茶', '玄米茶', '抹茶'];
const prices = [920, 660, 520, 1480];
export const channels = ['直営店', 'オンライン', '卸売'];
export const areas = ['東日本', '中部', '西日本'];

// Deterministic sample transactions. Every aggregate is computed from these rows.
export const sales = [4, 5, 6].flatMap(month =>
  teas.flatMap((tea, i) => channels.flatMap((channel, j) => areas.flatMap((area, k) => {
    const seed = month * 13 + i * 23 + j * 17 + k * 7;
    return Array.from({ length: 1 + (seed * seed + k * month + j + i) % 4 }, (_, n) => {
      const day = 1 + (seed + n * 11) % 28;
      const units = (3 + (seed * (i + month) + n * 19) % 24) * (j === 2 ? 2 : 1);
      return {
        date: '2026/0' + month + '/' + String(day).padStart(2, '0'),
        month: month + '月', tea, channel, area, units, sales: units * prices[i]!,
      };
    });
  })))
).sort((a, b) => a.date.localeCompare(b.date));
export type Sale = typeof sales[number];

// Only the public names enter the proposal scope. The application owns the
// definitions, resolves them locally and reapplies them to the current subset.
const viewNames = ['全件', '売上上位10件', '売上平均超'] as const;
const bySales = [
  { field: 'sales', direction: 'desc' }, { field: 'date', direction: 'asc', mode: 'date' },
] as const;
const views: Record<typeof viewNames[number], FieldViewQuery> = {
  全件: {},
  売上上位10件: {
    filters: [{ field: 'sales', filter: { conditions: [{ kind: 'rank', position: 'top', count: 10 }] } }],
    sort: bySales,
  },
  売上平均超: {
    filters: [{ field: 'sales', filter: { conditions: [{ kind: 'average', position: 'above' }] } }],
    sort: bySales,
  },
};

export const scope = {
  columns: ['date', 'tea', 'area', 'channel', 'units', 'sales', 'month'],
  choices: {
    viewPreset: viewNames,
    template: designTemplates, mode: ['light', 'dark', 'system'],
    density: ['compact', 'comfortable', 'spacious'], font: ['sans', 'serif', 'system', 'mono'],
    fontSize: [12, 13, 14, 16, 18, 20],
    layout: ['wrap', 'stack', 'tabs', 'joined'],
    role: ['name', 'code', 'choice', 'amount', 'date', 'note', 'status', 'checkbox', 'action'],
    lines: ['subtle', 'normal', 'strong'], material: ['solid', 'glass'],
    borderRadius: [0, 4, 8, 12, 16, 20, 24, 32], cellPadding: [0, 2, 4, 6, 8, 10, 12, 16, 20, 24],
    verticalAlign: ['top', 'middle', 'bottom'],
    accent: ['#006b54', '#1954a3', '#8c431d', '#78419a'],
    showRowNumbers: [true, false], includeHeaders: [true, false],
    fixedHeaders: [true, false], maxVisibleRows: [3, 4, 5, 8, 12, 20],
  },
  analysis: {
    dimensions: ['tea', 'month', 'area', 'channel'], measures: ['sales', 'units'],
    aggregates: ['sum', 'avg', 'median', 'min', 'max', 'count'],
  },
} as const satisfies TableProposalScope;

export const labels: Record<string, string> = {
  date: '販売日', month: '月', tea: '茶種', area: '地域', channel: '販路', sales: '売上', units: '販売数',
  sum: '合計', avg: '平均', min: '最小値', max: '最大値', count: '件数', median: '中央値',
  inspection: '検査台帳', salesTemplate: '商談', factory: '製造帳票', ledger: '会計帳簿',
  briefing: 'プレゼン', night: '夜間', print: '印刷', accessible: '高視認性',
  liquidGlass: 'リキッドガラス', glassNight: 'ガラスの夜景', inventory: '在庫', schedule: '予定表',
  dispatch: '配車', clinical: 'カルテ', blueprint: '設計図', editorial: '編集', graphite: '黒鉛', minimal: 'ミニマル',
  light: 'ライト', dark: 'ダーク', system: 'システム',
  compact: 'コンパクト', comfortable: '標準', spacious: 'ゆったり',
  sans: 'ゴシック', serif: '明朝', mono: '等幅',
  wrap: '折り返し', joined: '横に連結', tabs: 'タブ', stack: '縦に並べる',
  name: '名称', code: 'コード', choice: '候補', amount: '金額', note: '自由文', status: '状態',
  '#006b54': '深緑', '#1954a3': '藍', '#8c431d': '赤茶', '#78419a': '紫',
  viewPreset: '表示条件', template: 'デザイン', mode: '明暗', font: '書体', fontSize: '文字サイズ', layout: '表の配置',
  density: '行の密度', columnRoles: '列幅の役割', accent: 'アクセント', analysis: '集計条件',
  showRowNumbers: '行番号', includeHeaders: '一括コピーの見出し',
  fixedHeaders: '見出しの固定', maxVisibleRows: '明細の表示行数',
  checkbox: 'チェックボックス', action: '操作', lines: '罫線', subtle: '薄め', normal: '標準', strong: '濃いめ',
  borderRadius: '角丸', material: '質感', solid: '不透明', glass: 'ガラス', cellPadding: 'セル内の余白',
  verticalAlign: '縦方向の揃え', top: '上揃え', middle: '上下中央', bottom: '下揃え',
};
export function label(key: string | number, field?: string) {
  if (field === 'template' && key === 'sales') return labels.salesTemplate!;
  if (field === 'role' && key === 'date') return '日付';
  return labels[key] ?? String(key);
}

export const initial: TableSettings = {
  template: 'inspection', mode: 'light', font: 'sans', fontSize: 14, density: 'comfortable',
  layout: 'wrap', accent: '#006b54', showRowNumbers: false, includeHeaders: true,
  fixedHeaders: true, maxVisibleRows: 8, viewPreset: '全件',
  columnRoles: [
    { column: 'date', role: 'date' }, { column: 'tea', role: 'name' }, { column: 'area', role: 'status' },
    { column: 'channel', role: 'choice' }, { column: 'units', role: 'amount' },
    { column: 'sales', role: 'amount' }, { column: 'month', role: 'code' },
  ],
  analysis: { rows: ['tea'], columns: ['month'], value: 'sales', agg: 'sum' },
};

export const examples: { name: string; changes: TableSettings }[] = [
  { name: '茶種ごとの月間売上', changes: initial },
  {
    name: '販路ごとの平均売上',
    changes: {
      analysis: { rows: ['channel'], columns: ['area'], value: 'sales', agg: 'avg' },
      template: 'ledger', accent: '#1954a3', density: 'compact', font: 'mono',
      fontSize: 13, showRowNumbers: true, columnRoles: [{ column: 'channel', role: 'name' }],
    },
  },
  {
    name: '地域ごとの販売数',
    changes: {
      analysis: { rows: ['area'], columns: ['tea'], value: 'units', agg: 'sum' },
      layout: 'tabs', template: 'briefing', accent: '#8c431d', fontSize: 16, density: 'spacious',
      font: 'serif', mode: 'light', columnRoles: [{ column: 'tea', role: 'note' }],
    },
  },
  {
    name: '月ごとの販売件数',
    changes: {
      analysis: { rows: ['month'], columns: ['channel'], value: 'sales', agg: 'count' },
      template: 'night', mode: 'dark', layout: 'stack', fontSize: 14,
    },
  },
  ...viewNames.map(viewPreset => ({ name: viewPreset, changes: { viewPreset } })),
  {
    name: '見出しを固定して明細を5行表示',
    changes: { fixedHeaders: true, maxVisibleRows: 5 },
  },
  {
    name: '余白を広げて明細を読みやすく',
    changes: {
      template: 'liquidGlass', material: 'glass', borderRadius: 16, lines: 'normal',
      cellPadding: { top: 6, right: 12, bottom: 6, left: 12 }, verticalAlign: 'middle',
      columnRoles: [{ column: 'tea', role: 'note' }],
    },
  },
];

export const darkAccents: Record<string, string> = {
  '#006b54': '#7ddbc8', '#1954a3': '#99caff', '#8c431d': '#ffbf8e', '#78419a': '#e0b4ff',
};

export function analyze(rows: readonly Sale[], plan: TableAnalysisPlan) {
  return analyzeTable(rows, plan, scope, { maxRows: 1000, maxRowGroups: 24, maxColumnGroups: 12, maxCells: 72 });
}

export function parseProposal(text: string) {
  if (text.length > 8192) throw new RangeError('JSON');
  const parsed = JSON.parse(text);
  const checked = validateTableProposal(parsed, scope);
  // JSON.parse keeps only the last duplicate. Compare the number of property
  // separators outside string literals with a duplicate-free serialization.
  const keys = (s: string) => s.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length;
  if (keys(text) !== keys(JSON.stringify(parsed))) throw new TypeError('Duplicate key');
  return checked;
}

export const axes = (ids: readonly string[]) => ids.map(id => label(id)).join('・') || '全体';
export const metric = (plan: TableAnalysisPlan) => plan.agg === 'count'
  ? '販売件数' : label(plan.value) + 'の' + label(plan.agg);
export const unit = (plan: TableAnalysisPlan) => plan.agg === 'count' ? '件' : plan.value === 'sales' ? '円' : '袋';
const format = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 });
export const number = (value: number | null) => value === null ? '―' : format.format(value);

export function saleView(population: readonly Sale[], name = '全件') {
  const preset = scope.choices.viewPreset.find(item => item === name);
  if (!preset) throw new TypeError('Unknown view preset');
  const indices = queryRowIndices(population, scope.columns, views[preset]);
  const note = preset === '売上上位10件'
    ? '10位と同額の取引を含むため、10件を超える場合があります。'
    : preset === '売上平均超' && population.length
      ? '1件あたりの平均売上 ' + number(population.reduce((n, r) => n + r.sales, 0) / population.length) + '円を超える取引です。'
      : '';
  return {
    rows: indices.map(index => population[index]!),
    caption: '地域・販路・茶種で絞った' + population.length + '件中、' + indices.length + '件を集計。' + note,
  };
}
