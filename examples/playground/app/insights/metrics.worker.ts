import { browserHeap, runMetric, type MetricRequest } from './metric-job';

self.addEventListener('message', async ({ data }: MessageEvent<MetricRequest>) => {
  try { self.postMessage(await runMetric(data, new AbortController().signal, browserHeap)); }
  catch { self.postMessage({ kind: 'denied' }); }
});
