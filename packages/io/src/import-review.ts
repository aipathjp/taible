import { parseNumberInput } from '@ai-path/tb-core';
import { checkLimit, defaultXlsxReadLimits, resolveLimits, type XlsxReadLimits } from './import-limits.js';
import type { XlsxCell } from './xlsx.js';

export interface ImportColumn {
  header: string;
  type: 'text' | 'number' | 'date' | 'identifier';
  required?: boolean;
  unique?: boolean;
  /** Expected label in a unit or currency column. */
  unit?: string;
  /** Only include amounts whose source row carries this exact unit label. */
  totalUnit?: { col: number; value: string };
  minimum?: number;
  maximum?: number;
}

export interface ImportReviewOptions {
  /** Row zero is the header. A mismatched header disables that column's conversions. */
  columns?: readonly ImportColumn[];
  /** Apply the same logical ceilings to caller-provided or ragged tables. */
  limits?: Pick<XlsxReadLimits, 'maxRows' | 'maxColumns' | 'maxCells' | 'maxCellChars' | 'maxDecodedChars'>;
  /** Zero-based source positions, explicitly selected after reviewing suggestions. */
  corrections?: readonly { row: number; col: number }[];
  excludeRows?: readonly number[];
}

export type ImportFindingCode =
  | 'header' | 'missing' | 'duplicate' | 'leadingZero' | 'unit' | 'date' | 'type' | 'outlier' | 'numeric';
export interface ImportFinding {
  code: ImportFindingCode;
  row: number;
  col: number;
  suggested?: number;
}
export type ImportMatrix = readonly (readonly XlsxCell[])[];
export interface ImportReview {
  rows: XlsxCell[][];
  /** Original data types in each column, excluding the first row and empty values. */
  types: ('string' | 'number' | 'boolean' | 'mixed' | 'empty')[];
  counts: Partial<Record<ImportFindingCode, number>>;
  /** First 200 findings in source order, with complete totals in counts. */
  findings: ImportFinding[];
  totalFindings: number;
  corrected: number;
  excluded: number;
  totals: { col: number; before: number | null; after: number | null }[];
}

function numericSuggestion(value: XlsxCell): number | null {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFKC').trim();
  // Do not guess currency conversions or discard precision and leading zeros.
  if (!/^[+-]?[0-9,.]+$/.test(text) || /^[+-]?0\d/.test(text) || text.replace(/\D/g, '').length > 15) return null;
  return parseNumberInput(text);
}

/**
 * Diagnose an already bounded literal table. No rows are removed and no
 * value is changed by inference. Run on the same source when choices change.
 */
export function reviewImportRows(source: ImportMatrix, options: ImportReviewOptions = {}): ImportReview {
  const { columns, corrections = [], excludeRows = [] } = options;
  const bounds = resolveLimits(defaultXlsxReadLimits, options.limits ?? {});
  checkLimit('maxRows', source.length, bounds.maxRows);
  const width = source.reduce((n, line) => Math.max(n, line.length), columns?.length ?? 0);
  checkLimit('maxColumns', width, bounds.maxColumns);
  checkLimit('maxCells', source.length * width, bounds.maxCells);
  let chars = 0;
  for (const line of source) {
    for (const cell of line) {
      if (typeof cell !== 'string') continue;
      checkLimit('maxCellChars', cell.length, bounds.maxCellChars);
      checkLimit('maxDecodedChars', chars += cell.length, bounds.maxDecodedChars);
    }
  }
  const excluded = new Set(excludeRows);
  for (const row of excluded) {
    if (!Number.isSafeInteger(row) || row < 1 || row >= source.length) throw new RangeError('Invalid exclusion');
  }
  const requested = new Set(corrections.map(({ row, col }) => row + ':' + col));
  const findings: ImportFinding[] = [];
  const counts: ImportReview['counts'] = {};
  let totalFindings = 0, corrected = 0;
  const add = (code: ImportFindingCode, row: number, col: number, suggested?: number) => {
    totalFindings++;
    counts[code] = (counts[code] ?? 0) + 1;
    if (findings.length < 200) findings.push({ code, row, col, suggested });
  };
  const types = new Array<ImportReview['types'][number]>(width).fill('empty');
  const seen = new Map<number, Set<XlsxCell>>();
  const sums = new Map<number, ImportReview['totals'][number]>();
  const rules = types.map((_, col) => {
    if (!columns) return;
    const rule = columns[col];
    if (!rule || source[0]?.[col] !== rule.header) {
      add('header', 0, col);
      return;
    }
    if (rule.unique) seen.set(col, new Set());
    if (rule.type === 'number') sums.set(col, { col, before: null, after: null });
    return rule;
  });
  const rows: XlsxCell[][] = [];
  source.forEach((line, row) => {
    const keep = !excluded.has(row);
    const next = [...line];
    if (keep) rows.push(next);
    if (row === 0) return;
    for (let col = 0; col < width; col++) {
      const value = line[col] ?? null;
      const rule = rules[col];
      if (value === null || value === '') {
        if (rule?.required) add('missing', row, col);
        continue;
      }
      const type = typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number' : 'boolean';
      if (types[col] === 'empty') types[col] = type;
      else if (types[col] !== type) types[col] = 'mixed';
      if (typeof value === 'string' && /^0\d+$/.test(value)) add('leadingZero', row, col);
      if (!rule) continue;
      const known = seen.get(col);
      if (known?.has(value)) add('duplicate', row, col);
      known?.add(value);
      if (rule.unit !== undefined && value !== rule.unit) add('unit', row, col);
      if (rule.type === 'date') {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
            !Number.isFinite(Date.parse(value)) || !new Date(value).toISOString().startsWith(value)) add('date', row, col);
      } else if (rule.type === 'number') {
        const sum = sums.get(col)!;
        const inScope = !rule.totalUnit || line[rule.totalUnit.col] === rule.totalUnit.value;
        let numeric: number;
        if (typeof value === 'number') {
          numeric = value;
          if (inScope) sum.before = (sum.before ?? 0) + numeric;
        } else {
          const suggested = numericSuggestion(value);
          if (suggested === null) {
            add('type', row, col);
            continue;
          }
          add('numeric', row, col, suggested);
          numeric = suggested;
          if (keep && requested.delete(row + ':' + col)) {
            next[col] = numeric;
            corrected++;
          }
        }
        if (numeric < (rule.minimum ?? -Infinity) || numeric > (rule.maximum ?? Infinity)) add('outlier', row, col);
        if (keep && inScope && typeof next[col] === 'number') sum.after = (sum.after ?? 0) + numeric;
      } else if (typeof value !== 'string') add('type', row, col);
    }
  });
  if (requested.size) throw new RangeError('Invalid correction');
  return { rows, types, counts, findings, totalFindings, corrected, excluded: excluded.size, totals: [...sums.values()] };
}

/** Synchronous local target. Remote adapters must make version checks atomic on the server. */
export interface LocalImportTarget {
  read(): ImportMatrix;
  write(rows: ImportMatrix): void;
}

function changes(a: ImportMatrix, b: ImportMatrix): number {
  let count = 0;
  for (let r = 0; r < Math.max(a.length, b.length); r++) {
    const old = a[r] ?? [], next = b[r] ?? [];
    for (let c = 0; c < Math.max(old.length, next.length); c++) {
      if (old[c] !== next[c]) count++;
    }
  }
  return count;
}

/**
 * Capture an immutable proposal and a local baseline without writing.
 * Confirm once, re-read the baseline, then verify row count and every value.
 * A verification failure is reported separately: a write may already exist.
 */
export function planLocalImport(source: ImportMatrix, target: LocalImportTarget) {
  const original = target.read().map(row => [...row]);
  const proposed = source.map(row => [...row]);
  const changedCells = changes(original, proposed);
  let used = false;
  return {
    changedCells, previousRows: original.length, nextRows: proposed.length,
    confirm(): 'verified' | 'conflict' | 'used' | 'unverified' {
      if (used) return 'used';
      used = true;
      const current = target.read();
      if (current.length !== original.length || changes(original, current) ||
          source.length !== proposed.length || changes(source, proposed)) return 'conflict';
      if (changedCells || original.length !== proposed.length) target.write(proposed.map(row => [...row]));
      const stored = target.read();
      return stored.length === proposed.length && !changes(stored, proposed) ? 'verified' : 'unverified';
    },
  };
}
