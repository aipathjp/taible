import { checkFields } from './filter-settings.js';

export type RecordValue = string | number | boolean | null;
export type RecordValues = Readonly<Record<string, RecordValue>>;

export interface StoredRecord {
  key: string;
  revision: number;
  deletedAt: number | null;
  values: RecordValues;
}

export interface RecordChange {
  /** Opaque identifier for the authenticated workspace, actor and permission revision. */
  scope: string;
  operationId: string;
  key: string;
  baseRevision: number;
  action: 'create' | 'update' | 'delete' | 'restore';
  changes: RecordValues;
  /** Duplicate from this revision only if still readable and current. */
  copyFrom?: Readonly<{ key: string; revision: number }>;
}

export type RecordResult = 'saved' | 'unchanged' | 'conflict' | 'forbidden' | 'expired' |
  'inactive' | 'scope' | 'invalid' | 'reused' | 'capacity';

export interface RecordReply {
  operationId: string;
  result: RecordResult;
  /** Revision acknowledged by this operation. The latest row may be newer. */
  revision: number;
  row?: StoredRecord;
}

export interface RecordAudit {
  at: number;
  actor: string;
  key: string;
  operationId: string;
  revision: number;
  result: RecordResult;
  count: number;
}

interface Receipt {
  scope: string;
  operationId: string;
  actor: string;
  key: string;
  revision: number;
  fingerprint: string;
  result: 'saved' | 'unchanged';
}

/** Private to the storage adapter. Persist rows and receipts in the same transaction. */
export interface RecordLedger {
  workspace: string;
  revision: number;
  rows: StoredRecord[];
  receipts: Receipt[];
  audit: RecordAudit[];
}

/** Construct from trusted server state for every transaction. Never accept this from a client. */
export interface RecordAccess {
  actor: string;
  workspace: string;
  scope: string;
  active: boolean;
  expiresAt: number;
  canReadAudit: boolean;
  /** Return permitted fields, or null to deny access to the entire row. */
  read: (row: StoredRecord) => readonly string[] | null;
  /** Check membership, current row state, transition and allowed write fields. */
  authorize: (change: RecordChange, previous: StoredRecord | undefined) => boolean;
  /** Validate the entire proposed row, including application-specific invariants. */
  validate: (row: StoredRecord) => boolean;
  /** Stable server-side digest. Receipts retain no copy of the input values. */
  fingerprint: (canonical: string) => string;
  /** Bounded receipts must be archived by the host before admitting further operations. */
  maxReceipts: number;
  auditRetentionMs: number;
}

const id = (s: string) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(s);
const field = (s: string) => id(s) && !Object.hasOwn(Object.prototype, s) && s !== 'prototype';

function denial(book: RecordLedger, access: RecordAccess, now: number): RecordResult | null {
  if (access.active !== true) return 'inactive';
  if (access.workspace !== book.workspace) return 'scope';
  if (!(access.expiresAt > now)) return 'expired';
  return null;
}

function project(row: StoredRecord, access: RecordAccess): StoredRecord | undefined {
  const allowed = access.read(row);
  if (!allowed) return undefined;
  const values = Object.fromEntries(Object.entries(row.values).filter(([name]) => allowed.includes(name)));
  return { key: row.key, revision: row.revision, deletedAt: row.deletedAt, values };
}

/** Includes tombstones for synchronization. Exclude them from ordinary reports. */
export function readRecords(book: RecordLedger, access: RecordAccess, now: number): StoredRecord[] {
  if (denial(book, access, now)) return [];
  return book.rows.flatMap(row => project(row, access) ?? []);
}

export function readRecordAudit(book: RecordLedger, access: RecordAccess, now: number): RecordAudit[] {
  if (denial(book, access, now) || access.canReadAudit !== true) return [];
  return book.audit.filter(item => item.at > now - access.auditRetentionMs).map(item => ({ ...item }));
}

function validated(input: RecordChange): boolean {
  checkFields(input, ['scope', 'key', 'operationId', 'baseRevision', 'action', 'changes', 'copyFrom']);
  if (input.copyFrom !== undefined) {
    checkFields(input.copyFrom, ['key', 'revision']);
    if (input.action !== 'create' || !id(input.copyFrom.key) ||
      !Number.isSafeInteger(input.copyFrom.revision) || input.copyFrom.revision < 1) return false;
  }
  if (!(id(input.key) && id(input.operationId) && id(input.scope) &&
    Number.isSafeInteger(input.baseRevision) && input.baseRevision >= 0 && input.baseRevision < Number.MAX_SAFE_INTEGER &&
    ['create', 'update', 'delete', 'restore'].includes(input.action))) return false;
  const names = Object.keys(input.changes);
  checkFields(input.changes, names);
  if (names.length > 64 || (input.action === 'delete' || input.action === 'restore') && names.length) return false;
  return names.every(name => {
    const value = input.changes[name];
    return field(name) && (value === null || typeof value === 'boolean' ||
      typeof value === 'string' && value.length <= 16_384 || Number.isFinite(value));
  });
}

function receiptReply(book: RecordLedger, access: RecordAccess, item: Receipt): RecordReply {
  const raw = book.rows.find(row => row.key === item.key);
  const row = raw && project(raw, access);
  return row
    ? { operationId: item.operationId, revision: item.revision, result: item.result, row }
    : { operationId: item.operationId, revision: 0, result: 'forbidden' };
}

/** Resolve a lost acknowledgement before retrying the original immutable command. */
export function checkRecordReceipt(
  book: RecordLedger, access: RecordAccess, now: number, operationId: string,
): RecordReply | null {
  const denied = denial(book, access, now);
  if (denied) return { operationId, result: denied, revision: 0 };
  const item = book.receipts.find(r => r.actor === access.actor && r.scope === access.scope && r.operationId === operationId);
  return item ? receiptReply(book, access, item) : null;
}

/**
 * Mutates a private transaction snapshot synchronously. Serialize transactions
 * in the adapter and acknowledge only after the entire snapshot is durable.
 * Only stable opaque IDs and reason codes go into the bounded audit.
 */
export function commitRecord(
  book: RecordLedger, access: RecordAccess, now: number, change: RecordChange,
): RecordReply {
  let operationId = '';
  let key = '';
  function finish(result: RecordResult, row?: StoredRecord, count = 0): RecordReply {
    const revision = row?.revision ?? 0;
    book.audit = book.audit.filter(item => item.at > now - access.auditRetentionMs).slice(-999);
    book.audit.push({ at: now, actor: access.actor, key, operationId, revision, result, count });
    return { operationId, result, revision, row };
  }
  try {
    if (!validated(change)) return finish('invalid');
  } catch {
    return finish('invalid');
  }
  operationId = change.operationId;
  const denied = denial(book, access, now);
  if (denied) return finish(denied);
  if (change.scope !== access.scope) return finish('scope');

  const { baseRevision, action, changes } = change;
  const fingerprint = access.fingerprint(JSON.stringify([
    change.scope, change.key, baseRevision, action, change.copyFrom, Object.keys(changes).sort().map(name => [name, changes[name]]),
  ]));
  const existing = book.receipts.find(r => r.actor === access.actor && r.operationId === operationId);
  if (existing) {
    if (existing.fingerprint !== fingerprint) return finish('reused');
    return receiptReply(book, access, existing);
  }

  if (change.copyFrom) {
    const from = change.copyFrom;
    const source = book.rows.find(row => row.key === from.key);
    if (!source || !project(source, access)) return finish('forbidden');
    if (source.deletedAt !== null || source.revision !== from.revision) return finish('conflict');
  }
  const previous = book.rows.find(row => row.key === change.key);
  const visible = previous && project(previous, access);
  if (previous && !visible) return finish('forbidden');
  if (access.authorize(change, previous) !== true) return finish('forbidden');
  key = change.key;
  if (action === 'create' ? previous || baseRevision !== 0 :
    !previous || previous.revision !== baseRevision ||
      (previous.deletedAt !== null) !== (action === 'restore')) return finish('conflict', visible);
  if (!(book.receipts.length < access.maxReceipts)) return finish('capacity');

  const count = Object.keys(changes).filter(name => previous?.values[name] !== changes[name]).length;
  const result = action === 'update' && count === 0 ? 'unchanged' : 'saved';
  const next: StoredRecord = {
    key, revision: baseRevision + Number(result === 'saved'),
    values: { ...previous?.values, ...changes },
    deletedAt: action === 'delete' ? now : null,
  };
  if (access.validate(next) !== true) return finish('invalid', visible);
  const row = project(next, access);
  if (!row || Object.keys(changes).some(name => !Object.hasOwn(row.values, name))) return finish('forbidden');
  if (result === 'saved') {
    if (previous) book.rows[book.rows.indexOf(previous)] = next;
    else book.rows.push(next);
    book.revision++;
  }
  book.receipts.push({ scope: access.scope, actor: access.actor, operationId, key, fingerprint, result, revision: next.revision });
  return finish(result, row, count);
}
