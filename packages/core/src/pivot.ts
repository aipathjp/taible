/**
 * Pivot tables — a pure, headless cross-tabulation of record data. Group rows by
 * one or more fields, columns by zero or more fields, and aggregate a value
 * field into each cell, with row/column/grand totals. Reuses {@link aggregate}.
 *
 * Operates on an array of records (`Record<string, CellValue>`); the
 * {@link matrixToRecordsForPivot}/{@link pivotToMatrix} helpers bridge to/from
 * the header+matrix shape the grid uses.
 */

import type { CellValue } from './types.js';
import { aggregate, AggregateAccumulator, type AggregateFn } from './aggregate.js';

export interface PivotConfig {
  /** Field names to group on rows (outer→inner). */
  rows: readonly string[];
  /** Field names to group on columns (outer→inner). May be empty. */
  columns: readonly string[];
  /** Field whose values are aggregated. */
  value: string;
  /** Aggregation function. */
  agg: AggregateFn;
  /** Encode group labels as JSON scalars, keeping numeric and textual keys distinct. */
  typedKeys?: boolean;
  /** Maximum distinct row groups. Omit for no limit. */
  maxRowGroups?: number;
  /** Maximum distinct column groups. Omit for no limit. */
  maxColumnGroups?: number;
  /** Maximum dense intersections, excluding totals. Omit for no limit. */
  maxCells?: number;
}

export interface PivotResult {
  rowHeaders: readonly string[];
  colHeaders: readonly string[];
  /** Distinct row-group key tuples, sorted. */
  rowKeys: string[][];
  /** Distinct column-group key tuples, sorted. */
  colKeys: string[][];
  /** `rowKeys.length × colKeys.length` aggregated values. */
  cells: (number | null)[][];
  rowTotals: (number | null)[];
  colTotals: (number | null)[];
  grandTotal: number | null;
}

/** Preserve field boundaries even when a label contains a delimiter. */
function joinKey(tuple: readonly string[]): string {
  return JSON.stringify(tuple);
}

/**
 * Order two distinct key tuples by their first differing field. Keys come from de-duped
 * maps, so they are never equal — a two-way split suffices.
 */
function compareTuples(a: readonly string[], b: readonly string[]): number {
  const i = a.findIndex((part, index) => part !== b[index]);
  return a[i]! < b[i]! ? -1 : 1;
}

function keyTuple(record: Record<string, CellValue>, fields: readonly string[], typed?: boolean): string[] {
  return fields.map((f) => {
    const v = record[f];
    if (typed) {
      if (typeof v === 'number' && !Number.isFinite(v)) throw new TypeError('Non-finite pivot group');
      return JSON.stringify(v ?? null);
    }
    return v === undefined || v === null ? '' : String(v);
  });
}

function limit(name: string, value?: number): number {
  if (value === undefined) return Infinity;
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive integer`);
  return value;
}

/** Cross-tabulate `records` per `config`. */
export function pivot(records: ReadonlyArray<Record<string, CellValue>>, config: PivotConfig): PivotResult {
  const maxRowGroups = limit('maxRowGroups', config.maxRowGroups);
  const maxColumnGroups = limit('maxColumnGroups', config.maxColumnGroups);
  const maxCells = limit('maxCells', config.maxCells);
  const rowKeyMap = new Map<string, string[]>();
  const colKeyMap = new Map<string, string[]>();
  // bucket[rowKey][colKey] -> values
  const buckets = new Map<string, Map<string, CellValue[]>>();

  for (const record of records) {
    const rTuple = keyTuple(record, config.rows, config.typedKeys);
    const cTuple = keyTuple(record, config.columns, config.typedKeys);
    const rKey = joinKey(rTuple);
    const cKey = joinKey(cTuple);
    rowKeyMap.set(rKey, rTuple);
    colKeyMap.set(cKey, cTuple);
    // Check while discovering groups, before allocating the dense cross product.
    if (rowKeyMap.size > maxRowGroups) throw new RangeError('Pivot exceeds maxRowGroups');
    if (colKeyMap.size > maxColumnGroups) throw new RangeError('Pivot exceeds maxColumnGroups');
    if (rowKeyMap.size * colKeyMap.size > maxCells) throw new RangeError('Pivot exceeds maxCells');
    let row = buckets.get(rKey);
    if (row === undefined) {
      row = new Map<string, CellValue[]>();
      buckets.set(rKey, row);
    }
    let list = row.get(cKey);
    if (list === undefined) {
      list = [];
      row.set(cKey, list);
    }
    list.push(record[config.value] ?? null);
  }

  const rowKeys = [...rowKeyMap.values()].sort(compareTuples);
  const colKeys = [...colKeyMap.values()].sort(compareTuples);

  const cells: (number | null)[][] = [];
  const rowTotals: (number | null)[] = [];
  const colAccum = colKeys.map(() => new AggregateAccumulator(config.agg));
  const overall = new AggregateAccumulator(config.agg);

  for (const rTuple of rowKeys) {
    const rKey = joinKey(rTuple);
    const bucketRow = buckets.get(rKey);
    const rowAccum = new AggregateAccumulator(config.agg);
    const line: (number | null)[] = [];
    colKeys.forEach((cTuple, j) => {
      const vals = bucketRow?.get(joinKey(cTuple)) ?? [];
      line.push(aggregate(vals, config.agg));
      for (const value of vals) {
        rowAccum.add(value);
        colAccum[j]!.add(value);
        overall.add(value);
      }
    });
    cells.push(line);
    rowTotals.push(rowAccum.value());
  }

  return {
    rowHeaders: [...config.rows],
    colHeaders: [...config.columns],
    rowKeys,
    colKeys,
    cells,
    rowTotals,
    colTotals: colAccum.map((acc) => acc.value()),
    grandTotal: overall.value(),
  };
}

/** Convert a header + row matrix into records keyed by header name. */
export function matrixToRecordsForPivot(
  header: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<CellValue>>,
): Record<string, CellValue>[] {
  return rows.map((row) => {
    const rec: Record<string, CellValue> = {};
    header.forEach((h, i) => {
      rec[h] = row[i] ?? null;
    });
    return rec;
  });
}

/**
 * Render a {@link PivotResult} as a display matrix: a header row of column-key
 * labels (+ "Total"), one body row per row-key (label cells + values + row
 * total), and a trailing totals row.
 */
export function pivotToMatrix(result: PivotResult): CellValue[][] {
  const rowDepth = result.rowHeaders.length;
  const header: CellValue[] = [
    ...result.rowHeaders,
    ...result.colKeys.map((t) => t.join(' / ')),
    'Total',
  ];
  const out: CellValue[][] = [header];

  result.rowKeys.forEach((rTuple, i) => {
    const line: CellValue[] = [...rTuple, ...result.cells[i]!, result.rowTotals[i]!];
    out.push(line);
  });

  const totalRow: CellValue[] = [
    'Total',
    ...Array.from({ length: rowDepth - 1 }, () => ''),
    ...result.colTotals,
    result.grandTotal,
  ];
  out.push(totalRow);
  return out;
}
