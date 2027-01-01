import type { MetricExecution } from '@ai-path/tb-ai';
import { runWorkerTask } from '@ai-path/tb-io';
import { browserHeap, runMetric, type MetricRequest, type MetricResponse } from './metric-job';

export function supportsLocalApi(): boolean {
  return location.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
}

export async function sendMetricJob(
  job: MetricRequest, site: MetricExecution, signal: AbortSignal,
): Promise<MetricResponse> {
  if (site === 'local') return runMetric(job, signal, browserHeap);
  if (site === 'worker') {
    return runWorkerTask<MetricResponse>(
      () => new Worker(new URL('./metrics.worker.ts', import.meta.url), { type: 'module' }),
      job, { signal, timeoutMs: 15000 },
    );
  }
  if (!supportsLocalApi()) throw new Error('Unavailable');
  const response = await fetch('/api/metrics', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(job),
    signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
  });
  return response.ok ? response.json() : { kind: 'denied' };
}
