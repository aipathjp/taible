import type { MergeArea } from '@ai-path/tb-core';
import type { GridController } from './controller.js';
import type { RowKey } from './row-controls.js';

/** Merge adjacent rows with equal keys in each named physical column.
 * The key reads physical storage. Return null to keep a record separate.
 * Rebind the configuration if the keys change outside the controller. */
export interface RowGrouping {
  readonly columns: readonly number[];
  rowGroupKey(physicalRow: number, controller: GridController): RowKey | null;
}

interface GroupArea extends MergeArea {
  readonly grouped: true;
}

/** Explicit merges take precedence. They and the frozen row boundary split
 * runs. Derived areas never enter the undo stack or shift with stored merges. */
export function groupedRows(grid: GridController, config: RowGrouping) {
  const columns = new Set(config.columns);
  const cache = new Map<number, Map<number, GroupArea | null>>();
  let revision = -1;
  let frozen = grid.frozenRows;
  const dispose = grid.merges.subscribe(() => cache.clear());
  function at(row: number, col: number) {
    if (row < 0 || row >= grid.getRowCount()) return null;
    if (!columns.has(grid.getPhysicalCol(col)) || grid.isOutputMasked(col)) return null;
    if (revision !== grid.dataRevision || frozen !== grid.frozenRows) {
      cache.clear();
      revision = grid.dataRevision;
      frozen = grid.frozenRows;
    }
    let runs = cache.get(col);
    if (!runs) cache.set(col, runs = new Map());
    const hit = runs.get(row);
    if (hit !== undefined) return hit;
    const key = (index: number) => config.rowGroupKey(grid.getPhysicalRow(index), grid);
    const value = key(row);
    if (value === null) return null;
    const same = (index: number) => key(index) === value && grid.merges.getMergeAt(index, col) === null;
    let start = row;
    let end = row + 1;
    while (start > 0 && start !== frozen && same(start - 1)) start--;
    while (end < grid.getRowCount() && end !== frozen && same(end)) end++;
    const area: GroupArea | null = end - start > 1
      ? Object.freeze({ grouped: true, row: start, col, colspan: 1, rowspan: end - start })
      : null;
    for (let i = start; i < end; i++) runs.set(i, area);
    return area;
  }
  return { at, dispose };
}
