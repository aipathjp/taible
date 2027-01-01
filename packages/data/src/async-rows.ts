/**
 * A block-cached row model for server-side or infinite data. Unloaded rows read
 * as undefined. Requests for the same block share a promise, even while queued.
 * Framework-agnostic and generic over the row shape R.
 */

import { ReportGuard, type AsyncPageReport, type AsyncMatchSummary, type AsyncReportScope } from './async-report.js';
import type { SharedGridBudget } from './async-budget.js';

export interface RowBlock<R> {
  rows: R[];
  total: number;
  /** Required when the model has a reportScope. */
  report?: AsyncPageReport;
}

/** The model supplies a signal. Two-argument fetchers can continue to ignore it. */
export type RowFetcher<R> = (offset: number, limit: number, signal?: AbortSignal) => Promise<RowBlock<R>>;

export interface AsyncRowModelOptions<R> {
  fetcher: RowFetcher<R>;
  /** Reject incomplete or mismatched pages before admitting them to the cache. */
  reportScope?: AsyncReportScope;
  /** Optional dashboard-wide request and paint admission. */
  sharedBudget?: SharedGridBudget;
  /** Read for each new request. Active tables can temporarily take precedence. */
  weight?: () => number;
  /** Rows per block (default 100). Zero retains the legacy one-row behavior. */
  blockSize?: number;
  /** Simultaneous block requests in the current generation. Default unlimited. */
  maxConcurrent?: number;
  /** Retain this many blocks, evicting least recently used first. Default unlimited. */
  maxCachedBlocks?: number;
  /** Blocks allowed to wait behind active requests. Zero disables queueing. Default unlimited. */
  maxQueuedBlocks?: number;
  /** Additional blocks to read after the requested range, within the limits. Default zero. */
  prefetchBlocks?: number;
}

/** Instantaneous sizes plus lifetime block counters, including speculative reads. */
export interface AsyncRowModelStats {
  readonly generation: number;
  readonly cachedBlocks: number;
  readonly activeBlocks: number;
  readonly queuedBlocks: number;
  /** Fetcher invocations. */
  readonly requests: number;
  /** Rows returned by accepted responses, counting repeated fetches and prefetches. */
  readonly fetchedRows: number;
  /** Block requests served from cache by ensureRange. */
  readonly cacheHits: number;
  readonly deduplicated: number;
  readonly evictions: number;
  readonly failures: number;
  /** Cancelled requests, including those still queued. */
  readonly cancelled: number;
}

interface PendingBlock {
  index: number;
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: unknown) => void;
  controller?: AbortController;
  next?: PendingBlock;
}

function pendingBlock(index: number): PendingBlock {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { index, promise, resolve, reject };
}

function limit(name: string, value: number | undefined, fallback: number, minimum = 1): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be a safe integer >= ${minimum}`);
  }
  return value;
}

export class AsyncRowModel<R> {
  private readonly fetcher: RowFetcher<R>;
  private readonly report?: ReportGuard;
  private readonly blockSize: number;
  private readonly maxConcurrent: number;
  private readonly maxPending: number;
  private readonly maxCachedBlocks: number;
  private readonly prefetchBlocks: number;
  private readonly blocks = new Map<number, R[]>();
  private pending = new Map<number, PendingBlock>();
  private head?: PendingBlock;
  private tail?: PendingBlock;
  private active = 0;
  private draining = false;
  private readonly listeners = new Set<() => void>();
  private total = 0;
  private totalKnown = false;
  private readonly stats = {
    generation: 0, requests: 0, fetchedRows: 0, cacheHits: 0, deduplicated: 0, evictions: 0, failures: 0, cancelled: 0,
  };

  readonly sharedBudget?: SharedGridBudget;
  readonly weight?: () => number;

  constructor(options: AsyncRowModelOptions<R>) {
    if (options.reportScope !== undefined) this.report = new ReportGuard(options.reportScope);
    this.sharedBudget = options.sharedBudget;
    this.weight = options.weight;
    this.fetcher = options.fetcher;
    this.blockSize = Math.max(1, limit('blockSize', options.blockSize, 100, 0));
    this.maxConcurrent = limit('maxConcurrent', options.maxConcurrent, Infinity);
    this.maxPending = this.maxConcurrent + limit('maxQueuedBlocks', options.maxQueuedBlocks, Infinity, 0);
    this.maxCachedBlocks = limit('maxCachedBlocks', options.maxCachedBlocks, Infinity);
    this.prefetchBlocks = limit('prefetchBlocks', options.prefetchBlocks, 0, 0);
  }

  /** Effective block width for viewport consumers that coalesce overlapping reads. */
  getBlockSize(): number {
    return this.blockSize;
  }

  /** Total row count, or 0 until the first block resolves. */
  getTotal(): number {
    return this.total;
  }

  isTotalKnown(): boolean {
    return this.totalKnown;
  }

  getStats(): AsyncRowModelStats {
    return {
      ...this.stats,
      cachedBlocks: this.blocks.size,
      activeBlocks: this.active,
      queuedBlocks: this.pending.size - this.active,
    };
  }

  /** Snapshot of the current cache in result order. Does not touch LRU recency. */
  getCachedRows(): R[] {
    return Array.from(this.blocks).sort(([a], [b]) => a - b).flatMap(([, rows]) => rows);
  }

  /** Null for an unverified, in-flight, incomplete or failed report. No estimates. */
  getMatchedSummary(): AsyncMatchSummary | null {
    return this.pending.size ? null : this.report?.summary() ?? null;
  }

  private blockOf(index: number): number {
    return Math.floor(index / this.blockSize);
  }

  /** Inspect cache membership without changing recency. */
  isLoaded(index: number): boolean {
    return this.blocks.has(this.blockOf(index));
  }

  /** A cache hit through getRow or ensureRange refreshes LRU order. */
  private read(index: number): R[] | undefined {
    const rows = this.blocks.get(index);
    if (rows !== undefined && this.maxCachedBlocks !== Infinity) {
      this.blocks.delete(index);
      this.blocks.set(index, rows);
    }
    return rows;
  }

  getRow(index: number): R | undefined {
    if (index < 0) return undefined;
    return this.read(this.blockOf(index))?.[index % this.blockSize];
  }

  private enqueue(index: number, promises: Promise<void>[]): void {
    if (this.read(index) !== undefined) {
      this.stats.cacheHits++;
      return;
    }
    let task = this.pending.get(index);
    if (task) {
      this.stats.deduplicated++;
    } else {
      task = pendingBlock(index);
      this.pending.set(index, task);
      if (this.tail) this.tail.next = task;
      else this.head = task;
      this.tail = task;
    }
    promises.push(task.promise);
  }

  /** O(1) FIFO dequeue, with no recursion even when a fetcher throws synchronously. */
  private drain(): void {
    if (this.draining) return;
    this.draining = true;
    while (this.head && this.active < this.maxConcurrent) {
      const task = this.head;
      this.head = task.next;
      task.next = undefined;
      if (!this.head) this.tail = undefined;
      this.active++;
      void this.load(task);
    }
    this.draining = false;
  }

  private async load(task: PendingBlock): Promise<void> {
    const { index } = task;
    let loaded = false;
    try {
      task.controller = new AbortController();
      this.stats.requests++;
      const fetch = (signal: AbortSignal) => this.fetcher(index * this.blockSize, this.blockSize, signal);
      const block = this.sharedBudget
        ? await this.sharedBudget.read(fetch, task.controller.signal, this.weight?.())
        : await fetch(task.controller.signal);
      if (this.pending.get(index) !== task) return;
      if (!Number.isSafeInteger(block.total) || block.total < 0 ||
          !Array.isArray(block.rows) || block.rows.length > this.blockSize) {
        throw new RangeError('Invalid row block or total');
      }
      this.report?.accept(block, index * this.blockSize, this.blockSize);
      this.stats.fetchedRows += block.rows.length;
      this.blocks.set(index, block.rows);
      if (this.blocks.size > this.maxCachedBlocks) {
        this.blocks.delete(this.blocks.keys().next().value!);
        this.stats.evictions++;
      }
      this.sharedBudget?.metrics?.record('cached', this.blocks.size);
      this.total = block.total;
      this.totalKnown = true;
      loaded = true;
    } catch (error) {
      if (this.pending.get(index) === task) {
        this.report?.reject();
        this.stats.failures++;
        task.reject(error);
      }
    } finally {
      // Neither a late response nor its cleanup can touch a newer request for this index.
      if (this.pending.get(index) === task) {
        this.pending.delete(index);
        this.active--;
        if (loaded) {
          // Notify before dispatching the next fetch, which may itself invalidate the model.
          try {
            this.emit();
            task.resolve();
          } catch (error) {
            task.reject(error);
          }
        }
        this.drain();
      }
    }
  }

  /**
   * Fetch the blocks covering [start, end] and any admitted lookahead. A full
   * queue rejects the entire new demand with RangeError before starting work.
   * With a bounded cache, a range larger than the cache can evict its own rows.
   * Individual failures propagate to the caller and may be retried. A call to
   * cancelPending or invalidate rejects outstanding reads with an AbortError.
   */
  async ensureRange(start: number, end: number): Promise<void> {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      throw new RangeError('Row range endpoints must be safe integers');
    }
    const from = Math.max(0, this.blockOf(start));
    const to = this.blockOf(Math.max(start, end));
    if (to < from) return;

    // Existing and cached blocks do not consume additional queue slots. Stop
    // counting as soon as the first missing block would exceed the budget.
    const length = to - from + 1;
    let available = this.maxPending - this.pending.size;
    if (length > available) {
      for (let i = from; i <= to; i++) {
        if (this.blocks.has(i) || this.pending.has(i)) continue;
        if (available === 0) throw new RangeError('Row request exceeds maxQueuedBlocks');
        available--;
      }
    }

    const extra = Math.min(this.prefetchBlocks, this.maxCachedBlocks - length, this.maxPending);
    const last = this.blockOf(this.totalKnown ? this.total - 1 : Number.MAX_SAFE_INTEGER);
    const through = Math.max(to, Math.min(last, to + extra));
    // The promises for a single range must fit in a JavaScript array.
    if (through - from >= 0xffff_ffff) throw new RangeError('Too many blocks in a single range');
    const promises: Promise<void>[] = [];
    for (let i = from; i <= to; i++) this.enqueue(i, promises);
    for (let i = to + 1; i <= through && this.pending.size < this.maxPending; i++) {
      this.enqueue(i, promises);
    }
    this.drain();
    await Promise.all(promises);
  }

  /** Abort active and queued reads, retaining already cached blocks and the total. */
  cancelPending(): void {
    // Detach the complete generation before abort callbacks can enqueue fresh work.
    const old = this.pending;
    this.pending = new Map();
    this.head = this.tail = undefined;
    this.active = 0;
    this.stats.generation++;
    this.stats.cancelled += old.size;
    const reason = new Error('Row request cancelled');
    reason.name = 'AbortError';
    for (const task of old.values()) {
      task.reject(reason);
      task.controller?.abort(reason);
    }
    this.emit();
  }

  /** Cancel pending reads and clear cached data, e.g. after a sort/filter change. */
  invalidate(): void {
    this.report?.clear();
    this.blocks.clear();
    this.total = 0;
    this.totalKnown = false;
    this.cancelPending();
  }

  /** Subscribe to arrivals and cancellations. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
