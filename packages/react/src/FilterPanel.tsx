import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { columnIndexToLabel, type HeaderLayout } from '@ai-path/tb-core';
import { filterDateKey, validateAutoFilter, validateSortConfigs, type AutoFilter, type SortConfig } from '@ai-path/tb-data';
import { uiText, type Locale } from './i18n.js';
import type { GridController } from './controller.js';
import type { GridTheme } from './theme.js';
import { FilterConditions } from './FilterConditions.js';
import { FilterValues } from './FilterValues.js';
import { SortLevels } from './SortLevels.js';

interface FilterPanelProps {
  controller: GridController;
  col: number;
  x: number;
  y: number;
  theme: GridTheme;
  locale?: Locale;
  layout: HeaderLayout | null;
  nonce?: string;
  sortable: boolean;
  filterable: boolean;
  allowRawTextFilter: boolean;
  filterColumns: readonly number[];
  sortColumns: readonly number[];
  close: () => void;
}

// A transparent canvas theme cannot serve as the sole backdrop of a portal.
const translucent = /^(?:transparent|rgba\(|hsla\(|#(?:[a-f0-9]{4}|[a-f0-9]{8})$)|\//i;
const stop = (event: SyntheticEvent) => event.stopPropagation();
const focusable = 'input:not([disabled]),button:not([disabled]),select:not([disabled]),textarea:not([disabled])';
type Section = 'filter.values' | 'filter.conditions' | 'sort.title';

function columnNames(controller: GridController, layout: HeaderLayout | null): string[] {
  const names: string[] = [];
  for (const band of layout?.rows ?? []) {
    for (const cell of band) {
      for (let i = cell.startLeaf; i < cell.endLeaf; i++) {
        const title = cell.label.trim();
        if (title) names[i] = names[i] ? names[i] + ' / ' + title : title;
      }
    }
  }
  return Array.from({ length: controller.getColCount() }, (_, i) =>
    names[controller.getPhysicalCol(i)] ?? columnIndexToLabel(i));
}

/** Opened by a browser event only. A portal avoids clipping inside small or scrolling grids. */
export function FilterPanel({
  controller, col, x, y, theme, locale, close, layout, sortable, filterable, nonce,
  filterColumns, sortColumns, allowRawTextFilter,
}: FilterPanelProps) {
  const transparent = translucent.test(theme.background);
  const paper = transparent ? 'Canvas' : theme.background;
  const ink = transparent ? 'CanvasText' : theme.textColor;
  const clearHeader = translucent.test(theme.headerBackground);
  const panel = useRef<HTMLDivElement>(null);
  // Changing sections or removing a control can detach the focused element.
  useLayoutEffect(() => {
    const root = panel.current!;
    if (!root.contains(document.activeElement)) root.querySelector<HTMLElement>(focusable)!.focus({ preventScroll: true });
  });
  const columns = useMemo(() => columnNames(controller, layout), [controller, layout]);
  const [facets] = useState(() => filterable ? controller.columnFacets(col) : []);
  const [initial] = useState(() => new Set(facets.filter(f => f.selected).map(f => f.value)));
  const [selected, setSelected] = useState(initial);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<Section>(filterable ? 'filter.values' : 'sort.title');
  const [baseFilter] = useState<AutoFilter>(() => filterable ? controller.getColumnAutoFilter(col) ?? {} : {});
  const [filter, setFilter] = useState(baseFilter);
  const [baseSort] = useState(() => controller.getSortConfigs().filter(key => sortColumns.includes(key.col)));
  const maxLevels = 64 - controller.sortLevelCount + baseSort.length;
  const [levels, setLevels] = useState(baseSort);
  const [error, setError] = useState<'filter.invalid' | 'sort.invalid'>();
  const defaultKind = useMemo(() => {
    const type = controller.getColumnType(col);
    if (type === 'date' || type === 'number') return type;
    const sample = facets.find(f => f.label !== '');
    if (typeof sample?.value === 'number') return 'number';
    return filterDateKey(sample?.label) ? 'date' : 'text';
  }, [col, controller, facets]);

  // A data, filter or column-order change invalidates both drafts.
  useEffect(() => controller.on('change', close), [controller, close]);

  function apply() {
    let nextFilter: AutoFilter | undefined;
    let nextSort: SortConfig[] | undefined;
    if (filterable && (selected !== initial || filter !== baseFilter)) {
      const values = selected === initial ? filter.values : selected.size === facets.length ? undefined : [...selected];
      try {
        nextFilter = validateAutoFilter({ ...filter, values });
      } catch {
        setSection('filter.conditions');
        setError('filter.invalid');
        return;
      }
    }
    if (sortable && levels !== baseSort) {
      try {
        nextSort = validateSortConfigs(levels.map(level => ({
          ...level, customOrder: level.format ? undefined : level.customOrder?.filter(line => line.length > 0),
        })), controller.getColCount());
      } catch {
        setSection('sort.title');
        setError('sort.invalid');
        return;
      }
    }
    // One refresh keeps selection, listeners and dependent totals in sync.
    if (nextFilter || nextSort) controller.applyViewQuery({
      filters: nextFilter ? [{ col, filter: nextFilter }] : undefined,
      sort: nextSort,
    }, { sortColumns });
    close();
  }

  const sectionButton = (key: Section, count?: number) => (
    <button type="button" aria-pressed={section === key} aria-label={uiText(locale, key)}
      onClick={() => setSection(key)}>
      {uiText(locale, key)}{!!count && <small> {count}</small>}
    </button>
  );
  const sorting = section === 'sort.title';
  return createPortal(
    <div
      data-testid="lattica-filter-backdrop"
      style={{ position: 'fixed', inset: 0, zIndex: 1000 }}
      onMouseDown={(event) => { stop(event); close(); }}
      onWheel={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onMouseMove={stop}
    >
      <div
        data-testid="lattica-filter-panel"
        ref={panel}
        tabIndex={-1}
        className="tb-filter"
        role="dialog"
        lang={locale?.id}
        aria-modal="true"
        aria-label={filterable ? uiText(locale, 'filter.title', { column: col + 1 }) : uiText(locale, 'sort.title')}
        onMouseDown={stop}
        onClickCapture={event => {
          // WebKit does not focus a clicked button by default. Keep Escape
          // and Tab inside the portal even after clicking a non-input.
          if (!event.currentTarget.contains(document.activeElement)) {
            const control = (event.target as Element).closest<HTMLElement>(focusable);
            (control ?? event.currentTarget).focus({ preventScroll: true });
          }
        }}
        onKeyDown={event => {
          stop(event);
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            apply();
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
          }
          if (event.key === 'Tab') {
            const controls = event.currentTarget.querySelectorAll<HTMLElement>(focusable);
            const first = controls[0]!;
            const last = controls[controls.length - 1]!;
            if (event.target === event.currentTarget || event.target === (event.shiftKey ? first : last)) {
              event.preventDefault();
              (event.shiftKey ? last : first).focus();
            }
          }
        }}
        style={{
          '--tb-f-border': theme.headerGridLineColor,
          '--tb-f-active': translucent.test(theme.activeBorder) ? ink : theme.activeBorder,
          '--tb-f-header': clearHeader ? paper : theme.headerBackground, '--tb-f-label': clearHeader ? ink : theme.headerTextColor,
          '--tb-f-field': paper, '--tb-f-ink': ink, '--tb-f-selection': theme.selectionFill,
          left: 'clamp(8px, ' + x + 'px, 100vw - 392px)',
          top: 'clamp(8px, ' + y + 'px, 100dvh - 568px)',
          background: paper, color: ink, borderRadius: theme.borderRadius ?? 8,
          fontFamily: theme.fontFamily, fontSize: Math.max(13, theme.fontSize),
        } as CSSProperties}
      >
        <style nonce={nonce}>{panelCss}</style>
        <strong title={columns[col]}>{columns[col]}</strong>
        {section === 'filter.values' && (
          <input autoFocus type="search" aria-label={uiText(locale, 'filter.search')}
            data-testid="lattica-filter-search" placeholder={uiText(locale, 'filter.search')}
            value={query} onChange={event => setQuery(event.target.value)} />
        )}
        <div className="tb-f-row tb-f-tabs">
          {filterable && sectionButton('filter.values')}
          {filterable && sectionButton('filter.conditions', (filter.conditions?.length ?? 0) + Number(!!filter.format))}
          {sortable && filterable && sectionButton('sort.title', levels.length)}
        </div>
        <div className="tb-f-stack tb-f-body">
          {section === 'filter.values' && <FilterValues facets={facets} locale={locale} selected={selected}
            onChange={setSelected} dateColumn={controller.getColumnType(col) === 'date'} query={query} />}
          {section === 'filter.conditions' && <FilterConditions controller={controller} col={col} locale={locale}
            defaultKind={defaultKind} filter={filter} allowRawTextFilter={allowRawTextFilter} onChange={next => { setError(undefined); setFilter(next); }} />}
          {sorting && <SortLevels controller={controller} col={col} locale={locale} columns={columns}
            levels={levels} sortColumns={sortColumns} maxLevels={maxLevels} onChange={next => { setError(undefined); setLevels(next); }} />}
          {section === 'filter.conditions' && (
            <button type="button" onClick={() => {
              controller.applyViewQuery({ filters: filterColumns.map(index => ({ col: index, filter: null })) });
              close();
            }}>
              {uiText(locale, 'filter.clearAll')}
            </button>
          )}
        </div>
        {error && <div role="alert">{uiText(locale, error)}</div>}
        <div className="tb-f-row tb-f-footer">
          {sorting
            ? <button type="button" onClick={() => {
                controller.applyViewQuery({ sort: [] }, { sortColumns });
                close();
              }}>{uiText(locale, 'sort.clear')}</button>
            : <button type="button" data-testid="lattica-filter-clear"
                onClick={() => { controller.setColumnAutoFilter(col, null); close(); }}>{uiText(locale, 'filter.clear')}</button>}
          <button type="button" onClick={() => { controller.reapplyView(); close(); }}>{uiText(locale, 'filter.reapply')}</button>
          <button type="button" onClick={close}>{uiText(locale, 'filter.cancel')}</button>
          <button type="button" data-testid="lattica-filter-apply" onClick={apply}>{uiText(locale, 'filter.apply')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const panelCss = `
.tb-filter, .tb-filter * { box-sizing: border-box; }
.tb-filter {
  position: absolute; display: flex; flex-direction: column; gap: 10px; padding: 12px; container-type: inline-size;
  width: min(384px, 100vw - 16px); max-height: min(560px, 100dvh - 16px);
  line-height: 1.4; border: 1px solid var(--tb-f-border); box-shadow: 0 8px 28px #0003;
  overflow: auto; overflow-wrap: anywhere; overscroll-behavior: contain;
}
.tb-filter > strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tb-filter > :not(.tb-f-body) { flex-shrink: 0; }
.tb-filter :is(button,input:not([type=checkbox]),select,textarea) {
  font: inherit; background: var(--tb-f-field); color: inherit; min-height: 34px;
  padding: 5px 8px; border: 1px solid var(--tb-f-border); border-radius: 5px;
  min-width: 0; max-width: 100%;
}
.tb-filter :is(button,select,input[type=checkbox],label) { cursor: pointer; }
.tb-filter input[type=checkbox] { accent-color: var(--tb-f-active); width: 16px; height: 16px; margin: 0; vertical-align: middle; }
.tb-filter button { background: var(--tb-f-header); color: var(--tb-f-label); }
.tb-filter button[aria-pressed=true] {
  background: var(--tb-f-selection); border-color: var(--tb-f-active); color: inherit; font-weight: 650;
}
.tb-filter button:disabled { opacity: .5; cursor: default; }
.tb-filter button:enabled:hover { border-color: var(--tb-f-active); }
.tb-filter :focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
.tb-filter .tb-f-row { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.tb-filter .tb-f-row > :is(select,input) { flex: 1 1 6em; }
.tb-filter .tb-f-tabs > button { flex-grow: 1; }
.tb-filter .tb-f-tabs:empty { display: none; }
.tb-filter .tb-f-stack { display: flex; flex-direction: column; gap: 8px; }
.tb-filter .tb-f-body, .tb-filter .tb-f-choices, .tb-filter .tb-f-levels {
  --tb-f-edge: color-mix(in srgb, var(--tb-f-ink) 23%, transparent);
  background:
    linear-gradient(var(--tb-f-field) 30%, transparent) center top / 100% 32px local,
    linear-gradient(transparent, var(--tb-f-field) 70%) center bottom / 100% 32px local,
    radial-gradient(farthest-side at top, var(--tb-f-edge), transparent) center top / 100% 12px scroll,
    radial-gradient(farthest-side at bottom, var(--tb-f-edge), transparent) center bottom / 100% 12px scroll;
  background-repeat: no-repeat; scrollbar-color: var(--tb-f-active) var(--tb-f-header); scrollbar-width: thin;
}
.tb-filter .tb-f-body { overflow: auto; min-height: 84px; overscroll-behavior: contain; padding-block: 2px; }
.tb-filter .tb-f-row > select:nth-child(2) { flex-basis: 10em; }
.tb-filter .tb-f-row > input[type=date] { flex-basis: 9em; }
.tb-filter .tb-f-body > :not(.tb-f-choices) { flex-shrink: 0; }
.tb-filter .tb-f-choices { overflow-y: auto; min-height: 70px; font-variant-numeric: tabular-nums; }
.tb-filter .tb-f-choices label { display: flex; flex: 1; gap: 8px; align-items: center; min-height: 32px; padding: 2px 4px; }
.tb-filter .tb-f-choices label:hover { background: var(--tb-f-selection); }
.tb-filter label > span:first-of-type { flex: 1; }
.tb-filter .tb-f-footer {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch; gap: 7px;
  border-top: 1px solid var(--tb-f-border); padding-block: 10px 2px;
}
.tb-filter .tb-f-footer > button { padding: 7px 3px; text-wrap: balance; }
.tb-filter .tb-f-footer > button:last-child {
  background: var(--tb-f-ink); color: var(--tb-f-field); border-color: var(--tb-f-ink); font-weight: 700;
}
@container (min-width: 24em) {
  .tb-filter .tb-f-footer { grid-template-columns: auto auto auto minmax(4em, 1fr); }
  .tb-filter .tb-f-footer > button { padding-inline: 7px; }
}
.tb-filter fieldset { min-width: 0; margin: 0; padding: 8px; border: 1px solid var(--tb-f-border); border-radius: 5px; }
.tb-filter legend { font-weight: 600; }
.tb-filter legend button { margin-left: 6px; }
.tb-filter .tb-f-levels { display: flex; flex-direction: column; gap: 3px; max-height: 9em; overflow: auto; }
.tb-filter .tb-f-levels button { display: flex; gap: 10px; text-align: left; }
.tb-filter .tb-f-levels span:nth-child(2) { flex: 1; }
.tb-filter .tb-f-swatch { display: inline-block; width: 1em; height: 1em; border: 1px solid currentColor; border-radius: 3px; }
.tb-filter .tb-f-format { display: inline-flex; gap: 6px; align-items: center; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.tb-filter .tb-f-icon { display: inline-block; font-size: 1.12em; line-height: 1; }
.tb-filter [role=alert] { font-weight: 600; }
`;
