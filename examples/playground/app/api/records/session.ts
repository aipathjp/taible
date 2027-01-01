import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readRecords, readRecordAudit, type RecordLedger, type RecordAccess, type RecordChange,
} from '@ai-path/tb-data';
import { initialRecords, validValues, fields, type Screen } from '../../records/model';

const lifetime = 30 * 60 * 1000;
const columns = [...Object.keys(fields), 'area', 'section'];
export type Tickets = Map<string, { target: string; until: number }>;
type Session = { tickets: Tickets; directory: string; actor: string; workspace: string; scope: string; expiresAt: number };
// Next can recompile a route when a different demo opens. Keep the private
// directories and tickets reachable only for this development process.
const recordKey = Symbol.for('taible.playground.records.v1');
const server = globalThis as typeof globalThis & { [recordKey]?: Map<string, Session> };
const sessions = process.env.NODE_ENV === 'development'
  ? (server[recordKey] ??= new Map<string, Session>())
  : new Map<string, Session>();

/** Single-process development example. Each anonymous session owns a private directory and identity. */
export function openSession(token: string | undefined, create: boolean) {
  const now = Date.now();
  for (const [key, value] of sessions) {
    if (value.expiresAt <= now) closeSession(key);
  }
  const previous = token && sessions.get(token);
  if (previous) return { token, session: previous };
  if (!create || sessions.size >= 32) return null;
  const id = randomBytes(32).toString('base64url');
  const session: Session = {
    tickets: new Map(), directory: mkdtempSync(join(tmpdir(), 'taible-records-')),
    actor: randomUUID(), workspace: randomUUID(), scope: randomUUID(), expiresAt: now + lifetime,
  };
  const book: RecordLedger = {
    workspace: session.workspace, revision: 1, audit: [], receipts: [],
    rows: initialRecords(),
  };
  storeBook(session, book);
  sessions.set(id, session);
  return { token: id, session };
}

export function closeSession(token: string) {
  const session = sessions.get(token);
  sessions.delete(token);
  // Only derived, disposable local demo data belongs to this directory.
  if (session) rmSync(session.directory, { recursive: true, force: true });
}

export function loadBook(session: Session): RecordLedger {
  return JSON.parse(readFileSync(join(session.directory, 'records.json'), 'utf8')) as RecordLedger;
}

export function storeBook(session: Session, book: RecordLedger) {
  const temporary = join(session.directory, randomUUID());
  writeFileSync(temporary, JSON.stringify(book), { flag: 'wx', mode: 0o600, flush: true });
  renameSync(temporary, join(session.directory, 'records.json'));
}

export function authority(session: Session, book: RecordLedger): RecordAccess {
  return {
    actor: session.actor, workspace: session.workspace, scope: session.scope,
    expiresAt: session.expiresAt, active: true, canReadAudit: true,
    maxReceipts: 2000, auditRetentionMs: lifetime,
    fingerprint: text => createHash('sha256').update(text).digest('hex'),
    read: () => [...columns, 'confirmed', 'period'],
    authorize: (change: RecordChange, previous) => {
      if (previous?.values.confirmed) return false;
      if (change.action === 'create') {
        const source = change.copyFrom;
        if (source && book.rows.find(row => row.key === source.key)?.values.confirmed) return false;
        return change.changes.period === '2027-01' && book.rows.length < 200 && /^new-[a-f0-9-]{36}$/.test(change.key) &&
          Object.keys(change.changes).every(name => columns.includes(name) || name === 'period');
      }
      return /^R\d{3}$|^new-[a-f0-9-]{36}$/.test(change.key) &&
        Object.keys(change.changes).every(name => Object.hasOwn(fields, name));
    },
    validate: validValues,
  };
}

export function screen(book: RecordLedger, access: RecordAccess, now: number): Screen {
  return {
    expiresAt: access.expiresAt, revision: book.revision, rows: readRecords(book, access, now),
    audit: readRecordAudit(book, access, now).slice(-30).reverse(), scope: access.scope,
  };
}
