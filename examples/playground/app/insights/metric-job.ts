import {
  analyzeMetric, inspectMetric, planMetricExecution, type MetricDefinition, type MetricExecution,
  type MetricQuery, type MetricRecord, type MetricReport, type MetricSelection, type MetricSource, type MetricValue,
  type MetricTimeAxis,
} from '@ai-path/tb-ai';
import { reviewImportRows } from '@ai-path/tb-io';

export const metrics: MetricDefinition[] = [
  { id: 'sales', label: '売上金額', aliases: ['金額', '売上'], field: 'amount', type: 'minorUnits', aggregation: 'sum',
    unit: '円', currency: { field: 'unit', code: 'JPY' }, missing: 'exclude' },
  { id: 'average', label: '明細平均額', aliases: ['平均', '金額'], field: 'amount', type: 'minorUnits', aggregation: 'average',
    unit: '円', digits: 2, currency: { field: 'unit', code: 'JPY' }, missing: 'exclude' },
  { id: 'lines', label: '明細件数', aliases: ['件数'], field: 'order', type: 'code', aggregation: 'rows',
    unit: '行', missing: 'exclude' },
  { id: 'orders', label: '受注件数', aliases: ['件数', '注文数'], field: 'order', type: 'code', aggregation: 'distinct',
    unit: '件', missing: 'exclude' },
  { id: 'priced', label: '金額入力件数', aliases: ['件数'], field: 'amount', type: 'minorUnits', aggregation: 'nonEmpty',
    unit: '行', currency: { field: 'unit', code: 'JPY' }, missing: 'exclude' },
  { id: 'returns', label: '返品率', aliases: ['割合'], field: 'returned', denominator: 'units', type: 'integer',
    aggregation: 'rate', unit: '%', digits: 2, missing: 'exclude' },
];
export const dates: MetricTimeAxis[] = [
  { id: 'sale', label: '売上日', aliases: ['日付', '販売日'], field: 'sold', grain: 'month' },
  { id: 'bill', label: '請求日', aliases: ['日付'], field: 'billed', grain: 'month' },
];

export const choices = {
  metric: metrics.map(m => m.id), date: dates.map(d => d.id),
  month: ['2026-04', '2026-05', '2026-06', '2026-07'], base: ['year', 'month'], fiscal: [1, 4], window: [3, 6],
  missing: ['exclude', 'zero', 'reject'], rounding: ['halfAway', 'halfEven'],
  size: [432, 36_000, 216_000], shape: ['summary', 'detail', 'top'],
  quality: ['original', 'correct', 'omit'], area: ['全地域', '東日本', '西日本'],
} as const;
export type Criteria = { [Key in keyof typeof choices]: typeof choices[Key][number] };
export const defaults: Criteria = {
  metric: 'sales', date: 'sale', month: '2026-06', base: 'year', fiscal: 4, window: 3, size: 432,
  missing: 'exclude', rounding: 'halfAway', shape: 'summary', quality: 'original', area: '全地域',
};

export interface MetricRequest {
  criteria: Criteria;
  detail?: {
    revision: string;
    accessVersion: string;
    selection: MetricSelection;
    /** Demonstrate revocation only. A request cannot grant access to any additional record or field. */
    revoked: boolean;
  };
}
export type MetricResponse =
  | { kind: 'report'; report: MetricReport; before?: MetricValue; ms: number; estimatedBytes: number; heapDelta: number | null }
  | { kind: 'detail'; detail: ReturnType<typeof inspectMetric> }
  | { kind: 'denied' };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function validMetricRequest(value: unknown): value is MetricRequest {
  if (!isObject(value) || Object.keys(value).some(k => !['criteria', 'detail'].includes(k))) return false;
  const { criteria, detail } = value;
  if (!isObject(criteria) || Object.keys(criteria).length !== Object.keys(choices).length ||
      !Object.entries(choices).every(([key, list]) => list.some(v => v === criteria[key]))) return false;
  if (detail === undefined) return true;
  if (!isObject(detail) || Object.keys(detail).length !== 4 || typeof detail.revoked !== 'boolean' ||
      typeof detail.revision !== 'string' || typeof detail.accessVersion !== 'string' || !isObject(detail.selection)) return false;
  return Object.entries(detail.selection).every(([key, n]) => (key === 'row' || key === 'column') &&
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < 12);
}

export function executionFor(settings: Criteria, preferred: 'auto' | MetricExecution): MetricExecution {
  const site = planMetricExecution(settings.size);
  if (site === 'server' || preferred === 'auto') return site;
  return site === 'worker' && preferred === 'local' ? site : preferred;
}

export const controls = [
  ['Order', 'Amount', 'Date', 'Unit'],
  ['001', '１,２００', '2026-06-05', 'JPY'],
  ['001', 720, '2026-06-06', 'JPY'],
  ['003', null, '2026-06-07', 'JPY'],
  ['004', 9000, '2026-02-29', 'JPY'],
  ['005', 90_001, '2026-06-10', 'USD'],
];
export function qualityReview(choice: Criteria['quality']) {
  return reviewImportRows(controls, {
    columns: [
      { header: 'Order', type: 'identifier', unique: true },
      { header: 'Amount', type: 'number', required: true, maximum: 10_000, totalUnit: { col: 3, value: 'JPY' } },
      { header: 'Date', type: 'date' }, { header: 'Unit', type: 'text', unit: 'JPY' },
    ],
    corrections: choice === 'correct' ? [{ row: 1, col: 1 }] : [],
    excludeRows: choice === 'omit' ? [2] : [],
  });
}

const teas = ['煎茶', '抹茶', 'ほうじ茶', '玄米茶'];
const channels = ['直営店', 'オンライン', '卸売'];
const months = Array.from({ length: 19 }, (_, i) => new Date(Date.UTC(2025, i, 1)).toISOString().slice(0, 7));
const displayFields = ['sold', 'billed', 'order', 'tea', 'channel', 'amount', 'unit', 'units', 'returned'];

function controlRecords(quality: Criteria['quality']): MetricRecord[] {
  return qualityReview(quality).rows.slice(1).map(([order, amount, sold, unit]) => ({
    order: order!, amount: typeof amount === 'number' ? amount : null, sold: sold!, unit: unit!, billed: '2026-06-30',
    tea: '煎茶', channel: '直営店', area: '東日本', returned: 0, units: 1, member: true, detail: true,
    line: 'S-' + order + '-' + sold, invoice: 'B-' + order + '-' + sold,
  }));
}

async function population(criteria: Criteria, signal: AbortSignal): Promise<MetricRecord[]> {
  const rows = controlRecords(criteria.quality);
  for (let i = controls.length - 1; i < criteria.size; i++) {
    if (i % 4096 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
    const month = i % 18;
    const k = Math.floor(i / 18);
    const day = String(1 + i % 28).padStart(2, '0');
    rows.push({
      sold: months[month] + '-' + day, billed: months[month + (i % 5 === 0 ? 1 : 0)] + '-28',
      order: 'A-' + Math.floor(k / 2), amount: (i % 23 === 0 ? -1 : 1) * (300 + (k * 83 + month * 7) % 7900),
      unit: 'JPY', units: 1 + k % 7, returned: i % 7 === 0 ? 1 : 0,
      area: k % 2 ? '西日本' : '東日本', tea: teas[k % 4]!, channel: channels[k % 3]!,
      line: 'L-' + i, invoice: 'I-' + i,
      member: k % 19 !== 18, detail: k % 31 !== 30,
    });
  }
  return rows;
}

function definition(input: Criteria): MetricQuery {
  const chosen = metrics.find(item => item.id === input.metric)!;
  const simple = input.shape === 'summary';
  const aggregate = chosen.aggregation;
  const numeric = aggregate === 'sum' || aggregate === 'average' || aggregate === 'rate';
  return {
    metric: { ...chosen, missing: numeric ? input.missing : chosen.missing, rounding: input.rounding },
    period: {
      axis: dates.find(item => item.id === input.date)!, month: input.month, closedThrough: '2026-06',
      baseline: input.base === 'month' ? '2026-0' + (Number(input.month.slice(5)) - 1) : undefined,
      fiscalStart: input.fiscal, window: input.window,
    },
    row: simple ? 'tea' : 'line', column: simple ? 'channel' : 'invoice',
    filters: input.area === '全地域' ? { detail: true } : { detail: true, area: input.area },
    axes: { maxRowGroups: 10, maxColumnGroups: 10, maxCells: 64,
      ...input.shape === 'top' ? { topRows: 5, topColumns: 5 } : {} },
  };
}

/** The same authorized calculation runs on each execution site. No source rows are part of the request. */
export async function runMetric(
  request: MetricRequest, signal: AbortSignal, readHeap: () => number | null,
): Promise<MetricResponse> {
  const { criteria, detail } = request;
  const revision = 'sales-v1/' + Object.keys(choices).map(key => criteria[key as keyof Criteria]).join('/');
  const accessVersion = 'store-v1';
  if (detail && (detail.revoked || detail.revision !== revision || detail.accessVersion !== accessVersion)) return { kind: 'denied' };
  const start = performance.now();
  const before = readHeap();
  signal.throwIfAborted();
  const records = await population(criteria, signal);
  signal.throwIfAborted();
  const source: MetricSource = {
    records, revision, accessVersion, fields: [...displayFields, 'detail', 'area', 'line', 'invoice'],
    detailFields: displayFields, canRead: row => row.member === true,
    canInspect: row => row.member === true && row.detail === true,
  };
  const query = definition(criteria);
  const report = analyzeMetric(source, query);
  if (detail) return { kind: 'detail', detail: inspectMetric(source, report, detail.selection, 20) };
  let original: MetricValue | undefined;
  if (criteria.quality !== 'original' && !report.plan.exceeded.length) {
    const count = controls.length - 1 - (criteria.quality === 'omit' ? 1 : 0);
    original = analyzeMetric({
      ...source, records: controlRecords('original').concat(records.slice(count)),
    }, { ...query, row: 'tea', column: 'channel' }).total;
  }
  const after = readHeap();
  const sample = records.slice(0, 128);
  const bytes = new TextEncoder().encode(JSON.stringify(sample)).byteLength;
  return {
    kind: 'report', report, before: original, ms: performance.now() - start,
    estimatedBytes: Math.round(bytes / sample.length * records.length),
    heapDelta: after === null || before === null ? null : after - before,
  };
}

export function browserHeap() {
  return (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
}
