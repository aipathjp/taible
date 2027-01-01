import type { AsyncRowModel, AsyncRowModelStats } from '@ai-path/tb-data';

export interface TaibleAsyncGridState {
  readonly status: 'loading' | 'ready' | 'empty' | 'error' | 'cancelled';
  /** Zero-based, half-open requested window. During loading the total may not be known. */
  readonly start: number;
  readonly end: number;
  readonly total: number | null;
  /** Number of complete records in the rendered window. */
  readonly loadedRows: number;
  /** Model lifetime counters. fetchedRows includes prefetches and repeat reads. */
  readonly stats: AsyncRowModelStats;
}

export interface TaibleAsyncGridHandle<R> {
  /** Position a zero-based result row at the top where possible. */
  scrollToRow(index: number): void;
  getSnapshot(): TaibleAsyncGridState;
  /** Only complete, currently displayed rows are available. Index is absolute. */
  getRow(index: number): R | undefined;
  /**
   * Formula-protected display TSV for the current complete window and visible
   * columns only. Returns an empty string while unavailable. Throws a
   * ClipboardLimitError for excessive input. Does not touch the system clipboard.
   */
  copyVisibleRows(): string;
  /** Stop outstanding reads, retaining the model cache. */
  cancel(): void;
  /** Resume a failed or cancelled window. */
  retry(): void;
  /** Discard cached data and reload at the current position. */
  refresh(): void;
}

/**
 * One owner per model. Retain at most a viewport of records independently of
 * the block LRU. Demand one missing block at a time so even a single-slot,
 * queue-less model can fill a window. The model owns any explicit lookahead.
 */
export class AsyncWindow<R> implements TaibleAsyncGridHandle<R> {
  private readonly buffer = new Map<number, R>();
  private readonly listeners = new Set<() => void>();
  private state: TaibleAsyncGridState;
  private capacity = 0;
  private start = 0;
  private pending: number | null = null;
  private paint?: AbortController;
  private started = 0;
  private first = true;
  private ticket = 0;
  private ownedChange = false;
  private clipboard?: () => string;

  constructor(private readonly model: AsyncRowModel<R>) {
    this.state = { status: 'loading', start: 0, end: 0, loadedRows: 0, total: null, stats: model.getStats() };
  }

  readonly getSnapshot = () => this.state;

  readonly subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  connect(reset: boolean): () => void {
    if (reset) this.model.invalidate();
    let generation = this.model.getStats().generation;
    const off = this.model.subscribe(() => {
      const next = this.model.getStats().generation;
      if (generation === next) return;
      generation = next;
      if (!this.ownedChange) {
        // An external cancellation/invalidation must also retire buffered records.
        this.ticket++;
        this.paint?.abort();
        this.pending = null;
        this.buffer.clear();
        this.publish('cancelled');
      }
    });
    return () => {
      off();
      this.capacity = 0;
      this.buffer.clear();
      this.stop(false);
    };
  }

  resize(count: number): void {
    const initial = this.capacity === 0;
    const { total, end } = this.state;
    // Keep the last row in view when a larger font or padding shrinks the window.
    if (total !== null && total > this.capacity && end === total) this.start = Math.max(0, total - count);
    this.capacity = count;
    if (initial) {
      this.started = performance.now();
      // Defer the initial request across React's development setup/cleanup probe.
      const ticket = this.ticket;
      queueMicrotask(() => { if (ticket === this.ticket) this.read(); });
    } else if (this.state.status !== 'error' && this.state.status !== 'cancelled') {
      this.read();
    }
  }

  scrollToRow(index: number): void {
    if (!Number.isSafeInteger(index) || index < 0 || index === Number.MAX_SAFE_INTEGER) throw new RangeError('Invalid row index');
    if (index === this.start) return;
    this.started = performance.now();
    this.start = index;
    this.read();
  }

  getRow(index: number): R | undefined {
    return this.state.status === 'ready' ? this.buffer.get(index) : undefined;
  }

  /** Never read a retained renderer after a scroll or a change of query. */
  bindClipboard(state: TaibleAsyncGridState, serialize: () => string): () => void {
    this.clipboard = () => state === this.state && state.status === 'ready' ? serialize() : '';
    return () => { this.clipboard = undefined; };
  }

  copyVisibleRows(): string {
    return this.clipboard?.() ?? '';
  }

  cancel(): void {
    if (this.state.status !== 'loading') return;
    this.stop(false);
    this.publish('cancelled');
  }

  retry(): void {
    if (this.state.status === 'error') this.refresh();
    else if (this.state.status === 'cancelled') this.read();
  }

  refresh(): void {
    if (this.capacity === 0) return;
    this.stop(true);
    this.buffer.clear();
    this.read();
  }

  private stop(invalidate: boolean): void {
    this.paint?.abort();
    this.paint = undefined;
    this.ticket++;
    this.ownedChange = true;
    if (invalidate) this.model.invalidate();
    else if (this.pending !== null) this.model.cancelPending();
    this.pending = null;
    this.ownedChange = false;
  }

  private publish(status: TaibleAsyncGridState['status']): void {
    const total = this.model.isTotalKnown() ? this.model.getTotal() : null;
    const end = Math.min(total ?? Number.MAX_SAFE_INTEGER, this.start + this.capacity);
    this.state = {
      status, start: this.start, end, total, loadedRows: status === 'ready' ? end - this.start : 0,
      stats: this.model.getStats(),
    };
    for (const notify of this.listeners) notify();
  }

  private read(): void {
    if (this.capacity === 0) return;
    this.paint?.abort();
    this.paint = undefined;
    const total = this.model.isTotalKnown() ? this.model.getTotal() : null;
    if (total !== null) this.start = Math.min(this.start, Math.max(0, total - this.capacity));
    const end = Math.min(total ?? Number.MAX_SAFE_INTEGER, this.start + this.capacity);
    for (const index of this.buffer.keys()) {
      if (index < this.start || index >= end) this.buffer.delete(index);
    }
    let missing: number | null = null;
    for (let index = this.start; index < end; index++) {
      if (this.buffer.has(index)) continue;
      const row = this.model.getRow(index);
      if (row === undefined) {
        missing = index;
        break;
      }
      this.buffer.set(index, row);
    }

    if (this.pending !== null) {
      const blockSize = this.model.getBlockSize();
      if (missing !== null && Math.floor(this.pending / blockSize) === Math.floor(missing / blockSize)) {
        this.publish('loading');
        return;
      }
      this.stop(false);
    }
    if (missing === null) {
      const pool = this.model.sharedBudget;
      if (!pool || total === 0) {
        this.publish(total === 0 ? 'empty' : 'ready');
        return;
      }
      this.paint = new AbortController();
      const accepted = pool.paint(() => {
        this.paint = undefined;
        pool.metrics?.record(this.first ? 'firstMs' : 'paintMs', performance.now() - this.started);
        this.first = false;
        this.publish('ready');
      }, this.paint.signal, this.model.weight?.());
      this.publish(accepted ? 'loading' : 'error');
      return;
    }
    // A response that omits an in-range row is incomplete. Do not retry forever.
    if (this.model.isLoaded(missing)) {
      this.publish('error');
      return;
    }
    this.pending = missing;
    const ticket = ++this.ticket;
    void this.model.ensureRange(missing, missing).then(() => {
      if (ticket !== this.ticket) return;
      this.pending = null;
      this.read();
    }, () => {
      if (ticket !== this.ticket) return;
      this.stop(false);
      this.publish('error');
    });
    this.publish('loading');
  }
}
