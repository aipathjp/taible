import type { AggregateFn } from '@ai-path/tb-core';

const enums = {
  mode: ['light', 'dark', 'system'],
  layout: ['wrap', 'joined', 'stack', 'tabs'],
  density: ['compact', 'comfortable', 'spacious'],
  font: ['system', 'sans', 'serif', 'mono'],
  lines: ['subtle', 'normal', 'strong'],
  verticalAlign: ['top', 'middle', 'bottom'],
  material: ['solid', 'glass'],
  role: ['name', 'date', 'amount', 'code', 'status', 'choice', 'note', 'checkbox', 'action'],
} as const;
const aggregates: readonly AggregateFn[] = ['sum', 'avg', 'count', 'min', 'max', 'median'];

type Options = { [K in keyof typeof enums]: typeof enums[K][number] } & {
  /** Public name of a host-defined view. Rules and records stay in the application. */
  viewPreset: string;
  template: string;
  fontSize: number;
  borderRadius: number;
  accent: string;
  showRowNumbers: boolean;
  includeHeaders: boolean;
  /** False restores the host's sizing policy. */
  fixedHeaders: boolean;
  /** Proposed row limits are integers from 1 to 1000, including frozen rows. */
  maxVisibleRows: number;
};
type Choice = keyof Options;
type Scalar = string | number | boolean;
const sides = ['top', 'right', 'bottom', 'left'] as const;
type Padding<T> = { readonly [K in typeof sides[number]]?: T };

export interface TableAnalysisPlan {
  readonly rows: readonly string[];
  readonly columns: readonly string[];
  readonly value: string;
  readonly agg: AggregateFn;
}

export type TableSettings = Partial<Omit<Options, 'role'>> & {
  /** Set only named edges. Each value is in CSS pixels. */
  readonly cellPadding?: Padding<number>;
  readonly columnRoles?: readonly { readonly column: string; readonly role: Options['role'] }[];
  readonly analysis?: TableAnalysisPlan;
};

/**
 * Only explicitly listed choices can be proposed. Supply public identifiers,
 * never cell values. To allow fixed headers, offer true for fixedHeaders
 * and list the permitted maxVisibleRows values together.
 */
export interface TableProposalScope {
  readonly columns: readonly string[];
  readonly choices?: { readonly [K in Choice]?: readonly Options[K][] } & {
    /** A common allowlist for all edges, or a separate one for each allowed edge. */
    readonly cellPadding?: readonly number[] | Padding<readonly number[]>;
  };
  readonly analysis?: {
    readonly dimensions: readonly string[];
    readonly measures: readonly string[];
    readonly aggregates: readonly AggregateFn[];
  };
}

export type TableProposal =
  | { readonly kind: 'question'; readonly question: string }
  | { readonly kind: 'proposal'; readonly changes: TableSettings };

export const maxAxes = 4;
export const maxRoles = 64;
export const maxQuestion = 240;
const maxFields = 128;
const display = [
  'template', 'mode', 'layout', 'density', 'font', 'fontSize', 'lines', 'accent', 'showRowNumbers', 'includeHeaders',
  'verticalAlign', 'borderRadius', 'material', 'fixedHeaders', 'maxVisibleRows', 'viewPreset',
] as const;
const choices: Choice[] = [...display, 'role'];

export function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new TypeError(`Invalid or unauthorized table ${field}`);
}

/** Never invoke an accessor or inherited method while validating a data-only payload. */
export function ownValue(input: object, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(input, key);
  check(d?.enumerable && 'value' in d && d.value !== undefined, 'property');
  return d.value;
}

export function record(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  check(typeof input === 'object' && input !== null, 'object');
  const proto = Object.getPrototypeOf(input);
  check(proto === Object.prototype || proto === null, 'object prototype');
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    check(typeof key === 'string' && allowed.includes(key), 'property name');
    result[key] = ownValue(input, key);
  }
  return result;
}

export function list(input: unknown, max: number, min = 1): unknown[] {
  check(Array.isArray(input) && Object.getPrototypeOf(input) === Array.prototype, 'list');
  check(input.length >= min && input.length <= max, 'list length');
  check(Reflect.ownKeys(input).length === input.length + 1, 'list members');
  return Array.from({ length: input.length }, (_, i) => ownValue(input, String(i)));
}

function unique<T>(items: T[]): T[] {
  check(new Set(items).size === items.length, 'duplicate');
  return items;
}

function id(input: unknown): string {
  check(typeof input === 'string' && /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]{0,63}$/u.test(input), 'identifier');
  check(input !== 'prototype' && !Object.hasOwn(Object.prototype, input), 'identifier');
  return input;
}

function member<T extends Scalar>(input: unknown, allowed?: readonly T[]): T {
  check(allowed?.includes(input as T), 'choice');
  return input as T;
}

function pixels(value: unknown, max: number): number {
  check(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max, 'length');
  return value;
}

function padding<T>(input: unknown, parse: (value: unknown, side: typeof sides[number]) => T, empty = false): Padding<T> {
  const raw = record(input, sides);
  check(empty || Object.keys(raw).length > 0, 'empty padding');
  const result: Partial<Record<typeof sides[number], T>> = {};
  for (const side of sides) {
    if (raw[side] !== undefined) result[side] = parse(raw[side], side);
  }
  return result;
}

function scalar(key: Choice, value: unknown, current = false): Scalar {
  switch (key) {
    case 'viewPreset':
    case 'template': return id(value);
    case 'borderRadius': return pixels(value, 32);
    case 'fontSize':
      check(typeof value === 'number' && Number.isInteger(value) && value >= 10 && value <= 32, 'font size');
      return value;
    case 'maxVisibleRows':
      check(typeof value === 'number' && Number.isSafeInteger(value) &&
        value > 0 && (current || value <= 1000), 'visible rows');
      return value;
    case 'fixedHeaders':
    case 'showRowNumbers':
    case 'includeHeaders':
      check(typeof value === 'boolean', 'flag');
      return value;
    case 'accent':
      check(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), 'accent');
      return value;
    default: return member(value, enums[key]);
  }
}

/** Copy every allowed scalar before sending a request or accepting a response. */
export function policy(scope: TableProposalScope) {
  const raw = record(scope, ['columns', 'choices', 'analysis']);
  const columns = unique(list(raw.columns, maxFields, 0).map(id));
  const values: Partial<Record<Choice, Scalar[]>> & { cellPadding?: Padding<number[]> } = {};
  const input = record(raw.choices === undefined ? {} : raw.choices, [...choices, 'cellPadding']);
  if (input.cellPadding !== undefined) {
    const source = Array.isArray(input.cellPadding)
      ? Object.fromEntries(sides.map(side => [side, input.cellPadding])) : input.cellPadding;
    values.cellPadding = padding(source, edge => unique(list(edge, 64).map(n => pixels(n, 256))));
  }
  for (const key of choices) {
    if (input[key] !== undefined) values[key] = unique(list(input[key], 64).map(item => scalar(key, item)));
  }
  check(!values.role || columns.length > 0, 'role choices');
  check((values.fixedHeaders ?? []).includes(true) === !!values.maxVisibleRows, 'fixed header choices');
  let analysis: TableProposalScope['analysis'];
  if (raw.analysis !== undefined) {
    const a = record(raw.analysis, ['dimensions', 'measures', 'aggregates']);
    const column = (s: unknown) => member(s, columns);
    analysis = {
      dimensions: unique(list(a.dimensions, maxFields, 0).map(column)),
      measures: unique(list(a.measures, maxFields).map(column)),
      aggregates: unique(list(a.aggregates, aggregates.length).map(item => member(item, aggregates))),
    };
  }
  check(analysis || Object.keys(values).length > 0, 'scope');
  return { columns, choices: values, analysis };
}

type Policy = ReturnType<typeof policy>;

export function plan(input: unknown, scope: Policy): TableAnalysisPlan {
  const raw = record(input, ['rows', 'columns', 'value', 'agg']);
  check(scope.analysis, 'analysis');
  const axis = (value: unknown) => list(value, maxAxes, 0).map(item => member(item, scope.analysis!.dimensions));
  const rows = axis(raw.rows);
  const columns = axis(raw.columns);
  check(unique([...rows, ...columns]).length <= maxAxes, 'axes');
  return {
    rows, columns,
    value: member(raw.value, scope.analysis.measures),
    agg: member(raw.agg, scope.analysis.aggregates),
  };
}

/** Current settings can have different display values from the choices offered for a change. */
export function settings(input: unknown, scope: Policy, current: boolean): TableSettings {
  const raw = record(input, [...display, 'cellPadding', 'columnRoles', 'analysis']);
  // A row count turns on the fixed header. Normalize the patch before
  // authorization and diffing so the implicit change is always reviewed.
  // A saved snapshot may retain an inactive limit after the user switches off.
  if (!current && raw.maxVisibleRows !== undefined) {
    check(raw.fixedHeaders === undefined || raw.fixedHeaders === true, 'fixed header change');
    raw.fixedHeaders = true;
  }
  const result: Record<string, unknown> = {};
  for (const field of display) {
    if (raw[field] === undefined) continue;
    const value = scalar(field, raw[field], current);
    // A revoked preset cannot be carried over by an unrelated change.
    result[field] = current && field !== 'viewPreset' ? value : member(value, scope.choices[field]);
  }
  if (raw.cellPadding !== undefined) {
    result.cellPadding = padding(raw.cellPadding, (n, side) => {
      const value = pixels(n, 256);
      return current ? value : member(value, scope.choices.cellPadding?.[side]);
    }, current);
  }
  if (raw.columnRoles !== undefined) {
    const roles = list(raw.columnRoles, maxRoles, current ? 0 : 1).map(item => {
      const r = record(item, ['column', 'role']);
      const column = member(r.column, scope.columns);
      const role = member(r.role, current ? enums.role : scope.choices.role);
      return { column, role };
    });
    unique(roles.map(r => r.column));
    result.columnRoles = roles;
  }
  if (raw.analysis !== undefined) result.analysis = plan(raw.analysis, scope);
  return result;
}

export function proposal(input: unknown, scope: Policy): TableProposal {
  const raw = record(input, ['kind', 'question', 'changes']);
  if (raw.kind === 'question') {
    const text = raw.question;
    check(raw.changes === undefined && typeof text === 'string' && text.trim() && text.length <= maxQuestion, 'question');
    check(!/[<>\u0000-\u001f]|:\/\//u.test(text), 'question text');
    return { kind: 'question', question: text.trim() };
  }
  check(raw.kind === 'proposal' && raw.question === undefined, 'proposal');
  const changes = settings(raw.changes, scope, false);
  check(Object.keys(changes).length > 0, 'empty changes');
  return { kind: 'proposal', changes };
}
