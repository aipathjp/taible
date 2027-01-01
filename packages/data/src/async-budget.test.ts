import { afterEach, expect, it, vi } from 'vitest';
import { AsyncRowModel, GridMetrics, RowReadError, SharedGridBudget } from './index.js';

const options = { maxConcurrent: 1, maxQueued: 4, maxPaintsPerFrame: 1, timeoutMs: 50 };
const open = new AbortController().signal;
const hang = () => new Promise<never>(() => {});
afterEach(() => { vi.useRealTimers(); });

it('accepts numeric summaries only and retires samples by size, expiration and explicit clear', () => {
  vi.useFakeTimers();
  const metrics = new GridMetrics(100, 3);
  metrics.record('active', 51);
  for (const n of [6, 3, 4]) metrics.record('active', n);
  expect(metrics.snapshot().find(v => v.name === 'active')).toMatchObject({ maximum: 6, count: 3, p95: 6, total: 13 });
  vi.advanceTimersByTime(100);
  expect(metrics.snapshot().every(v => !v.count)).toBe(true);
  for (const value of [-1, NaN]) expect(() => metrics.record('active', value)).toThrow();
  expect(() => metrics.record('user-data' as never)).toThrow();
  metrics.record('cancelled');
  metrics.setEnabled(false);
  metrics.record('retry');
  expect(metrics.snapshot().every(v => !v.count)).toBe(true);
  metrics.setEnabled(true);
  metrics.record('retry');
  expect(metrics.snapshot().find(v => v.name === 'retry')!.count).toBe(1);
  metrics.clear();
  expect(metrics.snapshot().every(v => !v.count)).toBe(true);
  for (const settings of [{ attempts: 0 }, { attempts: 9 }, { maxQueued: 1.2 }, { timeoutMs: 700000 }, { retryDelayMs: 62 }]) {
    expect(() => new SharedGridBudget({ ...options, ...settings })).toThrow();
  }
});

it('bounds shared reads, gives active grids priority and releases active and queued owners immediately', async () => {
  const budget = new SharedGridBudget({ ...options, timeoutMs: 4000 });
  const a = new AbortController();
  const b = new AbortController();
  const calls: number[] = [];
  const first = budget.read(hang, a.signal).catch(e => e.name);
  const pending = budget.read(hang, b.signal).catch(e => e.name);
  const rest = [0, 1, 2].map(n => budget.read(async () => calls.push(n), open, n === 1 ? 8 : 0));
  expect(budget.getStats()).toMatchObject({ active: 1, waiting: 4 });
  await expect(budget.read(hang, open)).rejects.toThrow(/queue/);
  b.abort();
  a.abort();
  expect(await first).toBe('AbortError');
  expect(await pending).toBe('AbortError');
  await Promise.all(rest);
  expect(calls).toEqual([1, 0, 2]);
  expect(budget.getStats()).toMatchObject({ active: 0, waiting: 0, peak: 1 });
  await expect(budget.read(hang, a.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('honors retry intervals and timeout, never retries authentication or arbitrary failures, and cancels during backoff', async () => {
  vi.useFakeTimers();
  const metrics = new GridMetrics(500);
  const pool = new SharedGridBudget({ ...options, attempts: 3, retryDelayMs: 10, metrics });
  const job = vi.fn().mockRejectedValueOnce(new RowReadError(429, 24)).mockRejectedValueOnce(new RowReadError(503)).mockResolvedValue(42);
  const result = pool.read(job, open);
  await vi.advanceTimersByTimeAsync(23);
  expect(job).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(20);
  expect(job).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toBe(42);
  for (const error of [new RowReadError(403), Error('offline'), new RowReadError(503, Infinity), new RowReadError(429, 900)]) {
    const read = vi.fn().mockRejectedValue(error);
    await expect(pool.read(read, open)).rejects.toBe(error);
    expect(read).toHaveBeenCalledOnce();
  }
  const slow = vi.fn(hang);
  const failed = pool.read(slow, open).catch(error => error.status);
  await vi.advanceTimersByTimeAsync(200);
  expect(await failed).toBe(408);
  expect(slow).toHaveBeenCalledTimes(3);
  const cancel = new AbortController();
  const delayed = pool.read(async () => { throw new RowReadError(503); }, cancel.signal).catch(e => e.name);
  await vi.advanceTimersByTimeAsync(1);
  cancel.abort();
  expect(await delayed).toBe('AbortError');
  const active = new AbortController();
  const stopped = pool.read(hang, active.signal).catch(e => e.name);
  active.abort();
  expect(await stopped).toBe('AbortError');
  expect(metrics.snapshot().find(v => v.name === 'cancelled')!.total).toBe(2);
  expect(JSON.stringify(metrics.snapshot())).not.toContain('offline');
  expect(pool.getStats()).toMatchObject({ active: 0, waiting: 0 });
});

it('admits a bounded number of paints per frame and removes cancelled panels', async () => {
  vi.useFakeTimers();
  const pool = new SharedGridBudget(options);
  const closed = new AbortController();
  const paints: number[] = [];
  pool.paint(() => paints.push(0), closed.signal);
  closed.abort();
  expect(pool.paint(() => {}, closed.signal)).toBe(false);
  for (let n = 1; n <= 4; n++) pool.paint(() => paints.push(n), open, n === 3 ? 8 : 0);
  expect(pool.paint(() => {}, open)).toBe(false);
  await vi.advanceTimersByTimeAsync(16);
  expect(paints).toEqual([3]);
  await vi.advanceTimersByTimeAsync(48);
  expect(paints).toEqual([3, 1, 2, 4]);
  expect(pool.getStats()).toMatchObject({ peakPaints: 1, paints: 0 });
});

it('shares the same limits across six real block caches, including a cancelled scope', async () => {
  const pool = new SharedGridBudget({ ...options, maxConcurrent: 2, timeoutMs: 1000, metrics: new GridMetrics(60000) });
  const models = Array.from({ length: 6 }, (_, n) => new AsyncRowModel({
    sharedBudget: pool, weight: () => n, blockSize: 1,
    fetcher: async offset => ({ rows: [offset + n], total: 12000000 }),
  }));
  const all = models.map(m => m.ensureRange(0, 0));
  models[2]!.invalidate();
  const outcomes = await Promise.allSettled(all);
  expect(outcomes.filter(x => x.status === 'fulfilled')).toHaveLength(5);
  expect(pool.getStats()).toMatchObject({ active: 0, waiting: 0, peak: 2 });
  expect(models[2]!.getRow(0)).toBeUndefined();
  expect(models[5]!.getRow(0)).toBe(5);
});
