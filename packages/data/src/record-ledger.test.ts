import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkRecordReceipt, commitRecord, readRecordAudit, readRecords,
  type RecordAccess, type RecordChange, type RecordLedger, type StoredRecord,
} from './record-ledger.js';
import { parseRecordValue } from './record-value.js';

const order: StoredRecord = {
  key: 'A1', revision: 4, deletedAt: null, values: { name: 'private label', quantity: 8, protected: 'private note' },
};
const actor: RecordAccess = {
  actor: 'editor1', workspace: 'store1', scope: 'scope1', expiresAt: 50, active: true,
  canReadAudit: true, auditRetentionMs: 25, maxReceipts: 100,
  read: row => row.key === 'other' ? null : ['name', 'quantity'],
  authorize: (change, previous) => !previous?.values.closed && !Object.hasOwn(change.changes, 'restricted'),
  validate: row => Number(row.values.quantity) >= 0,
  fingerprint: text => createHash('sha256').update(text).digest('hex'),
};
const edit: RecordChange = {
  key: 'A1', operationId: 'op-01', baseRevision: 4, action: 'update', scope: actor.scope,
  changes: { name: '', quantity: 0 },
};
function initial(): RecordLedger {
  return {
    workspace: actor.workspace, revision: 7,
    rows: [structuredClone(order), { ...order, key: 'other' }, { ...order, key: 'closed', values: { closed: true } }],
    receipts: [], audit: [],
  };
}

describe('typed records', () => {
  it('keeps explicit blanks, zero, unchanged values and invalid input distinct', () => {
    const number = { type: 'integer', blank: 0, min: 0, max: 5000 } as const;
    const time = { type: 'time', blank: null } as const;
    expect(parseRecordValue('', number)).toEqual({ state: 'clear', value: 0 });
    expect(parseRecordValue('', time)).toEqual({ state: 'clear', value: null });
    expect(parseRecordValue('', { type: 'text', blank: '' })).toEqual({ state: 'clear', value: '' });
    expect(parseRecordValue('０', number)).toEqual({ state: 'value', value: 0 });
    expect(parseRecordValue('１，０１２', number, 1012)).toEqual({ state: 'same', value: 1012 });
    expect(parseRecordValue('−７', { type: 'integer', blank: null })).toEqual({ state: 'value', value: -7 });
    expect(parseRecordValue('９３０', time)).toEqual({ state: 'value', value: '09:30' });
    expect(parseRecordValue('12:15', time, '12:15').state).toBe('same');
    expect(parseRecordValue('012', { type: 'text', blank: '' })).toEqual({ state: 'value', value: '012' });
    for (const text of ['!', '1,2', '1e4', ' ', '-1', '5001', '9007199254740992']) {
      expect(parseRecordValue(text, number).state).toBe('invalid');
    }
    expect(parseRecordValue('25:30', time).state).toBe('invalid');
    expect(parseRecordValue('08:61', time).state).toBe('invalid');
    expect(parseRecordValue('long', { type: 'text', blank: '', maxLength: 3 }).state).toBe('invalid');
  });
});

describe('record transaction', () => {
  it('writes once, acknowledges an identical retry and retains a value-free audit', () => {
    const book = initial();
    expect(readRecords(book, actor, 1)).toEqual([
      { ...order, values: { name: 'private label', quantity: 8 } },
      { ...order, key: 'closed', values: {} },
    ]);
    expect(checkRecordReceipt(book, actor, 1, edit.operationId)).toBeNull();
    const saved = commitRecord(book, actor, 2, edit);
    expect(saved).toMatchObject({ result: 'saved', row: { revision: 5, values: { name: '', quantity: 0 } } });
    expect(book.rows[0]!.values.protected).toBe('private note');
    expect(book.revision).toBe(8);
    expect(commitRecord(book, actor, 3, { ...edit, changes: { quantity: 0, name: '' } })).toEqual(saved);
    expect(checkRecordReceipt(book, actor, 3, edit.operationId)).toEqual(saved);
    expect(checkRecordReceipt(book, { ...actor, actor: 'other' }, 4, edit.operationId)).toBeNull();
    expect(checkRecordReceipt(book, { ...actor, read: () => null }, 4, edit.operationId)?.result).toBe('forbidden');
    expect(checkRecordReceipt(book, { ...actor, scope: 'new' }, 4, edit.operationId)).toBeNull();
    expect(book.audit).toHaveLength(1);
    expect(book.audit[0]).toMatchObject({ count: 2, key: 'A1', revision: 5, result: 'saved', operationId: edit.operationId });
    expect(commitRecord(book, actor, 4, { ...edit, changes: { name: 'private update' } }).result).toBe('reused');
    expect(commitRecord(book, actor, 5, { ...edit, baseRevision: 5, operationId: 'op2' }).result).toBe('unchanged');
    expect(book.revision).toBe(8);
    expect(readRecordAudit(book, actor, 5)).toHaveLength(3);
    expect(readRecordAudit(book, actor, 30)).toEqual([]);
    expect(readRecordAudit(book, { ...actor, canReadAudit: false }, 5)).toEqual([]);
    expect(JSON.stringify([book.audit, book.receipts])).not.toContain('private');
  });

  it('checks membership, state, allowed fields, retention and expiry immediately before commit', () => {
    const book = initial();
    for (const [grant, reason] of [
      [{ ...actor, workspace: 'wrong' }, 'scope'],
      [{ ...actor, active: false }, 'inactive'],
      [{ ...actor, expiresAt: 1 }, 'expired'],
    ] as const) {
      expect(commitRecord(book, grant, 1, edit).result).toBe(reason);
      expect(readRecords(book, grant, 1)).toEqual([]);
      expect(readRecordAudit(book, grant, 1)).toEqual([]);
      expect(checkRecordReceipt(book, grant, 1, edit.operationId)?.result).toBe(reason);
    }
    expect(commitRecord(book, { ...actor, authorize: () => Promise.resolve(true) as unknown as boolean }, 1, edit).result).toBe('forbidden');
    expect(commitRecord(book, actor, 1, { ...edit, scope: 'old' }).result).toBe('scope');
    expect(commitRecord(book, actor, 1, { ...edit, key: 'other' }).result).toBe('forbidden');
    expect(commitRecord(book, actor, 1, { ...edit, key: 'closed' }).result).toBe('forbidden');
    expect(commitRecord(book, actor, 1, { ...edit, changes: { protected: true } }).result).toBe('forbidden');
    expect(commitRecord(book, actor, 1, { ...edit, changes: { restricted: true } }).result).toBe('forbidden');
    expect(commitRecord(book, { ...actor, maxReceipts: 0 }, 1, edit).result).toBe('capacity');
    expect(commitRecord(book, actor, 1, { ...edit, changes: { quantity: -1 } }).result).toBe('invalid');
    expect(commitRecord(book, actor, 1, { ...edit, baseRevision: 3 }).result).toBe('conflict');
    expect(commitRecord(book, actor, 1, { ...edit, key: 'absent' }).result).toBe('conflict');
    expect(book.rows).toEqual(initial().rows);
    expect(book.audit.map(a => a.result)).toContain('forbidden');
    expect(commitRecord(book, actor, 29, edit).result).toBe('saved');
    expect(book.audit).toHaveLength(1);
    book.rows.length = 0;
    expect(checkRecordReceipt(book, actor, 30, edit.operationId)?.result).toBe('forbidden');
  });

  it('creates, tombstones and explicitly restores a new revision', () => {
    const book = initial();
    const create = { ...edit, action: 'create', changes: { quantity: 3, name: null } } as const;
    expect(commitRecord(book, actor, 2, create).result).toBe('conflict');
    expect(commitRecord(book, actor, 2, { ...create, key: 'new' }).result).toBe('conflict');
    const request = { ...create, key: 'new', baseRevision: 0 };
    expect(commitRecord(book, actor, 2, request).revision).toBe(1);
    const remove = { ...request, operationId: 'drop', baseRevision: 1, action: 'delete', changes: {} } as const;
    expect(commitRecord(book, actor, 3, remove).row?.deletedAt).toBe(3);
    const retry = { ...remove, baseRevision: 2, operationId: 'restore' };
    expect(commitRecord(book, actor, 4, retry).result).toBe('conflict');
    expect(commitRecord(book, actor, 4, { ...retry, action: 'restore' }).row)
      .toEqual({ key: 'new', values: request.changes, revision: 3, deletedAt: null });
    expect(commitRecord(book, { ...actor, read: () => null }, 4, { ...request, operationId: 'other', key: 'new2' }).result)
      .toBe('forbidden');
  });

  it('duplicates only authorized live sources at the requested revision', () => {
    const book = initial();
    const request = { ...edit, action: 'create' as const, key: 'new', baseRevision: 0 };
    const copy = (key: string, revision: number) => commitRecord(book, actor, 2, { ...request, copyFrom: { key, revision } });
    expect(commitRecord(book, actor, 2, { ...edit, copyFrom: { key: 'A1', revision: 1 } }).result).toBe('invalid');
    expect(copy('', 1).result).toBe('invalid');
    expect(copy('A1', 0.5).result).toBe('invalid');
    expect(copy('A1', 0).result).toBe('invalid');
    expect(copy('wrong', 4).result).toBe('forbidden');
    expect(copy('other', 4).result).toBe('forbidden');
    expect(copy('A1', 3).result).toBe('conflict');
    book.rows[0]!.deletedAt = 1;
    expect(copy('A1', 4).result).toBe('conflict');
    book.rows[0]!.deletedAt = null;
    expect(copy('A1', 4).result).toBe('saved');
  });

  it('rejects malformed commands without invoking getters, interpreting source as authority or logging cell contents', () => {
    const book = initial();
    let invoked = false;
    const getters = { get sensitive() { invoked = true; return 'private note'; } };
    for (const patch of [
      { action: 'send' }, { action: 'delete' }, { action: 'restore' }, { scope: '' }, { operationId: 1 },
      { key: '' }, { baseRevision: -1 }, { baseRevision: 1.3 }, { baseRevision: Number.MAX_SAFE_INTEGER },
      { source: 'admin' }, { changes: getters }, { changes: { protected: 'x'.repeat(16385) } },
      { changes: { name: Infinity } }, { changes: { name: [] } }, { changes: { prototype: 1 } },
      { changes: { constructor: 1 } }, { changes: { '': 1 } },
      { changes: Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['k' + i, i])) },
    ]) {
      expect(commitRecord(book, actor, 4, { ...edit, ...patch } as RecordChange).result).toBe('invalid');
    }
    expect(invoked).toBe(false);
    expect(book.rows).toEqual(initial().rows);
    expect(JSON.stringify(book.audit)).not.toContain('private');
  });
});
