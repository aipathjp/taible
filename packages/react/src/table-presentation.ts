import type { BodyScrollOptions } from './body-scroll.js';
import { columnWidthPresets, type ColumnWidthPreset } from './column-sizing.js';
import { checkObject, designRules, type DesignTemplate, type GridDesign } from './design.js';
import type { TaibleGroupLayout } from './TaibleGroup.js';

export interface ColumnRole {
  /** Stable leaf id, or field for a leaf without an explicit id. */
  readonly column: string;
  readonly role: ColumnWidthPreset;
}

/** Structural input for an approved settings snapshot. No provider is required. */
export type TablePresentationSettings = Partial<Omit<GridDesign, 'template'>> & {
  readonly template?: string;
  /** Name only. Query definitions stay in the host application. */
  readonly viewPreset?: string;
  readonly layout?: TaibleGroupLayout;
  readonly showRowNumbers?: boolean;
  readonly includeHeaders?: boolean;
  /** Enable a bounded data viewport or return to the host's layout with false. */
  readonly fixedHeaders?: boolean;
  /** Required when enabling fixed headers. A count alone enables the limit. */
  readonly maxVisibleRows?: number;
  readonly columnRoles?: readonly ColumnRole[];
  /** An analysis plan can accompany a snapshot. It is never applied to a grid. */
  readonly analysis?: object;
};

export interface TablePresentation {
  design: GridDesign;
  /** Resolve this approved name against the host's current view definitions. */
  viewPreset?: string;
  layout: TaibleGroupLayout;
  columnSizing: { rules: Record<string, ColumnWidthPreset> };
  showRowNumbers: boolean;
  /** Pass to the grid or group. The host retains control of autoHeight. */
  bodyScroll?: BodyScrollOptions | false;
  /** Pass this to the application's bulk copy command. */
  includeHeaders: boolean;
}

// Read only own, enumerable data properties. A sparse array must not acquire
// roles through its prototype, nor execute a getter while being inspected.
function list<T>(input: readonly T[]): T[] {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype ||
      Reflect.ownKeys(input).length !== input.length + 1) throw new TypeError('Expected a plain list');
  return Array.from({ length: input.length }, (_, i) => {
    const item = Object.getOwnPropertyDescriptor(input, i);
    if (!item?.enumerable || !('value' in item)) throw new TypeError('Expected a data item');
    return item.value;
  });
}

export function allowedColumns(input: readonly string[]): Set<string> {
  const fields = new Set<string>();
  for (const id of list(input)) {
    if (typeof id !== 'string' || !id.trim() || id === 'prototype' || Object.hasOwn(Object.prototype, id) || fields.has(id)) {
      throw new TypeError('Invalid or duplicate column id');
    }
    fields.add(id);
  }
  return fields;
}

export function columnRoleRules(allowed: ReadonlySet<string>, roles: readonly ColumnRole[]) {
  const rules: Record<string, ColumnWidthPreset> = {};
  for (const entry of list(roles)) {
    checkObject(entry, {
      column: key => typeof key === 'string' && allowed.has(key),
      role: key => typeof key === 'string' && Object.hasOwn(columnWidthPresets, key),
    });
    if (!Object.hasOwn(entry, 'column') || !Object.hasOwn(entry, 'role') || Object.hasOwn(rules, entry.column)) {
      throw new TypeError('Missing or duplicate column role');
    }
    rules[entry.column] = entry.role;
  }
  return rules;
}

/**
 * Project an already approved snapshot onto display props. The host must check
 * live permissions before approval. This does not apply a proposal, change a
 * column's editor or read any data. Pass the full snapshot after merging edits.
 */
export function tablePresentation(
  settings: TablePresentationSettings,
  columns: readonly string[],
  allowedViewPresets: readonly string[] = [],
): TablePresentation {
  const allowed = allowedColumns(columns);
  const presets = allowedColumns(allowedViewPresets);
  const flag = (v: unknown) => typeof v === 'boolean';
  checkObject(settings, {
    ...designRules,
    viewPreset: name => typeof name === 'string' && presets.has(name),
    layout: value => value === 'wrap' || value === 'joined' || value === 'stack' || value === 'tabs',
    showRowNumbers: flag, includeHeaders: flag, columnRoles: Array.isArray,
    fixedHeaders: flag, maxVisibleRows: n => typeof n === 'number' && Number.isSafeInteger(n) && n > 0,
    analysis: value => {
      const field = (key: unknown) => typeof key === 'string' && allowed.has(key);
      const axis = (v: unknown) => Array.isArray(v) && list(v).every(field);
      checkObject(value, { rows: axis, columns: axis, value: field, agg: key => typeof key === 'string' });
      return true;
    },
  });
  const {
    layout = 'wrap', showRowNumbers = true, includeHeaders = false, columnRoles = [],
    viewPreset, fixedHeaders, maxVisibleRows, analysis: _analysis, template = 'minimal', ...appearance
  } = settings;
  const design: GridDesign = { ...appearance, template: template as DesignTemplate };
  if (design.cellPadding) design.cellPadding = { ...design.cellPadding };
  if (design.headerLevels) design.headerLevels = design.headerLevels.map(level => ({ ...level }));
  const result: TablePresentation = {
    design, layout, showRowNumbers, includeHeaders, columnSizing: { rules: columnRoleRules(allowed, columnRoles) },
  };
  if (viewPreset !== undefined) result.viewPreset = viewPreset;
  if (fixedHeaders === false) result.bodyScroll = false;
  else if (maxVisibleRows !== undefined) result.bodyScroll = { maxVisibleRows };
  else if (fixedHeaders) throw new TypeError('Fixed headers require maxVisibleRows');
  return result;
}
