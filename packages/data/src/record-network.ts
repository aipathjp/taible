import { checkFields } from './filter-settings.js';

/** The application owns the registry and current authorization, never the view settings. */
export function recordConnection<T>(
  registry: ReadonlyMap<string, T>, config: { connection: string },
  operation: string, allowed: (connection: string, operation: string) => boolean,
): T {
  checkFields(config, ['connection']);
  const name = config.connection;
  if (!registry.has(name) || allowed(name, operation) !== true) throw new Error('Unavailable record connection');
  return registry.get(name)!;
}

/** Only the transport may classify a response as temporary. No response bodies are retained. */
export class TemporaryRecordError extends Error {
  constructor(readonly retryAfterMs = 0) { super('Temporary record failure'); }
}

export interface RecordRequestPolicy {
  attempts: number;
  timeoutMs: number;
  mode: 'read' | 'write' | 'deduplicated-write';
  signal?: AbortSignal;
}

/** Cancellation and terminal failures end the operation. Plain writes never retry. */
export async function requestRecords<T>(
  execute: (signal: AbortSignal) => Promise<T>, policy: RecordRequestPolicy,
): Promise<T> {
  const { signal, attempts, timeoutMs, mode } = policy;
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 5 ||
    !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new RangeError('Invalid request budget');
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    let delay: number;
    try {
      const stopped = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('Record request interrupted')), { once: true });
      });
      return await Promise.race([execute(controller.signal), stopped]);
    } catch (error) {
      if (!(error instanceof TemporaryRecordError) || !['read', 'deduplicated-write'].includes(mode) ||
        attempt >= attempts || !Number.isSafeInteger(error.retryAfterMs) ||
        error.retryAfterMs < 0 || error.retryAfterMs > 60_000) throw error;
      delay = Math.max(error.retryAfterMs, 200 * 2 ** (attempt - 1) + Math.floor(100 * Math.random()));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
    signal?.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const cancel = () => { clearTimeout(handle); reject(new Error('Record retry interrupted')); };
      const handle = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, delay);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }
}

/** Isolate one view. A new query cancels the last request, even when a fetcher ignores cancellation. */
export class RecordWindow<T> {
  private owner?: AbortController;
  private last?: { key: string; result: T };

  read(key: string): T | undefined {
    return this.last?.key === key ? this.last.result : undefined;
  }

  clear(): void {
    this.owner?.abort();
    this.owner = undefined;
    this.last = undefined;
  }

  /** Include actor, workspace, permission revision, fields, order, filters, version and page in the key. */
  async load(key: string, fetcher: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    this.clear();
    const owner = new AbortController();
    this.owner = owner;
    try {
      const result = await fetcher(owner.signal);
      if (owner !== this.owner) return undefined;
      this.last = { key, result };
      return result;
    } catch (error) {
      if (owner === this.owner) throw error;
      return undefined;
    }
  }
}
