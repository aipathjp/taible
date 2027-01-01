import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { ColumnDef } from '@ai-path/tb-core';
import type { AutoFilter } from '@ai-path/tb-data';
import type { GridController } from './controller.js';
import { validateRowControls, type RowKey } from './row-controls.js';
import { clampScroll, type ScrollOffset } from './scroll.js';
import type { GridGeometry } from './geometry.js';

export interface SyncChange {
  readonly source: string;
  readonly revision: number;
}

export interface SyncIssue extends SyncChange {
  readonly target: string;
  readonly reason: 'column' | 'row' | 'filter' | 'period' | 'editing';
}

export interface TableSyncOptions {
  /** Named columns use their explicit ID, falling back to the field name. */
  readonly widths?: readonly string[];
  readonly filters?: readonly string[];
  readonly horizontal?: boolean;
  readonly selection?: boolean;
  /** Only these time keys may be relayed to another table. */
  readonly periods?: readonly string[];
  onSkip?(issue: SyncIssue): void;
}

export interface TableSyncBinding {
  group: TableSync;
  id: string;
  onPeriodChange?(key: string, change: SyncChange): void;
}

interface Port {
  id: string;
  controller: GridController;
  columns: ReadonlyMap<number, ColumnDef>;
  keys?: readonly RowKey[];
  scroll(left: number): number;
  period(key: string, change: SyncChange): boolean;
}

interface Peer extends Port {
  fields: Map<string, number>;
  positions: Map<RowKey, number>;
  widths: Map<string, number>;
  filters: Map<string, AutoFilter | null>;
  left: number;
  seen: number;
}

function column(peer: Peer, field: string, filtering = false): number {
  const physical = peer.fields.get(field);
  if (physical === undefined || physical < 0 || (filtering && peer.columns.get(physical)!.filterable === false)) return -1;
  const col = peer.controller.view.cols.getVisualIndex(physical);
  return col >= 0 && peer.controller.isOutputMasked(col) ? -1 : col;
}

function name(peer: Peer, col: number): string {
  const def = peer.columns.get(peer.controller.getPhysicalCol(col));
  return def?.id ?? def?.field ?? '';
}

function anchor(grid: GridController) {
  const sizes = grid.geometry().colSizes;
  return { sizes, fixed: sizes.getOffset(Math.min(grid.frozenCols, sizes.getCount())) };
}

/** Opt-in view synchronization. Data, edits, sort keys and hidden columns
 * remain private to their owner. Initial mounting never replaces a view. */
export class TableSync {
  private peers = new Map<string, Peer>();
  private revision = 0;
  private sending = false;

  constructor(private readonly options: TableSyncOptions) {}

  /** Used by TaibleGrid. Headless hosts can provide their own scroll adapter. */
  connect(port: Port, left = 0) {
    if (!port.id.trim() || this.peers.has(port.id)) throw new TypeError('Expected a unique table identifier');
    const fields = new Map<string, number>();
    for (const [physical, def] of port.columns) {
      const field = def.id ?? def.field;
      if (field) fields.set(field, fields.has(field) ? -1 : physical);
    }
    const positions = new Map<RowKey, number>();
    if (this.options.selection && port.keys) {
      validateRowControls({ keys: port.keys });
      port.keys.forEach((key, index) => positions.set(key, index));
    }
    const peer: Peer = {
      ...port, fields, positions, filters: new Map(), widths: new Map(), left, seen: 0,
    };
    this.peers.set(peer.id, peer);
    this.read(peer, false);
    const off = peer.controller.on('change', () => this.read(peer, !this.sending));
    const unselect = peer.controller.on('selectionchange', ({ row, col }) => {
      if (!this.options.selection || this.sending) return;
      const key = peer.keys && peer.positions.size === peer.controller.view.rows.length
        ? peer.keys[peer.controller.getPhysicalRow(row)] : undefined;
      const id = name(peer, col);
      this.send(peer, target => {
        if (target.controller.getEdit()) return 'editing';
        const physical = key === undefined ? undefined : target.positions.get(key);
        const next = physical === undefined ? -1 : target.controller.view.rows.getVisualIndex(physical);
        if (next < 0 || target.positions.size !== target.controller.view.rows.length) return 'row';
        const dest = column(target, id);
        if (column(peer, id) < 0 || dest < 0) return 'column';
        target.controller.selection.setActive({ row: next, col: dest });
      });
    });
    return () => {
      this.peers.delete(peer.id);
      off();
      unselect();
    };
  }

  private send(source: Peer, apply: (target: Peer, change: SyncChange) => SyncIssue['reason'] | void) {
    if (this.sending) return;
    const change = { source: source.id, revision: ++this.revision };
    this.sending = true;
    try {
      for (const target of this.peers.values()) {
        if (target.id === change.source || target.seen >= change.revision) continue;
        target.seen = change.revision;
        const reason = apply(target, change);
        if (reason) this.options.onSkip?.({ ...change, target: target.id, reason });
      }
    } finally {
      this.sending = false;
    }
  }

  private read(source: Peer, relay: boolean) {
    const grid = source.controller;
    for (const field of this.options.widths ?? []) {
      const col = column(source, field);
      if (col < 0) continue;
      const width = grid.getColumnWidth(col);
      const previous = source.widths.get(field);
      source.widths.set(field, width);
      if (relay && previous !== undefined && previous !== width) {
        this.send(source, target => {
          const dest = column(target, field);
          if (dest < 0) return 'column';
          target.controller.resizeCol(dest, width);
        });
      }
    }
    const updates = new Map<string, AutoFilter | null>();
    for (const field of this.options.filters ?? []) {
      const col = column(source, field, true);
      if (col < 0) continue;
      const filter = grid.getColumnAutoFilter(col);
      const previous = source.filters.get(field);
      source.filters.set(field, filter);
      if (relay && previous !== undefined && previous !== filter &&
          JSON.stringify(previous) !== JSON.stringify(filter)) updates.set(field, filter);
    }
    if (updates.size) this.send(source, target => {
      if (target.controller.getEdit()) return 'editing';
      const filters = [];
      for (const [field, filter] of updates) {
        const col = column(target, field, true);
        // An unsupported legacy filter must never clear another table.
        if (col < 0 || (!filter && grid.hasColumnFilter(column(source, field)))) return 'filter';
        filters.push({ col, filter });
      }
      target.controller.applyViewQuery({ filters });
    });
  }

  /** Relay a date key after the source has accepted its own period change. */
  period(id: string, key: string): void {
    const source = this.peers.get(id);
    if (source) this.send(source, (target, change) => {
      if (target.controller.getEdit()) return 'editing';
      if (!this.options.periods?.includes(key) || !target.period(key, change)) return 'period';
    });
  }

  /** Relay the leading scrollable column and the pixel inset within it. */
  horizontal(id: string, left: number): void {
    const source = this.peers.get(id);
    if (!this.options.horizontal || !source || source.left === left) return;
    source.left = left;
    const { sizes, fixed } = anchor(source.controller);
    const col = sizes.getIndexAt(left + fixed);
    const field = name(source, col);
    const offset = left + fixed - sizes.getOffset(col);
    this.send(source, target => {
      const dest = column(target, field);
      if (column(source, field) < 0 || dest < target.controller.frozenCols) return 'column';
      const next = anchor(target.controller);
      const inset = Math.min(offset, next.sizes.getSize(dest) - 1);
      target.left = target.scroll(next.sizes.getOffset(dest) - next.fixed + inset);
    });
  }
}

export function useTableSync(
  binding: TableSyncBinding | undefined, controller: GridController, columns: ReadonlyMap<number, ColumnDef> | undefined,
  keys: readonly RowKey[] | undefined, geom: GridGeometry, width: number, height: number, left: number,
  setScroll: Dispatch<SetStateAction<ScrollOffset>>,
) {
  const ref = useRef({ binding, geom, width, height, left });
  const group = binding?.group;
  const id = binding?.id;
  useEffect(() => { ref.current = { binding, geom, width, height, left }; });
  useEffect(() => {
    if (!group || !columns) return;
    return group.connect({
      id: id!, controller, columns, keys,
      scroll(value) {
        const view = ref.current;
        const { left } = clampScroll(view.geom, { left: value, top: 0 }, view.width, view.height);
        setScroll(prev => ({ ...prev, left }));
        return left;
      },
      period(key, change) {
        const set = ref.current.binding?.onPeriodChange;
        if (!set) return false;
        set(key, change);
        return true;
      },
    }, ref.current.left);
  }, [group, id, controller, columns, keys, setScroll]);
  useEffect(() => group?.horizontal(id!, left), [group, id, left]);
}
