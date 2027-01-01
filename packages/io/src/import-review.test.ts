import { expect, it } from 'vitest';
import { planLocalImport, reviewImportRows, type ImportColumn, type ImportMatrix } from './index.js';

const columns: ImportColumn[] = [
  { header: 'id', type: 'identifier', unique: true, required: true },
  { header: 'amount', type: 'number', minimum: -50, maximum: 2000 },
  { header: 'date', type: 'date' },
  { header: 'unit', type: 'text', unit: 'JPY' },
];
const source = [
  ['id', 'amount', 'date', 'unit'],
  ['001', '１,０００', '2024-02-29', 'JPY'],
  ['001', -51, '2025-02-29', 'EUR'],
  [2, 0, '2024-13-02', 'JPY'],
  ['', 2050, 43423, 'JPY'],
  [null, '2.5', 'later'],
];

it('retains original input until the caller explicitly selects conversions and exclusions', () => {
  const review = reviewImportRows(source, { columns });
  expect(review.rows).toEqual(source);
  expect(review.counts).toEqual({ leadingZero: 2, missing: 2, duplicate: 1, outlier: 2, numeric: 2, type: 1, date: 4, unit: 1 });
  expect(review.types).toEqual(['mixed', 'mixed', 'mixed', 'string']);
  expect(review.findings).toContainEqual({ row: 1, col: 1, code: 'numeric', suggested: 1000 });
  expect(review.totals).toEqual([{ col: 1, before: 1999, after: 1999 }]);
  const selected = reviewImportRows(source, { columns, corrections: [{ row: 1, col: 1 }], excludeRows: [2, 2] });
  expect(selected).toMatchObject({ excluded: 1, corrected: 1, totals: [{ before: 1999, after: 3050 }] });
  expect(selected.rows[1]?.slice(0, 2)).toEqual(['001', 1000]);
  expect(selected.rows[2]?.slice(0, 2)).toEqual([2, 0]);
  expect(source[1]?.[1]).toBe('１,０００');
  for (const row of [0, -1, 2.5, 6]) expect(() => reviewImportRows(source, { excludeRows: [row] })).toThrow('exclusion');
  for (const row of [1, 3, 20]) {
    expect(() => reviewImportRows(source, { columns, corrections: [{ row, col: 1 }], excludeRows: [1] })).toThrow('correction');
  }
});

it('flags shifted headers and never proposes guessing a code, unit, or rounded number', () => {
  expect(reviewImportRows([['name', 'extra'], ['012', true]], { columns: columns.slice(1, 2) }))
    .toMatchObject({ counts: { header: 2, leadingZero: 1 }, types: ['string', 'boolean'], totals: [] });
  const data = [['amount'], ['012'], ['USD 1'], ['1234567890123456'], [false], ['9'], [-10]];
  expect(reviewImportRows(data, { columns: [{ header: 'amount', type: 'number' }] }))
    .toMatchObject({ counts: { type: 4, numeric: 1, leadingZero: 1 }, totals: [{ before: -10, after: -10 }] });
  const blank = reviewImportRows([['amount'], [null]], { columns: [columns[1]!] });
  expect(blank).toMatchObject({ types: ['empty'], totals: [{ before: null, after: null }] });
  expect(reviewImportRows([['id'], ...Array.from({ length: 211 }, () => ['001'])]))
    .toMatchObject({ totalFindings: 211, findings: { length: 200 } });
  expect(reviewImportRows([]).rows).toEqual([]);
});

it('only writes after confirmation and verifies every persisted value and shape', () => {
  let storage: ImportMatrix = [[1, 2], [3]];
  let writes = 0;
  const target = {
    read: () => storage,
    write(rows: ImportMatrix) { writes++; storage = rows; },
  };
  const plan = planLocalImport([[1, 0]], target);
  expect(plan).toMatchObject({ previousRows: 2, nextRows: 1, changedCells: 2 });
  expect(writes).toBe(0);
  expect(plan.confirm()).toBe('verified');
  expect(plan.confirm()).toBe('used');
  expect(planLocalImport([[1, 0]], target).confirm()).toBe('verified');
  expect(writes).toBe(1);
  expect(storage).toEqual([[1, 0]]);
  expect(planLocalImport([[1, 0], []], target).confirm()).toBe('verified');
  expect(planLocalImport([['A']], { read: target.read, write() { storage = []; } }).confirm()).toBe('unverified');
  expect(planLocalImport([[5]], { read: target.read, write() { storage = [['5']]; } }).confirm()).toBe('unverified');
  expect(writes).toBe(2);
});

it('refuses changes to either the proposed or stored snapshot, without retrying a stale plan', () => {
  const data = [[1]];
  const before = [[0]];
  const target = { read: () => before, write() { throw Error('unexpected write'); } };
  for (const side of [data, before]) {
    const plan = planLocalImport(data, target);
    side[0]![0] = 3;
    expect(plan.confirm()).toBe('conflict');
    expect(plan.confirm()).toBe('used');
    const next = planLocalImport(data, target);
    side.push([4]);
    expect(next.confirm()).toBe('conflict');
  }
});

it('keeps mismatched units visible while scoping the comparison to one currency', () => {
  const review = reviewImportRows(source, {
    columns: [columns[0]!, { ...columns[1]!, totalUnit: { col: 3, value: 'JPY' } }, columns[2]!, columns[3]!],
    corrections: [{ row: 1, col: 1 }],
  });
  expect(review.rows[2]?.[3]).toBe('EUR');
  expect(review.totals).toEqual([{ col: 1, before: 2050, after: 3050 }]);
});

it('bounds the dense inspection area and strings before examining a ragged source', () => {
  const ragged = [['name', 'id'], ['abc']];
  const limits = { maxRows: 2, maxColumns: 2, maxCells: 4, maxCellChars: 4, maxDecodedChars: 9 };
  expect(reviewImportRows(ragged, { limits }).rows).toEqual(ragged);
  for (const [key, value] of Object.entries(limits)) {
    expect(() => reviewImportRows(ragged, { limits: { [key]: value - 1 } })).toThrow(key);
  }
});
