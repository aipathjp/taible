import { describe, expect, it } from 'vitest';
import {
  checkRecordReceipt, commitRecord, type RecordAccess, type RecordChange,
  type RecordLedger, type RecordReply, type StoredRecord,
} from './record-ledger.js';
import { RecordSync } from './record-sync.js';

function row(revision = 1, amount = 3, key = 'r1'): StoredRecord {
  return { key, revision, deletedAt: null, values: { amount, label: 'a' } };
}

function session() {
  const access: RecordAccess = {
    actor: 'user', workspace: 'unit', scope: 'scope', expiresAt: 100, active: true, canReadAudit: false,
    read: () => ['amount', 'label'], authorize: () => true, validate: () => true, auditRetentionMs: 10,
    fingerprint: value => value, maxReceipts: 1000,
  };
  const book: RecordLedger = {
    workspace: access.workspace, revision: 0, rows: [row(), row(1, 7, 'r2')], audit: [], receipts: [],
  };
  const sent: RecordChange[] = [];
  let counter = 0;
  const transport = {
    save: async (command: RecordChange): Promise<RecordReply> => {
      sent.push(command);
      return commitRecord(book, access, 1, command);
    },
    receipt: async (id: string) => checkRecordReceipt(book, access, 1, id),
  };
  const sync = new RecordSync(access.scope, transport, () => 'op' + (++counter), () => {});
  sync.patchRows(book.rows);
  const first = () => sync.snapshots()[0]!;
  return { sync, book, access, transport, sent, first };
}

describe('keyed form synchronization', () => {
  it('isolates drafts, cancels new rows locally, serializes undo and redo as fresh writes', async () => {
    const { sync, book, sent } = session();
    expect(await sync.undo()).toBe(false);
    expect(sync.create('r1', {})).toBe(false);
    expect(sync.create('r3', { amount: 7 })).toBe(true);
    expect(sync.edit('r3', { amount: 8 })).toBe(true);
    expect(sync.remove('r3')).toBe(true);
    expect(await sync.flush()).toBe(true);
    expect(sent).toHaveLength(0);
    expect(sync.create('r3', { amount: 2 }, { key: 'r1', revision: 1 })).toBe(true);
    expect(await sync.flush()).toBe(true);
    expect(await sync.undo()).toBe(true);
    expect(book.rows[2]!.deletedAt).toBe(1);
    expect(sync.edit('r3', { amount: 88 })).toBe(false);
    expect(sync.remove('r3')).toBe(false);
    expect(await sync.redo()).toBe(true);
    expect(book.rows[2]!.deletedAt).toBeNull();
    expect(sync.remove('r3')).toBe(true);
    expect(sync.edit('r3', {})).toBe(false);
    expect(sync.cancel('r3')).toBe(true);
    expect(sync.remove('r3')).toBe(true);
    expect(await sync.flush()).toBe(true);
    expect(await sync.undo()).toBe(true);
    expect(await sync.redo()).toBe(true);
    expect(await sync.undo()).toBe(true);
    expect(book.rows[2]!.revision).toBe(7);
    expect(new Set(sent.map(cmd => cmd.operationId)).size).toBe(7);
  });

  it('serializes same-row edits, coalesces double flushes and keeps newer drafts during a round trip', async () => {
    const { sync, transport, first, book, sent } = session();
    const save = transport.save;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    transport.save = async request => { await gate; return save(request); };
    sync.edit('r1', { amount: 4 });
    expect(sync.remove('r1')).toBe(false);
    const firstSave = sync.flush(['r1', 'r1']);
    expect(sync.cancel('r1')).toBe(false);
    expect(sync.remove('r1')).toBe(false);
    const double = sync.flush();
    await Promise.resolve();
    expect(first().state).toBe('saving');
    expect(sync.remove('r1')).toBe(false);
    expect(sync.cancel('r1')).toBe(false);
    sync.edit('r1', { amount: 5 });
    sync.patchRows([row(1, 7, 'r2'), row()]);
    release();
    expect(await Promise.all([firstSave, double, sync.waitForSave()])).toEqual([true, true, true]);
    expect(sent.map(c => [c.key, c.baseRevision, c.changes])).toEqual([
      ['r1', 1, { amount: 4 }], ['r1', 2, { amount: 5 }],
    ]);
    expect(first().row.revision).toBe(3);
    expect(book.rows[1]!.values.amount).toBe(7);
    expect(await sync.undo()).toBe(true);
    expect(await sync.undo()).toBe(true);
    expect(first().row.values.amount).toBe(3);
    expect(await sync.redo()).toBe(true);
    expect(first().row.values.amount).toBe(4);
  });

  it('checks receipts for unknown outcomes, keeps the original ID and never writes acknowledged work twice', async () => {
    const { sync, transport, first, sent, book } = session();
    const save = transport.save;
    transport.save = async command => {
      await save(command);
      throw new Error('reply lost');
    };
    sync.edit('r1', { amount: 4 });
    expect(await sync.flush()).toBe(false);
    expect(first().state).toBe('unknown');
    expect(await sync.waitForSave()).toBe(false);
    sync.patchRows(book.rows);
    expect(first().state).toBe('unknown');
    expect(await sync.flush()).toBe(true);
    expect(sent).toHaveLength(1);
    sync.edit('r1', { amount: 5 });
    let previous!: RecordChange;
    transport.save = async command => { previous = command; throw new Error('offline'); };
    expect(await sync.flush()).toBe(false);
    transport.save = save;
    expect(await sync.flush()).toBe(true);
    expect(sent[1]).toBe(previous);
    expect(first().row.values.amount).toBe(5);
  });

  it('keeps local changes and newer server fields separate until explicit resolution', async () => {
    const { sync, book, first } = session();
    sync.edit('r1', { amount: 5 });
    const other = { ...row(2), values: { label: 'new', amount: 20 } };
    book.rows[0] = other;
    sync.patchRows([other, row()]);
    expect(first()).toMatchObject({ state: 'conflict', server: other, row: { values: { amount: 5 } } });
    expect(sync.edit('r1', { amount: 6 })).toBe(false);
    expect(await sync.flush()).toBe(false);
    expect(sync.keepLocal('r1')).toBe(true);
    expect(first().row.values).toEqual({ label: 'new', amount: 5 });
    expect(await sync.flush()).toBe(true);
    sync.edit('r1', { amount: 6 });
    book.rows[0] = row(4, 40);
    expect(await sync.flush()).toBe(false);
    expect(first().state).toBe('conflict');
    expect(sync.cancel('r1')).toBe(true);
    expect(first().row.values.amount).toBe(40);
    expect(await sync.undo()).toBe(false);
    sync.patchRows([row(5, 50), row(3)]);
    expect(first().row.values.amount).toBe(50);
    sync.edit('r1', { amount: 9 });
    sync.patchRows([{ ...row(6), deletedAt: 10 }]);
    expect(sync.keepLocal('r1')).toBe(false);
    expect(sync.keepLocal('missing')).toBe(false);
    expect(sync.keepLocal('r2')).toBe(false);
    expect(sync.create('new', {})).toBe(true);
    sync.patchRows([row(1, 9, 'new')]);
    expect(sync.keepLocal('new')).toBe(false);
    expect(sync.cancel('new')).toBe(true);
  });

  it('re-authorizes history, preserves unrelated edits on rejection and never rolls back another key', async () => {
    const { sync, book, first, access } = session();
    expect(sync.edit('missing', {})).toBe(false);
    expect(sync.remove('missing')).toBe(false);
    expect(sync.cancel('missing')).toBe(false);
    expect(await sync.flush(['missing'])).toBe(false);
    sync.edit('r1', { amount: 8 });
    sync.edit('r1', { amount: 3 });
    expect(first().state).toBe('clean');
    sync.edit('r1', { amount: 8 });
    expect(await sync.flush()).toBe(true);
    sync.edit('r2', { amount: 9 });
    access.active = false;
    expect(await sync.undo()).toBe(false);
    expect(first().state).toBe('failed');
    sync.patchRows(book.rows);
    expect(sync.snapshots()[1]!.row.values.amount).toBe(9);
    expect(book.rows[0]!.values.amount).toBe(8);
    expect(book.rows[1]!.values.amount).toBe(7);
    expect(sync.cancel('r1')).toBe(true);
    access.active = true;
    expect(await sync.undo()).toBe(true);
    expect(book.rows[0]!.values.amount).toBe(3);
    expect(await sync.flush()).toBe(true);
  });

  it('stops on stale or malformed acknowledgements and newer snapshots while saving', async () => {
    const { sync, transport, first } = session();
    const save = transport.save;
    sync.edit('r1', { amount: 6 });
    transport.save = async () => ({ operationId: 'wrong', result: 'saved', revision: 2 });
    expect(await sync.flush()).toBe(false);
    transport.save = async cmd => ({ operationId: cmd.operationId, result: 'saved', revision: 2, row: row(2, 3, 'r2') });
    expect(await sync.flush()).toBe(false);
    transport.save = async cmd => {
      sync.patchRows([row(8, 100)]);
      return save(cmd);
    };
    expect(await sync.flush()).toBe(false);
    expect(first().server?.revision).toBe(8);
    sync.cancel('r1');
    for (const response of [
      { row: undefined, revision: 9 }, { row: row(10), revision: 9 }, { row: row(9), revision: 8 },
    ]) {
      sync.edit('r1', { amount: 45 });
      transport.save = async cmd => ({ operationId: cmd.operationId, result: 'saved', ...response });
      expect(await sync.flush()).toBe(false);
      expect(first().state).toBe('conflict');
      sync.cancel('r1');
    }
  });

  it('never loses an external revision when an in-flight write fails', async () => {
    const { sync, transport, first } = session();
    transport.save = async cmd => {
      sync.patchRows([row(4, 8)]);
      return { operationId: cmd.operationId, result: 'invalid', revision: 1, row: row() };
    };
    sync.edit('r1', { amount: 5 });
    expect(await sync.flush()).toBe(false);
    expect(first().server?.revision).toBe(4);
  });

  it('drops a cancelled scope even if requests or receipt checks finish late', async () => {
    const { sync, transport } = session();
    const save = transport.save;
    transport.save = async cmd => { const reply = await save(cmd); sync.revoke(); return reply; };
    sync.edit('r1', { amount: 4 });
    expect(await sync.flush()).toBe(false);
    sync.patchRows([row()]);
    expect(sync.create('new', {})).toBe(false);
    expect(sync.snapshots()).toEqual([]);
    expect(await sync.waitForSave()).toBe(false);
    const retry = session();
    retry.transport.save = async () => { throw new Error(); };
    retry.sync.edit('r1', { amount: 8 });
    await retry.sync.flush();
    retry.transport.receipt = async () => { retry.sync.revoke(); return null; };
    expect(await retry.sync.flush()).toBe(false);
    const queued = session();
    queued.sync.edit('r1', { amount: 2 });
    const task = queued.sync.flush();
    queued.sync.revoke();
    expect(await task).toBe(false);
  });

  it('bounds undo history and ignores an acknowledged no-op', async () => {
    const { sync, book, sent } = session();
    for (let i = 0; i < 101; i++) {
      sync.edit('r1', { amount: i + 10 });
      expect(await sync.flush()).toBe(true);
    }
    book.rows[0]!.values = { amount: 120 };
    sync.edit('r1', { amount: 120 });
    expect(await sync.flush()).toBe(true);
    expect(sent).toHaveLength(102);
    expect(book.revision).toBe(101);
  });
});
