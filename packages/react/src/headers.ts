/**
 * Pure positioning for the DOM header layers. Multi-level grouping headers are
 * rendered as DOM (not canvas) for accessibility and rich interaction; this
 * module turns a {@link HeaderLayout} (or the default single row of column
 * letters) plus the current scroll/geometry into absolutely-positioned header
 * boxes. Row-number gutter cells are positioned the same way.
 */

import { columnIndexToLabel, type HeaderCell, type HeaderLayout } from '@ai-path/tb-core';
import { columnX, rowY, type GridGeometry } from './geometry.js';

export interface PositionedHeader {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isGroup: boolean;
  collapsible: boolean;
  collapsed: boolean;
  /** Zero-based header level. The default letter row has no explicit depth. */
  depth?: number;
  /** Leaf column index for non-group headers (undefined for group headers). */
  col?: number;
  /** A group whose first visible leaf belongs to the frozen strip. */
  frozenGroup?: boolean;
}

export interface PositionedRowHeader {
  row: number;
  label: string;
  y: number;
  height: number;
}

export interface HeaderHeightOptions {
  /**
   * Base total header height (the controller's `colHeaderHeight` option).
   * Divided evenly across `layout.depth` bands, as before.
   */
  baseHeight: number;
  /** Pixel height per label line (`theme.headerLineHeight`). */
  lineHeight: number;
  /** Vertical padding above/below the label block (`theme.headerPaddingY`). */
  paddingY: number;
}

export interface HeaderRowHeights {
  /** Height of each header row, top to bottom. Single entry when no layout. */
  rows: readonly number[];
  /** Sum of `rows` — the effective `colHeaderHeight` for the geometry. */
  total: number;
}

/**
 * Compute per-row header heights from a layout's `rowLineCounts`.
 *
 * Single-line rows keep the legacy uniform band (`baseHeight / depth`) so
 * existing layouts are pixel-identical. A row containing a multi-line label
 * (`"\n"` in a `headerName`) expands to fit
 * `lines * lineHeight + 2 * paddingY`, never shrinking below its band.
 */
export function computeHeaderRowHeights(
  layout: HeaderLayout | null,
  opts: HeaderHeightOptions,
): HeaderRowHeights {
  if (layout === null || layout.depth === 0) {
    return { rows: [opts.baseHeight], total: opts.baseHeight };
  }
  const band = opts.baseHeight / layout.depth;
  const rows = layout.rowLineCounts.map((lines) =>
    lines <= 1 ? band : Math.max(band, lines * opts.lineHeight + 2 * opts.paddingY),
  );
  return { rows, total: rows.reduce((sum, h) => sum + h, 0) };
}

interface HeaderBand {
  cells: readonly HeaderCell[];
  /** For reordered bands, positions in the original definition order. */
  moved?: { singles: ReadonlyMap<number, number>; spans: readonly number[] };
}

/** @internal Project definitions into visual intervals when the column mapping changes. */
export function indexHeaderBands(
  layout: HeaderLayout | null,
  leafToVisual?: (leaf: number) => number,
): HeaderBand[] {
  if (!layout || layout.depth === 0) return [];
  return layout.rows.map(row => {
    // The original layout already has sorted, disjoint spans in each row.
    if (!leafToVisual) return { cells: row };
    const cells: HeaderCell[] = [];
    let ordered = true;
    let previousEnd = 0;
    for (const cell of row) {
      let startLeaf = Infinity;
      let endLeaf = 0;
      for (let leaf = cell.startLeaf; leaf < cell.endLeaf; leaf++) {
        const visual = leafToVisual(leaf);
        if (visual < 0) continue;
        startLeaf = Math.min(startLeaf, visual);
        endLeaf = Math.max(endLeaf, visual + 1);
      }
      if (endLeaf === 0) continue;
      if (startLeaf < previousEnd) ordered = false;
      previousEnd = endLeaf;
      cells.push(startLeaf === cell.startLeaf && endLeaf === cell.endLeaf
        ? cell : { ...cell, startLeaf, endLeaf });
    }
    if (ordered) return { cells };
    // A move can interleave entire groups. Index individual columns directly
    // and keep only the nontrivial spans for intersection testing.
    const singles = new Map<number, number>();
    const spans: number[] = [];
    cells.forEach(({ startLeaf, endLeaf }, i) => {
      if (endLeaf === startLeaf + 1 && !singles.has(startLeaf)) singles.set(startLeaf, i);
      else spans.push(i);
    });
    return { cells, moved: { singles, spans } };
  });
}

/** Search each disjoint window without filling the gap after the frozen strip. */
function* visibleHeaders(bands: readonly HeaderBand[], columns: readonly number[]): Generator<HeaderCell> {
  const sorted = [...new Set(columns)].sort((a, b) => a - b);
  for (const { cells, moved } of bands) {
    if (moved) {
      // A group can bridge the viewport even with both endpoints off screen.
      const matches = moved.spans.filter(i => {
        const cell = cells[i]!;
        return sorted.some(col => cell.startLeaf <= col && col < cell.endLeaf);
      });
      for (const col of sorted) {
        const index = moved.singles.get(col);
        if (index !== undefined) matches.push(index);
      }
      for (const i of matches.sort((a, b) => a - b)) yield cells[i]!;
      continue;
    }
    let next = 0;
    for (const col of sorted) {
      let hi = cells.length;
      while (next < hi) {
        const mid = Math.floor((next + hi) / 2);
        if (cells[mid]!.endLeaf <= col) next = mid + 1;
        else hi = mid;
      }
      const cell = cells[next];
      if (cell && cell.startLeaf <= col) {
        yield cell;
        next++; // A group may span several visible runs. Emit it only once.
      }
    }
  }
}

/**
 * Position column header cells. When `layout` is provided, multi-level group
 * cells are laid out across `layout.depth` bands; otherwise a single row of
 * column letters is produced for the visible columns.
 *
 * Layout leaf indices are *definition* (physical) indices; on-screen positions
 * are *visual* indices. `leafToVisual` translates between the two (returning a
 * negative value for hidden leaves) so hidden columns drop out of the header
 * band instead of desyncing it from the canvas. Omitting it assumes the
 * identity mapping (no hidden/moved columns).
 *
 * `rowHeights` (from {@link computeHeaderRowHeights}) supplies per-row header
 * heights so rows with multi-line labels can be taller than the rest. Omitted,
 * every row gets the uniform band `geom.colHeaderHeight / layout.depth`.
 */
export function columnHeaderCells(
  geom: GridGeometry,
  scrollLeft: number,
  visibleCols: readonly number[],
  layout: HeaderLayout | null,
  leafToVisual?: (leaf: number) => number,
  rowHeights?: readonly number[],
): PositionedHeader[] {
  if (visibleCols.length === 0) return [];
  return positionHeaderBands(geom, scrollLeft, visibleCols, indexHeaderBands(layout, leafToVisual), rowHeights);
}

/** @internal Apply current viewport and dimensions to a reusable header index. */
export function positionHeaderBands(
  geom: GridGeometry,
  scrollLeft: number,
  visibleCols: readonly number[],
  bands: readonly HeaderBand[],
  rowHeights?: readonly number[],
): PositionedHeader[] {
  const columns = visibleCols.filter(Number.isInteger);
  if (bands.length === 0) {
    return columns.map((col) => ({
      id: `c${col}`,
      label: columnIndexToLabel(col),
      x: columnX(geom, scrollLeft, col),
      y: 0,
      width: geom.colSizes.getSize(col),
      height: geom.colHeaderHeight,
      isGroup: false,
      collapsible: false,
      collapsed: false,
      col,
    }));
  }

  const bandHeight = geom.colHeaderHeight / bands.length;
  // Prefix offsets so a cell's y/height follow the (possibly uneven) rows.
  const offsets: number[] = [0];
  for (let r = 0; r < bands.length; r++) {
    offsets.push(offsets[r]! + (rowHeights?.[r] ?? bandHeight));
  }
  const result: PositionedHeader[] = [];
  for (const cell of visibleHeaders(bands, columns)) {
    const first = cell.startLeaf;
    const last = cell.endLeaf - 1;
    const left = columnX(geom, scrollLeft, first);
    let right = columnX(geom, scrollLeft, last) + geom.colSizes.getSize(last);
    const frozen = first < geom.frozenCols;
    if (frozen && last >= geom.frozenCols) {
      // The scrolling end of a straddling group cannot erase its pinned part.
      right = Math.max(right, geom.rowHeaderWidth + geom.colSizes.getOffset(geom.frozenCols));
    }
    result.push({
      id: cell.id,
      depth: cell.depth,
      label: cell.label,
      x: left,
      y: offsets[cell.depth]!,
      width: right - left,
      height: offsets[cell.depth + cell.rowSpan]! - offsets[cell.depth]!,
      isGroup: cell.isGroup,
      collapsible: cell.collapsible,
      collapsed: cell.collapsed,
      ...(cell.isGroup ? { frozenGroup: frozen } : { col: first }),
    });
  }
  return result;
}

/** Position the row-number gutter cells for the visible rows. */
export function rowHeaderCells(
  geom: GridGeometry,
  scrollTop: number,
  visibleRows: readonly number[],
): PositionedRowHeader[] {
  return visibleRows.map((row) => ({
    row,
    label: String(row + 1),
    y: rowY(geom, scrollTop, row),
    height: geom.rowSizes.getSize(row),
  }));
}
