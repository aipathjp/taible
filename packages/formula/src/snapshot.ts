/**
 * Bounded jobs over an authorized, literal snapshot. Never reinterpret cell
 * strings as formulas. Run these in a dedicated worker for a hard deadline,
 * especially with caller-selected regular expressions.
 */
import type { AstNode } from './ast.js';
import { FormulaError } from './errors.js';
import { evaluate, scalarize, type FunctionImpl } from './evaluator.js';
import { createDefaultFunctions } from './functions.js';
import { tokenize } from './lexer.js';
import { Parser } from './parser.js';
import { toNumber, type CellScalar } from './values.js';

export type LiteralSnapshot = readonly (readonly CellScalar[])[];
export const defaultSnapshotLimits = Object.freeze({
  maxFormulaChars: 4096, maxDepth: 64, maxEdges: 100_000, maxVisits: 100_000,
  maxArrayCells: 100_000, maxTextChars: 4_000_000,
  maxPatternChars: 256, maxSearchCells: 250_000, maxMatches: 10_000,
});
export type SnapshotLimits = Partial<Record<keyof typeof defaultSnapshotLimits, number>>;

export class SnapshotLimitError extends RangeError {
  constructor(readonly limit: keyof SnapshotLimits, readonly maximum: number) {
    super('Snapshot exceeded ' + limit + ' (' + maximum + ')');
    this.name = 'SnapshotLimitError';
  }
}

function budget(options: SnapshotLimits) {
  const limits: Required<SnapshotLimits> = { ...defaultSnapshotLimits };
  for (const key of Object.keys(limits) as (keyof SnapshotLimits)[]) {
    const value = options[key] ?? limits[key];
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid ' + key);
    limits[key] = value;
  }
  return (key: keyof SnapshotLimits, count: number) => {
    if (!Number.isSafeInteger(count) || count > limits[key]) throw new SnapshotLimitError(key, limits[key]);
  };
}

// The bounded evaluator deliberately omits volatile, custom and unbounded
// string/array generators. Ranges and SEQUENCE are charged before allocation.
const safeNames = [
  'SUM', 'COUNT', 'COUNTA', 'MIN', 'MAX', 'AVERAGE', 'MEDIAN', 'ABS', 'ROUND', 'ROUNDUP', 'ROUNDDOWN',
  'INT', 'MOD', 'SQRT', 'IF', 'IFERROR', 'AND', 'OR', 'NOT', 'LEN', 'LEFT', 'RIGHT', 'UPPER', 'LOWER',
];
const builtins = createDefaultFunctions();
const safeFunctions = new Map(safeNames.map(name => [name, builtins.get(name)!]));

export interface SnapshotCalculation {
  /** Top-left value of the expression. Formula errors are never thrown as budget failures. */
  value: CellScalar;
  error?: string;
  edges: number;
  visits: number;
  arrayCells: number;
}

/** Count syntactic references even in unvisited branches, but only charge real reads as visits. */
export function calculateSnapshot(
  rows: LiteralSnapshot, expression: string, limits: SnapshotLimits = {},
): SnapshotCalculation {
  const check = budget(limits);
  check('maxFormulaChars', expression.length);
  let edges = 0, visits = 0, arrayCells = 0, chars = 0;
  const array = (count: number) => check('maxArrayCells', arrayCells += count);
  function inspect(node: AstNode, depth: number): void {
    check('maxDepth', depth);
    switch (node.kind) {
      case 'reference':
        check('maxEdges', ++edges);
        break;
      case 'range': {
        const { start, end } = node;
        // A rounded endpoint could cause an incrementing range loop never to terminate.
        if (!Number.isSafeInteger(Math.max(start.row, end.row))) throw new SyntaxError();
        const area = (Math.abs(start.row - end.row) + 1) * (Math.abs(start.col - end.col) + 1);
        check('maxEdges', edges += area);
        array(area);
        break;
      }
      case 'binary':
        inspect(node.left, depth + 1);
        inspect(node.right, depth + 1);
        break;
      case 'unary': inspect(node.operand, depth + 1); break;
      case 'call': node.args.forEach(arg => inspect(arg, depth + 1)); break;
    }
  }

  const sequence: FunctionImpl = (args, run, ctx) => {
    const inputs = [...args];
    const dimensions = [1, 1];
    for (let i = 0; i < Math.min(args.length, 2); i++) {
      const size = toNumber(scalarize(run(args[i]!)));
      if (FormulaError.is(size)) return size;
      dimensions[i] = Math.max(0, Math.trunc(size));
      inputs[i] = { kind: 'number', value: size }; // consume each argument exactly once
    }
    array(dimensions[0]! * dimensions[1]!);
    return builtins.get('SEQUENCE')!(inputs, run, ctx);
  };
  try {
    const tokens = tokenize(expression.replace(/^=/, ''));
    let nesting = 0;
    for (const token of tokens) {
      if (token.type === 'lparen') check('maxDepth', ++nesting);
      if (token.type === 'rparen') nesting--;
    }
    const node = new Parser(tokens).parse();
    inspect(node, 1);
    const functions = new Map(safeFunctions);
    functions.set('SEQUENCE', sequence);
    const result = scalarize(evaluate(node, {
      getCell({ row, col }) {
        check('maxVisits', ++visits);
        const cell = rows[row]?.[col] ?? null;
        if (typeof cell === 'string') check('maxTextChars', chars += cell.length);
        return cell;
      },
      functions,
    }));
    if (FormulaError.is(result)) return { value: null, error: result.type, edges, visits, arrayCells };
    return { value: result, edges, visits, arrayCells };
  } catch (error) {
    if (error instanceof SnapshotLimitError) throw error;
    if (error instanceof RangeError) throw new SnapshotLimitError('maxDepth', limits.maxDepth ?? defaultSnapshotLimits.maxDepth);
    return { value: null, error: '#ERROR!', edges, visits, arrayCells };
  }
}

export interface SnapshotSearchOptions extends SnapshotLimits {
  /** Explicit opt-in only. Use a terminable worker to enforce a wall-clock deadline. */
  regex?: boolean;
}

/** Search exactly the supplied window. Never return partial matches on exhaustion. */
export function searchSnapshot(
  rows: LiteralSnapshot, pattern: string, options: SnapshotSearchOptions = {},
): { row: number; col: number }[] {
  const check = budget(options);
  check('maxPatternChars', pattern.length);
  let cells = 0, chars = 0;
  for (const row of rows) check('maxSearchCells', cells += Math.max(1, row.length));
  if (!pattern) return [];
  let regex: RegExp | undefined;
  if (options.regex === true) {
    try { regex = new RegExp(pattern, 'u'); }
    catch { throw new SyntaxError('Invalid search pattern'); }
  }
  const matches: { row: number; col: number }[] = [];
  rows.forEach((line, row) => line.forEach((value, col) => {
    const text = String(value ?? '');
    check('maxTextChars', chars += text.length);
    if (regex ? regex.test(text) : text.includes(pattern)) {
      check('maxMatches', matches.length + 1);
      matches.push({ row, col });
    }
  }));
  return matches;
}
