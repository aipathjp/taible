import { NextRequest, NextResponse } from 'next/server';
import { runMetric, validMetricRequest } from '../../insights/metric-job';

export const runtime = 'nodejs';

const respond = (payload: unknown, status = 200) => NextResponse.json(payload, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
});

function local(request: NextRequest) {
  const host = request.headers.get('host');
  const peers = (request.headers.get('x-forwarded-for') ?? '').split(',').map(value => value.trim());
  return !!host && /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(host) &&
    request.headers.get('origin') === 'http://' + host &&
    (request.headers.get('sec-fetch-site') ?? 'same-origin') === 'same-origin' &&
    (request.headers.get('x-forwarded-host') ?? host) === host &&
    peers.every(peer => ['', '127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer));
}

async function readJob(request: NextRequest): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader || request.headers.get('content-type') !== 'application/json') return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.length;
    if (size > 4096) {
      await reader.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// This loopback demonstration accepts only bounded choices over generated rows.
let active = 0;
export async function POST(request: NextRequest) {
  const denied = { kind: 'denied' };
  if (!local(request)) return respond(denied, 403);
  const job = await readJob(request).catch(() => null);
  if (!validMetricRequest(job)) return respond(denied, 400);
  if (active >= 2) return respond(denied, 429);
  active++;
  try {
    const result = await runMetric(job, request.signal, () => process.memoryUsage().heapUsed);
    return respond(result, result.kind === 'denied' ? 403 : 200);
  } catch {
    return respond(denied, 400);
  } finally {
    active--;
  }
}
