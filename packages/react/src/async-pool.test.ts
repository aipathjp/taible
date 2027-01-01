import { expect, it, vi } from 'vitest';
import { AsyncRowModel, GridMetrics, SharedGridBudget } from '@ai-path/tb-data';
import { AsyncWindow } from './async-window.js';
import { GridController } from './controller.js';

it('invalidates queued windows on cancellation, external reload and detachment before a frame', async () => {
  const frames: (() => void)[] = [];
  const metrics = new GridMetrics(30000);
  const pool = new SharedGridBudget({ maxConcurrent: 2, maxQueued: 1, maxPaintsPerFrame: 1, timeoutMs: 500,
    metrics, frame: run => frames.push(run) });
  const model = new AsyncRowModel({ sharedBudget: pool, blockSize: 10,
    fetcher: async () => ({ rows: Array.from({ length: 10 }, (_, i) => i), total: 10 }) });
  await model.ensureRange(0, 0);
  const view = new AsyncWindow(model);
  const closed = view.connect(false);
  view.resize(3);
  await Promise.resolve();
  expect(view.getSnapshot().status).toBe('loading');
  frames.shift()!();
  expect(view.getRow(0)).toBe(0);
  view.scrollToRow(1);
  view.scrollToRow(2);
  frames.shift()!();
  expect(view.getRow(2)).toBe(2);
  view.scrollToRow(3);
  view.cancel();
  frames.shift()!();
  expect(view.getSnapshot().status).toBe('cancelled');
  view.retry();
  model.cancelPending();
  frames.shift()!();
  expect(view.getSnapshot().status).toBe('cancelled');
  pool.paint(() => {}, new AbortController().signal);
  view.retry();
  expect(view.getSnapshot().status).toBe('error');
  frames.shift()!();
  view.scrollToRow(4);
  const watch = vi.fn();
  view.subscribe(watch);
  closed();
  frames.shift()!();
  expect(watch).not.toHaveBeenCalled();
  expect(metrics.snapshot().find(v => v.name === 'firstMs')!.count).toBe(1);
  expect(metrics.snapshot().find(v => v.name === 'paintMs')!.count).toBe(1);
});

it('counts partial patches and stale views without retaining values or input text', async () => {
  const metrics = new GridMetrics(30000);
  const c = new GridController({ rowCount: 2, colCount: 1, metrics });
  const change = { row: 0, col: 0, text: 'sensitive' };
  await c.applyCellPatches([change, change], { chunkSize: 1, yieldToHost: () => c.setCellText(0, 0, 'replacement') });
  await c.applyCellPatches([{ ...change, row: 3 }]);
  const values = metrics.snapshot();
  for (const name of ['applied', 'rejected', 'remaining', 'conflict']) expect(values.find(v => v.name === name)!.total).toBe(1);
  expect(JSON.stringify(values)).not.toContain('sensitive');
});
