import { describe, it, expect, vi } from 'vitest';
import { AsyncRowModel, type AsyncRowModelOptions, type RowFetcher } from './async-rows.js';

/** A fetcher over a synthetic dataset of `total` rows; counts calls. */
function makeFetcher(total: number) {
  const calls: Array<{ offset: number; limit: number }> = [];
  const fetcher: RowFetcher<string> = (offset, limit) => {
    calls.push({ offset, limit });
    const rows: string[] = [];
    for (let i = offset; i < Math.min(offset + limit, total); i++) {
      rows.push(`row${i}`);
    }
    return Promise.resolve({ rows, total });
  };
  return { fetcher, calls };
}

describe('AsyncRowModel', () => {
  it('loads covering blocks for a range and serves cached rows', async () => {
    const { fetcher, calls } = makeFetcher(50);
    const m = new AsyncRowModel({ fetcher, blockSize: 10 });
    expect(m.getRow(5)).toBeUndefined(); // not loaded yet
    expect(m.isLoaded(5)).toBe(false);

    await m.ensureRange(5, 24); // blocks 0,1,2
    expect(calls.map((c) => c.offset)).toEqual([0, 10, 20]);
    expect(m.getTotal()).toBe(50);
    expect(m.isTotalKnown()).toBe(true);
    expect(m.isLoaded(5)).toBe(true);
    expect(m.getRow(5)).toBe('row5');
    expect(m.getRow(24)).toBe('row24');
    // Block 3 (index 30+) not requested.
    expect(m.getRow(30)).toBeUndefined();
  });

  it('does not refetch already-cached blocks', async () => {
    const { fetcher, calls } = makeFetcher(30);
    const m = new AsyncRowModel({ fetcher, blockSize: 10 });
    await m.ensureRange(0, 5); // block 0
    await m.ensureRange(0, 9); // block 0 again -> cached
    expect(calls).toHaveLength(1);
  });

  it('deduplicates concurrent requests for the same block', async () => {
    const { fetcher, calls } = makeFetcher(30);
    const m = new AsyncRowModel({ fetcher, blockSize: 10 });
    await Promise.all([m.ensureRange(0, 5), m.ensureRange(2, 8)]); // both need block 0 only
    expect(calls).toHaveLength(1);
  });

  it('notifies subscribers as blocks arrive and on invalidate', async () => {
    const { fetcher } = makeFetcher(20);
    const m = new AsyncRowModel({ fetcher, blockSize: 10 });
    const listener = vi.fn();
    const off = m.subscribe(listener);
    await m.ensureRange(0, 5);
    expect(listener).toHaveBeenCalledTimes(1);
    m.invalidate();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(m.isLoaded(0)).toBe(false);
    expect(m.getTotal()).toBe(0);
    expect(m.isTotalKnown()).toBe(false);
    off();
    m.invalidate();
    expect(listener).toHaveBeenCalledTimes(2); // unsubscribed
  });

  it('refetches after invalidate', async () => {
    const { fetcher, calls } = makeFetcher(20);
    const m = new AsyncRowModel({ fetcher, blockSize: 10 });
    await m.ensureRange(0, 5);
    m.invalidate();
    await m.ensureRange(0, 5);
    expect(calls).toHaveLength(2);
  });

  it('clamps negative indices and a negative range start', async () => {
    const { fetcher, calls } = makeFetcher(20);
    const m = new AsyncRowModel({ fetcher, blockSize: 10 });
    expect(m.getRow(-1)).toBeUndefined();
    await m.ensureRange(-5, 5); // clamps to block 0
    expect(calls.map((c) => c.offset)).toEqual([0]);
  });

  it('uses a default block size of 100 when unspecified', async () => {
    const { fetcher, calls } = makeFetcher(5);
    const m = new AsyncRowModel({ fetcher });
    await m.ensureRange(0, 0);
    expect(calls[0]!.limit).toBe(100);
  });

  it('defaults the block size and floors it to at least 1', async () => {
    const { fetcher, calls } = makeFetcher(5);
    const m = new AsyncRowModel({ fetcher, blockSize: 0 }); // -> 1
    await m.ensureRange(0, 2);
    expect(calls.map((c) => c.limit)).toEqual([1, 1, 1]);
    expect(m.getRow(2)).toBe('row2');
  });
});

interface Hold {
  offset: number;
  signal: AbortSignal;
  resolve: (value: { rows: string[]; total: number }) => void;
  reject: (error: Error) => void;
}

function heldBlocks(options: Omit<AsyncRowModelOptions<string>, 'fetcher'> = {}) {
  const calls: Hold[] = [];
  const model = new AsyncRowModel<string>({
    blockSize: 2,
    fetcher: (offset, _limit, signal) => new Promise((resolve, reject) => {
      calls.push({ offset, signal: signal!, resolve, reject });
    }),
    ...options,
  });
  return { model, calls };
}

describe('AsyncRowModel budgets', () => {
  it('starts all blocks immediately by default and accepts the original two argument fetcher', async () => {
    const { fetcher, calls } = makeFetcher(250_000);
    const model = new AsyncRowModel({ fetcher });
    const all = model.ensureRange(0, 249_999);
    expect(model.getStats()).toMatchObject({ requests: 2500, activeBlocks: 2500, queuedBlocks: 0 });
    await all;
    expect(calls).toHaveLength(2500);
    expect(model.getStats()).toMatchObject({ activeBlocks: 0, cachedBlocks: 2500 });
    expect(model.getRow(249_999)).toBe('row249999');
  });

  it('deduplicates running and waiting requests and admits work in FIFO order', async () => {
    const { model, calls } = heldBlocks({ maxConcurrent: 2, maxQueuedBlocks: 2 });
    const first = model.ensureRange(0, 7);
    const overlap = model.ensureRange(0, 5);
    expect(calls.map(c => c.offset)).toEqual([0, 2]);
    expect(model.getStats()).toMatchObject({ activeBlocks: 2, queuedBlocks: 2, deduplicated: 3 });
    await expect(model.ensureRange(8, 9)).rejects.toThrow('maxQueuedBlocks');
    calls[1]!.resolve({ rows: ['2'], total: 12 });
    await Promise.resolve();
    expect(calls.map(c => c.offset)).toEqual([0, 2, 4]);
    const last = model.ensureRange(2, 9); // Cached, active, queued, and exactly one new block.
    expect(model.getStats()).toMatchObject({ cacheHits: 1, deduplicated: 5, activeBlocks: 2, queuedBlocks: 2 });
    calls[0]!.resolve({ rows: ['0'], total: 12 });
    calls[2]!.resolve({ rows: ['4'], total: 12 });
    await overlap;
    expect(calls.map(c => c.offset)).toEqual([0, 2, 4, 6, 8]);
    calls[3]!.resolve({ rows: ['6'], total: 12 });
    calls[4]!.resolve({ rows: ['8'], total: 12 });
    await Promise.all([first, last]);
    expect(model.getStats()).toMatchObject({ requests: 5, cachedBlocks: 5, activeBlocks: 0, queuedBlocks: 0 });
    expect(model.getRow(6)).toBe('6');
  });

  it('rejects impossible demand before starting any request and still serves cache and duplicates', async () => {
    const { model, calls } = heldBlocks({ maxConcurrent: 1, maxQueuedBlocks: 0 });
    await expect(model.ensureRange(0, Number.MAX_SAFE_INTEGER)).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
    const first = model.ensureRange(0, 1);
    const second = model.ensureRange(1, 1);
    calls[0]!.resolve({ rows: ['ok'], total: 10 });
    await Promise.all([first, second]);
    await model.ensureRange(0, 1);
    expect(calls).toHaveLength(1);
  });

  it('refreshes LRU order on reads and explicit demand but not membership checks', async () => {
    const { fetcher, calls } = makeFetcher(50);
    const model = new AsyncRowModel({ fetcher, blockSize: 10, maxCachedBlocks: 2 });
    await model.ensureRange(0, 19);
    expect(model.getRow(3)).toBe('row3');
    expect(model.isLoaded(10)).toBe(true);
    await model.ensureRange(20, 29);
    expect(model.isLoaded(0)).toBe(true);
    expect(model.getRow(10)).toBeUndefined();
    await model.ensureRange(0, 3);
    await model.ensureRange(10, 11);
    expect(model.isLoaded(0)).toBe(true);
    expect(model.isLoaded(20)).toBe(false);
    expect(calls.map(c => c.offset)).toEqual([0, 10, 20, 10]);
    expect(model.getStats()).toMatchObject({ cachedBlocks: 2, evictions: 2, cacheHits: 1 });
  });

  it('limits lookahead by cache, queue and the last known row', async () => {
    const { fetcher, calls } = makeFetcher(25);
    const model = new AsyncRowModel({
      fetcher, blockSize: 10, maxConcurrent: 1, maxQueuedBlocks: 1, prefetchBlocks: 5,
    });
    await model.ensureRange(-10, -1);
    expect(calls).toHaveLength(0);
    await model.ensureRange(0, 1);
    expect(calls.map(c => c.offset)).toEqual([0, 10]);
    await model.ensureRange(10, 11);
    expect(calls.map(c => c.offset)).toEqual([0, 10, 20]);
    await model.ensureRange(24, 24);
    expect(calls).toHaveLength(3);

    const bounded = new AsyncRowModel({ fetcher, blockSize: 10, maxCachedBlocks: 2, prefetchBlocks: 10 });
    await bounded.ensureRange(0, 5);
    expect(bounded.getRow(0)).toBe('row0');
    expect(bounded.getRow(10)).toBe('row10');
    expect(bounded.getStats()).toMatchObject({ requests: 2, evictions: 0 });
  });

  it('validates limits and range endpoints before dispatch', async () => {
    const { fetcher, calls } = makeFetcher(5);
    for (const key of ['blockSize', 'maxConcurrent', 'maxCachedBlocks', 'maxQueuedBlocks', 'prefetchBlocks']) {
      for (const value of [-1, 1.2, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
        expect(() => new AsyncRowModel({ fetcher, [key]: value })).toThrow(key);
      }
    }
    expect(() => new AsyncRowModel({ fetcher, maxCachedBlocks: 0 })).toThrow('maxCachedBlocks');
    expect(() => new AsyncRowModel({ fetcher, maxConcurrent: 0 })).toThrow('maxConcurrent');
    const model = new AsyncRowModel({ fetcher });
    await expect(model.ensureRange(0, Infinity)).rejects.toThrow(RangeError);
    await expect(model.ensureRange(NaN, 0)).rejects.toThrow(RangeError);
    await expect(model.ensureRange(0, Number.MAX_SAFE_INTEGER)).rejects.toThrow('Too many blocks');
    const oversized = new AsyncRowModel({ fetcher, prefetchBlocks: Number.MAX_SAFE_INTEGER });
    await expect(oversized.ensureRange(0, 0)).rejects.toThrow('Too many blocks');
    expect(calls).toHaveLength(0);
  });
});

describe('AsyncRowModel generation and error handling', () => {
  it('invalidates queued work and ignores a late success and failure over newer requests for the same blocks', async () => {
    const { model, calls } = heldBlocks({ maxConcurrent: 2 });
    const listener = vi.fn();
    model.subscribe(listener);
    const old = model.ensureRange(0, 5);
    const before = model.getStats();
    model.invalidate();
    await expect(old).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(2);
    expect(calls.every(c => c.signal.aborted)).toBe(true);
    expect(before.generation).toBe(0);
    expect(model.getStats()).toMatchObject({ generation: 1, activeBlocks: 0, queuedBlocks: 0, cancelled: 3 });

    const fresh = model.ensureRange(0, 5);
    expect(calls[2]!.signal.aborted).toBe(false);
    calls[0]!.resolve({ rows: ['old'], total: 999 });
    calls[1]!.reject(new Error('old failure'));
    await Promise.resolve();
    expect(model.getStats()).toMatchObject({ activeBlocks: 2, queuedBlocks: 1, failures: 0, cachedBlocks: 0 });
    expect(model.isTotalKnown()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    const duplicate = model.ensureRange(0, 3);
    expect(calls).toHaveLength(4);
    calls[2]!.resolve({ rows: ['new'], total: 8 });
    calls[3]!.resolve({ rows: ['new2'], total: 8 });
    await duplicate;
    calls[4]!.resolve({ rows: ['new4'], total: 8 });
    await fresh;
    expect(model.getRow(0)).toBe('new');
    expect(model.getTotal()).toBe(8);
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('gives an arrival listener the chance to stop queued work before dispatch', async () => {
    const { model, calls } = heldBlocks({ maxConcurrent: 1 });
    const release = model.subscribe(() => {
      release();
      model.invalidate();
    });
    const loaded = model.ensureRange(0, 1);
    const waiting = model.ensureRange(2, 3);
    calls[0]!.resolve({ rows: ['ready'], total: 10 });
    await loaded;
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(1);
    expect(model.getStats()).toMatchObject({ cachedBlocks: 0, activeBlocks: 0, queuedBlocks: 0 });
  });

  it('cancels promptly even with an uncooperative fetcher and retains cached data', async () => {
    const { model, calls } = heldBlocks();
    const first = model.ensureRange(0, 1);
    calls[0]!.resolve({ rows: ['ready'], total: 50 });
    await first;
    const pending = model.ensureRange(2, 3);
    const abort = vi.fn();
    calls[1]!.signal.addEventListener('abort', abort);
    model.cancelPending();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(abort).toHaveBeenCalledOnce();
    expect(model.getRow(0)).toBe('ready');
    expect(model.getTotal()).toBe(50);
    expect(model.getStats()).toMatchObject({ generation: 1, cachedBlocks: 1, cancelled: 1 });
  });

  it('allows an abort listener to request the same block in the next generation', async () => {
    const { model, calls } = heldBlocks({ maxConcurrent: 1 });
    const old = model.ensureRange(0, 0);
    let replacement!: Promise<void>;
    calls[0]!.signal.addEventListener('abort', () => { replacement = model.ensureRange(0, 0); });
    model.invalidate();
    await expect(old).rejects.toMatchObject({ name: 'AbortError' });
    calls[1]!.resolve({ rows: ['new'], total: 1 });
    await replacement;
    calls[0]!.resolve({ rows: ['stale'], total: 200 });
    await Promise.resolve();
    expect(model.getTotal()).toBe(1);
    expect(model.getRow(0)).toBe('new');
  });

  it('frees queue capacity after rejection and allows immediate retry of the failed block', async () => {
    const { model, calls } = heldBlocks({ maxConcurrent: 1 });
    const first = model.ensureRange(0, 1);
    const alsoFirst = model.ensureRange(1, 1);
    const second = model.ensureRange(2, 3);
    const error = new Error('offline');
    calls[0]!.reject(error);
    await expect(first).rejects.toBe(error);
    await expect(alsoFirst).rejects.toBe(error);
    expect(calls[1]!.offset).toBe(2);
    expect(model.isLoaded(0)).toBe(false);
    const retry = model.ensureRange(0, 1);
    calls[1]!.resolve({ rows: ['ready'], total: 5 });
    await second;
    calls[2]!.resolve({ rows: ['recovered'], total: 5 });
    await retry;
    expect(model.getRow(0)).toBe('recovered');
    expect(model.getStats()).toMatchObject({ failures: 1, requests: 3, activeBlocks: 0, queuedBlocks: 0 });
  });

  it('handles synchronous throws and propagates listener errors separately', async () => {
    let first = true;
    const model = new AsyncRowModel({
      fetcher() {
        if (first) {
          first = false;
          throw new Error('fetch failed');
        }
        return Promise.resolve({ rows: ['ok'], total: 1 });
      },
    });
    await expect(model.ensureRange(0, 0)).rejects.toThrow('fetch failed');
    const release = model.subscribe(() => { throw new Error('subscriber failed'); });
    await expect(model.ensureRange(0, 0)).rejects.toThrow('subscriber failed');
    release();
    await model.ensureRange(0, 0);
    expect(model.getRow(0)).toBe('ok');
    expect(model.getStats()).toMatchObject({ requests: 2, failures: 1 });
  });

  it('rejects malformed fetch results and leaves them out of the cache', async () => {
    const { model, calls } = heldBlocks();
    for (const block of [
      { rows: [], total: NaN },
      { rows: [], total: -1 },
      { rows: null as unknown as string[], total: 3 },
      { rows: ['a', 'b', 'c'], total: 3 },
    ]) {
      const current = model.ensureRange(0, 1);
      calls.at(-1)!.resolve(block);
      await expect(current).rejects.toThrow(RangeError);
      expect(model.isLoaded(0)).toBe(false);
      expect(model.isTotalKnown()).toBe(false);
    }
    expect(model.getStats().failures).toBe(4);
  });
});

it('reports only accepted rows including short last blocks, cache evictions and explicit reloads', async () => {
  const { fetcher } = makeFetcher(7);
  const model = new AsyncRowModel({ fetcher, blockSize: 4, maxCachedBlocks: 1 });
  expect(model.getBlockSize()).toBe(4);
  await model.ensureRange(0, 6);
  await model.ensureRange(5, 6);
  expect(model.getStats()).toMatchObject({ requests: 2, fetchedRows: 7, cachedBlocks: 1, cacheHits: 1 });
  model.invalidate();
  await model.ensureRange(6, 6);
  expect(model.getStats()).toMatchObject({ requests: 3, fetchedRows: 10 });
});
