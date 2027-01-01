import type { CellAddress, CellValue } from '@ai-path/tb-core';
import type { CellChange, CellCommitSource, GridController, InputRejectEvent } from './controller.js';
import type { RowKey } from './row-controls.js';

/** The application owns authorization and persistence. A session includes
 * only grids explicitly attached to it. Values are snapshots, never DOM text. */
export interface SessionChange extends CellChange {
  readonly controller: GridController;
  readonly source: CellCommitSource;
  readonly rowKey?: RowKey;
  readonly value: CellValue;
}

export class SessionSaveError extends Error {
  /** Identify the rejected snapshot without displaying a server error or its data. */
  constructor(readonly change: SessionChange) {
    super('A form change was rejected');
  }
}

export type SaveChanges = (changes: readonly SessionChange[], signal: AbortSignal) => Promise<void>;
export type SessionNotice = 'grid.composing' | 'grid.saveFailed' | `grid.reject.${InputRejectEvent['reason']}`;

interface Binding {
  controller: GridController;
  keys(): readonly RowKey[] | undefined;
  composing(): boolean;
  commit(): boolean;
  cancel(): boolean;
  focus(): void;
  announce(message?: SessionNotice): void;
}

interface Address {
  rowKey?: RowKey;
  physicalRow: number;
  physicalCol: number;
}

function restore(binding: Binding, address: Address) {
  const { controller } = binding;
  const physical = address.rowKey === undefined ? address.physicalRow : binding.keys()?.indexOf(address.rowKey);
  const row = controller.view.rows.getVisualIndex(physical ?? -1);
  const col = controller.view.cols.getVisualIndex(address.physicalCol);
  if (row >= 0 && col >= 0) controller.selection.setActive({ row, col });
  binding.focus();
}

interface Member extends Binding {
  rejected?: Address;
}

/** One explicit form save, even if the user presses the submit button twice.
 * Failures retain the local changes for retry. An aborted request must also
 * be handled by the application's save adapter. */
export class GridEditSession {
  private members = new Set<Member>();
  private queue: SessionChange[] = [];
  private pending?: Promise<boolean>;
  private request?: AbortController;

  constructor(private readonly save: SaveChanges) {}

  /** Used by the grid's editSession prop. */
  attach(binding: Binding) {
    const { controller } = binding;
    const member: Member = binding;
    this.members.add(member);
    const rejected = controller.on('inputreject', ({ row, col }: CellAddress) => {
      const physicalRow = controller.getPhysicalRow(row);
      member.rejected = { physicalRow, physicalCol: controller.getPhysicalCol(col), rowKey: member.keys()?.[physicalRow] };
    });
    const changed = controller.on('cellcommit', event => {
      for (const cell of event.changes) {
        const { physicalRow, physicalCol } = cell;
        const rowKey = member.keys()?.[physicalRow];
        this.queue.push(Object.freeze({
          ...cell, controller, source: event.source, rowKey,
          value: controller.engine.getContent({ row: physicalRow, col: physicalCol }),
        }));
        if (member.rejected && member.rejected.physicalCol === physicalCol &&
            member.rejected.physicalRow === physicalRow && member.rejected.rowKey === rowKey) {
          member.rejected = undefined;
        }
      }
      if (!member.rejected) member.announce();
    });
    return () => {
      rejected();
      changed();
      this.members.delete(member);
      this.request?.abort();
      this.queue = this.queue.filter(cell => cell.controller !== controller);
    };
  }

  /** Cancel open drafts. Already committed changes remain pending. */
  cancel(): void {
    this.request?.abort();
    for (const member of this.members) {
      member.cancel();
      member.rejected = undefined;
      member.announce();
    }
  }

  private clean(): boolean {
    return !this.queue.length && !Array.from(this.members).some(member =>
      member.rejected || member.composing() || member.controller.getEdit() !== null);
  }

  waitForSave(): Promise<boolean> {
    return this.pending ?? Promise.resolve(this.clean());
  }

  flush(): Promise<boolean> {
    if (this.pending) return this.pending;
    for (const member of this.members) {
      if (member.composing()) {
        member.announce('grid.composing');
        return Promise.resolve(false);
      }
    }
    for (const member of this.members) member.commit();
    for (const member of this.members) {
      if (member.rejected) {
        restore(member, member.rejected);
        return Promise.resolve(false);
      }
      member.announce();
    }
    if (!this.queue.length) return Promise.resolve(true);
    const batch = Object.freeze(this.queue.slice());
    const request = this.request = new AbortController();
    this.pending = Promise.resolve().then(async () => {
      try {
        if (request.signal.aborted) return false;
        let stop!: () => void;
        const interrupted = new Promise<void>(resolve => { stop = resolve; });
        request.signal.addEventListener('abort', stop);
        try {
          await Promise.race([this.save(batch, request.signal), interrupted]);
        } finally {
          request.signal.removeEventListener('abort', stop);
        }
        if (request.signal.aborted) return false;
        this.queue.splice(0, batch.length);
        return this.clean();
      } catch (error) {
        if (!request.signal.aborted) {
          const first = error instanceof SessionSaveError && batch.includes(error.change) ? error.change : batch[0]!;
          const member = Array.from(this.members).find(item => item.controller === first.controller)!;
          member.announce('grid.saveFailed');
          restore(member, first);
        }
        return false;
      } finally {
        this.pending = undefined;
        this.request = undefined;
      }
    });
    return this.pending;
  }
}
