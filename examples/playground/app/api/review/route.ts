import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { ReviewSpace } from './space';

export const runtime = 'nodejs';

// A recompiled route must use the same lock as an in-flight approval.
// Production does not retain a registry across module loads.
const reviewKey = Symbol.for('taible.playground.review.v1');
const makeRegistry = () => ({ sessions: new Map<string, ReviewSpace>(), busy: new WeakSet<ReviewSpace>() });
const server = globalThis as typeof globalThis & { [reviewKey]?: ReturnType<typeof makeRegistry> };
const { sessions, busy } = process.env.NODE_ENV === 'development'
  ? (server[reviewKey] ??= makeRegistry())
  : makeRegistry();
const cookie = 'taible-review';
const options = { httpOnly: true, sameSite: 'strict', path: '/api/review' } as const;
const response = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
});

function local(request: NextRequest): boolean {
  const header = request.headers;
  const host = header.get('host');
  const peers = (header.get('x-forwarded-for') ?? '').split(',').map(value => value.trim());
  return process.env.NODE_ENV === 'development' && !!host &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(host) &&
    header.get('origin') === 'http://' + host &&
    (header.get('sec-fetch-site') ?? 'same-origin') === 'same-origin' &&
    (!header.has('x-forwarded-host') || header.get('x-forwarded-host') === host) &&
    peers.every(peer => ['', '127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer));
}

async function readRequest(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader || request.headers.get('content-type') !== 'application/json') return null;
  const bytes = [];
  let count = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    count += chunk.value.length;
    if (count > 4096) {
      await reader.cancel();
      return null;
    }
    bytes.push(chunk.value);
  }
  return JSON.parse(Buffer.concat(bytes).toString('utf8'));
}

/** Local synthetic data only. The opaque cookie binds the actor and book.
 * No method accepts an identity, grant, executable code or provider URL. */
export async function POST(request: NextRequest) {
  if (!local(request)) return response({ reason: 'local' }, 403);
  const body = await readRequest(request).catch(() => null);
  if (!body || typeof body.method !== 'string' || body.method === 'probe') return response({ reason: 'request' }, 400);
  for (const [id, session] of sessions) {
    if (!session.active) { session.close(); sessions.delete(id); }
  }
  let id = request.cookies.get(cookie)?.value ?? '';
  let session = sessions.get(id);
  if (body.method === 'open') {
    if (Object.keys(body).length !== 1) return response({ reason: 'request' }, 400);
    if (!session) {
      if (sessions.size >= 48) return response({ reason: 'capacity' }, 429);
      id = randomBytes(32).toString('base64url');
      session = new ReviewSpace();
      sessions.set(id, session);
    }
    const opened = response(session.state('ready'));
    opened.cookies.set(cookie, id, { ...options, expires: new Date(session.expiresAt) });
    return opened;
  }
  if (!session || body.scope !== session.scope) return response({ reason: 'closed' }, 401);
  if (body.method === 'close' && Object.keys(body).length === 2) {
    session.close();
    sessions.delete(id);
    const closed = response({ result: 'closed' });
    closed.cookies.set(cookie, '', { ...options, maxAge: 0 });
    return closed;
  }
  if (busy.has(session)) return response({ reason: 'busy' }, 409);
  busy.add(session);
  try {
    const result = await session.run(body);
    if (!session.active || sessions.get(id) !== session) return response({ reason: 'closed' }, 401);
    return response(session.state(result));
  } catch {
    return response({ reason: 'denied' }, 400);
  } finally { busy.delete(session); }
}
