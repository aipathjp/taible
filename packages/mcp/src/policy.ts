import { tokenize, type CellContent } from '@ai-path/tb-formula';

export const MAX_RANGE_CELLS = 100_000;
export const MAX_TEXT_LENGTH = 32_767;
export const MAX_OUTPUT_LENGTH = 1_000_000;
const MAX_FORMULA_LENGTH = 8_192;
const MAX_NAME_LENGTH = 255;

export interface GridToolBounds {
  readonly startRow: number;
  readonly startCol: number;
  readonly endRow: number;
  readonly endCol: number;
}

type Address = { row: number; col: number };
interface Inputs {
  get_cell: Address;
  set_cell: Address & { content: CellContent };
  get_range: GridToolBounds;
  evaluate: { formula: string };
  define_name: { name: string; formula: string };
}

export type GridToolName = keyof Inputs;
export type GridToolRequest = {
  [K in GridToolName]: { readonly name: K; readonly input: Readonly<Inputs[K]> }
}[GridToolName];

/** Configure on the server, separately for each authorized engine. */
export interface GridToolPolicy {
  /** Replaces the default list of get_cell and get_range. An empty list disables all tools. */
  readonly allow?: readonly GridToolName[];
  /** Inclusive address bounds for direct reads and literal writes. */
  readonly bounds?: GridToolBounds;
  /** Trust the entire engine and the formula author. Incompatible with bounds. */
  readonly formulas?: 'full-engine';
  readonly maxRangeCells?: number;
  /** UTF-16 code units per string input. */
  readonly maxTextLength?: number;
  /** Total UTF-16 code units across all displayed values in one response. */
  readonly maxOutputLength?: number;
  /** A synchronous decision on each validated request. Only true permits the operation. */
  readonly authorize?: (request: GridToolRequest) => boolean;
}

// Messages are constant strings or contain only internal field names. An
// arbitrary exception from an engine or application must never be reflected.
const publicErrors = new WeakSet<object>();
export function reject(reason: string): never {
  const error = Object.freeze(new Error(reason));
  publicErrors.add(error);
  throw error;
}

export function safeMessage(error: unknown): string {
  return publicErrors.has(error as object) ? (error as Error).message : 'tool failed';
}

function fields(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) reject('input must be an object');
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) reject('invalid input object');
  const data: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string' || !keys.includes(key)) reject('unexpected input field');
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!field?.enumerable || !('value' in field)) reject('invalid input field');
    data[key] = field.value;
  }
  return data;
}

function integer(data: Record<string, unknown>, key: string): number {
  const value = data[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    reject(`"${key}" must be a non-negative integer`);
  }
  return value;
}

function text(data: Record<string, unknown>, key: string, limit: number): string {
  const value = data[key];
  if (typeof value !== 'string' || value.length > limit || !value.trim()) {
    reject(`"${key}" must be a non-empty string within the size limit`);
  }
  return value;
}

function range(input: unknown): GridToolBounds {
  const data = fields(input, ['startRow', 'startCol', 'endRow', 'endCol']);
  const startRow = integer(data, 'startRow');
  const startCol = integer(data, 'startCol');
  const endRow = integer(data, 'endRow');
  const endCol = integer(data, 'endCol');
  if (endRow < startRow || endCol < startCol) reject('range end must be >= range start');
  return { startRow, startCol, endRow, endCol };
}

function limit(value: unknown, max: number): number {
  if (value === undefined) return max;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) {
    reject('invalid tool limit');
  }
  return value;
}

export const names: readonly GridToolName[] = ['get_cell', 'set_cell', 'get_range', 'evaluate', 'define_name'];

function allowlist(input: unknown): Set<GridToolName> {
  if (input === undefined) return new Set(['get_cell', 'get_range']);
  if (!Array.isArray(input) || input.length > names.length || Reflect.ownKeys(input).length !== input.length + 1) {
    reject('invalid tool allowlist');
  }
  const allowed = new Set<GridToolName>();
  for (let i = 0; i < input.length; i++) {
    const field = Object.getOwnPropertyDescriptor(input, i);
    if (!field?.enumerable || !('value' in field)) reject('invalid tool allowlist');
    const name = field.value;
    if (!names.includes(name) || allowed.has(name)) reject('invalid tool name');
    allowed.add(name);
  }
  return allowed;
}

/** Capture static grants and budgets once. Dynamic grants are checked on each call. */
export function policy(options: GridToolPolicy) {
  const data = fields(options, ['allow', 'bounds', 'formulas', 'maxRangeCells', 'maxTextLength', 'maxOutputLength', 'authorize']);
  const allow = allowlist(data.allow);
  const bounds = data.bounds === undefined ? undefined : range(data.bounds);
  const formulas = data.formulas === 'full-engine';
  if (data.formulas !== undefined && !formulas) reject('invalid formula policy');
  if (formulas && bounds) reject('formulas require an unrestricted engine');
  if (!formulas && (allow.has('evaluate') || allow.has('define_name'))) reject('formulas require explicit full-engine trust');
  if (data.authorize !== undefined && typeof data.authorize !== 'function') reject('invalid tool authorizer');
  const maxTextLength = limit(data.maxTextLength, MAX_TEXT_LENGTH);
  return {
    allow, bounds, formulas, authorize: data.authorize as GridToolPolicy['authorize'],
    maxRangeCells: limit(data.maxRangeCells, MAX_RANGE_CELLS),
    maxTextLength, maxFormulaLength: Math.min(maxTextLength, MAX_FORMULA_LENGTH),
    maxNameLength: Math.min(maxTextLength, MAX_NAME_LENGTH),
    maxOutputLength: limit(data.maxOutputLength, MAX_OUTPUT_LENGTH),
  };
}

type Policy = ReturnType<typeof policy>;

function inBounds(bounds: GridToolBounds | undefined, row: number, col: number) {
  if (bounds && (row < bounds.startRow || row > bounds.endRow || col < bounds.startCol || col > bounds.endCol)) {
    reject('outside allowed bounds');
  }
}

function content(value: unknown, options: Policy): CellContent {
  if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (typeof value !== 'string') reject('"content" must be a string, number, boolean, or null');
  if (value.length > options.maxTextLength) reject('content too long');
  if (value.trimStart().startsWith('=')) {
    if (!options.formulas) reject('formula writes are disabled');
    if (value.length > options.maxFormulaLength) reject('formula too long');
  }
  return value;
}

function parse(name: GridToolName, raw: unknown, options: Policy): GridToolRequest {
  if (name === 'get_range') {
    const input = range(raw);
    const { startRow, startCol, endRow, endCol } = input;
    inBounds(options.bounds, startRow, startCol);
    inBounds(options.bounds, endRow, endCol);
    if (endRow - startRow + 1 > Math.floor(options.maxRangeCells / (endCol - startCol + 1))) reject('range too large');
    return { name, input };
  }
  if (name === 'get_cell' || name === 'set_cell') {
    const data = fields(raw, name === 'get_cell' ? ['row', 'col'] : ['row', 'col', 'content']);
    const row = integer(data, 'row');
    const col = integer(data, 'col');
    inBounds(options.bounds, row, col);
    if (name === 'get_cell') return { name, input: { row, col } };
    return { name, input: { row, col, content: content(data.content, options) } };
  }
  const data = fields(raw, name === 'evaluate' ? ['formula'] : ['name', 'formula']);
  const formula = text(data, 'formula', options.maxFormulaLength);
  if (name === 'evaluate') return { name, input: { formula } };
  const identifier = text(data, 'name', options.maxNameLength);
  if (!/^[a-z_][a-z0-9_]*$/i.test(identifier) || tokenize(identifier)[0]!.type !== 'identifier' ||
      ['__proto__', 'constructor', 'prototype'].includes(identifier.toLowerCase())) reject('invalid defined name');
  return { name, input: { name: identifier, formula } };
}

export function checked(name: GridToolName, raw: unknown, options: Policy): GridToolRequest {
  const request = parse(name, raw, options);
  Object.freeze(request.input);
  Object.freeze(request);
  const { authorize } = options;
  if (authorize) {
    const decision: unknown = authorize(request);
    // The synchronous API rejects promises, including accidental async callbacks.
    if (decision instanceof Promise) void decision.catch(() => undefined);
    if (decision !== true) reject('tool denied');
  }
  return request;
}
