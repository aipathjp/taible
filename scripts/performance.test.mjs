import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { benchmark, checkBudget, distribution } from './performance.mjs';

const config = JSON.parse(readFileSync(new URL('./performance-budget.json', import.meta.url)));

test('require finite, bounded, executable workload settings', () => {
  assert.equal(checkBudget(config), config);
  for (const field of Object.keys(config)) {
    const missing = { ...config };
    delete missing[field];
    assert.throws(() => checkBudget(missing));
    for (const invalid of ['1', 0, -1, Infinity, NaN]) assert.throws(() => checkBudget({ ...config, [field]: invalid }));
  }
  for (const patch of [
    { rows: 100_000_000 }, { columns: 3 }, { dominantPercent: 100 }, { reducedRows: config.rows },
    { trials: 1 }, { latencyMs: 101 }, { editStride: config.rows }, { blockSize: config.rows }, { other: 1 },
  ]) assert.throws(() => checkBudget({ ...config, ...patch }));
});

test('report nearest-rank quantiles and maxima without changing trial order', () => {
  const sample = Array.from({ length: 20 }, (_, i) => 20 - i);
  assert.deepEqual(distribution(sample), { min: 1, p50: 10, p95: 19, max: 20 });
  assert.equal(sample[0], 20);
  assert.equal(distribution([]), null);
});

test('real timed grid operations over budget stay failed after the smaller replay', async () => {
  const consumer = { require: createRequire(new URL('../examples/playground/package.json', import.meta.url)) };
  const workload = {
    ...config, rows: 300, reducedRows: 100, trials: 5, warmups: 1, columns: 6,
    latencyMs: 1, maxP95Ms: 0.000001, maxRssMiB: 0.01,
  };
  const result = await benchmark({ current: consumer, previous: consumer }, workload);
  assert.equal(result.ok, false);
  assert.equal(result.primary.rows, workload.rows);
  assert.equal(result.diagnostic.rows, workload.reducedRows);
  for (const report of [result.primary, result.diagnostic]) {
    assert.equal(report.samples.previous.length, workload.trials);
    assert.equal(report.samples.current.length, workload.trials);
    assert(report.current.ms.p95 > workload.maxP95Ms);
    assert(report.failures.some(issue => issue.reason === 'p95'));
    assert(report.failures.some(issue => issue.reason === 'memory'));
    assert(!report.failures.some(issue => issue.trial !== undefined));
  }
});
