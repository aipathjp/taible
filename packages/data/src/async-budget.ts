/** Numeric, bounded, process-local observations only. No payload, query, key,
 * exception text or callback is retained. Omit the collector to disable it. */
const names = [
  'queueMs', 'fetchMs', 'firstMs', 'paintMs', 'active', 'cached', 'retry', 'cancelled',
  'error', 'applied', 'rejected', 'remaining', 'conflict',
] as const;
export type GridMeasurement = typeof names[number];

function positive(value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('Invalid work budget');
  return value;
}

export class GridMetrics {
  private samples: { at: number; name: GridMeasurement; value: number }[] = [];

  constructor(readonly retentionMs: number, readonly capacity = 1024, private enabled = true) {
    positive(retentionMs);
    positive(capacity);
  }

  /** A disabled collector immediately forgets its observations. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clear();
  }

  private expire() {
    const oldest = Date.now() - this.retentionMs;
    while (this.samples.length && this.samples[0]!.at <= oldest) this.samples.shift();
  }

  record(name: GridMeasurement, value = 1): void {
    if (!this.enabled) return;
    if (!names.includes(name) || !Number.isFinite(value) || value < 0) throw new TypeError('Invalid grid measurement');
    this.expire();
    if (this.samples.length === this.capacity) this.samples.shift();
    this.samples.push({ at: Date.now(), name, value });
  }

  clear(): void {
    this.samples = [];
  }

  /** Applications may persist this aggregate snapshot to their chosen sink. */
  snapshot() {
    this.expire();
    return names.map(name => {
      const values = this.samples.filter(sample => sample.name === name).map(sample => sample.value).sort((a, b) => a - b);
      return {
        name, count: values.length, total: values.reduce((sum, n) => sum + n, 0),
        maximum: values.at(-1) ?? 0, p95: values[Math.ceil(values.length * .95) - 1] ?? 0,
      };
    });
  }
}

/** Only explicitly classified, transient failures of read operations retry. */
export class RowReadError extends Error {
  constructor(readonly status: number, readonly retryAfterMs = 0) {
    super('Row read failed');
  }
}

export interface SharedGridOptions {
  maxConcurrent: number;
  maxQueued: number;
  maxPaintsPerFrame: number;
  timeoutMs: number;
  attempts?: number;
  retryDelayMs?: number;
  metrics?: GridMetrics;
  /** Supply requestAnimationFrame in a browser. */
  frame?: (callback: () => void) => void;
}

interface Job {
  rank: number;
  start(): void;
}

function cancel() {
  const error = new Error('Row read cancelled');
  error.name = 'AbortError';
  return error;
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(cancel()); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

type Reader<T> = (signal: AbortSignal) => Promise<T>;

function attempt<T>(read: Reader<T>, signal: AbortSignal, timeout: number): Promise<T> {
  const request = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let abort: () => void;
  return new Promise<T>((resolve, reject) => {
    const stop = (reason: Error) => {
      reject(reason);
      request.abort(reason);
    };
    timer = setTimeout(() => stop(new RowReadError(408)), timeout);
    abort = () => stop(cancel());
    signal.addEventListener('abort', abort, { once: true });
    read(request.signal).then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  });
}

/** Share admission across dedicated row models. A weight of 8 can pass at
 * most eight older jobs, so a continuously active table cannot starve peers.
 * Readers must observe the provided AbortSignal to stop underlying I/O. */
export class SharedGridBudget {
  readonly metrics?: GridMetrics;
  private readonly options: SharedGridOptions;
  private readonly attempts: number;
  private readonly delay: number;
  private readonly frames: (callback: () => void) => void;
  private serial = 0;
  private pending = 0;
  private active = 0;
  private reads: Job[] = [];
  private paints: Job[] = [];
  private scheduled = false;
  private peak = 0;
  private paintPeak = 0;

  constructor(options: SharedGridOptions) {
    positive(options.maxConcurrent);
    positive(options.maxQueued);
    positive(options.maxPaintsPerFrame);
    positive(options.timeoutMs);
    this.attempts = positive(options.attempts ?? 1);
    this.delay = positive(options.retryDelayMs ?? Math.min(options.timeoutMs, 100));
    if (this.attempts > 8 || options.timeoutMs > 600_000 || this.delay > options.timeoutMs) {
      throw new RangeError('Retry policy exceeds budget');
    }
    this.metrics = options.metrics;
    this.options = { ...options };
    this.frames = options.frame ?? (run => setTimeout(run, 16));
  }

  getStats() {
    return {
      active: this.active, waiting: this.pending - this.active, paints: this.paints.length,
      peak: this.peak, peakPaints: this.paintPeak,
    };
  }

  private enqueue(queue: Job[], weight: number, start: () => void, signal: AbortSignal, reject?: (error: Error) => void) {
    const remove = () => {
      const index = queue.indexOf(job);
      if (index < 0) return;
      signal.removeEventListener('abort', remove);
      queue.splice(index, 1);
      reject?.(cancel());
    };
    const job = {
      rank: this.serial++ - Math.min(8, Math.max(0, weight)),
      start: () => { signal.removeEventListener('abort', remove); start(); },
    };
    signal.addEventListener('abort', remove, { once: true });
    queue.push(job);
    queue.sort((a, b) => a.rank - b.rank);
    return remove;
  }

  private drain() {
    while (this.active < this.options.maxConcurrent && this.reads.length) this.reads.shift()!.start();
  }

  private run<T>(reader: Reader<T>, signal: AbortSignal, weight: number) {
    const queued = performance.now();
    return new Promise<T>((resolve, reject) => {
      this.enqueue(this.reads, weight, () => {
        const start = performance.now();
        this.active++;
        this.peak = Math.max(this.peak, this.active);
        this.metrics?.record('queueMs', start - queued);
        this.metrics?.record('active', this.active);
        void attempt(reader, signal, this.options.timeoutMs).finally(() => {
          this.active--;
          this.metrics?.record('fetchMs', performance.now() - start);
          this.drain();
        }).then(resolve, reject);
      }, signal, reject);
      this.drain();
    });
  }

  async read<T>(reader: Reader<T>, signal: AbortSignal, weight = 0): Promise<T> {
    if (this.pending >= this.options.maxConcurrent + this.options.maxQueued) throw new RangeError('Shared read queue is full');
    this.pending++;
    try {
      for (let n = 1; ; n++) {
        if (signal.aborted) throw cancel();
        try {
          return await this.run(reader, signal, weight);
        } catch (error) {
          if (signal.aborted || n >= this.attempts || !(error instanceof RowReadError) ||
              ![408, 425, 429, 500, 502, 503, 504].includes(error.status)) throw error;
          const ms = Math.max(error.retryAfterMs, this.delay * 2 ** (n - 1));
          if (!Number.isFinite(ms) || ms > this.options.timeoutMs) throw error;
          this.metrics?.record('retry');
          await pause(ms, signal);
        }
      }
    } catch (error) {
      this.metrics?.record(signal.aborted ? 'cancelled' : 'error');
      throw error;
    } finally {
      this.pending--;
    }
  }

  paint(draw: () => void, signal: AbortSignal, weight = 0): boolean {
    if (signal.aborted) return false;
    const accepted = this.paints.length < this.options.maxQueued;
    const withdraw = accepted ? this.enqueue(this.paints, weight, draw, signal) : undefined;
    if (!this.scheduled) this.scheduleFrame(withdraw);
    return accepted;
  }

  private scheduleFrame(withdraw?: () => void) {
    this.scheduled = true;
    try {
      this.frames(this.flush);
    } catch (error) {
      this.scheduled = false;
      withdraw?.();
      throw error;
    }
  }

  private flush = () => {
    let count = 0;
    try {
      while (this.paints.length && count < this.options.maxPaintsPerFrame) {
        count++;
        this.paints.shift()!.start();
      }
    } finally {
      // A failed draw consumes its slot, but must not strand the other grids.
      this.paintPeak = Math.max(this.paintPeak, count);
      this.scheduled = false;
      if (this.paints.length) this.scheduleFrame();
    }
  };
}
