import type { RecordChange, RecordReply, RecordResult, RecordValues, StoredRecord } from './record-ledger.js';

export type RecordState = 'clean' | 'dirty' | 'saving' | 'conflict' | 'failed' | 'unknown';

export interface RecordDraft {
  row: StoredRecord;
  state: RecordState;
  action: RecordChange['action'];
  server?: StoredRecord;
  reason?: RecordResult;
}

export interface RecordTransport {
  save: (change: RecordChange) => Promise<RecordReply>;
  receipt: (operationId: string) => Promise<RecordReply | null>;
}

interface Entry extends RecordDraft {
  base: StoredRecord;
  pending?: RecordChange;
  copyFrom?: RecordChange['copyFrom'];
}
interface History {
  before: StoredRecord;
  after: StoredRecord;
}

function copy(row: StoredRecord): StoredRecord {
  return { ...row, values: { ...row.values } };
}

function edits(left: RecordValues, right: RecordValues): RecordValues {
  return Object.fromEntries(Object.entries(right).filter(([name, value]) => value !== left[name]));
}

function clean(row: StoredRecord): Entry {
  return { base: copy(row), row: copy(row), action: 'update', state: 'clean' };
}

/**
 * One instance per authenticated form. Editing is separate from network IO.
 * Stable IDs survive reordering, retries and server-side refreshes. Keep the
 * instance alive across page changes, and revoke it when the scope changes.
 */
export class RecordSync {
  private readonly entries = new Map<string, Entry>();
  private readonly saving = new Map<string, Promise<boolean>>();
  private readonly backward: History[] = [];
  private readonly forward: History[] = [];
  private active = true;

  constructor(
    private readonly scope: string,
    private readonly transport: RecordTransport,
    private readonly newId: () => string,
    private readonly changed: () => void,
  ) {}

  snapshots(): RecordDraft[] {
    return [...this.entries.values()].map(({ row, state, action, server, reason }) => ({
      row: copy(row), state, action, server: server && copy(server), reason,
    }));
  }

  /** Partial refresh. Never interpret an absent row on one page as a deletion. */
  patchRows(rows: readonly StoredRecord[]): void {
    if (!this.active) return;
    for (const row of rows) {
      const entry = this.entries.get(row.key);
      if (!entry || entry.state === 'clean') {
        if (!entry || entry.base.revision < row.revision) this.entries.set(row.key, clean(row));
      } else if (row.revision > (entry.server ?? entry.base).revision) {
        entry.server = copy(row);
        if (!entry.pending) entry.state = 'conflict';
      }
    }
    this.changed();
  }

  create(key: string, values: RecordValues, copyFrom?: RecordChange['copyFrom']): boolean {
    if (!this.active || this.entries.has(key)) return false;
    const entry = clean({ key, revision: 0, deletedAt: null, values: {} });
    this.entries.set(key, {
      ...entry, state: 'dirty', action: 'create', copyFrom: copyFrom && Object.freeze({ ...copyFrom }),
      row: { ...entry.row, values: { ...values } },
    });
    this.changed();
    return true;
  }

  /** Accept newer edits while an earlier version is in flight. */
  edit(key: string, changes: RecordValues): boolean {
    const e = this.entries.get(key);
    if (!e || e.row.deletedAt !== null || e.action === 'delete' || e.state === 'conflict') return false;
    e.row.values = { ...e.row.values, ...changes };
    if (!e.pending) {
      e.reason = undefined;
      e.state = e.action === 'create' || Object.keys(edits(e.base.values, e.row.values)).length ? 'dirty' : 'clean';
    }
    this.changed();
    return true;
  }

  /** An unsent creation is cancelled locally. Stored rows use a new revision. */
  remove(key: string): boolean {
    const e = this.entries.get(key);
    if (!e || e.pending || this.saving.has(key)) return false;
    if (e.action === 'create') return this.cancel(key);
    if (e.state !== 'clean' || e.row.deletedAt !== null) return false;
    e.action = 'delete';
    e.state = 'dirty';
    this.changed();
    return true;
  }

  cancel(key: string): boolean {
    const e = this.entries.get(key);
    if (!e || e.pending || this.saving.has(key)) return false;
    if (e.action === 'create' && !e.server) this.entries.delete(key);
    else this.entries.set(key, clean(e.server ?? e.base));
    this.changed();
    return true;
  }

  /** Explicitly rebase only locally changed fields onto the latest server row. */
  keepLocal(key: string): boolean {
    const e = this.entries.get(key);
    if (!e || e.state !== 'conflict' || e.action !== 'update' || e.server?.deletedAt !== null) return false;
    const changes = edits(e.base.values, e.row.values);
    this.entries.set(key, clean(e.server));
    return this.edit(key, changes);
  }

  private async drain(key: string, e: Entry, history: boolean): Promise<boolean> {
    while (e.state === 'dirty' || e.state === 'failed' || e.state === 'unknown') {
      const retry = e.pending !== undefined;
      const request = e.pending ?? Object.freeze({
        key, baseRevision: e.base.revision, action: e.action, scope: this.scope,
        operationId: this.newId(), copyFrom: e.copyFrom, changes: Object.freeze(edits(e.base.values, e.row.values)),
      });
      e.pending = request;
      e.state = 'saving';
      this.changed();
      let reply: RecordReply;
      try {
        const receipt = retry ? await this.transport.receipt(request.operationId) : null;
        if (!this.active) return false;
        reply = receipt ?? await this.transport.save(request);
      } catch {
        e.state = 'unknown';
        return false;
      }
      if (!this.active) return false;
      const { row, result } = reply;
      if (reply.operationId !== request.operationId || (row && row.key !== key)) {
        e.state = 'unknown';
        return false;
      }
      e.pending = undefined;
      if (result !== 'saved' && result !== 'unchanged') {
        if (row && row.revision > (e.server ?? e.base).revision) e.server = copy(row);
        e.reason = result;
        e.state = result === 'conflict' || e.server ? 'conflict' : 'failed';
        return false;
      }
      if (!row || reply.revision !== request.baseRevision + Number(result === 'saved') || reply.revision !== row.revision || (e.server && e.server.revision > row.revision)) {
        if (!e.server && row) e.server = copy(row);
        e.state = 'conflict';
        return false;
      }
      const newer = edits({ ...e.base.values, ...request.changes }, e.row.values);
      if (history && result === 'saved') {
        this.backward.push({ before: e.base, after: copy(row) });
        if (this.backward.length > 100) this.backward.shift();
        this.forward.length = 0;
      }
      Object.assign(e, clean(row), { server: undefined, reason: undefined, copyFrom: undefined });
      if (Object.keys(newer).length) {
        e.row.values = { ...e.row.values, ...newer };
        e.state = 'dirty';
      }
    }
    return e.state === 'clean';
  }

  private send(key: string, history: boolean): Promise<boolean> {
    const running = this.saving.get(key);
    if (running) return running;
    const e = this.entries.get(key);
    if (!e) return Promise.resolve(false);
    // Register before notifying listeners, including listeners that flush again.
    const task = Promise.resolve().then(() => this.active && this.drain(key, e, history)).finally(() => {
      this.saving.delete(key);
      this.changed();
    });
    this.saving.set(key, task);
    return task;
  }

  /** Serialize by stable key and stop a multi-row flush at the first unresolved operation. */
  async flush(keys: readonly string[] = [...this.entries.keys()]): Promise<boolean> {
    for (const key of new Set(keys)) {
      if (this.entries.get(key)?.state !== 'clean' && !await this.send(key, true)) return false;
    }
    return this.active;
  }

  async waitForSave(): Promise<boolean> {
    await Promise.all(this.saving.values());
    return this.active && [...this.entries.values()].every(e => e.state === 'clean');
  }

  /** Undo and redo are new authorized writes. Never overwrite a newer revision. */
  private async reverse(source: History[], target: History[]): Promise<boolean> {
    const item = source.at(-1);
    if (!item || this.saving.size) return false;
    const { before, after } = item;
    const e = this.entries.get(after.key)!;
    if (e.state !== 'clean' || e.row.revision !== after.revision) return false;
    if (after.deletedAt !== null) e.action = 'restore';
    else if (!before.revision || before.deletedAt !== null) e.action = 'delete';
    else e.row.values = { ...before.values };
    e.state = 'dirty';
    if (!await this.send(after.key, false)) return false;
    source.pop();
    target.push({ before: after, after: copy(e.row) });
    const prior = [...source].reverse().find(h => h.after.key === after.key);
    if (prior) prior.after = copy(e.row);
    return true;
  }

  undo(): Promise<boolean> { return this.reverse(this.backward, this.forward); }
  redo(): Promise<boolean> { return this.reverse(this.forward, this.backward); }

  /** Quarantine outstanding work on logout or an access change. No delayed reply can repopulate the view. */
  revoke(): void {
    this.active = false;
    this.entries.clear();
    this.backward.length = 0;
    this.forward.length = 0;
    this.changed();
  }
}
