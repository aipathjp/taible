/** A fresh, dedicated Worker per job. It must post exactly one result. */
export interface TaskWorker {
  addEventListener(type: string, listener: EventListener): void;
  postMessage(request: unknown): void;
  terminate(): void;
}

export interface WorkerTaskOptions {
  /** Wall-clock deadline including worker startup and response delivery. Default 5 seconds. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export class WorkerTaskError extends Error {
  constructor(readonly reason: 'aborted' | 'timeout' | 'failed') {
    super('Worker task ' + reason);
    this.name = 'WorkerTaskError';
  }
}

/**
 * Execute a bounded job in a host-supplied module worker. No Blob scripts,
 * dynamic code or main-thread fallback. Send only an authorized snapshot.
 * The request is cloned, not transferred, so aborts preserve the caller's data.
 */
export function runWorkerTask<Result>(
  createWorker: () => TaskWorker, request: unknown, options: WorkerTaskOptions = {},
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const { signal, timeoutMs = 5000 } = options;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new RangeError('Invalid worker timeout');
    }
    if (signal?.aborted) throw new WorkerTaskError('aborted');
    const end = performance.now() + timeoutMs;
    let worker: TaskWorker | undefined;
    let settled = false;
    const stop = (error?: WorkerTaskError, value?: Result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker?.terminate();
      if (error) reject(error);
      else resolve(value as Result);
    };
    const abort = () => stop(new WorkerTaskError('aborted'));
    const failed = () => stop(new WorkerTaskError('failed'));
    const timeout = () => stop(new WorkerTaskError('timeout'));
    const timer = setTimeout(timeout, timeoutMs);
    try {
      worker = createWorker();
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('error', failed);
      worker.addEventListener('messageerror', failed);
      worker.addEventListener('message', event => {
        if (performance.now() >= end) timeout();
        else stop(undefined, (event as MessageEvent<Result>).data);
      });
      worker.postMessage(request);
    } catch {
      failed();
    }
  });
}
