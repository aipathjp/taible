import { expect, it, vi } from 'vitest';
import { runWorkerTask, WorkerTaskError } from './index.js';

class Port extends EventTarget {
  stopped = 0;
  received: unknown;
  postMessage(input: unknown) { this.received = structuredClone(input); }
  terminate() { this.stopped++; }
}

it('clones the input, resolves the first response only, and releases the worker on success', async () => {
  const port = new Port();
  const controller = new AbortController();
  const bytes = new Uint8Array([1, 2, 3]);
  const result = runWorkerTask<number>(() => port, bytes, { signal: controller.signal });
  expect(port.received).toEqual(bytes);
  expect(port.received).not.toBe(bytes);
  port.dispatchEvent(new MessageEvent('message', { data: 0 }));
  controller.abort();
  port.dispatchEvent(new Event('error'));
  await expect(result).resolves.toBe(0);
  expect(port.stopped).toBe(1);
});

it('can abort before start, during startup or during execution with no late result', async () => {
  const controller = new AbortController();
  const port = new Port();
  const job = runWorkerTask(() => port, {}, { signal: controller.signal });
  controller.abort();
  port.dispatchEvent(new MessageEvent('message', { data: 42 }));
  await expect(job).rejects.toMatchObject({ reason: 'aborted' });
  const create = vi.fn(() => port);
  await expect(runWorkerTask(create, {}, { signal: controller.signal })).rejects.toThrow(WorkerTaskError);
  expect(create).not.toHaveBeenCalled();
  const startup = new AbortController();
  await expect(runWorkerTask(() => {
    startup.abort();
    return port;
  }, {}, { signal: startup.signal })).rejects.toMatchObject({ reason: 'aborted' });
  expect(port.stopped).toBe(2);
});

it('bounds deadlines, including responses delivered before an overdue timer runs', async () => {
  const port = new Port();
  for (const timeoutMs of [0, NaN, 1.5, 2 ** 31]) {
    await expect(runWorkerTask(() => port, {}, { timeoutMs })).rejects.toThrow(RangeError);
  }
  await expect(runWorkerTask(() => port, {}, { timeoutMs: 2 })).rejects.toMatchObject({ reason: 'timeout' });
  const time = vi.spyOn(performance, 'now').mockReturnValue(10);
  try {
    const task = runWorkerTask(() => port, {}, { timeoutMs: 100 });
    time.mockReturnValue(110);
    port.dispatchEvent(new MessageEvent('message', { data: 42 }));
    await expect(task).rejects.toMatchObject({ reason: 'timeout' });
  } finally { time.mockRestore(); }
  expect(port.stopped).toBe(2);
});

it('does not pass startup, clone, script or deserialization details to callers', async () => {
  await expect(runWorkerTask(() => { throw Error('hidden'); }, null)).rejects.toThrow('Worker task failed');
  await expect(runWorkerTask(() => new Port(), () => 1)).rejects.toThrow('Worker task failed');
  for (const type of ['error', 'messageerror']) {
    const port = new Port();
    const task = runWorkerTask(() => port, null);
    port.dispatchEvent(new Event(type));
    await expect(task).rejects.toMatchObject({ reason: 'failed' });
    expect(port.stopped).toBe(1);
  }
});
