/**
 * SheetEngine — the public facade tying parsing, evaluation, and the dependency
 * graph together into an incrementally-recalculating spreadsheet.
 *
 * `setContent(addr, raw)` accepts a literal or a `=formula` string. The engine
 * parses formulas, registers their precedents, and recomputes exactly the set
 * of cells transitively affected by the change — in topological order — marking
 * any cell caught in a circular reference as `#CYCLE!`.
 *
 * ## Dynamic arrays (spill)
 *
 * When a formula evaluates to a multi-cell array (a {@link Matrix} larger than
 * 1×1) the anchor cell displays the top-left value and the remaining values
 * "spill" into the adjacent cells below/right. Spilled cells are not real
 * entries; reads resolve them through a {@link spillMap} pointing back at the
 * owning anchor. If any spill target already holds its own content, the anchor
 * instead reports `#SPILL!` and nothing spills. Spilled cells depend on their
 * anchor in the dependency graph, so formulas referencing a spilled cell
 * recalculate when the anchor's array changes.
 */

import { addressKey, toA1, type CellAddress } from '@ai-path/tb-core';
import type { AstNode } from './ast.js';
import { parseFormula } from './parser.js';
import { expandStructuredRefs } from './structured-refs.js';
import { evaluate, type EvalContext, type FunctionRegistry } from './evaluator.js';
import { createDefaultFunctions } from './functions.js';
import { extractReferences } from './references.js';
import { DependencyGraph, splitCycleRemainder, topoSort } from './dependency-graph.js';
import { FormulaError, CYCLE, REF, SPILL } from './errors.js';
import type { CellScalar, FormulaValue, Matrix } from './values.js';
import { scalarize } from './evaluator.js';
import { NameRegistry } from './names.js';

export type CellContent = CellScalar;

/**
 * Parse a formula body, returning the AST or a `#ERROR!` value. `parseFormula`
 * only throws `ParseError`/`LexError` (both `Error` subclasses), so a single
 * catch with no instanceof discrimination covers every failure.
 */
function tryParse(body: string): AstNode | FormulaError {
  try {
    return parseFormula(body);
  } catch (err) {
    return new FormulaError('#ERROR!', (err as Error).message);
  }
}

interface FormulaEntry {
  /** Parsed formula AST, or null if parsing or access checks failed. */
  formula: AstNode | null;
  /** Original formula source (without `=`), for round-tripping. */
  source: string;
  /** Last computed value (the anchor/top-left value for a spilling array). */
  value: CellScalar | FormulaError;
  /** The spilled array when this cell anchors a multi-cell result, else null. */
  spill: Matrix | null;
  /** Keys this cell currently spills into (excludes the anchor itself). */
  spillKeys: string[];
  /** Formula references without any extra watches for occupied targets. */
  blockedRefs?: ReadonlySet<string>;
}

/** First value and spill owner before a cell changed in this recalculation. */
interface PreviousCell {
  value: CellScalar | FormulaError;
  anchor?: string;
}

function remember(before: Map<string, PreviousCell>, key: string, previous: PreviousCell): void {
  if (!before.has(key)) before.set(key, previous);
}

/** Where a spilled (non-anchor) cell gets its value from. */
interface SpillTarget {
  /** Key of the anchor cell whose array produced this value. */
  anchor: string;
  /** Row offset within the anchor's array. */
  r: number;
  /** Column offset within the anchor's array. */
  c: number;
}

export type FormulaPolicy = 'allow' | 'literal';

export interface FormulaAccess {
  /** Physical columns allowed to contain expressions. Everything else is literal. */
  columns: readonly number[];
  /** Inclusive, zero-based physical rectangles. Each reference must fit one. */
  ranges: readonly { top: number; left: number; bottom: number; right: number }[];
}

function compileAccess(access: FormulaAccess) {
  const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const columns = new Set(access.columns);
  const ranges = access.ranges.map(({ top, left, bottom, right }) => {
    if (![top, left, bottom, right].every(valid) || bottom < top || right < left) {
      throw new TypeError('Invalid formula reference range');
    }
    return { top, left, bottom, right };
  });
  if (![...columns].every(valid)) throw new TypeError('Invalid formula column');
  const inside = (cell: CellAddress, area: typeof ranges[number]) =>
    cell.row >= area.top && cell.row <= area.bottom && cell.col >= area.left && cell.col <= area.right;
  // Validate the expanded syntax tree before dependency extraction. This
  // includes unexecuted branches and ranges too large for expansion.
  function permits(node: AstNode): boolean {
    switch (node.kind) {
      case 'name': return false;
      case 'reference': return ranges.some(area => inside(node.ref, area));
      case 'range': return ranges.some(area => inside(node.start, area) && inside(node.end, area));
      case 'unary': return permits(node.operand);
      case 'binary': return permits(node.left) && permits(node.right);
      case 'call': return node.args.every(permits);
      default: return true;
    }
  }
  return { columns, permits };
}

export interface SheetEngineOptions {
  /** Restrict formulas to specified columns and inputs. Implies literal mode
   * for all other columns. Names and multi-cell spills are disabled. */
  formulaAccess?: FormulaAccess;
  /**
   * 'literal' stores leading '=' in cell data as text. Explicit calculation
   * APIs such as evaluateFormula remain available. Defaults to 'allow'.
   */
  formulaPolicy?: FormulaPolicy;
  functions?: FunctionRegistry;
  maxRangeCells?: number;
}

/** A named table for structured references: data top-left + column headers. */
export interface TableDef {
  /** Row of the first data cell (header row excluded). */
  row: number;
  /** Column of the first data cell. */
  col: number;
  /** Number of data rows. */
  rowCount: number;
  /** Column headers in left-to-right order. */
  headers: string[];
}

/** Parse a `"row,col"` cell key back into numeric coordinates. */
function parseKey(key: string): { row: number; col: number } {
  const comma = key.indexOf(',');
  return { row: Number(key.slice(0, comma)), col: Number(key.slice(comma + 1)) };
}

/** Is `value` a multi-cell array (larger than a single 1×1 matrix)? */
function isSpillingArray(value: FormulaValue): value is Matrix {
  return Array.isArray(value) && (value.length > 1 || (value[0]?.length ?? 0) > 1);
}

export class SheetEngine {
  readonly #formulaPolicy: FormulaPolicy;
  readonly #access?: ReturnType<typeof compileAccess>;

  allowsFormula(physicalCol: number): boolean {
    return this.#formulaPolicy === 'allow' || this.#access?.columns.has(physicalCol) === true;
  }

  private parseExpression(body: string): AstNode | FormulaError {
    const parsed = tryParse(this.expand(body));
    if (this.#access && !FormulaError.is(parsed) && !this.#access.permits(parsed)) return REF;
    return parsed;
  }

  /** Chosen when the engine is created, shared by all cell writes. */
  get formulaPolicy(): FormulaPolicy {
    return this.#formulaPolicy;
  }

  // Disjoint stores: ordinary data needs neither an AST nor spill bookkeeping.
  private readonly literals = new Map<string, NonNullable<CellScalar>>();
  private readonly formulas = new Map<string, FormulaEntry>();
  private graph = new DependencyGraph();
  private readonly functions: FunctionRegistry;
  private readonly maxRangeCells: number;
  private readonly names = new NameRegistry();
  private readonly evalContext: EvalContext;
  /** Maps each spilled (non-anchor) cell key to its source array slot. */
  private readonly spillMap = new Map<string, SpillTarget>();
  /** Named tables for structured references, keyed by upper-cased name. */
  private readonly tables = new Map<string, TableDef>();

  constructor(options: SheetEngineOptions = {}) {
    const { formulaAccess, formulaPolicy = formulaAccess === undefined ? 'allow' : 'literal' } = options;
    if (formulaAccess !== undefined) {
      if (formulaPolicy !== 'literal') throw new TypeError('Use literal mode with formula access');
      this.#access = compileAccess(formulaAccess);
    }
    if (formulaPolicy !== 'allow' && formulaPolicy !== 'literal') {
      throw new TypeError('Invalid formula policy');
    }
    this.#formulaPolicy = formulaPolicy;
    this.functions = options.functions ?? createDefaultFunctions();
    this.maxRangeCells = options.maxRangeCells ?? 1_000_000;
    this.evalContext = {
      functions: this.functions,
      getCell: (ref) => this.getValue({ row: ref.row, col: ref.col }),
      getName: (name) => this.resolveName(name),
    };
  }

  /** Start a new sheet on this engine, retaining its formula policy,
   * registered functions, names and tables. No old references are evaluated. */
  protected resetCells(): void {
    this.literals.clear();
    this.formulas.clear();
    this.spillMap.clear();
    this.graph = new DependencyGraph();
  }

  /**
   * Define (or redefine) a named range / named value. The formula body may be a
   * range (`A1:B3`), an expression (`=A1*2`), or a bare literal (`3.14`). Names
   * are case-insensitive. A formula that fails to parse is surfaced as an error
   * when the name is referenced.
   */
  defineName(name: string, formula: string): void {
    this.names.define(name, formula);
  }

  /** Remove a defined name. Returns true if it existed, false otherwise. */
  removeName(name: string): boolean {
    return this.names.remove(name);
  }

  /** List all defined names, normalised to upper case. */
  getNames(): string[] {
    return this.names.list();
  }

  /** Define (or replace) a table for `Table[Column]` structured references. */
  defineTable(name: string, def: TableDef): void {
    this.tables.set(name.toUpperCase(), { ...def, headers: [...def.headers] });
  }

  /** Remove a defined table. Returns true if it existed. */
  removeTable(name: string): boolean {
    return this.tables.delete(name.toUpperCase());
  }

  /** List defined table names (upper-cased). */
  getTables(): string[] {
    return [...this.tables.keys()];
  }

  /** Resolve `Table[Column]` to an A1 range string, or null when unknown. */
  private resolveTableRange(table: string, column: string): string | null {
    const def = this.tables.get(table.toUpperCase());
    if (def === undefined) {
      return null;
    }
    const ci = def.headers.findIndex((h) => h.toLowerCase() === column.toLowerCase());
    if (ci === -1 || def.rowCount <= 0) {
      return null;
    }
    const col = def.col + ci;
    const top = toA1({ row: def.row, col });
    const bottom = toA1({ row: def.row + def.rowCount - 1, col });
    return `${top}:${bottom}`;
  }

  /** Expand any structured references in a formula body to A1 ranges. */
  private expand(body: string): string {
    return expandStructuredRefs(body, (t, c) => this.resolveTableRange(t, c));
  }

  /**
   * Resolve a defined name to a {@link FormulaValue} by evaluating its stored
   * formula in this engine's context. Ranges yield a {@link Matrix},
   * expressions yield a scalar, and a stored parse error propagates. Returns
   * undefined for an unknown name so the evaluator emits `#NAME?`.
   */
  private resolveName(name: string): FormulaValue | undefined {
    const entry = this.names.lookup(name);
    if (entry === undefined) {
      return undefined;
    }
    if (FormulaError.is(entry)) {
      return entry;
    }
    return evaluate(entry, this.evalContext);
  }

  /**
   * Set a cell's content. A leading `=` starts a formula in authorized columns.
   * Returns the set of cell keys whose value changed (including this one).
   */
  setContent(address: CellAddress, raw: CellContent): Set<string> {
    const key = addressKey(address);
    const isFormula = typeof raw === 'string' && raw.length > 1 && raw.startsWith('=') &&
      this.allowsFormula(address.col);

    const existing = this.formulas.get(key);
    // Remove stale ownership edges before parsing the replacement: its formula
    // may legitimately read an address previously occupied by this array.
    const released = existing?.spill ? this.clearSpill(existing) : undefined;

    if (isFormula) {
      // Keep the unexpanded source for round-tripping, including parse errors.
      const source = raw.slice(1);
      const parsed = this.parseExpression(source);
      const failed = FormulaError.is(parsed);
      this.literals.delete(key);
      this.formulas.set(key, {
        source,
        formula: failed ? null : parsed,
        value: failed ? parsed : null,
        spill: null,
        spillKeys: [],
      });
      if (failed) this.graph.clear(key);
      else this.graph.setPrecedents(key, extractReferences(parsed, { maxRangeCells: this.maxRangeCells }));
    } else {
      if (raw === null) this.literals.delete(key);
      else this.literals.set(key, raw);

      // A direct write is always reported, including a repeated value or an
      // empty cell. Blocked arrays watch their targets through reverse edges.
      if (this.formulas.size === 0 || (
        existing === undefined && !this.spillMap.has(key) && this.graph.getDependents(key).size === 0
      )) {
        return new Set<string>().add(key);
      }
      this.formulas.delete(key);
      this.graph.clear(key);
    }

    return this.recompute(key, released);
  }

  /** Read the current computed value of a cell (resolving spilled cells). */
  getValue(address: CellAddress): CellScalar | FormulaError {
    return this.valueAt(addressKey(address));
  }

  private valueAt(key: string): CellScalar | FormulaError {
    const literal = this.literals.get(key);
    if (literal !== undefined) return literal;
    const entry = this.formulas.get(key);
    if (entry !== undefined) {
      return entry.value;
    }
    const target = this.spillMap.get(key);
    if (target !== undefined) {
      // Invariant: a spillMap entry always points at a live anchor whose
      // `spill` matrix holds the indexed slot (set/cleared in lockstep).
      return this.formulas.get(target.anchor)!.spill![target.r]![target.c]!;
    }
    return null;
  }

  /** Read the original input of a cell: `=formula` or its literal. */
  getContent(address: CellAddress): CellContent {
    const key = addressKey(address);
    const entry = this.formulas.get(key);
    return entry === undefined ? this.literals.get(key) ?? null : `=${entry.source}`;
  }

  /** Parse and evaluate a one-off formula without storing it. */
  evaluateFormula(body: string): FormulaValue {
    const trimmed = body.startsWith('=') ? body.slice(1) : body;
    const parsed = this.parseExpression(trimmed);
    return FormulaError.is(parsed) ? parsed : evaluate(parsed, this.evalContext);
  }

  /** Detach a spill and retain its previous membership and values for diffing. */
  private clearSpill(entry: FormulaEntry): Map<string, PreviousCell> {
    const removed = new Map<string, PreviousCell>();
    for (const k of entry.spillKeys) {
      const slot = this.spillMap.get(k)!;
      removed.set(k, { anchor: slot.anchor, value: entry.spill![slot.r]![slot.c]! });
      this.spillMap.delete(k);
      // Writing a formula into a slot already replaced its ownership edge
      // with the new formula's own references. Keep those references intact.
      if (!this.formulas.has(k)) this.graph.clear(k);
    }
    entry.spillKeys = [];
    entry.spill = null;
    return removed;
  }

  private recompute(key: string, before = new Map<string, PreviousCell>()): Set<string> {
    // Former slots and the direct write are one dependency frontier. Readers
    // of a withdrawn slot must run even when the replacement doesn't spill.
    let frontier = [key, ...before.keys()];
    const held = new Set<string>();
    const maxRounds = this.size + 3;
    for (let round = 0; frontier.length > 0 && round <= maxRounds; round++) {
      frontier = this.recomputeRound(frontier, before, held);
    }

    // Always report the write. For everything else compare final values and
    // ownership, excluding stable overlaps and transient intermediate changes.
    const changed = new Set<string>().add(key);
    for (const [k, old] of before) {
      if (old.anchor !== this.spillMap.get(k)?.anchor || !valuesEqual(old.value, this.valueAt(k))) {
        changed.add(k);
      }
    }
    return changed;
  }

  /**
   * One recompute pass. Evaluates all affected formula cells in topological
   * order and returns the spilled-cell keys whose membership or value changed
   * (the seeds for the next round).
   */
  private recomputeRound(seeds: string[], before: Map<string, PreviousCell>, held: Set<string>): string[] {
    // A write to a spilled cell must re-run its anchor to detect (un)blocking.
    const expanded = new Set<string>(seeds);
    for (const s of seeds) {
      const target = this.spillMap.get(s);
      if (target !== undefined) {
        expanded.add(target.anchor);
      }
    }

    const affected = this.graph.collectAffected(expanded);
    // Order formula cells; spilled-cell placeholders are included so a
    // dependent of a spilled cell is sequenced after that cell's anchor.
    const nodes = [...affected].filter(
      (k) => !held.has(k) && ((this.formulas.get(k)?.formula ?? null) !== null || this.spillMap.has(k)),
    );
    // Occupancy watches wake a blocked anchor but are not value references.
    // A blocker can safely read the anchor without creating a circular formula.
    const precedents = (k: string) => this.formulas.get(k)?.blockedRefs ?? this.graph.getPrecedents(k);
    const { order, cyclic: blocked } = topoSort(nodes, precedents);
    // Only a blocked graph needs a component search. Snapshot its ordering
    // before evaluating any formulas that could move spill edges.
    const remainder = blocked.size === 0 ? null : splitCycleRemainder(blocked, precedents);

    const spillDelta: string[] = [];
    for (const key of order) {
      this.evaluateCell(key, before, spillDelta);
    }
    if (!remainder) return spillDelta;
    const { cyclic } = remainder;
    // Stop an array that reads its own output from recreating the cycle
    // after withdrawal. Formulas reading the freed slots still need to run.
    for (const key of cyclic) {
      const entry = this.formulas.get(key);
      if (entry?.spill && this.graph.collectAffected(entry.spillKeys).has(key)) held.add(key);
    }
    for (const key of cyclic) {
      const entry = this.formulas.get(key);
      if (entry === undefined) continue;
      // The old top-left value may already be a propagated #CYCLE! even
      // while other slots of its array are still live.
      if (entry.spill) {
        for (const [k, old] of this.clearSpill(entry)) {
          remember(before, k, old);
          spillDelta.push(k);
        }
      }
      if (!valuesEqual(entry.value, CYCLE)) {
        remember(before, key, { value: entry.value });
        entry.value = CYCLE;
      }
    }
    // Normal error propagation, IFERROR and array evaluation all apply
    // outside the cycle, even when the dependents were registered first.
    for (const key of remainder.order) this.evaluateCell(key, before, spillDelta);
    return spillDelta;
  }

  /**
   * Evaluate one formula cell, applying or clearing its spill and recording
   * original values into `before` and spill-membership changes into `spillDelta`.
   * Non-formula keys (literal cells and spilled placeholders) are skipped.
   */
  private evaluateCell(key: string, before: Map<string, PreviousCell>, spillDelta: string[]): void {
    const entry = this.formulas.get(key);
    if (entry === undefined || entry.formula === null) {
      return;
    }

    // Reset to the formula's pure precedents, dropping any watch edges added by
    // a prior blocked spill so a successful re-spill cannot form a false cycle
    // with its own (target → anchor) edges.
    const refs = entry.blockedRefs ?? this.graph.getPrecedents(key);
    if (entry.blockedRefs) delete entry.blockedRefs;
    this.graph.setPrecedents(key, refs);

    const raw = evaluate(entry.formula, this.evalContext);

    const oldSlots = this.clearSpill(entry);
    const newValue = isSpillingArray(raw)
      ? this.#access ? SPILL : this.applySpill(key, entry, raw, refs)
      : scalarize(raw);
    const previous = entry.value;
    entry.value = newValue;
    if (!valuesEqual(previous, newValue)) remember(before, key, { value: previous });

    for (const [k, old] of oldSlots) {
      if (!this.spillMap.has(k)) {
        remember(before, k, old);
        spillDelta.push(k);
      }
    }
    for (const k of entry.spillKeys) {
      const old = oldSlots.get(k);
      if (old === undefined || !valuesEqual(old.value, this.valueAt(k))) {
        remember(before, k, old ?? { value: null });
        spillDelta.push(k);
      }
    }
  }

  /**
   * Spill `matrix` from the anchor at `key`. Returns the top-left value on
   * success, or `#SPILL!` (leaving `entry.spill` null) when any target cell is
   * already occupied by its own content or another anchor's spill. On a block,
   * the anchor is made to depend on the obstructed region (in addition to its
   * formula `refs`) so that clearing the obstruction re-triggers the spill.
   */
  private applySpill(
    key: string,
    entry: FormulaEntry,
    matrix: Matrix,
    refs: ReadonlySet<string>,
  ): CellScalar | FormulaError {
    const { row, col } = parseKey(key);
    const rows = matrix.length;
    // isSpillingArray guarantees a non-empty first row.
    const cols = matrix[0]!.length;

    // Enumerate the intended target region (everything but the anchor itself).
    const region: { key: string; r: number; c: number }[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === 0 && c === 0) {
          continue;
        }
        region.push({ key: `${row + r},${col + c}`, r, c });
      }
    }

    // Blockage: any target already holding its own content or owned by another
    // anchor's spill. Own old spill was cleared, so it does not self-block.
    const blocked = region.some(({ key: tkey }) => {
      const owner = this.spillMap.get(tkey);
      return this.literals.has(tkey) || this.formulas.has(tkey) || (owner !== undefined && owner.anchor !== key);
    });
    if (blocked) {
      // Watch the whole intended region so clearing the obstruction re-spills.
      entry.blockedRefs = refs;
      this.graph.setPrecedents(key, [...refs, ...region.map((t) => t.key)]);
      return SPILL;
    }

    // Register the spill: each target reads from (depends on) the anchor.
    entry.spill = matrix;
    for (const { key: tkey, r, c } of region) {
      this.spillMap.set(tkey, { anchor: key, r, c });
      this.graph.setPrecedents(tkey, [key]);
      entry.spillKeys.push(tkey);
    }

    // Anchor displays the top-left value (defined whenever the array spills).
    return matrix[0]![0]!;
  }

  /** Number of stored (non-empty) cells. */
  get size(): number {
    return this.literals.size + this.formulas.size;
  }
}

function valuesEqual(a: CellScalar | FormulaError, b: CellScalar | FormulaError): boolean {
  if (FormulaError.is(a) || FormulaError.is(b)) {
    return FormulaError.is(a) && FormulaError.is(b) && a.type === b.type;
  }
  return Object.is(a, b);
}
