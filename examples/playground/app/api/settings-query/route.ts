import { NextRequest, NextResponse } from 'next/server';
import { report, revision, validQuery } from '../../settings/data';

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
    if (size > 2048) {
      await reader.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Search only a fixed, synthetic dataset. The request cannot supply records,
// query functions, output destinations or alternate fields.
export async function POST(request: NextRequest) {
  const denied = { kind: 'invalid' };
  if (!local(request)) return respond(denied, 403);
  const body = await readJob(request).catch(() => null);
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 2 ||
      !('revision' in body) || !('query' in body) || !validQuery(body.query)) return respond(denied, 400);
  if (body.revision !== revision) return respond({ kind: 'stale' }, 409);
  try {
    return respond(report(body.query));
  } catch {
    return respond(denied, 400);
  }
}
