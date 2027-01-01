import { computeHeaderLayout, isGroup, type ColumnDef, type ColumnNode, type HeaderLayout } from '@ai-path/tb-core';
import { checkCellLayout, resolveCellLayout } from './cell-layout.js';
import { autoColumnWidth, type MeasureText } from './measure.js';
import { headerChromeWidth } from './overflow.js';
import { defaultTheme, headerFont, type GridTheme } from './theme.js';

/** Widths in CSS pixels or multiples of the grid font size. */
export type ColumnLength = number | `${number}em`;

/** Starting points for common column roles. No cell values are sampled. */
export const columnWidthPresets = {
  name:     { basis: '14em', min: '7em',   weight: 2 },
  date:     { basis: '8em',  min: '7em',   weight: 0 },
  amount:   { basis: '10em', min: '7em',   weight: 1 },
  code:     { basis: '8em',  min: '5em',   weight: 0 },
  status:   { basis: '7em',  min: '5em',   weight: 0 },
  choice:   { basis: '11em', min: '7em',   weight: 1 },
  note:     { basis: '20em', min: '10em',  weight: 3 },
  checkbox: { basis: '3em',  min: '2.5em', weight: 0 },
  action:   { basis: '6em',  min: '4em',   weight: 0 },
} as const;

export type ColumnWidthPreset = keyof typeof columnWidthPresets;

export interface ColumnWidthRule {
  preset?: ColumnWidthPreset;
  /** Exact pixel width. Only a user resize has higher priority. */
  fixed?: number;
  /** Preferred size. The column may shrink from this size towards its minimum. */
  basis?: ColumnLength;
  min?: ColumnLength;
  /** Hard cap, even for a long header. */
  max?: ColumnLength;
  /** Relative share of surplus space. Zero excludes this column from expansion. */
  weight?: number;
}

export interface ColumnSizingOptions {
  /** Outer available width in CSS pixels. Zero is valid for hidden containers. */
  viewportWidth: number;
  /** Width occupied by row numbers, zero when hidden. */
  rowHeaderWidth?: number;
  /** External rails only. Frozen columns in the tree already count towards contentWidth. */
  pinnedLeftWidth?: number;
  pinnedRightWidth?: number;
  theme?: GridTheme;
  /** Optional canvas measurer. Without one, estimate widths using the font size. */
  measure?: MeasureText;
  filterIcon?: boolean;
  sortIcon?: boolean;
  /** Reuse the grid's current header layout, including collapsed groups. */
  layout?: HeaderLayout;
  /** Physical column indices in visual order, with hidden columns omitted. */
  visibleColumns?: readonly number[];
  /** Keyed by explicit leaf id, falling back to field. A preset string is shorthand. */
  rules?: Readonly<Record<string, ColumnWidthPreset | ColumnWidthRule>>;
  /** User-resized widths by physical column index. */
  manualWidths?: ReadonlyMap<number, number>;
}

/** Grid options. The mounted grid supplies its viewport, header layout and manual widths. */
export type GridColumnSizing = Pick<ColumnSizingOptions, 'rules' | 'measure'>;

export interface ColumnSizingResult {
  /** Integral CSS pixels in the same order as visibleColumns. */
  widths: number[];
  /** Width available to data columns after reserving row numbers and external rails. */
  availableWidth: number;
  /** Sum of the returned widths, excluding row numbers and external rails. */
  contentWidth: number;
  /** Pixels that require horizontal scrolling, including any oversized rails. */
  overflow: number;
  /** Pixels left blank when all columns are fixed, capped or have zero weight. */
  unusedWidth: number;
}

interface Track {
  width: number;
  basis: number;
  max: number;
  weight: number;
}

function nonNegative(n: number): number {
  if (!Number.isFinite(n) || n < 0) throw new RangeError('Expected a finite, non-negative size or weight');
  return n;
}

function pixels(value: ColumnLength, em: number): number {
  if (typeof value === 'number') return nonNegative(value);
  if (!/^(?:\d+\.?\d*|\.\d+)em$/.test(value)) throw new RangeError('Expected a width in px or em');
  return nonNegative(Number(value.slice(0, -2)) * em);
}

function trackFor(def: ColumnDef, index: number, options: ColumnSizingOptions, theme: GridTheme): Track {
  checkCellLayout(def);
  const rules = options.rules;
  const lookup = (key: string | undefined) =>
    rules && key !== undefined && Object.hasOwn(rules, key) ? rules[key] : undefined;
  const setting = lookup(def.id) ?? lookup(def.field);
  const rule = typeof setting === 'string' ? { preset: setting } : setting;
  const exact = options.manualWidths?.get(index) ?? rule?.fixed ?? (rule === undefined ? def.width : undefined);
  if (exact !== undefined) {
    const width = Math.max(1, Math.round(nonNegative(exact)));
    return { width, basis: width, max: width, weight: 0 };
  }
  const preset = rule?.preset === undefined ? undefined : columnWidthPresets[rule.preset];
  const em = theme.fontSize;
  const min = Math.max(1, Math.ceil(pixels(rule?.min ?? preset?.min ?? 1, em)));
  const max = rule?.max === undefined ? Infinity : Math.floor(pixels(rule.max, em));
  if (max < min) throw new RangeError('Column max is smaller than min');
  const basis = Math.round(pixels(rule?.basis ?? preset?.basis ?? def.width ?? theme.defaultColWidth, em));
  // Preset and default widths already include the legacy horizontal inset.
  // Reserve only the excess. Explicit widths, caps and manual resizes still win.
  const layout = resolveCellLayout(theme, def);
  const extra = layout ? Math.max(0, Math.ceil(layout.left + layout.right - theme.cellPaddingX * 2)) : 0;
  const floor = layout ? Math.max(min + extra, Math.ceil(layout.left + layout.right + em)) : min;
  return {
    width: Math.min(max, floor), basis: Math.min(max, basis + extra),
    max, weight: nonNegative(rule?.weight ?? preset?.weight ?? 1),
  };
}

function total(tracks: Track[]): number {
  return tracks.reduce((sum, t) => sum + t.width, 0);
}

/**
 * Distribute a whole-pixel budget. Redistribute capped shares before handing
 * out rounding pixels by largest remainder (ties keep visual order).
 */
function grow(tracks: Track[], target: number, phase: 'header' | 'basis' | 'surplus'): void {
  let free = target - total(tracks);
  if (free <= 0) return;
  let shares = tracks.map(track => {
    const limit = phase === 'basis' ? track.basis : track.max;
    const weight = phase === 'header' ? 1 : phase === 'basis' ? limit - track.width : track.weight;
    return { track, limit, weight, ideal: 0 };
  }).filter(s => s.weight > 0 && s.limit > s.track.width);

  while (free > 0 && shares.length > 0) {
    // Normalise before summing so even very large weights cannot overflow.
    const scale = shares.reduce((m, s) => Math.max(m, s.weight), 0);
    // Equal rational remainders may differ by a few ulps after division.
    const tolerance = 4 * Number.EPSILON * free;
    const unit = free / shares.reduce((sum, s) => sum + s.weight / scale, 0);
    // Fix only capped shares first. Prematurely flooring the others would
    // discard their fractional entitlement when we recalculate the balance.
    const remaining = shares.filter(s => {
      s.ideal = unit * (s.weight / scale);
      if (s.ideal < s.limit - s.track.width) return true;
      free -= s.limit - s.track.width;
      s.track.width = s.limit;
      return false;
    });
    if (remaining.length < shares.length) {
      shares = remaining;
      continue;
    }
    for (const s of shares) {
      const whole = Math.floor(s.ideal);
      s.track.width += whole;
      s.ideal -= whole;
      free -= whole;
    }
    shares.sort((a, b) => Math.abs(b.ideal - a.ideal) <= tolerance ? 0 : b.ideal - a.ideal);
    for (const s of shares) {
      if (free === 0) break;
      s.track.width++;
      free--;
    }
    return;
  }
}

/** Match the visible leaves of a collapsed header tree to their original physical indices. */
export function headerIndices(defs: readonly ColumnDef[], layout: HeaderLayout): number[] {
  let cursor = 0;
  return layout.leaves.map(leaf => {
    while (cursor < defs.length && defs[cursor] !== leaf.def) cursor++;
    if (cursor === defs.length) throw new RangeError('Header layout does not match column definitions');
    return cursor++;
  });
}

/**
 * Fit a column tree without scanning row data or mutating the controller.
 * Unconfigured ColumnDef.width values are fixed. Other columns reserve their
 * minima, including measured headers, then share room up to their basis in
 * proportion to remaining demand. Further space follows the configured weights.
 */
export function computeColumnSizing(
  columns: readonly ColumnNode[],
  options: ColumnSizingOptions,
): ColumnSizingResult {
  const theme = options.theme ?? defaultTheme;
  checkCellLayout(theme);
  const room = Math.floor(nonNegative(options.viewportWidth) - nonNegative(options.rowHeaderWidth ?? 0)
    - nonNegative(options.pinnedLeftWidth ?? 0) - nonNegative(options.pinnedRightWidth ?? 0));
  const availableWidth = Math.max(0, room);
  const layout = options.layout ?? computeHeaderLayout(columns);
  const defs: ColumnDef[] = [];
  const visit = (node: ColumnNode): void => {
    if (isGroup(node)) node.children.forEach(visit);
    else defs.push(node);
  };
  columns.forEach(visit);
  const indices = headerIndices(defs, layout);
  const byPhysical = new Map<number, Track>();
  const tracks = (options.visibleColumns ?? indices).map(index => {
    if (!Number.isInteger(index) || !defs[index] || byPhysical.has(index)) {
      throw new RangeError('Invalid or duplicate visible column index');
    }
    const track = trackFor(defs[index], index, options, theme);
    byPhysical.set(index, track);
    return track;
  });
  const measure: MeasureText = options.measure ?? (text => {
    let em = 0;
    for (const char of text) em += char.charCodeAt(0) < 128 ? 0.65 : 1;
    return em * theme.fontSize;
  });
  // From units to group names: each ancestor only adds its remaining deficit.
  for (let depth = layout.rows.length - 1; depth >= 0; depth--) {
    const font = headerFont(theme, depth);
    for (const cell of layout.rows[depth]!) {
      const members: Track[] = [];
      for (let i = cell.startLeaf; i < cell.endLeaf; i++) {
        const member = byPhysical.get(indices[i]!);
        if (member) members.push(member);
      }
      if (members.length === 0) continue;
      const definition = cell.isGroup ? undefined : layout.leaves[cell.startLeaf]!.def;
      const chrome = headerChromeWidth({
        collapsible: cell.collapsible,
        collapsed: cell.collapsed,
        filterIcon: !!definition && !!options.filterIcon && definition.filterable !== false,
        sortIcon: !!definition && !!options.sortIcon && definition.sortable !== false,
        fontSize: theme.fontSize, font, measure,
      });
      const needed = autoColumnWidth(cell.label.split(/\r?\n/), font, measure, {
        padding: theme.cellPaddingX * 2 + chrome + 1,
      });
      grow(members, Math.ceil(nonNegative(needed)), 'header');
    }
  }
  grow(tracks, availableWidth, 'basis');
  grow(tracks, availableWidth, 'surplus');
  const widths = tracks.map(t => t.width);
  const contentWidth = total(tracks);
  return {
    widths, availableWidth, contentWidth,
    overflow: Math.max(0, contentWidth - room),
    unusedWidth: Math.max(0, room - contentWidth),
  };
}
