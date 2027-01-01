import {
  forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore,
  type ForwardedRef, type KeyboardEvent, type ReactElement, type RefAttributes,
} from 'react';
import {
  computeHeaderLayout, isGroup, toClipboardText, type ClipboardLimits, type ColumnDef, type ColumnNode,
} from '@ai-path/tb-core';
import type { AsyncRowModel } from '@ai-path/tb-data';
import { AsyncWindow, type TaibleAsyncGridHandle, type TaibleAsyncGridState } from './async-window.js';
import { resolveCellLayout } from './cell-layout.js';
import type { GridColumnSizing } from './column-sizing.js';
import { GridController } from './controller.js';
import { computeHeaderRowHeights } from './headers.js';
import type { Locale } from './i18n.js';
import { LatticaGrid, type LatticaGridHandle, type LatticaGridProps } from './LatticaGrid.js';
import { wrapLineHeight } from './measure.js';
import { frameInset, GlassLayer, surfaceMaterial, unframed, usePane, useSurfaceTheme } from './surface.js';
import { resolveTheme, type GridTheme } from './theme.js';

const labels = {
  region: 'Remote rows', loading: 'Loading rows…', empty: 'No matching rows', cancelled: 'Loading cancelled',
  error: 'Could not load rows', cancel: 'Cancel', retry: 'Retry',
};

const japanese: typeof labels = {
  region: '取得した行', loading: '読み込み中…', empty: '該当する行がありません', cancelled: '読み込みを中止しました',
  error: '行を取得できませんでした', cancel: '中止', retry: '再試行',
};

export interface TaibleAsyncGridProps<R extends object> {
  /** A dedicated model for this grid. It owns fetching, cache bounds and prefetching. */
  model: AsyncRowModel<R>;
  /** Change when server-side sorting, filtering or the data source changes. */
  queryKey?: string | number;
  /** Read-only leaf columns use own record fields. Grouping and widths are preserved. */
  columns: readonly ColumnNode[];
  /** Opt into the same responsive width rules as LatticaGrid. */
  columnSizing?: GridColumnSizing;
  /** Configure horizontal interaction. Vertical movement stays native to the remote window. */
  touchScroll?: boolean;
  scrollbars?: LatticaGridProps['scrollbars'];
  /** CSP nonce for the built-in scrollbar rules. */
  nonce?: string;
  /** Limits apply before building or serializing a visible window. */
  clipboardLimits?: ClipboardLimits;
  locale?: Locale;
  /** Optional projection. All strings, including those starting with "=", are literal. */
  getValue?: (record: R, column: ColumnDef, index: number) => string | number | boolean | null | undefined;
  /** Omit width to fill the container horizontally. Default height is 400px. */
  width?: number;
  height?: number;
  /** Also follow a sized parent's height via ResizeObserver. */
  fill?: boolean;
  theme?: Partial<GridTheme>;
  className?: string;
  labels?: Partial<typeof labels>;
  onStateChange?: (state: TaibleAsyncGridState) => void;
  /** The absolute row index and zero-based leaf column index in the current server result. */
  onCellClick?: (record: R, index: number, column: number) => void;
}

/** Resolve the initial group layout once. A remote query owns which fields are present. */
function fixedColumns(columns: readonly ColumnNode[]): ColumnNode[] {
  return columns.map(node => {
    if (!isGroup(node)) return { ...node, editable: false };
    const hidden = node.collapsible && node.collapsedByDefault ? 'open' : 'closed';
    return {
      ...node, collapsible: false, collapsedByDefault: false,
      children: fixedColumns(node.children.filter(child => child.showWhen !== hidden))
        .map(child => ({ ...child, showWhen: 'always' })),
    };
  });
}

function fieldValue(record: object, column: ColumnDef): unknown {
  return column.field !== undefined && Object.hasOwn(record, column.field) ? Reflect.get(record, column.field) : null;
}

/** Use the same per-column padding resolution as the mounted grid. */
function windowRowHeight(theme: GridTheme, columns: readonly ColumnDef[]): number {
  const line = wrapLineHeight(theme.fontSize);
  let height = Math.max(theme.defaultRowHeight, line + (theme.useThemeSizing ? 4 : 2));
  for (const column of columns) {
    const inset = resolveCellLayout(theme, column);
    if (inset) height = Math.max(height, Math.ceil(line + inset.top + inset.bottom));
  }
  return height;
}

/** The private read-only sheet has no user selection. Limit its copy range to the painted columns. */
function visibleText(grid: GridController, surface: LatticaGridHandle): string {
  const count = grid.getColCount();
  let first = 0;
  while (first < count && surface.getCellClientRect(0, first) === null) first++;
  if (first === count) return '';
  let last = first;
  while (last + 1 < count && surface.getCellClientRect(0, last + 1) !== null) last++;
  grid.selection.setActive({ row: 0, col: first });
  grid.selection.extendTo({ row: grid.getRowCount() - 1, col: last });
  return toClipboardText(grid.copySelection('display'), { limits: grid.clipboardLimits });
}

/** Keep sticky hit testing below the browser's physical-pixel limit,
 * including at 200% CSS zoom. Result indices stay independent of pixels. */
const MAX_TRAVEL = 3_000_000;

// A long result may put hundreds of logical rows in one native pixel. Reserve
// the two ends for Home and End even at fractional zoom, and never turn an
// echo of our own rounded write back into a different logical position.
function nativeRow(top: number, travel: number, last: number) {
  if (top <= 0) return 0;
  if (top >= travel - 2) return last;
  return Math.round(top * last / travel);
}
function nativeTop(first: number, travel: number, last: number) {
  if (!first) return 0;
  if (first >= last) return travel;
  return Math.max(4, Math.min(travel - 4, Math.round(first * travel / last)));
}

function AsyncGrid<R extends object>(
  props: TaibleAsyncGridProps<R>,
  ref: ForwardedRef<TaibleAsyncGridHandle<R>>,
): ReactElement {
  const { model, queryKey, fill, getValue } = props;
  const region = useRef<HTMLDivElement>(null);
  const projected = useRef<number | null>(null);
  const surface = useRef<LatticaGridHandle>(null);
  const [measured, setMeasured] = useState<number>();
  const theme = useSurfaceTheme(resolveTheme(props.theme));
  const material = surfaceMaterial(theme);
  const glass = material === 'glass';
  const inset = frameInset(theme.borderRadius);
  const framed = theme.borderRadius !== undefined;
  const pane = usePane(theme, framed ? theme.headerBackground : theme.background);
  const width = props.width === undefined ? undefined : Math.max(0, props.width - 2 * inset);
  const lineHeight = Math.max(theme.headerLineHeight ?? 16, wrapLineHeight(theme.fontSize));
  const paddingY = theme.headerPaddingY ?? 3;
  const columns = useMemo(() => fixedColumns(props.columns), [props.columns]);
  const layout = useMemo(() => computeHeaderLayout(columns), [columns]);
  if (layout.leaves.length === 0) throw new RangeError('At least one visible column is required');
  const rowHeight = windowRowHeight(theme, layout.leaves.map(leaf => leaf.def));
  const baseHeight = layout.depth * Math.max(theme.colHeaderHeight, lineHeight + 2 * paddingY);
  const header = computeHeaderRowHeights(layout, { baseHeight, lineHeight, paddingY }).total;
  const minHeight = header + rowHeight;
  const height = Math.max(minHeight, (fill && measured) || (props.height ?? 400) - 2 * inset);
  const capacity = Math.max(1, Math.min(4096, Math.floor((height - header) / rowHeight)));
  const view = useMemo(() => new AsyncWindow(model), [model, queryKey]);
  const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
  const { status, total, start } = state;
  const maxStart = Math.max(0, (total ?? 0) - capacity);
  const travel = Math.min(MAX_TRAVEL, maxStart * rowHeight);
  const copy = { ...(props.locale?.id.startsWith('ja') ? japanese : labels), ...props.labels };

  useImperativeHandle(ref, () => view, [view]);
  const previous = useRef(view);
  useEffect(() => {
    // Clearing the last query key also establishes a new data scope.
    const reset = queryKey !== undefined || previous.current !== view;
    previous.current = view;
    return view.connect(reset);
  }, [view, queryKey]);
  useEffect(() => view.resize(capacity), [view, capacity]);
  const callback = useRef(props.onStateChange);
  useEffect(() => { callback.current = props.onStateChange; }, [props.onStateChange]);

  useEffect(() => {
    if (!fill || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) setMeasured(Math.floor(entry.contentRect.height));
      }
    });
    observer.observe(region.current!);
    return () => observer.disconnect();
  }, [fill, framed]);

  useEffect(() => {
    if (!maxStart) return;
    const el = region.current!;
    // Leave fractional native scroll deltas intact when the correct row is already visible.
    if (nativeRow(el.scrollTop, travel, maxStart) !== start) {
      el.scrollTop = nativeTop(start, travel, maxStart);
    }
    projected.current = el.scrollTop;
  }, [maxStart, travel, start, framed]);

  const controller = useMemo(() => {
    // No record outside this complete viewport is ever materialized in the local sheet.
    const grid = new GridController({
      formulaPolicy: 'literal',
      rowCount: state.loadedRows, colCount: layout.leaves.length,
      defaultRowHeight: rowHeight, defaultColWidth: theme.defaultColWidth, colHeaderHeight: baseHeight,
      rowHeaderWidth: 0, selectionDisabled: true, clipboardLimits: props.clipboardLimits,
    });
    grid.undo.setEnabled(false);
    for (let row = 0; row < state.loadedRows; row++) {
      const index = state.start + row;
      const record = view.getRow(index)!;
      for (const { def, leafIndex: col } of layout.leaves) {
        const value = getValue ? getValue(record, def, index) : fieldValue(record, def);
        if (value === undefined || value === null) continue;
        const cell = typeof value === 'number' || typeof value === 'boolean' ? value : String(value);
        // Preserve typed numbers, booleans and text identifiers without input coercion.
        grid.engine.setContent({ row, col }, cell);
      }
    }
    return grid;
  }, [state, view, layout, getValue, rowHeight, theme.defaultColWidth, baseHeight, props.clipboardLimits]);

  useEffect(() => view.bindClipboard(state, () => visibleText(controller, surface.current!)), [view, state, controller]);

  useEffect(() => { callback.current?.(state); }, [state]);

  const navigate = (event: KeyboardEvent) => {
    if ((event.target as Element).getAttribute('role') === 'scrollbar') return;
    const targets: Record<string, number> = {
      ArrowDown: start + 1, ArrowUp: start - 1, PageDown: start + capacity,
      PageUp: start - capacity, Home: 0, End: maxStart,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    view.scrollToRow(Math.max(0, Math.min(maxStart, targets[event.key]!)));
  };

  const viewport = (
    <div
      ref={region} data-material={material} lang={props.locale?.id} role="region" aria-label={copy.region} aria-busy={status === 'loading'}
      data-testid="taible-async-grid" data-status={status} data-start={start} data-end={state.end}
      data-total={total} data-loaded-rows={state.loadedRows} className={props.className}
      onKeyDownCapture={navigate}
      onScroll={event => {
        const top = event.currentTarget.scrollTop;
        if (travel && top !== projected.current) view.scrollToRow(nativeRow(top, travel, maxStart));
      }}
      style={{
        overflowY: 'auto', overflowX: 'hidden', width: fill ? '100%' : width ?? '100%',
        maxWidth: '100%', height: fill ? '100%' : height, minHeight, minWidth: 0,
        ...(framed ? { background: glass ? 'transparent' : theme.background } : pane),
        color: theme.textColor, fontFamily: theme.fontFamily, fontSize: theme.fontSize,
      }}
    >
      <div style={{ height: height + travel }}>
        <div style={{ position: 'sticky', top: 0, height, overflow: 'hidden' }}>
          <GlassLayer.Provider value={glass}>
            <LatticaGrid
              ref={surface} controller={controller} columns={columns} theme={{ ...unframed(theme), headerLineHeight: lineHeight }}
              columnSizing={props.columnSizing} locale={props.locale}
              width={width} autoHeight fill showRowNumbers={false}
              touchScroll={props.touchScroll} scrollbars={props.scrollbars} nonce={props.nonce}
              selectionDisabled contextMenu="none" filterable={false} sortable={false} overflowTooltip
              onCellClick={({ row, col }) => props.onCellClick?.(view.getRow(start + row)!, start + row, col)}
            />
          </GlassLayer.Provider>
          {status !== 'ready' && (
            <div
              role="status"
              style={{
                position: 'absolute', inset: Math.min(header, height / 2) + 'px 0 0', display: 'flex',
                justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 8, background: theme.background,
              }}
            >
              <span>{copy[status]}</span>
              {status !== 'empty' && (
                <button
                  type="button" style={{ font: 'inherit', color: 'inherit', background: 'transparent',
                    border: '1px solid currentColor', padding: '3px 8px', borderRadius: 4, cursor: 'pointer' }}
                  onClick={() => status === 'loading' ? view.cancel() : view.retry()}
                >{status === 'loading' ? copy.cancel : copy.retry}</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
  if (!framed) return viewport;
  // Keep the sticky, scrollable content rectangular. The frame owns the
  // inset exactly once, including when the table fills a measured parent.
  return (
    <div data-taible-frame="" data-material={material} style={{
      boxSizing: 'border-box', padding: inset, borderRadius: theme.borderRadius, ...pane,
      minWidth: 0, maxWidth: '100%', width: fill ? '100%' : props.width ?? '100%',
      height: fill ? '100%' : height + 2 * inset, minHeight: minHeight + 2 * inset,
    }}>
      {viewport}
    </div>
  );
}

/**
 * A read-only, viewport-sized LatticaGrid for server-side rows. Use a separate
 * model for each mounted grid. Server sort/filter changes belong in queryKey.
 * React 18's forwardRef needs the generic call signature restored explicitly.
 */
export const TaibleAsyncGrid = forwardRef(AsyncGrid) as <R extends object>(
  props: TaibleAsyncGridProps<R> & RefAttributes<TaibleAsyncGridHandle<R>>,
) => ReactElement;
