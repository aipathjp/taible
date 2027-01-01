import type { ReactElement } from 'react';
import { computeHeaderLayout, isGroup, type ColumnDef, type ColumnNode, type HeaderCell } from '@ai-path/tb-core';
import { resolveTheme } from './theme.js';
import { headerIndices } from './column-sizing.js';
import type { GridController } from './controller.js';
import type { StaticTableOptions } from './static-table.js';

export interface PrintCell {
  readonly row: number;
  readonly col: number;
  readonly physicalRow: number;
  readonly physicalCol: number;
  readonly id: string;
  readonly display: string;
}

export interface PrintReport {
  /** Explicit allowlist of visible, unmasked leaf IDs or field names.
   * Application authorization must precede loading data into a browser. */
  readonly columns: readonly string[];
  readonly units?: Readonly<Record<string, string>>;
  readonly legend?: string;
  /** Additional body records per page. Pinned rows repeat with the headings. */
  readonly rowsPerPage?: number;
  /** Return a previously authorized display string for the same record. */
  before?(cell: PrintCell): string | undefined;
  omitted?(count: number): string;
}

interface Projection {
  id: string;
  physical: number;
  col: number;
  def: ColumnDef;
  path: HeaderCell[];
  unit?: string;
}

function printColumns(grid: GridController, nodes: readonly ColumnNode[], report: PrintReport) {
  const allowed = new Set(report.columns);
  const units = new Map(Object.entries(report.units ?? {}));
  const defs: ColumnDef[] = [];
  const names = new Set<string>();
  function visit(node: ColumnNode) {
    if (isGroup(node)) return node.children.forEach(visit);
    const name = node.id ?? node.field;
    if (name && names.has(name)) throw new TypeError('Ambiguous print column');
    if (name) names.add(name);
    defs.push(node);
  }
  nodes.forEach(visit);
  const layout = computeHeaderLayout(nodes);
  const columns: Projection[] = [];
  headerIndices(defs, layout).forEach((physical, index) => {
    const col = grid.view.cols.getVisualIndex(physical);
    const def = defs[physical]!;
    const id = def.id ?? def.field;
    if (col < 0 || !id || !allowed.has(id) || !grid.canPrintColumn(col, def)) return;
    const path = layout.rows.flatMap(row => row.filter(cell => cell.startLeaf <= index && index < cell.endLeaf));
    columns.push({ col, physical, id, def, path, unit: units.get(id) });
  });
  return columns.sort((a, b) => a.col - b.col);
}

function headings(columns: Projection[], numbered: boolean) {
  const levels = Math.max(...columns.map(c => c.path.length));
  return Array.from({ length: levels }, (_, level) => (
    <tr key={level}>
      {numbered && level === 0 && <th scope="col" rowSpan={levels}>#</th>}
      {columns.map(({ path, id, unit }, i) => {
        const cell = path[level];
        if (!cell || columns[i - 1]?.path[level] === cell) return null;
        // The same group may appear more than once after columns move.
        let span = 1;
        while (columns[i + span]?.path[level] === cell) span++;
        const leaf = level === path.length - 1;
        return <th key={id} scope={leaf ? 'col' : 'colgroup'}
          rowSpan={leaf ? levels - level : 1} colSpan={span}>
          {cell.label}{leaf && unit && <> ({unit})</>}
        </th>;
      })}
    </tr>
  ));
}

/** Paginate only after filtering and projecting. Hidden and blocked fields
 * are excluded before reading display values, historical values or totals. */
export function reportPages(
  grid: GridController, nodes: readonly ColumnNode[], report: PrintReport,
  options: StaticTableOptions, limit: number, className: string,
): ReactElement {
  const perPage = report.rowsPerPage ?? Math.max(1, limit);
  if (!Number.isSafeInteger(perPage) || perPage < 1) throw new RangeError('Invalid print page size');
  const theme = resolveTheme(options.theme);
  const columns = printColumns(grid, nodes, report);
  if (!columns.length) return <div data-taible-report="empty" />;
  const numbered = !!options.includeRowNumbers;
  const pinned = Math.min(grid.frozenRows, limit);
  const pages = Math.max(1, Math.ceil((limit - pinned) / perPage));
  const remaining = grid.getRowCount() - limit;
  const headers = options.includeHeaders === false ? null : headings(columns, numbered);
  const printed = new Set(columns.map(c => c.col));

  const rows = (start: number, end: number) => Array.from({ length: end - start }, (_, offset) => {
    const row = start + offset;
    return <tr key={row}>
      {numbered && <th scope="row">{row + 1}</th>}
      {columns.map(({ col, physical, id, def }) => {
        const merge = grid.getMerge(row, col);
        if (merge && !printed.has(merge.col)) return <td key={id} />;
        if (merge && (merge.col !== col || row !== Math.max(start, merge.row))) return null;
        const source = merge?.row ?? row;
        const display = grid.getDisplay(source, col);
        const before = report.before?.({
          row: source, col, id, display, physicalCol: physical, physicalRow: grid.getPhysicalRow(source),
        });
        const colspan = merge && columns.filter(c => c.col >= col && c.col < col + merge.colspan).length;
        const layout = grid.getCellTextLayout(source, col, theme);
        return <td key={id} rowSpan={merge ? Math.min(end, merge.row + merge.rowspan) - row : 1}
          colSpan={colspan ?? 1} style={{
            textAlign: grid.getColumnAlign(col) ?? def.align, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
            verticalAlign: layout?.verticalAlign, padding: layout
              ? [layout.top, layout.right, layout.bottom, layout.left].map(n => n + 'px').join(' ') : undefined,
          }}>
          {before !== undefined && before !== display ? <><del>{before}</del> → <ins>{display}</ins></> : display}
        </td>;
      })}
    </tr>;
  });
  return <div data-taible-report="">
    {Array.from({ length: pages }, (_, page) => {
      const start = pinned + page * perPage;
      return <table key={page} className={className} data-testid="lattica-static-table"
        style={{ breakBefore: page ? 'page' : 'auto' }}>
        <caption>{options.caption} {page + 1} / {pages}{report.legend && <> · {report.legend}</>}</caption>
        <thead>{headers}{rows(0, pinned)}</thead>
        <tbody>{rows(start, Math.min(start + perPage, limit))}</tbody>
        {page === pages - 1 && <tfoot>
          {remaining > 0 && <tr><td role="alert" colSpan={columns.length + Number(numbered)}>
            {report.omitted?.(remaining) ?? '+' + remaining + ' more rows'}
          </td></tr>}
          {grid.getSummaryRows().map((_, index) => <tr key={index}>
            {numbered && <th />}
            {columns.map(({ col, id }) => <td key={id}>{grid.getSummaryDisplay(index, col)}</td>)}
          </tr>)}
        </tfoot>}
      </table>;
    })}
  </div>;
}
