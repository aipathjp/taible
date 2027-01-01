import { useEffect, useId, useMemo, useState, type KeyboardEvent, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { LatticaGrid, type LatticaGridHandle, type LatticaGridProps } from './LatticaGrid.js';
import { TaibleTable } from './TaibleTable.js';
import { useDesignTheme, type GridDesign } from './design.js';
import type { Locale } from './i18n.js';
import type { RowControls } from './row-controls.js';
import type { PrintReport } from './print-report.js';
import { renderStaticTable } from './static-table.js';
import {
  frameInset, GlassLayer, glassPane, surfaceCss, surfaceMaterial, surfaceTokens, tint, unframed, useSurfaceTheme,
} from './surface.js';
import { resolveTheme, type GridTheme } from './theme.js';

export type TaibleGroupLayout = 'wrap' | 'joined' | 'stack' | 'tabs';

export interface TaibleGroupItem extends LatticaGridProps {
  /** Unique within the group. Keep stable when moving tables. */
  id: string;
  title: string;
  /** Access this item's grid for scrolling, positioning and edit control. */
  gridRef?: Ref<LatticaGridHandle>;
  /** Include fixed row controls by rendering a TaibleTable. */
  rowControls?: RowControls;
  /** Apply the same authorized projection used for the print preview. */
  printReport?: PrintReport;
}

export interface TaibleGroupProps {
  title: string;
  /** Give each grid its own controller. All panels, including inactive tabs, are printed. */
  tables: readonly TaibleGroupItem[];
  /** Wrap at each table's preferred width, scroll horizontally, stack or show tabs. */
  layout?: TaibleGroupLayout;
  design?: GridDesign;
  /** Shared data viewport limit. Each table can override it or opt out with false. */
  bodyScroll?: LatticaGridProps['bodyScroll'];
  /** Shared UI language. Each table can override it independently. */
  locale?: Locale;
  /** Shared overrides, applied before each item's own theme. */
  theme?: Partial<GridTheme>;
  /** Maximum data rows to print per table. Defaults to 500 and reports omissions. */
  printMaxRows?: number;
  /** CSP nonce for the built-in layout rules. */
  nonce?: string;
}

const styles = surfaceCss + `
.tb-group { min-width:0; max-width:100%; overflow-wrap:anywhere }
.tb-group > h2, .tb-group-panel > h3 { margin:0; font:inherit; font-weight:600; white-space:pre-line }
.tb-group > h2 { font-size:1.3em; margin-bottom:.75em }
.tb-group-panel > h3 { padding:.65em .8em }
.tb-group[data-material=glass] > h2, .tb-group-panel[data-material=glass] > h3 {
  background:linear-gradient(105deg, #ffffff19, transparent 65%, #ffffff0c);
  border-radius:inherit; box-shadow:inset 0 1px #ffffff38
}
.tb-group[data-material=glass] > h2 { padding-inline:.75em }
.tb-group-panel[data-material=glass] > h3 { border-bottom-left-radius:0; border-bottom-right-radius:0 }
.tb-group-track { display:flex; flex-direction:column; gap:12px; min-width:0 }
.tb-group-track[data-layout=wrap] { flex-flow:row wrap; align-items:flex-start }
.tb-group-track[data-layout=joined] { flex-direction:row; overflow-x:auto; align-items:flex-start }
.tb-group-panel { min-width:0; box-sizing:border-box; border:1px solid }
.tb-group-viewport { min-width:0; overflow:auto }
.tb-group-tabs { display:flex; gap:4px; overflow-x:auto; padding:3px; margin-bottom:6px }
.tb-group-tabs button { flex:none; cursor:pointer; color:inherit; font:inherit; background:none;
  border:0; padding:.6em 1em; white-space:pre-line; text-align:start; max-width:100% }
.tb-group-tabs.tb-controls { padding: max(4px, calc(var(--tb-radius) * .32)); gap:6px }
.tb-group-tabs.tb-controls button { border-radius:calc(var(--tb-radius) * .7) }
.tb-group-tabs.tb-controls button[aria-selected=true] { background:var(--tb-paper) }
.tb-group-tabs button[aria-selected=true] { box-shadow:inset 0 -3px var(--tb-group-accent); font-weight:600 }
.tb-group-tabs button:focus-visible, .tb-group-panel:focus-visible { outline:2px solid var(--tb-group-accent); outline-offset:-2px }
@media print {
  .tb-group, .tb-group > h2, .tb-group-panel, .tb-group-panel > h3 {
    background:white !important; color:black !important; border:0; box-shadow:none !important;
    -webkit-backdrop-filter:none !important; backdrop-filter:none !important
  }
  .tb-group-tabs, .tb-group-viewport { display:none }
  .tb-group-track[data-layout] { display:block; overflow:visible }
  .tb-group-panel { margin-bottom:1em; padding:0 !important; border-radius:0 !important }
  .tb-group-panel + .tb-group-panel[data-print-report] { break-before:page }
  .tb-group-panel[data-print-report] > h3 { display:none }
  .tb-group-print caption { text-align:start; padding-block:.4em; font-weight:600 }
  .tb-group-panel > h3, .tb-group > h2 { break-after:avoid; padding:.5em 0 }
  .tb-group-print { width:100%; border-collapse:collapse; table-layout:fixed; font-size:10pt }
  .tb-group-print col { width:auto !important }
  .tb-group-print thead { display:table-header-group }
  .tb-group-print tr { break-inside:avoid }
  .tb-group-print :is(th,td) { border:1px solid #666; padding:.25em; white-space:pre-wrap; overflow-wrap:anywhere }
}
`;

function checkTables(title: string, tables: readonly TaibleGroupItem[], printMaxRows: number) {
  if (!title.trim()) throw new TypeError('A table group needs a title');
  if (!Number.isSafeInteger(printMaxRows) || printMaxRows < 0) throw new RangeError('Invalid print row limit');
  const ids = new Set<string>();
  const controllers = new Set<LatticaGridProps['controller']>();
  for (const table of tables) {
    if (!table.id.trim() || ids.has(table.id) || !table.title.trim()) {
      throw new TypeError('Each table needs a unique ID and a title');
    }
    if (controllers.has(table.controller)) throw new TypeError('Each table needs a separate controller');
    ids.add(table.id);
    controllers.add(table.controller);
  }
}

// Build static tables on demand so normal rendering stays virtualized. A print
// dialog can take a snapshot before a batched React update would be committed.
function usePrinting() {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.('print');
    const sync = () => setPrinting(!!media?.matches);
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    sync();
    media?.addEventListener('change', sync);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      media?.removeEventListener('change', sync);
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}

interface PanelProps {
  nonce?: string;
  bodyScroll?: LatticaGridProps['bodyScroll'];
  table: TaibleGroupItem;
  locale?: Locale;
  theme: GridTheme;
  layout: TaibleGroupLayout;
  panelId: string;
  inactive: boolean;
  printing: boolean;
  printMaxRows: number;
}

function Panel({ table, bodyScroll, nonce, theme, locale, layout, panelId, inactive, printing, printMaxRows }: PanelProps) {
  const { id, title, gridRef, rowControls, printReport, theme: overrides, ...grid } = table;
  const colors = useSurfaceTheme(useMemo(() => resolveTheme(overrides, theme), [theme, overrides]));
  const material = surfaceMaterial(colors);
  const glass = material === 'glass';
  const shared = surfaceMaterial(theme) === 'glass' && colors.background === theme.background;
  const inner = useMemo(() => unframed(colors), [colors]);
  const inset = frameInset(colors.borderRadius);
  const headingId = panelId + '-title';
  const tabbed = layout === 'tabs';
  const props: LatticaGridProps = {
    fill: true, columnSizing: {}, nonce, ...grid, bodyScroll: grid.bodyScroll ?? bodyScroll,
    theme: inner, locale: grid.locale ?? locale, ariaLabelledBy: grid.ariaLabelledBy ?? headingId,
  };
  const preferred = grid.width ?? 440;
  const height = props.fill && !props.bodyScroll && !grid.autoHeight && !grid.autoSize ? grid.height ?? 320 : undefined;
  return (
    <section
      className="tb-group-panel" data-print-report={printReport ? '' : undefined} data-material={material} lang={props.locale?.id} id={panelId} data-table-id={id}
      hidden={inactive && !printing} role={tabbed ? 'tabpanel' : undefined}
      aria-labelledby={tabbed ? panelId + '-tab' : headingId} tabIndex={tabbed ? 0 : undefined}
      style={{
        borderRadius: colors.borderRadius, paddingInline: inset, paddingBottom: inset,
        color: colors.textColor, borderColor: glass ? tint(colors.headerGridLineColor, 'b3') : colors.gridLineColor,
        ...(glass ? glassPane(colors, shared) : { background: colors.background }),
        flex: layout === 'wrap' ? `1 1 ${preferred}px` : layout === 'joined' ? `1 0 ${preferred}px` : undefined,
      }}
    >
      <h3 id={headingId}>{title}</h3>
      <div className="tb-group-viewport" style={{ height }}>
        <GlassLayer.Provider value={glass}>
          {rowControls
            ? <TaibleTable {...props} ref={gridRef} rowControls={rowControls} />
            : <LatticaGrid {...props} ref={gridRef} />}
        </GlassLayer.Provider>
      </div>
      {printing && renderStaticTable(grid.controller, grid.columns, {
        report: printReport, caption: printReport ? title : undefined, className: 'tb-group-print', theme: colors, maxRows: printMaxRows, includeRowNumbers: grid.showRowNumbers ?? true,
      })}
    </section>
  );
}

/**
 * Place independent grids under a common heading. Child grids stay mounted
 * across layout and tab changes. A table's width is its preferred panel
 * width, and height reserves a viewport unless autoHeight, autoSize or bodyScroll is set.
 */
export function TaibleGroup({
  title, tables, layout = 'wrap', bodyScroll, design, locale, theme: overrides, printMaxRows = 500, nonce,
}: TaibleGroupProps) {
  checkTables(title, tables, printMaxRows);
  const uid = useId();
  const [tab, setTab] = useState<string>();
  const base = useDesignTheme(design);
  const theme = useSurfaceTheme(useMemo(() => resolveTheme(overrides, base), [base, overrides]));
  const printing = usePrinting();
  const surface = surfaceMaterial(theme);
  const styledTabs = surface === 'glass' || theme.borderRadius !== undefined;
  const groupStyle: React.CSSProperties & { '--tb-group-accent': string } = {
    fontFamily: theme.fontFamily, fontSize: theme.fontSize, color: theme.textColor,
    ...(surface === 'glass' ? { ...glassPane(theme), borderRadius: theme.borderRadius } : { background: theme.background }),
    '--tb-group-accent': theme.activeBorder,
  };
  const active = tables.some(table => table.id === tab) ? tab : tables[0]?.id;
  const panelId = (index: number) => uid + '-panel-' + index;

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = tables.length;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = (index + count - 1) % count; break;
      case 'ArrowRight': next = (index + 1) % count; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    setTab(tables[next]!.id);
    (event.currentTarget.parentElement!.children[next] as HTMLButtonElement).focus();
  }

  return (
    <section
      className="tb-group" data-material={surface} lang={locale?.id} aria-labelledby={uid}
      style={groupStyle}
    >
      <style nonce={nonce}>{styles}</style>
      <h2 id={uid}>{title}</h2>
      {layout === 'tabs' && tables.length > 0 && (
        <div className={styledTabs ? 'tb-group-tabs tb-controls' : 'tb-group-tabs'}
          data-material={surface} style={surfaceTokens(theme)} role="tablist" aria-labelledby={uid}>
          {tables.map(({ id, title: label, locale: local }, i) => (
            <button
              key={id} lang={local?.id} id={panelId(i) + '-tab'} type="button" role="tab"
              aria-controls={panelId(i)} aria-selected={id === active} tabIndex={id === active ? 0 : -1}
              onClick={() => setTab(id)} onKeyDown={event => navigate(event, i)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="tb-group-track" data-layout={layout}>
        {tables.map((table, i) => (
          <Panel
            key={table.id} table={table} nonce={nonce} bodyScroll={bodyScroll} theme={theme} locale={locale} panelId={panelId(i)} layout={layout}
            inactive={layout === 'tabs' && table.id !== active} printing={printing} printMaxRows={printMaxRows}
          />
        ))}
      </div>
    </section>
  );
}
