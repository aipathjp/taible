import { NextRequest, NextResponse } from 'next/server';
import { checkRecordReceipt, commitRecord } from '@ai-path/tb-data';
import { savePaste } from './paste';
import { serveReport } from './report';
import { authority, closeSession, loadBook, openSession, screen, storeBook } from './session';

export const runtime = 'nodejs';

const cookie = 'taible-records';
const cookieOptions = { httpOnly: true, path: '/api/records', sameSite: 'strict' } as const;
const answer = (payload: unknown, status = 200) => NextResponse.json(payload, {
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
    if (count > 16_384) {
      await reader.cancel();
      return null;
    }
    bytes.push(chunk.value);
  }
  return JSON.parse(Buffer.concat(bytes).toString('utf8'));
}

export async function POST(request: NextRequest) {
  if (!local(request)) return answer({ reason: 'local' }, 403);
  const body = await readRequest(request).catch(() => null);
  const reports = ['report', 'evidence', 'preview', 'apply'];
  const paste = ['paste', 'pasteReceipt'];
  if (!body || ![...paste, 'open', 'refresh', 'save', 'receipt', 'close', ...reports].includes(body.method)) {
    return answer({ reason: 'request' }, 400);
  }
  const names = ['method', ...(body.method === 'open' ? [] : ['scope'])];
  if (paste.includes(body.method)) names.push('operationId', 'revision', 'batch');
  if (body.method === 'save') names.push('change');
  if (body.method === 'receipt') names.push('operationId');
  if (reports.includes(body.method)) {
    names.push('request', 'period');
    if (body.method === 'evidence') names.push('slice', 'stamp');
    if (['preview', 'apply'].includes(body.method)) names.push('selection');
    if (body.method === 'apply') names.push('ticket');
  }
  if (Object.keys(body).some(key => !names.includes(key))) return answer({ reason: 'request' }, 400);

  try {
    // No await between authorization, read, compare and atomic replacement.
    const bound = openSession(request.cookies.get(cookie)?.value, body.method === 'open');
    if (!bound) return body.method === 'open'
      ? answer({ reason: 'capacity' }, 429)
      : answer({ reason: 'expired' }, 401);
    const { token, session } = bound;
    if (body.method !== 'open' && body.scope !== session.scope) return answer({ reason: 'scope' }, 403);
    if (body.method === 'close') {
      closeSession(token);
      const response = answer({ closed: true });
      response.cookies.set(cookie, '', { ...cookieOptions, maxAge: 0 });
      return response;
    }
    const book = loadBook(session);
    const grant = authority(session, book);
    const now = Date.now();
    if (now >= grant.expiresAt) return answer({ reason: 'expired' }, 401);
    if (paste.includes(body.method)) {
      const checkOnly = body.method === 'pasteReceipt';
      let result;
      try { result = savePaste(body, book, grant, now, checkOnly); }
      catch { return answer({ reason: 'stale' }, 409); }
      if (Date.now() >= grant.expiresAt) return answer({ reason: 'expired' }, 401);
      if (!checkOnly) storeBook(session, book);
      return answer(result);
    }
    if (reports.includes(body.method)) {
      let result;
      try { result = serveReport(body, book, grant, session.tickets, now); }
      catch { return answer({ reason: 'stale' }, 409); }
      if (result.write) storeBook(session, book);
      return answer(result.value);
    }
    if (body.method === 'save') {
      if (typeof body.change?.operationId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.change.operationId)) {
        return answer({ reason: 'request' }, 400);
      }
      const reply = commitRecord(book, grant, now, body.change);
      storeBook(session, book);
      return answer(reply);
    }
    if (body.method === 'receipt') {
      if (typeof body.operationId !== 'string' || !/^[a-z0-9-]{36}$/.test(body.operationId)) return answer({ reason: 'request' }, 400);
      return answer(checkRecordReceipt(book, grant, now, body.operationId));
    }
    const response = answer(screen(book, grant, now));
    if (body.method === 'open') response.cookies.set(cookie, token, { ...cookieOptions, expires: new Date(grant.expiresAt) });
    return response;
  } catch {
    return answer({ reason: 'storage' }, 503);
  }
}
