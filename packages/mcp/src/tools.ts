/** Synchronous, transport-independent tools for a single authorized sheet. */
import { FormulaError, scalarize, type CellScalar, type SheetEngine } from '@ai-path/tb-formula';
import {
  checked, names, policy, reject, safeMessage, type GridToolName, type GridToolPolicy, type GridToolRequest,
} from './policy.js';

export { MAX_RANGE_CELLS } from './policy.js';

/** A single AI-callable grid operation. */
export interface GridTool {
  /** Stable, unique identifier (e.g. `get_cell`). */
  name: string;
  /** One-line human-readable summary. */
  description: string;
  /** JSON-schema object describing the accepted input shape. */
  inputSchema: object;
  /** Execute the tool; throws `Error` on invalid input. */
  handler(input: unknown): unknown;
}

/**
 * Format any cell value to its display string. Numbers, booleans and `null`
 * become text; an empty cell renders as `''`; a {@link FormulaError} renders as
 * its error token (e.g. `#DIV/0!`).
 */
export function formatValue(value: CellScalar | FormulaError): string {
  if (FormulaError.is(value)) {
    return value.type;
  }
  if (value === null) {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return String(value);
}

type Options = ReturnType<typeof policy>;

function schema(properties: Record<string, object>) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function metadata(options: Options): Record<GridToolName, Pick<GridTool, 'description' | 'inputSchema'>> {
  const row = {
    type: 'integer', minimum: options.bounds?.startRow ?? 0, maximum: options.bounds?.endRow ?? Number.MAX_SAFE_INTEGER,
  };
  const col = {
    type: 'integer', minimum: options.bounds?.startCol ?? 0, maximum: options.bounds?.endCol ?? Number.MAX_SAFE_INTEGER,
  };
  const formula = { type: 'string', minLength: 1, maxLength: options.maxFormulaLength };
  return {
    get_cell: {
      description: 'Read the formatted display value of a single cell.',
      inputSchema: schema({ row, col }),
    },
    set_cell: {
      description: options.formulas ? 'Write a literal value or "=formula" into a cell.' : 'Write a literal value into a cell.',
      inputSchema: schema({
        row, col,
        content: { type: ['string', 'number', 'boolean', 'null'], maxLength: options.maxTextLength,
          ...(!options.formulas && { pattern: '^(?!\\s*=)' }) },
      }),
    },
    get_range: {
      description: `Read up to ${options.maxRangeCells} cells as a rectangular matrix of display strings.`,
      inputSchema: schema({ startRow: row, startCol: col, endRow: row, endCol: col }),
    },
    evaluate: {
      description: 'Evaluate a formula without storing it and return its formatted result.',
      inputSchema: schema({ formula }),
    },
    define_name: {
      description: 'Define or replace a named range or named value.',
      inputSchema: schema({ name: { type: 'string', minLength: 1, maxLength: options.maxNameLength }, formula }),
    },
  };
}

function execute(engine: SheetEngine, request: GridToolRequest, remaining: number) {
  function display(value: CellScalar | FormulaError): string {
    const result = formatValue(value);
    remaining -= result.length;
    if (remaining < 0) reject('output too large');
    return result;
  }
  switch (request.name) {
    case 'get_cell':
      return { value: display(engine.getValue(request.input)) };
    case 'set_cell': {
      const { row, col, content } = request.input;
      engine.setContent({ row, col }, content);
      return { ok: true };
    }
    case 'get_range': {
      const { startRow, startCol, endRow, endCol } = request.input;
      const rows: string[][] = [];
      for (let row = startRow; row <= endRow; row++) {
        const line: string[] = [];
        for (let col = startCol; col <= endCol; col++) line.push(display(engine.getValue({ row, col })));
        rows.push(line);
      }
      return { rows };
    }
    case 'evaluate':
      return { result: display(scalarize(engine.evaluateFormula(request.input.formula))) };
    case 'define_name':
      engine.defineName(request.input.name, request.input.formula);
      return { ok: true };
  }
}

/**
 * Read-only by default. Handlers validate and authorize each invocation,
 * including calls made directly without a dispatcher.
 */
export function createGridTools(engine: SheetEngine, options: GridToolPolicy = {}): GridTool[] {
  const grants = policy(options);
  const descriptors = metadata(grants);
  return names.filter(name => grants.allow.has(name)).map(name => Object.freeze({
    name,
    ...descriptors[name],
    handler(raw: unknown) {
      try {
        const request = checked(name, raw, grants);
        return execute(engine, request, grants.maxOutputLength);
      } catch (error) {
        reject(safeMessage(error));
      }
    },
  }));
}
