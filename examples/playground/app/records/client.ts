'use client';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { RecordSync, recordConnection, requestRecords, TemporaryRecordError, type RecordReply } from '@ai-path/tb-data';
import type { Screen } from './model';

class Closed extends Error {}
class Capacity extends Error {}

const methods = new Set(['open', 'refresh', 'receipt', 'save', 'paste', 'pasteReceipt', 'close', 'report', 'preview', 'apply', 'evidence']);
const registry = new Map([['inventory', post]]);

async function post<T>(method: string, body: object, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/records', {
    method: 'POST', cache: 'no-store', mode: 'same-origin', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, ...body }),
    signal,
  });
  if (method === 'open' && response.status === 429) throw new Capacity();
  if (response.status === 401 || response.status === 403) throw new Closed();
  if ([429, 502, 503, 504].includes(response.status)) {
    const hint = response.headers.get('Retry-After') ?? '0';
    const wait = /^\d+$/.test(hint) ? Number(hint) * 1000 : Math.max(0, Date.parse(hint) - Date.now());
    throw new TemporaryRecordError(wait);
  }
  if (!response.ok) throw new Error('Record service unavailable');
  return response.json() as Promise<T>;
}

function send<T>(method: string, body: object, signal?: AbortSignal): Promise<T> {
  const execute = recordConnection(registry, { connection: 'inventory' }, method, (_, name) => methods.has(name));
  return requestRecords(controller => execute<T>(method, body, controller), {
    attempts: 3, timeoutMs: 8000, signal,
    mode: ['refresh', 'receipt', 'pasteReceipt', 'report', 'evidence'].includes(method) ? 'read' : 'write',
  });
}

export function useRecords() {
  const [version, render] = useReducer(n => n + 1, 0);
  const [screen, display] = useState<Screen>();
  const [message, notify] = useState('明細を読み込んでいます。');
  const current = useRef<RecordSync | null>(null);
  const opening = useRef<Promise<Screen> | null>(null);
  const sequence = useRef(0);
  const disconnect = useCallback(() => {
    sequence.current++;
    current.current?.revoke();
    current.current = null;
    display(undefined);
    notify('保存先との接続が終了しました。ページを再読み込みしてください。');
  }, []);
  const call = useCallback(async <T,>(scope: string, method: string, payload: object = {}, signal?: AbortSignal) => {
    try {
      return await send<T>(method, { ...payload, scope }, signal);
    } catch (error) {
      if (error instanceof Closed) disconnect();
      throw error;
    }
  }, [disconnect]);

  useEffect(() => {
    let live = true;
    opening.current ??= send<Screen>('open', {});
    opening.current.then(first => {
      if (!live) return;
      const sync = new RecordSync(first.scope, {
        save: change => call<RecordReply>(first.scope, 'save', { change }),
        receipt: operationId => call<RecordReply | null>(first.scope, 'receipt', { operationId }),
      }, () => crypto.randomUUID(), () => { if (live) render(); });
      current.current = sync;
      sync.patchRows(first.rows);
      display(first);
      notify('下書きはこのタブだけにあります。保存すると同じブラウザの別タブからも確認できます。');
    }).catch(error => {
      if (live) notify(error instanceof Capacity
        ? '検証用の接続数が上限に達しました。ほかの検証画面で「接続を終了」を選ぶか、有効期限が切れるまでお待ちください。'
        : '手元の開発サーバーを localhost または 127.0.0.1 で開き、再読み込みしてください。');
    });
    return () => {
      live = false;
      current.current?.revoke();
      current.current = null;
    };
  }, [call]);

  const refresh = useCallback(async () => {
    const sync = current.current;
    if (!screen || !sync) return false;
    const ticket = ++sequence.current;
    try {
      const next = await call<Screen>(screen.scope, 'refresh');
      if (ticket !== sequence.current || current.current !== sync) return false;
      sync.patchRows(next.rows);
      display(next);
      return true;
    } catch (error) {
      if (!(error instanceof Closed)) notify('再照合できません。接続を確認し、もう一度読み込んでください。');
      return false;
    }
  }, [call, screen]);

  const close = useCallback(async () => {
    if (screen) {
      try { await call(screen.scope, 'close'); }
      catch { notify('接続を終了できませんでした。再試行してください。'); return; }
      disconnect();
    }
  }, [screen, call, disconnect]);
  useEffect(() => {
    if (!screen) return;
    const timeout = window.setTimeout(disconnect, Math.max(0, screen.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [screen, disconnect]);
  const sync = current.current;
  const drafts = useMemo(() => sync?.snapshots() ?? [], [sync, version]);
  const pending = drafts.filter(d => d.state !== 'clean');
  useEffect(() => {
    if (!pending.length) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [pending.length]);
  return { screen, sync, drafts, pending, message, notify, refresh, close, call };
}
