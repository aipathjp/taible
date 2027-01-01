import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

const MiB = 1024 * 1024;
const fields = [
  'warmups', 'trials', 'rows', 'reducedRows', 'columns', 'dominantPercent', 'formulaStride',
  'editStride', 'blockSize', 'latencyMs', 'maxP95Ms', 'maxRssMiB', 'maxMedianRatio', 'noiseFloorMs',
];

export function checkBudget(spec) {
  assert.deepEqual(Object.keys(spec).sort(), [...fields].sort());
  for (const name of fields) {
    const n = spec[name];
    const limit = ['maxP95Ms', 'maxMedianRatio', 'maxRssMiB'].includes(name);
    assert(Number.isFinite(n) && n > 0 && (limit || Number.isSafeInteger(n)), 'Invalid performance setting ' + name);
  }
  assert(spec.trials >= 5 && spec.trials <= 50 && spec.warmups <= 10);
  assert(spec.reducedRows >= 100 && spec.reducedRows < spec.rows);
  assert(spec.columns >= 4 && spec.rows * spec.columns <= 1_000_000);
  assert(spec.dominantPercent < 100 && spec.latencyMs <= 100 && spec.blockSize <= spec.reducedRows);
  assert(spec.editStride < spec.reducedRows && spec.formulaStride < spec.reducedRows);
  return spec;
}

function dataset(rows, config) {
  const values = [];
  let total = 0;
  let matches = 0;
  for (let row = 0; row < rows; row++) {
    const dominant = row % 100 < config.dominantPercent;
    const price = (row * 103) % 1009 + 1;
    const line = [dominant ? '東' : '西', price, 3,
      row % config.formulaStride ? price * 3 : `=B${row + 1}*C${row + 1}`];
    for (let col = 4; col < config.columns; col++) line.push((row * col) % 113);
    values.push(line);
    if (dominant) {
      matches++;
      total += row % config.editStride === 0 ? price + 1 : price;
    }
  }
  return { values, matches, total };
}

// Same public calls, same inputs and checks on both versions. Use physical
// indices only before sorting. Simulate bounded transport latency locally.
async function measure({ require }, config, input) {
  const { GridController } = require('@ai-path/tb-react');
  const { AsyncRowModel } = require('@ai-path/tb-data');
  const rows = input.values.length;
  global.gc?.();
  const heapStart = process.memoryUsage().heapUsed;
  const start = performance.now();
  const grid = new GridController({ rowCount: rows, colCount: config.columns });
  grid.setData(input.values);
  const loaded = performance.now();
  for (let row = 0; row < rows; row += config.editStride) {
    grid.setCellText(row, 1, String(input.values[row][1] + 1));
  }
  for (let row = 0; row < rows; row += config.formulaStride) {
    const price = input.values[row][1] + (row % config.editStride === 0 ? 1 : 0);
    assert.equal(grid.getValue(row, 3), price * 3);
  }
  const changed = performance.now();
  grid.setColumnSetFilter(0, ['東']);
  grid.toggleSort(1);
  assert.equal(grid.getRowCount(), input.matches);
  assert.equal(grid.aggregateColumn(1, 'sum'), input.total);
  assert(grid.getValue(0, 1) <= grid.getValue(input.matches - 1, 1));
  const filtered = performance.now();
  const model = new AsyncRowModel({
    blockSize: config.blockSize,
    async fetcher(offset, limit) {
      await delay(config.latencyMs);
      return { rows: input.values.slice(offset, offset + limit), total: rows };
    },
  });
  for (const index of [0, Math.floor(rows / 2), rows - 1]) {
    await model.ensureRange(index, index);
    assert.deepEqual(model.getRow(index), input.values[index]);
  }
  const end = performance.now();
  const { rss, heapUsed } = process.memoryUsage();
  return {
    ms: end - start, loadMs: loaded - start, editMs: changed - loaded, viewMs: filtered - changed,
    pageMs: end - filtered, heapMiB: heapUsed / MiB, heapDeltaMiB: (heapUsed - heapStart) / MiB, rssMiB: rss / MiB,
  };
}

export function distribution(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = p => sorted[Math.ceil(p * sorted.length) - 1];
  return { min: sorted[0], p50: rank(0.5), p95: rank(0.95), max: sorted.at(-1) };
}

const summarize = samples => Object.fromEntries(['ms', 'loadMs', 'editMs', 'viewMs', 'pageMs', 'heapMiB', 'heapDeltaMiB', 'rssMiB']
  .map(key => [key, distribution(samples.map(sample => sample[key]))]));

export async function compare(pair, config, rows) {
  const data = dataset(rows, config);
  const samples = { previous: [], current: [] };
  const failures = [];
  for (let i = -config.warmups; i < config.trials; i++) {
    for (const version of i % 2 ? ['previous', 'current'] : ['current', 'previous']) {
      try {
        const sample = await measure(pair[version], config, data);
        if (i >= 0) samples[version].push(sample);
      } catch (error) {
        failures.push({ version, trial: i, reason: error instanceof assert.AssertionError ? 'incorrect-result' : 'execution' });
        console.error(`${version} trial ${i} failed`, error);
      }
    }
    if (failures.length) break;
  }
  const previous = summarize(samples.previous);
  const current = summarize(samples.current);
  const ratio = previous.ms && current.ms ? current.ms.p50 / Math.max(config.noiseFloorMs, previous.ms.p50) : null;
  const peakRssMiB = process.resourceUsage().maxRSS / 1024;
  if (current.ms?.p95 > config.maxP95Ms) failures.push({ reason: 'p95' });
  if (ratio !== null && ratio > config.maxMedianRatio) failures.push({ reason: 'median-regression' });
  if (peakRssMiB > config.maxRssMiB) failures.push({ reason: 'memory' });
  return { rows, samples, previous, current, peakRssMiB, ratio, failures };
}

export async function benchmark(pair, budget) {
  const config = checkBudget(budget);
  const primary = await compare(pair, config, config.rows);
  const ok = !primary.failures.length;
  const diagnostic = ok ? null : await compare(pair, config, config.reducedRows);
  return { config, primary, diagnostic, ok };
}
