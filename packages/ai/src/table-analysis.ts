import { pivot, type CellValue, type PivotResult } from '@ai-path/tb-core';
import { check, ownValue, plan, policy, record, type TableAnalysisPlan, type TableProposalScope } from './table-policy.js';

/** Local budgets can tighten the built-in ceilings. A proposal cannot set any of them. */
const ceilings = { maxRows: 250_000, maxRowGroups: 5_000, maxColumnGroups: 256, maxCells: 100_000 };
export type TableAnalysisLimits = Partial<typeof ceilings>;

export interface TableAnalysis {
  /** A display-ready cross-tab computed from the supplied records. */
  readonly pivot: PivotResult;
  /** Typed dimensions behind the display labels, in the same order. */
  readonly rowKeys: readonly (readonly CellValue[])[];
  readonly colKeys: readonly (readonly CellValue[])[];
  /** Original zero-based row positions. Omit either index for a subtotal, or both for the grand total. */
  details(row?: number, col?: number): number[];
}

function budgets(value: TableAnalysisLimits) {
  const result = { ...ceilings };
  const input = record(value, Object.keys(result));
  for (const key of Object.keys(input) as (keyof TableAnalysisLimits)[]) {
    const n = input[key];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0 || n > ceilings[key]) {
      throw new RangeError(`Invalid table analysis limit ${key}`);
    }
    result[key] = n;
  }
  return result;
}

/** Read only the fields used by this plan. Never copy an entire application record. */
function project(
  input: readonly Record<string, CellValue>[],
  config: TableAnalysisPlan,
  maxRows: number,
) {
  check(Array.isArray(input), 'records');
  if (input.length > maxRows) throw new RangeError('Table analysis exceeds maxRows');
  const fields = new Set([...config.rows, ...config.columns, config.value]);
  const rows: Record<string, CellValue>[] = [];
  for (let i = 0; i < input.length; i++) {
    const source = ownValue(input, String(i));
    check(typeof source === 'object' && source !== null && !Array.isArray(source), 'record');
    const row: Record<string, CellValue> = Object.create(null);
    for (const field of fields) {
      const value = ownValue(source, field);
      check(
        (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean' ||
        (typeof value === 'string' && value.length <= 512 && value.trim().length > 0),
        'cell',
      );
      if (field === config.value && config.agg !== 'count') check(typeof value === 'number', 'numeric measure');
      row[field] = value;
    }
    rows.push(row);
  }
  return rows;
}

/** Build the lookup from the same typed tuples used by the pivot, without joining labels. */
function groups(records: Record<string, CellValue>[], fields: readonly string[], encoded: string[][]) {
  const typed = encoded.map(keys => keys.map(k => JSON.parse(k) as CellValue));
  const positions = new Map(typed.map((keys, i) => [JSON.stringify(keys), i]));
  const indices = records.map(row => positions.get(JSON.stringify(fields.map(field => row[field])))!);
  const display = typed.map(keys => keys.map(String));
  const distinct = new Set(display.map(keys => JSON.stringify(keys)));
  // Preserve explicit quotes when e.g. the string "1" and the number 1 occur together.
  return { typed, indices, labels: distinct.size === display.length ? display : encoded };
}

function finite(value: number | null): void {
  if (value !== null && !Number.isFinite(value)) throw new RangeError('Table aggregation overflow');
}

/**
 * Compute a local, traceable result without a model call. The caller supplies
 * only authorized records, in the exact order to use for details. Missing or
 * blank inputs are rejected instead of silently dropping contributors.
 */
export function analyzeTable(
  records: readonly Record<string, CellValue>[],
  requested: TableAnalysisPlan,
  scope: TableProposalScope,
  limits: TableAnalysisLimits = {},
): TableAnalysis {
  const config = plan(requested, policy(scope));
  const { maxRows, ...bounds } = budgets(limits);
  const input = project(records, config, maxRows);
  const result = pivot(input, { ...config, ...bounds, typedKeys: true });
  finite(result.grandTotal);
  result.rowTotals.forEach(finite);
  result.colTotals.forEach(finite);
  for (const line of result.cells) line.forEach(finite);

  const rows = groups(input, config.rows, result.rowKeys);
  const cols = groups(input, config.columns, result.colKeys);
  const rowCount = rows.typed.length;
  const colCount = cols.typed.length;
  return {
    pivot: { ...result, rowKeys: rows.labels, colKeys: cols.labels },
    rowKeys: rows.typed,
    colKeys: cols.typed,
    details(row?: number, col?: number): number[] {
      if (row !== undefined && (!Number.isInteger(row) || row < 0 || row >= rowCount)) throw new RangeError('Invalid row');
      if (col !== undefined && (!Number.isInteger(col) || col < 0 || col >= colCount)) throw new RangeError('Invalid column');
      const matches: number[] = [];
      for (let i = 0; i < rows.indices.length; i++) {
        if ((row === undefined || row === rows.indices[i]) && (col === undefined || col === cols.indices[i])) {
          matches.push(i);
        }
      }
      return matches;
    },
  };
}
