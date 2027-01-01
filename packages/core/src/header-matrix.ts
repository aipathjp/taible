import type { ColumnDef, ColumnNode } from './headers.js';

export type MatrixHeader = string | {
  readonly label: string;
  readonly colspan?: number;
  /** Optional assertion against the leaf's stable ID (or field). */
  readonly id?: string;
};

export interface HeaderIssue {
  readonly code: 'duplicate' | 'missing' | 'extra' | 'crossing' | 'span' | 'order' | 'label';
  /** Zero-based matrix coordinates. A row of -1 identifies a column definition. */
  readonly row: number;
  readonly column: number;
}

export type HeaderMigration =
  | { ok: true; columns: ColumnNode[] }
  | { ok: false; issues: HeaderIssue[] };

interface Segment {
  start: number;
  end: number;
  children: ColumnNode[];
}

/** Convert rectangular header bands, including the final leaf labels, to
 * a tree. Column definitions own the order, data binding and all behavior.
 * Header text is literal. Invalid input never produces a partial tree. */
export function migrateHeaderMatrix(
  definitions: readonly ColumnDef[],
  bands: readonly (readonly MatrixHeader[])[],
): HeaderMigration {
  const issues: HeaderIssue[] = [];
  const seen = new Set<string>();
  const ids = definitions.map((def, column) => {
    const id = def.id ?? def.field;
    if (!id?.trim()) issues.push({ code: 'missing', row: -1, column });
    else if (seen.has(id)) issues.push({ code: 'duplicate', row: -1, column });
    else seen.add(id);
    return id;
  });
  const columns: ColumnNode[] = [];
  if (!bands.length || !ids.length) issues.push({ code: 'missing', row: 0, column: 0 });
  let parents: Segment[] = [{ start: 0, end: ids.length, children: columns }];
  bands.forEach((band, row) => {
    const last = row === bands.length - 1;
    const next: Segment[] = [];
    const leaves = new Set<string>();
    let cursor = 0;
    let column = 0;
    for (const cell of band) {
      const entry = typeof cell === 'string' ? { label: cell } : cell;
      if (typeof entry?.label !== 'string') {
        issues.push({ code: 'label', row, column });
        continue;
      }
      const span = entry.colspan ?? 1;
      if (!Number.isSafeInteger(span) || span < 1 || (last && span !== 1)) {
        issues.push({ code: 'span', row, column });
        continue;
      }
      const end = column + span;
      if (end > ids.length) {
        issues.push({ code: 'extra', row, column });
        break;
      }
      while (parents[cursor] && parents[cursor]!.end <= column) cursor++;
      const parent = parents[cursor];
      if (!parent || parent.start > column || end > parent.end) {
        issues.push({ code: 'crossing', row, column });
      } else if (last) {
        if (entry.id !== undefined) {
          if (leaves.has(entry.id)) issues.push({ code: 'duplicate', row, column });
          if (ids[column] !== entry.id) issues.push({ code: 'order', row, column });
          leaves.add(entry.id);
        }
        parent.children.push({ ...definitions[column]!, headerName: entry.label });
      } else {
        const children: ColumnNode[] = [];
        parent.children.push({ headerName: entry.label, children });
        next.push({ start: column, end, children });
      }
      column = end;
    }
    if (column < ids.length) issues.push({ code: 'missing', row, column });
    parents = next;
  });
  return issues.length ? { ok: false, issues } : { ok: true, columns };
}
