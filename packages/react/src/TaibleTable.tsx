import {
  forwardRef, useCallback, useEffect, useMemo, useReducer, useRef, useState,
  type CSSProperties, type MouseEvent,
} from 'react';
import { LatticaGrid, type LatticaGridHandle, type LatticaGridProps } from './LatticaGrid.js';
import { uiText } from './i18n.js';
import { listenGridInput } from './grid-input.js';
import {
  nextRowSelection, requestRowAction, rowActions, rowSelectionState, validateRowControls,
  type RowControls, type RowTarget,
} from './row-controls.js';
import type { ScrollOffset } from './scroll.js';
import { controlStrips, tableLayout } from './table-layout.js';
import { GlassLayer, surfaceMaterial, tint, unframed, usePane, useSurfaceTheme } from './surface.js';
import { resolveTheme } from './theme.js';

export interface TaibleTableProps extends LatticaGridProps {
  /** Row keys, controlled selection and application-owned action requests. */
  rowControls: RowControls;
}

const button: CSSProperties = {
  font: 'inherit', color: 'inherit', background: 'transparent', border: 0, padding: '0 4px',
  minWidth: 0, height: '100%', whiteSpace: 'nowrap', cursor: 'pointer',
};

function ignoreContextClick(event: MouseEvent) {
  if (event.button !== 0 || event.ctrlKey) {
    event.preventDefault();
    event.stopPropagation();
  }
}

/**
 * A grid with optional fixed controls. Width/height include both rails and the
 * selection count. All data coordinates, events and ref methods are those of
 * the central LatticaGrid. No action mutates or removes a record by itself.
 */
export const TaibleTable = forwardRef<LatticaGridHandle, TaibleTableProps>(function TaibleTable(
  { rowControls: controls, ...grid }, ref,
) {
  const { controller, onScrollChange, locale } = grid;
  const { keys, selection, actions, labels, onRequestAdd } = controls;
  const root = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const showStatus = !!selection;
  const [statusHeight, setStatusHeight] = useState(0);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [top, setTop] = useState(0);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useMemo(() => validateRowControls({ keys }), [keys]);
  useMemo(() => validateRowControls({ keys: [], actions }), [actions]);
  const theme = useSurfaceTheme(useMemo(() => resolveTheme(grid.theme), [grid.theme]));
  const material = surfaceMaterial(theme);
  const glass = material === 'glass';
  const summaryColor = theme.summaryRowBackground ?? theme.headerBackground;
  const inner = useMemo(() => unframed(theme), [theme]);
  const box = tableLayout(grid, controls, theme, size, statusHeight);
  const pane = usePane(theme, box.inset ? theme.headerBackground : theme.background);
  const geom = controller.geometry();
  const strips = controlStrips(controller, keys, top, box.gridHeight, theme.fontSize);
  // Data writes and mapping changes can affect eligibility. Wheel events, cell
  // focus and a new onChange callback must not rescan the full selection.
  const { selectedKeys, isSelectable } = selection ?? {};
  const dataRevision = controller.dataRevision;
  const counts = useMemo(
    () => selectedKeys && rowSelectionState(controller, keys, { selectedKeys, isSelectable }),
    [controller, keys, selectedKeys, isSelectable, dataRevision],
  );
  useEffect(() => {
    const release = controller.on('change', refresh);
    refresh(); // Child mount effects may already have applied columns and controlled data.
    return release;
  }, [controller]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || (!box.fill && !showStatus)) return;
    const observer = new ResizeObserver(entries => {
      for (const { target, contentRect } of entries) {
        if (target === status.current) {
          // Localized selection counts may wrap on narrow screens or after a font change.
          setStatusHeight(Math.ceil(contentRect.height));
        } else if (contentRect.width > 0) {
          setSize({ width: Math.floor(contentRect.width), height: Math.floor(contentRect.height) });
        }
      }
    });
    if (box.fill) observer.observe(root.current!);
    if (showStatus) observer.observe(status.current!);
    return () => observer.disconnect();
  }, [box.fill, showStatus]);

  const handleScroll = useCallback((scroll: ScrollOffset) => {
    setTop(scroll.top);
    onScrollChange?.(scroll);
  }, [onScrollChange]);
  const hasActions = box.right > 0;
  const leftRail = useRef<HTMLDivElement>(null);
  const rightRail = useRef<HTMLDivElement>(null);
  const inertia = !!grid.touchInertia && !grid.cellOverlay;
  useEffect(() => {
    // Forward to this table's own viewport without re-bubbling the event.
    // Its cancellation tells us whether the original wheel should scroll the page.
    const relay = (deltaX: number, deltaY: number, deltaMode: number) =>
      !root.current!.querySelector('[data-testid="lattica-grid"]')!.dispatchEvent(
        new WheelEvent('wheel', { cancelable: true, deltaX, deltaY, deltaMode }),
      );
    const releaseLeft = leftRail.current && listenGridInput(leftRail.current, relay, grid.touchScroll ?? true, undefined, inertia);
    const releaseRight = rightRail.current && listenGridInput(rightRail.current, relay, grid.touchScroll ?? true, undefined, inertia);
    return () => {
      releaseLeft?.();
      releaseRight?.();
    };
  }, [controller, showStatus, hasActions, grid.touchScroll, inertia, box.gridHeight, box.right, box.left]);
  const rail: CSSProperties = {
    position: 'relative', flex: 'none', height: box.gridHeight, overflow: 'hidden',
    boxSizing: 'border-box', background: glass ? tint(theme.background, '28') : theme.background,
  };
  const strip: CSSProperties = {
    display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'absolute',
    width: '100%', overflow: 'hidden', boxSizing: 'border-box', borderBottom: `1px solid ${theme.gridLineColor}`,
  };
  const header: CSSProperties = {
    ...strip, top: 0, height: geom.colHeaderHeight,
    background: glass ? tint(theme.headerBackground, '93') : theme.headerBackground,
    color: theme.headerTextColor, borderBottomColor: theme.headerGridLineColor,
  };
  const rowButton = (target: RowTarget) => {
    const items = rowActions(target, actions);
    if (items.length === 0) return null;
    const title = labels?.actions?.(target) ?? uiText(locale, 'row.actions', { row: target.row + 1 });
    const request = (id: string) => requestRowAction(controller, controls, target, id);
    if (box.compact) {
      return (
        <select
          aria-label={title} title={title} value="" style={{ ...button, background: glass ? 'transparent' : theme.background, width: '100%' }}
          onChange={e => request(e.currentTarget.value)}
        >
          <option value="" disabled>⋯</option>
          {items.map(item => (
            <option key={item.id} value={item.id} disabled={item.disabledReason !== null}>
              {item.disabledReason === null ? item.label : `${item.label} — ${item.disabledReason}`}
            </option>
          ))}
        </select>
      );
    }
    return (
      <div role="group" aria-label={title} style={{ display: 'flex', height: '100%' }}>
        {items.map(item => (
          <button
            key={item.id} type="button" disabled={item.disabledReason !== null}
            title={item.disabledReason ?? item.label} onClick={() => request(item.id)}
            style={item.disabledReason === null ? button : { ...button, opacity: 0.6, cursor: 'not-allowed' }}
          >
            {item.label}
          </button>
        ))}
      </div>
    );
  };

  function checkbox(target: RowTarget | 'visible', checked: boolean, disabled: boolean, label: string, mixed = false) {
    return (
      <input
        type="checkbox" checked={checked} disabled={disabled} aria-label={label} title={label}
        ref={el => { if (el) el.indeterminate = mixed; }}
        style={{ margin: 0, fontSize: 'inherit', accentColor: theme.activeBorder, width: '1.1em', height: '1.1em' }}
        onChange={e => {
          const next = nextRowSelection(controller, keys, selection!, target, e.currentTarget.checked);
          if (next) selection!.onChange(next);
        }}
      />
    );
  }

  const summary = counts && (labels?.summary?.(counts) ?? uiText(
    locale, counts.unavailableCount ? 'row.summaryLimited' : 'row.summary', {
      visible: counts.visibleCount, selected: counts.selectedCount, total: counts.selectableCount,
      unavailable: counts.unavailableCount, hidden: counts.hiddenCount,
      held: counts.unavailableSelectedCount
        ? uiText(locale, 'row.unavailableSelected', { count: counts.unavailableSelectedCount }) : '',
    },
  ));
  return (
    <div
      ref={root} data-material={material} lang={locale?.id} className={grid.className} data-testid="taible-table"
      style={{
        color: theme.textColor, ...pane,
        boxSizing: 'border-box', borderRadius: theme.borderRadius, padding: box.inset, fontFamily: theme.fontFamily,
        fontSize: theme.fontSize, minWidth: 0, ...grid.style,
        width: box.fill ? '100%' : box.width,
        height: box.fill && !grid.autoHeight && !grid.bodyScroll ? '100%' : box.height,
      }}
    >
      <div style={{ display: 'flex', height: box.gridHeight }}>
        {selection && counts && (
          <div
            data-testid="taible-row-selection" onClickCapture={ignoreContextClick} ref={leftRail}
            style={{ ...rail, width: box.left, borderRight: `1px solid ${theme.gridLineColor}` }}
          >
            <label style={header}>
              {checkbox('visible', counts.checked, counts.selectableCount === 0,
                labels?.selectAll ?? uiText(locale, 'row.selectAll'), counts.indeterminate)}
            </label>
            {strips.map(({ key, target, top, height }) => (
              <label key={key} style={{ ...strip, top, height }}>
                {checkbox(target, selection.selectedKeys.has(target.key), selection.isSelectable?.(target) === false,
                  labels?.selectRow?.(target) ?? uiText(locale, 'row.select', { row: target.row + 1 }))}
              </label>
            ))}
          </div>
        )}
        <GlassLayer.Provider value={glass}>
          <LatticaGrid
            {...grid} rowKeys={grid.rowKeys ?? keys} theme={inner} ref={ref} style={undefined} className={undefined} fill={false} width={box.gridWidth}
            height={box.gridHeight} maxWidth={box.gridWidth} maxHeight={box.gridHeight} onScrollChange={handleScroll}
          />
        </GlassLayer.Provider>
        {hasActions && (
          <div
            data-testid="taible-row-actions" onClickCapture={ignoreContextClick} ref={rightRail}
            style={{ ...rail, width: box.right, borderLeft: `1px solid ${theme.gridLineColor}` }}
          >
            <div style={header}>
              {onRequestAdd && (
                <button type="button" style={button} onClick={() => onRequestAdd()} aria-label={box.add} title={box.add}>
                  {box.compact ? '+' : box.add}
                </button>
              )}
            </div>
            {strips.map(({ key, target, top, height }) => (
              <div key={key} style={{ ...strip, top, height }}>{rowButton(target)}</div>
            ))}
          </div>
        )}
      </div>
      {counts && (
        <div
          role="status" ref={status} title={summary} data-testid="taible-selection-summary"
          style={{
            lineHeight: `${box.statusLineHeight}px`, paddingInline: theme.cellPaddingX,
            maxHeight: box.statusLineHeight * 2, overflowY: 'auto', overflowWrap: 'anywhere',
            background: glass ? tint(summaryColor, '99') : summaryColor,
            color: theme.summaryRowTextColor ?? theme.headerTextColor,
          }}
        >
          {summary}
        </div>
      )}
    </div>
  );
});
