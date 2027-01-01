import { computeCellVisual, type CellValue, type CfStyle, type CfVisualRule } from '@ai-path/tb-core';
import type {
  AutoFilter, AutoFilterCondition, ColumnFilter, ColumnPresentation, FilterCondition, FormatMatch,
} from '@ai-path/tb-data';
import type { CellMetaProvider } from './controller.js';

type ViewFormat = Partial<Record<FormatMatch['kind'], string>>;

interface Options {
  rowCount: number;
  getValue: (row: number, col: number) => CellValue;
  display: NonNullable<ColumnPresentation['display']>;
  meta: CellMetaProvider | null;
  style: (value: CellValue) => CfStyle | null;
  rules: ReadonlyMap<number, CfVisualRule>;
}

/** Access physical rows, including those currently hidden by the filter.
 * Keep a per-pass domain only for columns with a color scale or icon set.
 * Ignore transient UI tints such as hover, search results and selection. */
export function columnAccess({ rowCount, getValue, display, meta, style, rules }: Options, shared: ReadonlySet<number>) {
  const domains = new Map<number, { min: number; max: number }>();
  const values = new Map<number, CellValue[]>();
  const labels = new Map<number, string[]>();
  const formats = new Map<number, ViewFormat[]>();
  for (const col of rules.keys()) values.set(col, []);
  for (const col of shared) {
    values.set(col, []);
    labels.set(col, []);
    formats.set(col, []);
  }
  function read(row: number, col: number): CellValue {
    const column = values.get(col);
    if (!column) return getValue(row, col);
    const cached = column[row];
    if (cached !== undefined) return cached;
    return column[row] = getValue(row, col);
  }
  function label(row: number, col: number, value: CellValue): string {
    const column = labels.get(col);
    return column ? column[row] ??= display(row, col, value) : display(row, col, value);
  }
  function format(row: number, col: number, value: CellValue): ViewFormat {
    const column = formats.get(col);
    return column ? column[row] ??= resolveFormat(row, col, value) : resolveFormat(row, col, value);
  }
  function resolveFormat(row: number, col: number, value: CellValue): ViewFormat {
    const rule = rules.get(col);
    const explicit = meta?.(row, col);
    const cf = style(value);
    let visual = null;
    if (rule && rule.kind !== 'dataBar') {
      let domain = domains.get(col);
      if (!domain) {
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < rowCount; i++) {
          const n = read(i, col);
          if (typeof n !== 'number' || !Number.isFinite(n)) continue;
          min = Math.min(min, n);
          max = Math.max(max, n);
        }
        domain = { min, max };
        domains.set(col, domain);
      }
      visual = computeCellVisual(value, domain.min, domain.max, rule);
    }
    const icon = visual?.icon;
    return {
      background: explicit?.background ?? cf?.background ?? visual?.background,
      color: explicit?.color ?? cf?.color,
      icon: icon ? [icon.set, icon.level, icon.total].join(':') : cf?.icon,
    };
  }
  return { read, display: label, format };
}

function literalText(text: string): string {
  return text.replace(/[~?*]/g, '~$&');
}

function condition(c: FilterCondition): AutoFilterCondition | null {
  switch (c.kind) {
    case 'empty': case 'notEmpty':
      return { kind: c.kind };
    case 'gt': case 'gte': case 'lt': case 'lte':
      return { kind: 'number', op: c.kind, value: c.value };
    case 'between':
      return { kind: 'number', op: 'between', value: c.min, end: c.max };
    case 'equals': case 'notEquals':
      if (typeof c.value === 'number') return { kind: 'number', op: c.kind, value: c.value };
      if (typeof c.value !== 'string') return null;
      return { kind: 'text', op: c.kind, text: literalText(c.value), source: 'raw', caseSensitive: true };
    case 'contains': case 'notContains':
      return { kind: 'text', op: c.kind, text: literalText(c.text), source: 'raw' };
    case 'in': return null;
  }
}

/** Present legacy filters only when the editor can express them as a group.
 * Reading an old filter never changes its original comparison semantics. */
export function editorFilter(filter: ColumnFilter): AutoFilter | null {
  if (filter.auto) return filter.auto;
  const { conditions, conjunction } = filter;
  const only = conditions[0]!;
  if (conditions.length === 1 && only.kind === 'in') {
    return { values: [...only.values] as CellValue[] };
  }
  if (conditions.length > 2) return null;
  const result: AutoFilterCondition[] = [];
  for (const item of conditions) {
    const translated = condition(item);
    if (!translated) return null;
    result.push(translated);
  }
  return { conditions: result, ...(conjunction ? { conjunction } : {}) };
}
