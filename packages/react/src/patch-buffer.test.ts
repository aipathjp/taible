import { describe, expect, it } from 'vitest';
import { GridController, type CellCommitEvent } from './controller.js';
import { PatchBuffer } from './patch-buffer.js';
import type { CellPatch, CellPatchProgress } from './performance.js';

describe('patch snapshots', () => {
  it.each([
    { order: 'ascending', rows: [0, 1, 2, 3] },
    { order: 'descending', rows: [3, 2, 1, 0] },
    { order: 'unordered', rows: [3, 0, 2, 1] },
  ])('keeps the first patch even if it is unchanged or protected in $order order', async ({ rows }) => {
    const c = new GridController({ rowCount: 4, colCount: 1 });
    c.setData([['keep'], ['locked'], ['before'], ['before']]);
    c.setCellReadOnly(1, 0, true);
    const patches = rows.flatMap(row => [
      { row, col: 0, text: row === 0 ? 'keep' : 'first' },
      { row, col: 0, text: 'ignored' },
    ]);
    const events: CellCommitEvent[] = [];
    const progress: CellPatchProgress[] = [];
    c.on('cellcommit', event => events.push(event));
    const result = await c.applyCellPatches(patches, {
      chunkSize: 2, timeBudgetMs: 1000, onProgress: p => progress.push(p),
    });
    expect(result).toMatchObject({ status: 'completed', applied: 2, rejected: 5, unchanged: 1, chunks: 4 });
    expect(progress.map(p => p.remaining)).toEqual([6, 4, 2, 0]);
    const written = rows.filter(row => row >= 2);
    expect(events.map(event => event.changes[0]!.row)).toEqual(written);
    expect(c.undo.undoDepth).toBe(2);
    c.undoLast();
    expect(c.getValue(written[1]!, 0)).toBe('before');
    c.redoLast();
    expect([0, 1, 2, 3].map(row => c.getValue(row, 0))).toEqual(['keep', 'locked', 'first', 'first']);
  });

  it.each([false, true])('keeps column-major input order with duplicate cells (reverse: %s)', async reverse => {
    const c = new GridController({ rowCount: 3, colCount: 2 });
    const cells = [0, 1].flatMap(col => [0, 1, 2].map(row => ({ row, col })));
    if (reverse) cells.reverse();
    const written: string[] = [];
    c.on('cellcommit', e => written.push(...e.changes.map(cell => cell.next)));
    const patches = cells.flatMap((cell, i) => [{ ...cell, text: 'v' + i }, { ...cell, text: 'ignored' }]);
    const result = await c.applyCellPatches(patches);
    expect(result).toMatchObject({ applied: cells.length, rejected: cells.length });
    expect(written).toEqual(cells.map((_, i) => 'v' + i));
  });

  it('reads every field once before the first inspection yield and retains the initial display comparison', async () => {
    const c = new GridController({ rowCount: 1, colCount: 3 });
    c.setData([[1, '=A1*2', 3]]);
    const original = ['8', '2', '9'].map((text, col) => ({ row: 0, col, text }));
    let reads = 0;
    const patches = original.map(p => ({
      get row() { reads++; return p.row; },
      get col() { reads++; return p.col; },
      get text() { reads++; return p.text; },
    }));
    let firstYield: number | undefined;
    const result = await c.applyCellPatches(patches, {
      timeBudgetMs: Number.MIN_VALUE,
      yieldToHost: () => {
        if (firstYield !== undefined) return;
        firstYield = reads;
        for (const p of original) Object.assign(p, { row: 9, col: 5, text: 'mutated' });
        patches.length = 0;
      },
    });
    expect(firstYield).toBe(9);
    expect(reads).toBe(9);
    expect(result).toMatchObject({ status: 'completed', applied: 2, unchanged: 1, chunks: 3 });
    expect(c.getEditText(0, 1)).toBe('=A1*2');
    expect([0, 1, 2].map(col => c.getValue(0, col))).toEqual([8, 16, 9]);
  });

  it('rejects invalid coordinates without rounding, wrapping or treating strings as numbers', async () => {
    const c = new GridController({ rowCount: 4, colCount: 1 });
    const patches = [
      { row: '0', col: 0 }, { row: 0, col: 0 },
      { row: 1, col: '0' }, { row: 1, col: 0 },
      { row: 2.1, col: 0 }, { row: 2, col: -1 }, { row: 2, col: 0.2 }, { row: 2, col: NaN },
      { row: 2 ** 32 + 2, col: 0 }, { row: 2, col: 2 ** 32 }, { row: 2, col: 1 },
      { row: Infinity, col: 0 }, { row: Number.MAX_SAFE_INTEGER, col: 0 },
    ].map(cell => ({ ...cell, text: 'invalid' })) as CellPatch[];
    // A string and a number can share the original coordinate key. The
    // rejected first occurrence must still prevent that second write.
    const result = await c.applyCellPatches([...patches, { row: 3, col: 0, text: 'valid' }]);
    expect(result).toMatchObject({ status: 'completed', rejected: patches.length, applied: 1 });
    expect([0, 1, 2, 3].map(row => c.getValue(row, 0))).toEqual([null, null, null, 'valid']);
  });

  it('preserves the original coordinates in callbacks, including signed zero', async () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    const commits: CellCommitEvent[] = [];
    c.on('cellcommit', e => commits.push(e));
    const result = await c.applyCellPatches([{ row: -0, col: -0, text: 'first' }, { row: 0, col: 0, text: 'second' }]);
    expect(result).toMatchObject({ applied: 1, rejected: 1 });
    expect(commits[0]!.changes[0]).toMatchObject({ row: -0, col: -0, next: 'first' });
  });

  it('addresses a sparse sheet above 32-bit offsets without aliasing cells', async () => {
    const c = new GridController({ rowCount: 65_537, colCount: 65_537 });
    const result = await c.applyCellPatches([
      { row: 0, col: 0, text: 'origin' }, { row: 65_535, col: 1, text: 'far' },
      { row: 65_536, col: 65_536, text: 'last' }, { row: 65_535, col: 1, text: 'duplicate' },
    ], { timeBudgetMs: 1000 });
    expect(result).toMatchObject({ status: 'completed', applied: 3, rejected: 1 });
    expect(c.getValue(0, 0)).toBe('origin');
    expect(c.getValue(65_535, 1)).toBe('far');
    expect(c.getValue(65_536, 65_536)).toBe('last');
  });

  it('retains the original pair when a linear position cannot be represented exactly', () => {
    const patches = [{ row: 2, col: 1, text: 'a' }, { row: 2, col: 2, text: 'b' }];
    const buffer = new PatchBuffer(patches, patches.length, 3, Number.MAX_SAFE_INTEGER);
    for (const [index, patch] of patches.entries()) {
      expect(buffer.read(index)).toEqual(patch);
      expect(buffer.duplicate(index, patch)).toBe(false);
    }
  });
});
