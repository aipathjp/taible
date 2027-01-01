import type { CSSProperties } from 'react';
import type { ColumnDef } from '@ai-path/tb-core';
import type { GridController } from './controller.js';
import { outputMask } from './output-policy.js';
import { summaryBandHeight } from './geometry.js';
import type { RowKey } from './row-controls.js';
import { sceneCellRect, type Scene, type SceneViewport } from './scene.js';
import type { GridTheme } from './theme.js';

export interface ComponentCell {
  readonly row: number;
  readonly col: number;
  readonly physicalRow: number;
  readonly physicalCol: number;
  readonly rowKey?: RowKey;
  readonly display: string;
}

interface Registration {
  readonly name: string;
  hint(cell: ComponentCell): string;
}

export type CellComponent = Registration & (
  | { readonly kind: 'badge'; onRequest(cell: ComponentCell): void }
  | {
      readonly kind: 'link';
      /** Exact HTTPS URLs or local fragment IDs. No prefix matching. */
      readonly destinations: readonly string[];
      href(cell: ComponentCell): string;
      /** The host owns navigation and rechecks authorization at the destination. */
      onNavigate(href: string, cell: ComponentCell): void;
    }
);

export interface CellComponents {
  /** Application-owned handlers. Never load these from data. */
  readonly registry: readonly CellComponent[];
  /** Stable leaf ID or field → registered name. */
  readonly columns: Readonly<Record<string, string>>;
}

export function bindComponents(config: CellComponents, defs: ReadonlyMap<number, ColumnDef>) {
  const registry = new Map<string, CellComponent>();
  for (const entry of config.registry) {
    if (!entry.name.trim() || registry.has(entry.name) || !['badge', 'link'].includes(entry.kind)) {
      throw new TypeError('Invalid or duplicate cell component');
    }
    registry.set(entry.name, entry);
  }
  const selected = new Map(Object.entries(config.columns));
  for (const name of selected.values()) {
    if (!registry.has(name)) throw new TypeError('Unregistered cell component');
  }
  const columns = new Map<number, CellComponent>();
  for (const [physical, def] of defs) {
    const name = selected.get(def.id ?? def.field!);
    if (!name || outputMask(def.copyPolicy) !== undefined) continue;
    if (def.editable !== false || !['text', 'number'].includes(def.type ?? 'text')) {
      throw new TypeError('Cell components require a read-only text or number column');
    }
    columns.set(physical, registry.get(name)!);
  }
  return columns;
}

function destination(entry: Extract<CellComponent, { kind: 'link' }>, cell: ComponentCell) {
  const href = entry.href(cell);
  if (!entry.destinations.includes(href)) return null;
  if (/^#[A-Za-z][\w-]*$/.test(href)) return href;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' && !url.username && !url.password && href === url.href ? href : null;
  } catch {
    return null;
  }
}

interface Props {
  registry: ReadonlyMap<number, CellComponent>;
  grid: GridController;
  keys?: readonly RowKey[];
  scene: Pick<Scene, 'visibleRows' | 'visibleCols'>;
  viewport: SceneViewport;
  theme: GridTheme;
  nonce?: string;
}

const css = `
.tb-cell-component { display:inline-block; pointer-events:auto; cursor:pointer; color:inherit; background:none;
  border:0; padding:0 4px; margin:0; box-sizing:border-box; font:inherit; border-radius:4px;
  white-space:nowrap; max-width:100%; max-height:100%; overflow:hidden; text-overflow:ellipsis }
.tb-cell-component[role=link] { text-decoration:underline; text-underline-offset:2px }
.tb-cell-component:not([role=link]) { background:color-mix(in srgb,currentColor 10%,transparent);
  border:1px solid currentColor; padding-inline:7px; font-variant-numeric:tabular-nums }
.tb-cell-component:hover, .tb-cell-component:focus-visible { outline:2px solid currentColor; outline-offset:-2px }
.tb-cell-component:focus-visible { text-decoration-style:double }
`;

/** The actual DOM button is both the painted component and its only hit area.
 * Clipping follows the canvas' pinned bands, including the summary footer. */
export function ComponentCells({ registry, grid, keys, scene, viewport, theme, nonce }: Props) {
  const { geom, clientWidth: width, clientHeight: height } = viewport;
  const revision = grid.dataRevision;
  const end = height - summaryBandHeight(geom);
  const pinnedWidth = geom.colSizes.getOffset(Math.min(geom.frozenCols, geom.colSizes.getCount()));
  const pinnedHeight = geom.rowSizes.getOffset(Math.min(geom.frozenRows, geom.rowSizes.getCount()));
  const columns = scene.visibleCols.flatMap(col => {
    const physicalCol = grid.getPhysicalCol(col);
    const entry = registry.get(physicalCol);
    return entry && !grid.isOutputMasked(col) ? [{ col, physicalCol, entry }] : [];
  });
  const cells = [];
  for (const index of scene.visibleRows) {
    for (const { col, physicalCol, entry } of columns) {
      const merge = grid.getMerge(index, col);
      const rect = sceneCellRect(viewport, index, col, merge);
      if (!rect) continue;
      const row = merge?.row ?? index;
      const left = geom.rowHeaderWidth + (col < geom.frozenCols ? 0 : pinnedWidth);
      const top = geom.colHeaderHeight + (row < geom.frozenRows ? 0 : pinnedHeight);
      const right = rect.x + rect.width;
      const bottom = rect.y + rect.height;
      if (right <= left || bottom <= top || rect.y >= end || rect.x >= width) continue;
      const text = grid.getDisplay(row, col);
      if (!text) continue;
      const physicalRow = grid.getPhysicalRow(row);
      const cell = { row, col, physicalCol, physicalRow, rowKey: keys?.[physicalRow], display: text };
      const href = entry.kind === 'link' ? destination(entry, cell) : undefined;
      const clip = [top - rect.y, right - width, bottom - end, left - rect.x].map(n => Math.max(0, n) + 'px');
      const style: CSSProperties = {
        position: 'absolute', left: rect.x, top: rect.y, height: rect.height, width: rect.width,
        clipPath: 'inset(' + clip.join(' ') + ')', overflow: 'hidden', boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1px 3px',
        pointerEvents: 'none', color: theme.textColor, font: theme.fontSize + 'px/1.35 ' + theme.fontFamily,
      };
      cells.push(<div key={row + ':' + col} style={style}>
        {href === null ? <span>{text}</span> :
          <button type="button" data-taible-control="" className="tb-cell-component"
            role={entry.kind === 'link' ? 'link' : undefined} title={entry.hint(cell)}
            onClick={event => {
              if (event.button !== 0 || event.ctrlKey || revision !== grid.dataRevision || grid.isOutputMasked(col)) return;
              if (entry.kind === 'badge') entry.onRequest(cell);
              else if (href === destination(entry, cell)) entry.onNavigate(href!, cell);
            }}>{text}</button>}
      </div>);
    }
  }
  return <><style nonce={nonce}>{css}</style>{cells}</>;
}
