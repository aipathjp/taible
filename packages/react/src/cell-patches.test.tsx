import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GridController,
  LatticaGrid,
  gridPerformancePresets,
  type CellCommitEvent,
  type CellPatch,
  type CellPatchProgress,
} from './index.js';

afterEach(cleanup);
const patch = (row: number, text: string, col = 0): CellPatch => ({ row, col, text });
const single = { chunkSize: 1, timeBudgetMs: 1000 };

async function withPatchClock<T>(now: () => number, apply: () => Promise<T>): Promise<T> {
  const clock = vi.spyOn(performance, 'now').mockImplementation(now);
  try {
    return await apply();
  } finally {
    clock.mockRestore();
  }
}

describe('sparse cell patches', () => {
  it('handles empty requests and enforces both the controller and per-call caps before touching input', async () => {
    const c = new GridController({ rowCount: 3, colCount: 1, maxCells: 1 });
    const parser = vi.fn(() => 'parsed');
    c.setColumnPasteParser(0, parser);
    const empty = await c.applyCellPatches([]);
    expect(empty).toEqual({
      status: 'completed', total: 0, applied: 0, rejected: 0, unchanged: 0, remaining: 0, chunks: 0, partial: false,
    });
    const result = await c.applyCellPatches([patch(0, 'x'), patch(1, 'x')], { maxCells: 2 });
    expect(result).toEqual({ ...empty, total: 2, status: 'limit', remaining: 2 });
    expect((await c.applyCellPatches([patch(0, 'x')], { maxCells: 0 })).status).toBe('limit');
    expect(parser).not.toHaveBeenCalled();
    expect(c.undo.canUndo()).toBe(false);
  });

  it.each([
    { maxCells: -1 }, { maxCells: 1_000_001 }, { maxCells: 1.1 },
    { chunkSize: 0 }, { chunkSize: 10_001 }, { chunkSize: NaN },
    { timeBudgetMs: 0 }, { timeBudgetMs: 1001 }, { timeBudgetMs: Infinity },
  ])('rejects invalid limits %o before applying changes', async (settings) => {
    const options = { rowCount: 1, colCount: 1 };
    expect(() => new GridController({ ...options, ...settings })).toThrow(RangeError);
    const c = new GridController(options);
    const result = await c.applyCellPatches([patch(0, 'x')], settings);
    expect(result).toMatchObject({ status: 'failed', applied: 0, remaining: 1, partial: false });
    expect(result.error).toBeInstanceOf(RangeError);
  });

  it('counts duplicate, unchanged, invalid and protected cells without leaking individual rejection events', async () => {
    const c = new GridController({ rowCount: 3, colCount: 3 });
    c.setData([['keep', 'locked', 'keep'], ['keep', 'keep', 'keep'], ['keep', 'keep', 'keep']]);
    c.setCellReadOnly(0, 1, true);
    c.setColumnEditable(2, false);
    c.setCellMetaProvider((row, col) => ({ readOnly: row === 1 && col === 1 }));
    c.merges.add({ row: 2, col: 0, rowspan: 1, colspan: 2 });
    const change = vi.fn();
    const commit = vi.fn();
    const reject = vi.fn();
    c.on('change', change);
    c.on('cellcommit', commit);
    c.on('inputreject', reject);
    const yieldToHost = vi.fn();
    const result = await withPatchClock(() => 0, () => c.applyCellPatches([
      patch(0, 'new'), patch(0, 'duplicate'), patch(0, 'ignored', 1), patch(0, 'ignored', 2),
      patch(1, 'keep'), patch(1, 'ignored', 1), patch(2, 'ignored', 1), patch(10, 'outside'),
      patch(1.5, 'fraction'), patch(2, 'ignored', -1), patch(-1, 'outside'), patch(0, 'ignored', Number.NaN),
    ], { yieldToHost }));
    expect(yieldToHost).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'completed', total: 12, applied: 1, unchanged: 1, rejected: 10, remaining: 0, partial: false, chunks: 1,
    });
    expect(c.getValue(0, 0)).toBe('new');
    expect(c.getValue(0, 1)).toBe('locked');
    expect(change).toHaveBeenCalledOnce();
    expect(commit).toHaveBeenCalledOnce();
    expect(reject).not.toHaveBeenCalled();
    expect(c.undo.undoDepth).toBe(1);
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('keep');
  });

  it('compares initial displays across chunks and preserves formulas, numeric precision and protected labels', async () => {
    const c = new GridController({ rowCount: 1, colCount: 4 });
    c.setData([[1, '=A1*2', 1.2345, 'key']]);
    c.setColumnFormat(2, '0.00');
    c.setDisplayOverride((_, col) => col === 3 ? '=Label' : null);
    const result = await c.applyCellPatches([
      patch(0, '8'), patch(0, '2', 1), patch(0, '1.23', 2), patch(0, "'=Label", 3),
    ], single);
    expect(result).toMatchObject({ status: 'completed', applied: 1, unchanged: 3, chunks: 4 });
    expect(c.getEditText(0, 1)).toBe('=A1*2');
    expect(c.getValue(0, 1)).toBe(16);
    expect(c.getValue(0, 2)).toBe(1.2345);
    expect(c.getValue(0, 3)).toBe('key');
    expect(c.undo.undoDepth).toBe(1);
  });

  it('uses display parsers, full-width policy and choice lists, including trusted edit mode', async () => {
    const c = new GridController({ rowCount: 2, colCount: 4 });
    c.applyColumnDefs([
      { headerName: 'Code', type: 'dropdown', parsePaste: (text) => text === 'One' ? '001' : null },
      { headerName: 'Count', type: 'number', fullWidthMode: 'reject' },
      { headerName: 'Price', type: 'number' },
      { headerName: 'Note' },
    ]);
    c.setCellMetaProvider((row, col) => col === 0 ? { options: row === 0 ? ['001'] : [] } : null);
    const result = await c.applyCellPatches([
      patch(0, 'One'), patch(1, 'One'), patch(0, '５', 1), patch(0, '１，２５０', 2), patch(0, '=1+1', 3),
    ]);
    expect(result).toMatchObject({ applied: 2, rejected: 3, unchanged: 0, status: 'completed' });
    expect(c.getValue(0, 0)).toBe('001');
    expect(c.getValue(0, 2)).toBe(1250);
    expect(c.getValue(0, 3)).toBeNull();
    const trusted = await c.applyCellPatches([
      patch(0, '001'), patch(0, '=1+1', 3), patch(1, 'unknown'),
    ], { mode: 'edit' });
    expect(trusted).toMatchObject({ applied: 1, rejected: 1, unchanged: 1 });
    expect(c.getValue(0, 3)).toBe(2);
    expect(c.getEditText(0, 3)).toBe('=1+1');
    expect((await c.applyCellPatches([patch(0, 'ambiguous')])).rejected).toBe(1);
  });

  it('reports a single React commit per changed chunk and undoes each chunk independently', async () => {
    const c = new GridController({ rowCount: 5, colCount: 1, chunkSize: 2, timeBudgetMs: 1000 });
    const events: CellCommitEvent[] = [];
    const progress: CellPatchProgress[] = [];
    const yieldToHost = vi.fn();
    render(<LatticaGrid controller={c} onCellCommit={(event) => events.push(event)} />);
    await act(async () => {
      const result = await c.applyCellPatches(Array.from({ length: 5 }, (_, i) => patch(i, String(i))), {
        onProgress: (event) => progress.push(event), yieldToHost,
      });
      expect(result).toMatchObject({ status: 'completed', applied: 5, remaining: 0, chunks: 3 });
    });
    expect(events.map((e) => [e.source, e.changes.length])).toEqual([['patch', 2], ['patch', 2], ['patch', 1]]);
    expect(progress.map((p) => [p.applied, p.remaining])).toEqual([[2, 3], [4, 1], [5, 0]]);
    expect(yieldToHost).toHaveBeenCalledTimes(2);
    expect(c.undo.undoDepth).toBe(3);
    act(() => c.undoLast());
    expect(c.getValue(4, 0)).toBeNull();
    expect(c.getValue(3, 0)).toBe(3);
    act(() => c.undoLast());
    expect(c.getValue(3, 0)).toBeNull();
    expect(c.getValue(1, 0)).toBe(1);
    act(() => c.redoLast());
    expect(c.getValue(3, 0)).toBe(3);
  });

  it('uses the starting visual order for a sorted, filtered and moved grid', async () => {
    const c = new GridController({ rowCount: 3, colCount: 2 });
    c.setData([[3, 'a'], [1, 'b'], [2, 'c']]);
    c.toggleSort(0);
    c.setColumnFilter(0, [{ kind: 'gt', value: 1 }]);
    c.moveColumn(1, 0);
    const events: CellCommitEvent[] = [];
    c.on('cellcommit', (e) => events.push(e));
    const result = await c.applyCellPatches([patch(0, 'first'), patch(1, 'second')], single);
    expect(result.status).toBe('completed');
    expect(events.map((e) => e.changes[0]!.physicalRow)).toEqual([2, 0]);
    expect(c.engine.getContent({ row: 2, col: 1 })).toBe('first');
    expect(c.engine.getContent({ row: 0, col: 1 })).toBe('second');
    expect(c.engine.getContent({ row: 1, col: 1 })).toBe('b');
  });
});

describe('interruptible patches', () => {
  it.each(['sort', 'filter', 'move', 'hide', 'insert', 'remove', 'replace', 'direct', 'undo', 'resize'])(
    'stops after an intervening %s instead of writing to the next visual address', async (change) => {
      const c = new GridController({ rowCount: 3, colCount: 2 });
      c.setData([[3, 'a'], [2, 'b'], [1, 'c']]);
      const result = await c.applyCellPatches([patch(0, 'first', 1), patch(1, 'wrong', 1)], {
        ...single, yieldToHost: () => {
          if (change === 'sort') c.toggleSort(0);
          if (change === 'filter') c.setColumnSetFilter(0, [3, 2]);
          if (change === 'move') c.moveColumn(0, 1);
          if (change === 'hide') c.hideColumn(0);
          if (change === 'insert') c.insertRow(0);
          if (change === 'remove') c.removeRow(0);
          if (change === 'replace') c.setData([[3, 'A'], [2, 'B'], [1, 'C']]);
          if (change === 'direct') c.engine.setContent({ row: 1, col: 1 }, 'external');
          if (change === 'undo') c.undoLast();
          if (change === 'resize') c.setRowCount(4);
        },
      });
      expect(result).toMatchObject({ status: 'stale', applied: 1, remaining: 1, partial: true });
      for (let row = 0; row < c.view.rows.length; row++) {
        for (let col = 0; col < 2; col++) {
          expect(c.engine.getContent({ row, col })).not.toBe('wrong');
        }
      }
    },
  );

  it('rechecks permissions and choices between chunks and after parser callbacks', async () => {
    const c = new GridController({ rowCount: 5, colCount: 1 });
    let locked = false;
    c.setCellMetaProvider((row) => ({ readOnly: row === 3 && locked, options: row === 2 && locked ? [] : undefined }));
    c.setColumnPasteParser(0, (text, { row }) => {
      if (row === 4) c.setCellReadOnly(4, 0, true);
      return text;
    });
    const result = await c.applyCellPatches(Array.from({ length: 5 }, (_, r) => patch(r, 'new')), {
      ...single, onProgress: () => {
        locked = true;
        c.setCellReadOnly(1, 0, true);
      },
    });
    expect(result).toMatchObject({ status: 'completed', applied: 1, rejected: 4, remaining: 0 });
    expect(c.getValue(0, 0)).toBe('new');
    expect(c.getValue(4, 0)).toBeNull();
  });

  it('copies the input records before yielding and ignores unrelated selection changes', async () => {
    const c = new GridController({ rowCount: 3, colCount: 1 });
    const tasks = [{ row: 0, col: 0, text: 'first' }, { row: 1, col: 0, text: 'second' }];
    const result = await c.applyCellPatches(tasks, {
      ...single, yieldToHost: () => {
        tasks[1]!.row = 2;
        tasks[1]!.text = 'other';
        c.selection.setActive({ row: 2, col: 0 });
      },
    });
    expect(result.status).toBe('completed');
    expect(c.getValue(1, 0)).toBe('second');
    expect(c.getValue(2, 0)).toBeNull();
  });

  it('honors cancellation before the first write, during conversion and after a committed chunk', async () => {
    const c = new GridController({ rowCount: 3, colCount: 1 });
    const tasks = [patch(0, 'a'), patch(1, 'b'), patch(2, 'c')];
    const cancelled = new AbortController();
    cancelled.abort();
    expect(await c.applyCellPatches(tasks, { signal: cancelled.signal })).toMatchObject({
      status: 'aborted', applied: 0, remaining: 3, partial: false,
    });
    const mid = new AbortController();
    c.setColumnPasteParser(0, (text, cell) => {
      if (cell.row === 1) mid.abort();
      return text;
    });
    expect(await c.applyCellPatches(tasks, { signal: mid.signal })).toMatchObject({
      status: 'aborted', applied: 1, remaining: 2, partial: true,
    });
    expect(c.undo.undoDepth).toBe(1);
    c.undoLast();
    c.setColumnPasteParser(0, null);
    const later = new AbortController();
    expect(await c.applyCellPatches(tasks, {
      ...single, signal: later.signal, onProgress: () => later.abort(),
    })).toMatchObject({ status: 'aborted', applied: 1, remaining: 2, partial: true });
  });

  it('yields at the deadline and after an overrun, then resumes with a fresh time budget', async () => {
    const c = new GridController({ rowCount: 5, colCount: 1 });
    // In each pass the first two cells take exactly 8 ms, the next one
    // overruns, and the final pair completes within a single budget.
    const costs = [7, 1, 9, 3, 4];
    let now = 0;
    let reads = 0;
    let writes = 0;
    c.setDisplayOverride(row => {
      now += costs[row]!;
      reads++;
      return null;
    });
    c.setColumnPasteParser(0, (text, { row }) => {
      now += costs[row]!;
      writes++;
      return text;
    });
    const change = vi.fn();
    const commits: CellCommitEvent[] = [];
    const progress: CellPatchProgress[] = [];
    const pauses: number[][] = [];
    c.on('change', change);
    c.on('cellcommit', event => commits.push(event));
    const tasks = ['a', 'b', 'c', 'd', 'e'].map((text, row) => patch(row, text));
    const result = await withPatchClock(() => now, () => c.applyCellPatches(tasks, {
      chunkSize: 10, timeBudgetMs: 8,
      onProgress: event => progress.push(event),
      yieldToHost: async () => {
        // The caller must wait for the host before inspecting or writing more.
        await Promise.resolve();
        pauses.push([reads, writes, commits.length, c.undo.undoDepth]);
        now += 100;
      },
    }));
    expect(pauses).toEqual([[2, 0, 0, 0], [3, 0, 0, 0], [5, 2, 1, 1], [5, 3, 2, 2]]);
    expect(result).toEqual({
      status: 'completed', total: 5, applied: 5, unchanged: 0, rejected: 0, remaining: 0, partial: false, chunks: 3,
    });
    expect(progress.map(p => [p.chunks, p.applied, p.remaining])).toEqual([[1, 2, 3], [2, 3, 2], [3, 5, 0]]);
    expect(change).toHaveBeenCalledTimes(3);
    expect(commits.map(e => [e.source, e.changes.map(cell => cell.physicalRow)]))
      .toEqual([['patch', [0, 1]], ['patch', [2]], ['patch', [3, 4]]]);
    const values = () => tasks.map(({ row }) => c.getValue(row, 0));
    expect(c.undo.undoDepth).toBe(3);
    expect(values()).toEqual(['a', 'b', 'c', 'd', 'e']);
    c.undoLast();
    expect(values()).toEqual(['a', 'b', 'c', null, null]);
    c.undoLast();
    expect(values()).toEqual(['a', 'b', null, null, null]);
    c.undoLast();
    expect(values()).toEqual([null, null, null, null, null]);
  });

  it('checks the soft budget while inspecting displays and between individual writes', async () => {
    const c = new GridController({ rowCount: 2, colCount: 1 });
    const tasks = [patch(0, 'a'), patch(1, 'b')];
    const yieldToHost = vi.fn();
    const options = { chunkSize: 10, timeBudgetMs: Number.MIN_VALUE, yieldToHost };
    const result = await c.applyCellPatches(tasks, options);
    expect(result).toMatchObject({ chunks: 2, status: 'completed', applied: 2 });
    expect(yieldToHost.mock.calls.length).toBeGreaterThanOrEqual(2);
    const stop = new AbortController();
    const aborted = await c.applyCellPatches(tasks, { ...options, signal: stop.signal, yieldToHost: () => stop.abort() });
    expect(aborted).toMatchObject({ status: 'aborted', applied: 0, remaining: 2 });
  });

  it('returns an undoable partial result on conversion failure, even inside a chunk', async () => {
    const c = new GridController({ rowCount: 3, colCount: 1 });
    const error = new Error('conversion failed');
    c.setColumnPasteParser(0, (text) => {
      if (text === 'bad') throw error;
      return text;
    });
    const onProgress = vi.fn();
    const commit = vi.fn();
    c.on('cellcommit', commit);
    const result = await c.applyCellPatches([patch(0, 'first'), patch(1, 'bad'), patch(2, 'last')], { onProgress });
    expect(result).toMatchObject({ status: 'failed', error, applied: 1, chunks: 1, remaining: 2, partial: true });
    expect(commit).toHaveBeenCalledOnce();
    expect(onProgress).toHaveBeenCalledOnce();
    expect(c.getValue(1, 0)).toBeNull();
    expect(c.getValue(2, 0)).toBeNull();
    c.undoLast();
    expect(c.getValue(0, 0)).toBeNull();
  });

  it('returns partial progress if a host scheduler rejects', async () => {
    const c = new GridController({ rowCount: 2, colCount: 1 });
    const error = new Error('host stopped');
    const result = await c.applyCellPatches([patch(0, 'a'), patch(1, 'b')], {
      ...single, yieldToHost: async () => { throw error; },
    });
    expect(result).toMatchObject({ status: 'failed', error, applied: 1, remaining: 1, partial: true });
    expect(c.getValue(0, 0)).toBe('a');
    expect(c.getValue(1, 0)).toBeNull();
  });

  it('updates twenty thousand sparse cells with bounded history and notification counts', async () => {
    const c = new GridController({ rowCount: 50000, colCount: 40, ...gridPerformancePresets.large, undoLimit: 3 });
    const tasks = Array.from({ length: 20000 }, (_, row) => patch(row, String(row + 1), row % 40));
    let changes = 0;
    let commits = 0;
    c.on('change', () => { changes++; });
    c.on('cellcommit', () => { commits++; });
    const result = await c.applyCellPatches(tasks, { timeBudgetMs: 1000 });
    expect(result).toMatchObject({ status: 'completed', applied: 20000, remaining: 0, chunks: 20 });
    expect(changes).toBe(20);
    expect(commits).toBe(20);
    expect(c.undo.undoDepth).toBe(3);
    expect(c.getValue(19999, 39)).toBe(20000);
    c.undoLast();
    expect(c.getValue(19999, 39)).toBeNull();
    expect(c.getValue(18999, 39)).toBe(19000);
  });
});

it('never writes or resurrects a previous sheet when a conversion replaces the data', async () => {
  const c = new GridController({ rowCount: 2, colCount: 1 });
  c.setColumnPasteParser(0, (text, { row }) => {
    if (row === 1) c.setData([['different']]);
    return text;
  });
  const persist = vi.fn();
  c.on('cellcommit', persist);
  const result = await c.applyCellPatches([patch(0, 'first'), patch(1, 'wrong')], { timeBudgetMs: 1000 });
  expect(persist).not.toHaveBeenCalled();
  expect(result).toMatchObject({ status: 'stale', applied: 1, remaining: 1 });
  expect(c.undo.canUndo()).toBe(false);
  expect(c.getValue(0, 0)).toBe('different');
  expect(c.getRowCount()).toBe(1);
});

it('checks cancellation through the final live metadata read', async () => {
  const c = new GridController({ rowCount: 1, colCount: 1 });
  const abort = new AbortController();
  let checking = false;
  c.setColumnPasteParser(0, (text) => { checking = true; return text; });
  c.setCellMetaProvider(() => {
    if (checking) abort.abort();
    return null;
  });
  const result = await c.applyCellPatches([patch(0, 'wrong')], { signal: abort.signal });
  expect(result).toMatchObject({ status: 'aborted', applied: 0, remaining: 1 });
  expect(c.undo.canUndo()).toBe(false);
});

it('prevents an older request from overwriting an overlapping request', async () => {
  const c = new GridController({ rowCount: 2, colCount: 1 });
  const result = await c.applyCellPatches([patch(0, 'first'), patch(1, 'older')], {
    ...single,
    yieldToHost: async () => {
      const other = await c.applyCellPatches([patch(1, 'newer')]);
      expect(other.status).toBe('completed');
    },
  });
  expect(result).toMatchObject({ status: 'stale', applied: 1, remaining: 1 });
  expect(c.getValue(1, 0)).toBe('newer');
});
