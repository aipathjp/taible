import { planPivotAxes, type CellValue, type PivotAxisOptions, type PivotAxisPlan, type PivotBucket } from '@ai-path/tb-core';
import {
  checkMetric, field, measureMetric, MetricAccumulator, metricNumber, metricShare,
  type MetricDefinition, type MetricNumber, type MetricRecord, type MetricTimeAxis, type MetricValue,
} from './metric.js';

export interface MetricPeriod {
  axis: MetricTimeAxis;
  /** Calendar months in YYYY-MM format. The baseline defaults to the same month a year earlier. */
  month: string;
  baseline?: string;
  closedThrough: string;
  fiscalStart?: number;
  window?: number;
}

export interface MetricQuery {
  metric: MetricDefinition;
  period: MetricPeriod;
  row: string;
  column: string;
  /** Typed equality filters, including a detail-only marker where the source contains subtotals. */
  filters?: Readonly<Record<string, CellValue>>;
  axes?: PivotAxisOptions;
}

/** The host supplies both policy and data. Never accept either from model output. */
export interface MetricSource {
  revision: string;
  accessVersion: string;
  records: readonly MetricRecord[];
  fields: readonly string[];
  canRead(record: MetricRecord): boolean;
  /** Separate allowlist and fresh authorization for underlying details. */
  detailFields: readonly string[];
  canInspect(record: MetricRecord): boolean;
}

export interface MetricPeriods {
  baselineMonth: string;
  fiscalStartMonth: string;
  movingMonths: string[];
  baseline: MetricNumber;
  difference: MetricNumber;
  growth: MetricNumber;
  movingAverage: MetricNumber;
  cumulative: MetricNumber;
}

export interface MetricReport {
  revision: string;
  accessVersion: string;
  query: MetricQuery;
  invalidDates: number;
  plan: PivotAxisPlan;
  periods: MetricPeriods;
  cells: MetricValue[][];
  rowTotals: MetricValue[];
  columnTotals: MetricValue[];
  total: MetricValue;
}

function monthIndex(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new TypeError('Invalid calendar month');
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
}
function monthName(index: number) {
  return String(Math.floor(index / 12)).padStart(4, '0') + '-' + String(index % 12 + 1).padStart(2, '0');
}
function dateMonth(value: CellValue): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value)
    ? monthIndex(value.slice(0, 7)) : null;
}

function calendar(period: MetricPeriod) {
  const { fiscalStart = 1, window = 3, month, baseline, closedThrough } = period;
  for (const n of [fiscalStart, window]) {
    if (!Number.isInteger(n) || n < 1 || n > 12) throw new RangeError('Invalid calendar window');
  }
  const end = monthIndex(month);
  const start = end - ((end % 12 - fiscalStart + 13) % 12);
  const prior = baseline === undefined ? end - 12 : monthIndex(baseline);
  if (end < 12 || prior >= end) throw new RangeError('Invalid baseline');
  return { end, start, prior, window, closed: monthIndex(closedThrough) };
}
type Calendar = ReturnType<typeof calendar>;

function comparePeriods(
  cal: Calendar, data: Map<number, MetricRecord[]>, metric: MetricDefinition, current: MetricValue,
): MetricPeriods {
  const { end, start, prior, window, closed } = cal;
  const { rounding, digits = metric.scale ?? 0 } = metric;
  const get = (index: number) => data.get(index) ?? [];
  const baseline = measureMetric(get(prior), metric);
  const absent = (reason: 'gap' | 'open') => metricNumber(0n, 1n, 0, rounding, reason);
  const reference = prior > closed ? absent('open') : data.has(prior) ? baseline : absent('gap');
  const a = BigInt(current.numerator), b = BigInt(current.denominator);
  const c = BigInt(reference.numerator), d = BigInt(reference.denominator);
  const difference = metricNumber(a * d - b * c, b * d, digits, rounding, current.reason ?? reference.reason);
  const rolling = Array.from({ length: window }, (_, i) => end - window + 1 + i);
  const fiscal = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  function summarize(months: number[], average: boolean): MetricNumber {
    if (end > closed) return absent('open');
    if (months.some(index => !data.has(index))) return absent('gap');
    // Non-additive measures are recomputed from the full population, never
    // by averaging percentages or distinct counts from the pivot margins.
    if (!average) return measureMetric(months.flatMap(get), metric);
    let n = 0n, d = 1n;
    for (const index of months) {
      const value = measureMetric(get(index), metric);
      if (value.reason) return value;
      const denominator = BigInt(value.denominator);
      n = n * denominator + BigInt(value.numerator) * d;
      d *= denominator;
    }
    return metricNumber(n, d * BigInt(months.length), digits, rounding);
  }
  return {
    fiscalStartMonth: monthName(start), baselineMonth: monthName(prior), movingMonths: rolling.map(monthName),
    baseline: reference, difference, growth: metricShare(difference, reference),
    movingAverage: summarize(rolling, true), cumulative: summarize(fiscal, false),
  };
}

function axisIndex(buckets: PivotBucket[]) {
  const map = new Map<CellValue, number>();
  buckets.forEach((bucket, i) => { if (bucket.kind === 'key') map.set(bucket.key, i); });
  // All keys came from this same snapshot; a missing key belongs to Other.
  return (key: CellValue) => map.get(key) ?? buckets.length - 1;
}

function compute(source: MetricSource, request: MetricQuery) {
  const query = structuredClone(request);
  const { metric, period, row, column, filters = {} } = query;
  checkMetric(metric);
  const cal = calendar(period);
  const required = [metric.field, row, column, period.axis.field, ...Object.keys(filters)];
  if (metric.currency) required.push(metric.currency.field);
  if (metric.denominator) required.push(metric.denominator);
  const allowed = new Set(source.fields);
  if (required.some(key => !allowed.has(key))) throw new Error('Metric field unavailable');
  const match = Object.entries(filters);
  const data = new Map<number, MetricRecord[]>();
  let invalidDates = 0;
  for (const record of source.records) {
    if (!source.canRead(record) || match.some(([key, value]) => field(record, key) !== value)) continue;
    const month = dateMonth(field(record, period.axis.field));
    if (month === null) { invalidDates++; continue; }
    if (month > cal.closed || month > cal.end ||
        (month !== cal.prior && month < Math.min(cal.start, cal.end - cal.window + 1))) continue;
    const entries = data.get(month);
    if (entries) entries.push(record);
    else data.set(month, [record]);
  }
  const entries = data.get(cal.end) ?? [];
  const plan = planPivotAxes(entries, item => field(item, row), item => field(item, column), query.axes);
  const r = axisIndex(plan.rows), c = axisIndex(plan.columns);
  const rowIndex = (entry: MetricRecord) => r(field(entry, row));
  const colIndex = (entry: MetricRecord) => c(field(entry, column));
  const make = () => new MetricAccumulator(metric);
  const cells = plan.rows.map(() => plan.columns.map(make));
  const rows = plan.rows.map(make), columns = plan.columns.map(make);
  if (!plan.exceeded.length) {
    for (const entry of entries) {
      const i = rowIndex(entry), j = colIndex(entry);
      cells[i]![j]!.add(entry);
      rows[i]!.add(entry);
      columns[j]!.add(entry);
    }
  }
  const total = measureMetric(entries, metric);
  if (cal.end > cal.closed) Object.assign(total, { value: null, reason: 'open' });
  else if (!data.has(cal.end)) Object.assign(total, { value: null, reason: 'gap' });
  const read = (item: MetricAccumulator) => item.result();
  const report: MetricReport = {
    query, revision: source.revision, accessVersion: source.accessVersion, invalidDates, plan, total,
    periods: comparePeriods(cal, data, metric, total),
    cells: cells.map(line => line.map(read)), rowTotals: rows.map(read), columnTotals: columns.map(read),
  };
  return { report, entries, rowIndex, colIndex };
}

export function analyzeMetric(source: MetricSource, query: MetricQuery): MetricReport {
  return compute(source, query).report;
}

export interface MetricSelection {
  /** Omit a coordinate to inspect a margin. Omit both for the overall total. */
  row?: number;
  column?: number;
}

export function metricCell(report: MetricReport, { row, column }: MetricSelection): MetricValue {
  if (row !== undefined && (!Number.isInteger(row) || !report.rowTotals[row])) throw new RangeError('Invalid row');
  if (column !== undefined && (!Number.isInteger(column) || !report.columnTotals[column])) throw new RangeError('Invalid column');
  if (row === undefined) return column === undefined ? report.total : report.columnTotals[column]!;
  return column === undefined ? report.rowTotals[row]! : report.cells[row]![column]!;
}

/**
 * Re-authorize and recompute a selected total at read time. Limit transmitted
 * rows independently of the full verification. Returns no physical positions.
 */
export function inspectMetric(
  source: MetricSource, previous: MetricReport, selection: MetricSelection, limit = 50,
): { rows: MetricRecord[]; total: MetricValue; omitted: number } {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('Invalid detail limit');
  if (previous.revision !== source.revision || previous.accessVersion !== source.accessVersion ||
      previous.plan.exceeded.length || previous.total.reason === 'open' || previous.total.reason === 'gap') {
    throw new Error('Metric details unavailable');
  }
  const { report, entries, rowIndex, colIndex } = compute(source, previous.query);
  const selected = metricCell(previous, selection);
  if (JSON.stringify(previous.plan) !== JSON.stringify(report.plan)) throw new Error('Metric groups changed');
  const { row, column } = selection;
  const details = entries.filter(entry => (row === undefined || rowIndex(entry) === row) &&
    (column === undefined || colIndex(entry) === column));
  if (source.detailFields.some(key => !source.fields.includes(key)) || details.some(entry => !source.canInspect(entry))) throw new Error('Metric details forbidden');
  const total = measureMetric(details, previous.query.metric);
  if (JSON.stringify(total) !== JSON.stringify(selected)) throw new Error('Metric value changed');
  const rows = details.slice(0, limit).map(record =>
    Object.fromEntries(source.detailFields.map(key => [key, field(record, key)])),
  );
  return { rows, total, omitted: details.length - rows.length };
}
