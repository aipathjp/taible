import { expect, it, vi } from 'vitest';
import {
  AIClient, MockProvider, analyzeMetric, inspectMetric, lookupMetricTerms, measureMetric, metricCell,
  metricEvidence, metricShare, planMetricExecution, requestMetricExplanation, verifyMetricExplanation,
  type MetricDefinition, type MetricQuery, type MetricRecord, type MetricSource,
} from './index.js';

const money: MetricDefinition = {
  id: 'gross', label: 'Revenue', aliases: ['amount'], unit: 'USD', field: 'amount', type: 'minorUnits',
  scale: 2, aggregation: 'sum', missing: 'exclude', currency: { field: 'unit', code: 'USD' },
};
const ratio: MetricDefinition = {
  id: 'rate', label: 'Share', unit: '%', field: 'part', denominator: 'all', aggregation: 'rate',
  type: 'integer', digits: 2, missing: 'exclude',
};
const query: MetricQuery = {
  metric: money, row: 'product', column: 'region', filters: { detail: true },
  period: { axis: { id: 'sales', field: 'date', grain: 'month', label: 'Sale date' }, month: '2024-02',
    closedThrough: '2024-02', fiscalStart: 12 },
};
const item = (date: string, amount: number, product: number | string = '1', region = 'East') =>
  ({ date, amount, product, region, detail: true, unit: 'USD', hidden: 'secret' });
const source: MetricSource = {
  revision: 'v1', accessVersion: 'a1',
  records: [
    item('2023-02-28', 500), item('2023-12-01', 200), item('2024-01-31', 300),
    item('2024-02-29', 550), item('2024-02-28', 175, 1), item('2024-02-20', -25, '1', 'West'),
    item('2023-02-29', 50), item('2024-03-01', 100), item('2022-12-01', 100),
    { ...item('2024-02-15', 900), detail: false }, item('2024-02-15', 5000, 'forbidden'),
  ],
  fields: ['date', 'amount', 'product', 'region', 'unit', 'detail', 'all', 'part'],
  canRead: row => row.product !== 'forbidden', canInspect: () => true,
  detailFields: ['amount', 'date', 'unit'],
};

it('requires a choice when dictionary terms could mean different dates or different counting rules', () => {
  const words = [query.period.axis, { id: 'billing', label: 'Billing date', aliases: ['Sale date', 'invoice'] }];
  expect(lookupMetricTerms(words, ' Sale date ')).toEqual(words);
  expect(lookupMetricTerms(words, 'ＩＮＶＯＩＣＥ')).toEqual([words[1]]);
  expect(lookupMetricTerms(words, 'sales')).toEqual([words[0]]);
  expect(lookupMetricTerms(words, 'unknown')).toEqual([]);
  const counts = [{ id: 'orders', label: 'Orders', aliases: ['count'] }, { id: 'items', label: 'Items', aliases: ['count'] }];
  expect(lookupMetricTerms(counts, 'count')).toHaveLength(2);
});

it('adds minor units exactly beyond safe integer sums and rounds once using the declared rule', () => {
  const read = (values: (number | null | string)[], extra: Partial<MetricDefinition> = {}) =>
    measureMetric(values.map(amount => ({ amount, unit: 'USD' })), { ...money, ...extra });
  expect(read([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 1]).value).toBe('180143985094819.83');
  expect(read([-100, -101], { aggregation: 'average' }).value).toBe('-1.01');
  expect(read([-100, -101], { aggregation: 'average', rounding: 'halfEven' }).value).toBe('-1.00');
  expect(read([-101, -102], { aggregation: 'average', rounding: 'halfEven' }).value).toBe('-1.02');
  expect(read([100, 100, 102], { aggregation: 'average' }).value).toBe('1.01');
  expect(read([0, null, '', 200], { aggregation: 'average' })).toMatchObject({ value: '1.00', missing: 2, included: 2 });
  expect(read([0, null, '', 200], { aggregation: 'average', missing: 'zero' }).value).toBe('0.50');
  expect(read([0, null], { missing: 'reject' })).toMatchObject({ value: null, reason: 'missing' });
  expect(read([])).toMatchObject({ value: null, reason: 'empty' });
  expect(read([0.25, Number.MAX_SAFE_INTEGER + 1])).toMatchObject({ reason: 'invalid', invalid: 2 });
  expect(measureMetric([{ unit: 'EUR', amount: 1000 }, { unit: 'USD', amount: 999 }], money))
    .toMatchObject({ value: '9.99', otherCurrency: 1 });
  expect(measureMetric([{ amount: 1 }], money).reason).toBe('empty');
  for (const digits of [-1, 1.1, 10]) expect(() => read([1], { digits })).toThrow('precision');
  expect(() => read([1], { type: 'code' })).toThrow('aggregation');
  expect(() => measureMetric([], { ...ratio, denominator: '' })).toThrow('denominator');
  const record = { get amount(): number { throw Error('never called'); }, unit: 'USD' };
  expect(() => measureMetric([record], money)).toThrow('data field');
});

it('separates row count, non-empty count, distinct typed codes, rates, missing pairs, and zero bases', () => {
  const rows = [1, '1', 1, 0, null, '', false].map(code => ({ code }));
  const count = (aggregation: MetricDefinition['aggregation']) => measureMetric(rows,
    { ...money, aggregation, type: 'code', field: 'code', currency: undefined, scale: 0, missing: 'zero' });
  expect(count('rows').value).toBe('7');
  expect(count('nonEmpty').value).toBe('5');
  expect(count('distinct').value).toBe('4');
  expect(measureMetric([{ part: 1, all: 2 }, { part: 1, all: 8 }], ratio).value).toBe('20.00');
  expect(measureMetric([{ part: 1, all: 0 }], ratio)).toMatchObject({ value: null, reason: 'zeroBase' });
  expect(measureMetric([{ part: 1, all: -3 }], ratio).value).toBe('-33.33');
  expect(measureMetric([{ part: 1, all: null }], { ...ratio, missing: 'zero' }).reason).toBe('zeroBase');
  expect(measureMetric([{ part: 1, all: '2' }], ratio).reason).toBe('invalid');
  expect(measureMetric([{ part: 0, all: 5 }], ratio).value).toBe('0.00');
});

it('uses the selected calendar, exact baseline and source population for every margin and share', () => {
  const report = analyzeMetric(source, query);
  expect(report.total).toMatchObject({ records: 3, value: '7.00' });
  expect(report.invalidDates).toBe(1);
  expect(report.periods).toMatchObject({
    baselineMonth: '2023-02', baseline: { value: '5.00' }, fiscalStartMonth: '2023-12',
    movingMonths: ['2023-12', '2024-01', '2024-02'], movingAverage: { value: '4.00' },
    growth: { value: '40.00' }, difference: { value: '2.00' }, cumulative: { value: '12.00' },
  });
  expect(report.plan).toMatchObject({ rowGroups: 2, columnGroups: 2, projectedCells: 4 });
  expect(JSON.stringify(report)).not.toMatch(/forbidden|secret/);
  for (const [selection, value] of [
    [{ row: 0, column: 0 }, '5.50'], [{ row: 0 }, '5.25'], [{ column: 0 }, '7.25'],
    [{ row: 1, column: 1 }, null], [{}, '7.00'],
  ] as const) {
    const detail = inspectMetric(source, report, selection);
    expect(detail.total.value).toBe(value);
    expect(measureMetric(detail.rows, money)).toEqual(metricCell(report, selection));
    expect(JSON.stringify(detail)).not.toContain('secret');
  }
  expect(metricShare(report.rowTotals[0]!, report.total).value).toBe('75.00');
  expect(inspectMetric(source, report, {}, 1).omitted).toBe(2);
  const changed = analyzeMetric(source, { ...query, period: { ...query.period, baseline: '2024-01', fiscalStart: 2, window: 1 } });
  expect(changed.periods).toMatchObject({ cumulative: { value: '7.00' }, growth: { value: '133.33' } });
});

it('refuses stale, over-budget, unauthorized or freshly inconsistent details', () => {
  const report = analyzeMetric(source, query);
  for (const change of [
    { detailFields: ['hidden'] }, { revision: 'v2' }, { accessVersion: 'a2' }, { canInspect: () => false }, { canRead: () => false },
    { records: source.records.map(row => ({ ...row, amount: 10 })) },
  ]) expect(() => inspectMetric({ ...source, ...change }, report, {})).toThrow();
  for (const target of [{ row: -1 }, { column: 0.5 }, { row: 2 }, { column: 3 }]) {
    expect(() => inspectMetric(source, report, target)).toThrow();
  }
  for (const max of [0, 1001, 1.1]) expect(() => inspectMetric(source, report, {}, max)).toThrow('detail limit');
  expect(() => analyzeMetric({ ...source, fields: [] }, query)).toThrow('unavailable');
  const blocked = analyzeMetric(source, { ...query, axes: { maxCells: 3 } });
  expect(blocked.cells).toEqual([]);
  expect(() => inspectMetric(source, blocked, {})).toThrow();
  const many = { ...source, records: [...source.records, item('2024-02-01', 100, 'other')] };
  const reduced = analyzeMetric(many, { ...query, axes: { topRows: 1 } });
  expect(reduced.plan.rows[1]).toMatchObject({ kind: 'other', groups: 2, count: 2 });
  expect(inspectMetric(many, reduced, { row: 1 }).total.value).toBe('2.75');
});

it('marks missing months, unclosed months, invalid dates and unavailable comparisons explicitly', () => {
  const period = (options: Partial<MetricQuery['period']>, records?: MetricRecord[]) =>
    analyzeMetric({ ...source, records: records ?? source.records }, {
      ...query, filters: undefined, period: { ...query.period, ...options },
    });
  const open = period({ closedThrough: '2022-01' });
  expect(open.total).toMatchObject({ reason: 'open', value: null });
  expect(open.periods.baseline.reason).toBe('open');
  expect(() => inspectMetric(source, open, {})).toThrow();
  const gap = period({ month: '2022-03', fiscalStart: undefined });
  expect(gap.total.reason).toBe('gap');
  expect(gap.periods.cumulative.reason).toBe('gap');
  expect(() => inspectMetric(source, gap, {})).toThrow();
  const zero = period({ window: 1 }, [item('2023-02-01', 0), item('2024-02-01', -11)]);
  expect(zero.periods.growth.reason).toBe('zeroBase');
  const bad = period({ window: 1 }, [item('2024-02-01', 1.5), { date: 'not a date' }]);
  expect(bad.periods.movingAverage.reason).toBe('invalid');
  expect(bad.invalidDates).toBe(1);
  for (const invalid of [{ month: '2024-13' }, { month: '0000-02' }, { baseline: '2024-02' },
    { window: 13 }, { window: 0.5 }, { fiscalStart: 0 }]) expect(() => period(invalid)).toThrow();
  const rates = analyzeMetric({ ...source, records: [
    { ...item('2024-02-01', 0), part: 3, all: 20 }, { ...item('2024-02-02', 0), part: 1, all: 5 },
  ] }, { ...query, metric: ratio, period: { ...query.period, fiscalStart: 2, window: 1 } });
  expect(rates.total.value).toBe('16.00');
  expect(rates.periods.cumulative.value).toBe('16.00');
});

it('sends only authorized numeric evidence and verifies references, periods and presentation classes', async () => {
  const report = analyzeMetric(source, query);
  const evidence = metricEvidence(report, ['total', 'difference']);
  expect(evidence).toEqual({ metricId: 'gross', period: '2024-02', facts: [
    { reference: 'total', value: '7.00' }, { reference: 'difference', value: '2.00' },
  ] });
  const fact = { ...evidence.facts[0]!, period: evidence.period, metricId: 'gross', kind: 'observed' };
  const provider = new MockProvider({ objects: [fact] });
  const send = vi.spyOn(provider, 'generateObject');
  const client = new AIClient(provider);
  expect(await requestMetricExplanation(client, report, ['total', 'difference'])).toEqual(fact);
  expect(JSON.parse(send.mock.calls[0]![0].prompt)).toEqual(evidence);
  await expect(requestMetricExplanation(client, report, [])).rejects.toThrow('No permitted');
  expect(client.getCallCount()).toBe(1);
  for (const change of [{ period: 'later' }, { metricId: 'other' }, { value: '7.01' }, { reference: 'baseline' },
    { kind: 'difference' }, { cause: 'definite' }]) {
    expect(() => verifyMetricExplanation(evidence, { ...fact, ...change })).toThrow();
  }
  for (const kind of ['estimate', 'hypothesis']) expect(verifyMetricExplanation(evidence, { ...fact, kind }).kind).toBe(kind);
  expect(verifyMetricExplanation(evidence, { ...fact, ...evidence.facts[1], kind: 'difference' }).value).toBe('2.00');
  expect(() => metricEvidence({ ...report, query: { ...query, metric: { ...money, id: '<tag>' } } }, [])).toThrow('identifier');
  expect(metricEvidence(analyzeMetric({ ...source, records: [] }, query), ['growth']).facts).toEqual([]);
});

it('constrains single facts to a matching category and checks even a provider that ignores the schema', async () => {
  const report = analyzeMetric(source, query);
  for (const reference of ['total', 'baseline', 'difference', 'growth', 'movingAverage', 'cumulative'] as const) {
    const evidence = metricEvidence(report, [reference]);
    const { value } = evidence.facts[0]!;
    const kind = reference === 'difference' || reference === 'growth' ? 'difference' : 'observed';
    const fact = { metricId: 'gross', period: '2024-02', reference, value, kind };
    const provider = new MockProvider({ objects: [fact, { ...fact, kind: 'hypothesis' }, { ...fact, value: '0' }] });
    const send = vi.spyOn(provider, 'generateObject');
    const client = new AIClient(provider, { maxOutputTokens: 480 });
    expect(await requestMetricExplanation(client, report, [reference])).toEqual(fact);
    const input = send.mock.calls[0]![0];
    expect(input.maxOutputTokens).toBe(480);
    expect(input.schema).toMatchObject({
      required: Object.keys(fact), additionalProperties: false,
      properties: Object.fromEntries(Object.entries(fact).map(([key, entry]) => [key, { enum: [entry] }])),
    });
    expect(JSON.parse(input.prompt)).toEqual(evidence);
    await expect(requestMetricExplanation(client, report, [reference])).rejects.toThrow('measured fact');
    await expect(requestMetricExplanation(client, report, [reference])).rejects.toThrow('Unsupported');
  }
});

it('selects an execution site before fetching any records', () => {
  expect(planMetricExecution(5000)).toBe('local');
  expect(planMetricExecution(5001)).toBe('worker');
  expect(planMetricExecution(100_000)).toBe('worker');
  expect(planMetricExecution(100_001)).toBe('server');
  expect(planMetricExecution(1, { confidential: true })).toBe('server');
  expect(planMetricExecution(2, { localRows: 2, workerRows: 3 })).toBe('local');
  for (const input of [-1, Infinity, 2.2]) expect(() => planMetricExecution(input)).toThrow();
  expect(() => planMetricExecution(1, { workerRows: 10 })).toThrow('limits');
});

it('recomputes a non-additive metric over the year instead of adding distinct monthly counts', () => {
  const report = analyzeMetric(source, { ...query, metric: {
    id: 'products', label: 'Products', field: 'product', type: 'code', unit: 'items',
    aggregation: 'distinct', missing: 'exclude',
  } });
  expect(report.total.value).toBe('2');
  expect(report.periods.cumulative.value).toBe('2');
  expect(report.periods.difference.value).toBe('1');
  expect(report.periods.movingAverage.value).toBe('1');
});

it('rejects unsupported dictionary settings from serialized input instead of changing aggregation semantics', () => {
  for (const key of ['aggregation', 'type', 'rounding', 'missing']) {
    const parsed = JSON.parse(JSON.stringify({ ...money, [key]: 'unknown' }));
    expect(() => measureMetric([], parsed)).toThrow('Invalid metric definition');
  }
});
