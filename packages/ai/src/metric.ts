import type { CellValue } from '@ai-path/tb-core';

export interface MetricTerm {
  id: string;
  label: string;
  aliases?: readonly string[];
}

export type MetricRecord = Readonly<Record<string, CellValue>>;
export type MetricAggregation = 'sum' | 'average' | 'rows' | 'nonEmpty' | 'distinct' | 'rate';
export interface MetricDefinition extends MetricTerm {
  field: string;
  unit: string;
  /** Amounts and rate components are exact safe integers; scale counts decimal places in the input. */
  type: 'minorUnits' | 'integer' | 'code';
  aggregation: MetricAggregation;
  denominator?: string;
  currency?: { field: string; code: string };
  scale?: number;
  digits?: number;
  rounding?: 'halfAway' | 'halfEven';
  missing: 'exclude' | 'zero' | 'reject';
}

export interface MetricTimeAxis extends MetricTerm {
  field: string;
  grain: 'month';
}

/** Return every exact alias match. The caller must disambiguate before running a report. */
export function lookupMetricTerms<T extends MetricTerm>(terms: readonly T[], phrase: string): T[] {
  const fold = (text: string) => text.normalize('NFKC').trim().toLowerCase();
  const sought = fold(phrase);
  return terms.filter(term => [term.id, term.label, ...term.aliases ?? []].some(word => fold(word) === sought));
}

export type MetricReason = 'empty' | 'missing' | 'zeroBase' | 'invalid' | 'open' | 'gap';
/** Rational components are decimal strings so the exact result can cross a JSON boundary. */
export interface MetricNumber {
  value: string | null;
  numerator: string;
  denominator: string;
  reason?: MetricReason;
}
export interface MetricValue extends MetricNumber {
  records: number;
  included: number;
  missing: number;
  invalid: number;
  otherCurrency: number;
}

export function metricNumber(
  n: bigint, d: bigint, digits: number, rounding: MetricDefinition['rounding'], reason?: MetricReason,
): MetricNumber {
  const pair = { numerator: String(n), denominator: String(d) };
  if (reason || !d) return { ...pair, value: null, reason: reason ?? 'zeroBase' };
  const negative = (n < 0n) !== (d < 0n);
  const numerator = (n < 0n ? -n : n) * 10n ** BigInt(digits);
  const base = d < 0n ? -d : d;
  let value = numerator / base;
  const twiceRemainder = 2n * (numerator % base);
  if (twiceRemainder > base || (twiceRemainder === base && (rounding !== 'halfEven' || value % 2n === 1n))) value++;
  const raw = value.toString().padStart(digits + 1, '0');
  return { ...pair, value: (negative && value ? '-' : '') +
    (digits ? raw.slice(0, -digits) + '.' + raw.slice(-digits) : raw) };
}

/** Validate dictionary entries before doing any expensive work. */
export function checkMetric(metric: MetricDefinition) {
  if (!['sum', 'average', 'rows', 'nonEmpty', 'distinct', 'rate'].includes(metric.aggregation) ||
      !['exclude', 'zero', 'reject'].includes(metric.missing) || !['minorUnits', 'integer', 'code'].includes(metric.type) ||
      !['halfAway', 'halfEven'].includes(metric.rounding ?? 'halfAway')) {
    throw new TypeError('Invalid metric definition');
  }
  for (const digits of [metric.scale, metric.digits]) {
    if (digits !== undefined && (!Number.isInteger(digits) || digits < 0 || digits > 9)) {
      throw new RangeError('Invalid metric precision');
    }
  }
  if (metric.aggregation === 'rate' && !metric.denominator) throw new TypeError('Missing denominator field');
  if (metric.type === 'code' && !['rows', 'nonEmpty', 'distinct'].includes(metric.aggregation)) {
    throw new TypeError('Invalid code aggregation');
  }
}

export const blankMetric = (value: CellValue | undefined) => value === null || value === '' || value === undefined;

/** Only project fields explicitly authorized by the host. */
export function field(row: MetricRecord, key: string): CellValue {
  const item = Object.getOwnPropertyDescriptor(row, key);
  if (!item) return null;
  if (!('value' in item)) throw new TypeError('Expected a data field');
  return item.value;
}

/** An accumulator per occupied bucket. Totals must consume the underlying rows again. */
export class MetricAccumulator {
  private sum = 0n;
  private base = 0n;
  private seen?: Set<CellValue>;
  private counts = { records: 0, included: 0, missing: 0, invalid: 0, otherCurrency: 0 };

  constructor(private metric: MetricDefinition) {
    if (metric.aggregation === 'distinct') this.seen = new Set();
  }

  add(row: MetricRecord) {
    const { currency, field: key, aggregation, denominator, missing } = this.metric;
    const counts = this.counts;
    counts.records++;
    if (currency && field(row, currency.field) !== currency.code) {
      counts.otherCurrency++;
      return;
    }
    if (aggregation === 'rows') {
      counts.included++;
      return;
    }
    let value = field(row, key);
    let base = aggregation === 'rate' ? field(row, denominator!) : 1;
    if (blankMetric(value) || blankMetric(base)) {
      counts.missing++;
      if (missing !== 'zero' || aggregation === 'nonEmpty' || aggregation === 'distinct') return;
      if (blankMetric(value)) value = 0;
      if (blankMetric(base)) base = 0;
    }
    if (aggregation === 'nonEmpty' || aggregation === 'distinct') {
      this.seen?.add(value);
    } else {
      if (!Number.isSafeInteger(value) || !Number.isSafeInteger(base)) {
        counts.invalid++;
        return;
      }
      this.sum += BigInt(value as number);
      this.base += BigInt(base as number);
    }
    counts.included++;
  }

  result(): MetricValue {
    const { aggregation, scale = 0, digits = scale, missing, rounding } = this.metric;
    const { included, missing: absent, invalid } = this.counts;
    let reason: MetricReason | undefined;
    if (invalid) reason = 'invalid';
    else if (absent && missing === 'reject') reason = 'missing';
    let n = this.sum, d = 10n ** BigInt(scale);
    if (aggregation === 'rows' || aggregation === 'nonEmpty' || aggregation === 'distinct') {
      n = BigInt(this.seen?.size ?? included);
      d = 1n;
    } else {
      if (!included) reason ??= 'empty';
      if (aggregation === 'average') d *= BigInt(included);
      if (aggregation === 'rate') {
        n *= 100n;
        d = this.base;
      }
    }
    return { ...metricNumber(n, d, digits, rounding, reason), ...this.counts };
  }
}

export function measureMetric(rows: readonly MetricRecord[], metric: MetricDefinition): MetricValue {
  checkMetric(metric);
  const sum = new MetricAccumulator(metric);
  for (const row of rows) sum.add(row);
  return sum.result();
}

/** Recompute percentages from unrounded values. An absent or zero denominator has no percentage. */
export function metricShare(part: MetricNumber, total: MetricNumber): MetricNumber {
  return metricNumber(BigInt(part.numerator) * BigInt(total.denominator) * 100n,
    BigInt(part.denominator) * BigInt(total.numerator), 2, 'halfAway', part.reason ?? total.reason);
}
