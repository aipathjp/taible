import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GridController, LatticaGrid, gridPerformancePresets, type CellCommitEvent } from './index.js';

afterEach(cleanup);

describe('grid performance options', () => {
  it('uses the configured history limit per transaction and drops older commands', () => {
    const c = new GridController({ rowCount: 10, colCount: 2, ...gridPerformancePresets.small, undoLimit: 2 });
    c.setCellText(0, 0, 'oldest');
    c.paste([['middle', 'grouped']]);
    c.setCellText(0, 0, 'last');
    expect(c.undo.undoDepth).toBe(2);
    c.undoLast();
    c.undoLast();
    c.undoLast();
    expect(c.getDisplay(0, 0)).toBe('oldest');
    expect(c.getDisplay(0, 1)).toBe('');
    expect(() => new GridController({ rowCount: 1, colCount: 1, undoLimit: NaN })).toThrow(RangeError);
  });

  it('bounds both canvas work and DOM headers and allows a live prop override', () => {
    const c = new GridController({ rowCount: 200, colCount: 200, ...gridPerformancePresets.large });
    const cells = vi.spyOn(c, 'getCellMeta');
    const view = (overscan?: number) => <LatticaGrid controller={c} width={148} height={48} overscan={overscan} />;
    const { rerender } = render(view());
    const check = (count: number) => {
      expect(screen.getAllByRole('rowheader')).toHaveLength(count);
      expect(screen.getAllByRole('columnheader')).toHaveLength(count);
      expect(cells).toHaveBeenCalledWith(count - 1, count - 1);
      expect(cells.mock.calls.every(([r, col]) => r < count && col < count)).toBe(true);
      cells.mockClear();
    };
    check(2);
    rerender(view(0));
    check(1);
    rerender(view(3.8));
    check(4);
    rerender(view(Number.POSITIVE_INFINITY));
    check(3);
    rerender(view(1000000));
    check(33);
    rerender(view(-1));
    check(1);
  });
});

describe('sparse history events', () => {
  it('reads only touched addresses during undo and redo on a large sparse sheet', () => {
    const c = new GridController({ rowCount: 50000, colCount: 40 });
    const commits = vi.fn<(event: CellCommitEvent) => void>();
    c.on('cellcommit', commits);
    c.undo.transaction(() => {
      c.setCellText(49999, 39, 'last');
      c.setCellText(0, 1, 'first');
      c.setCellText(0, 0, 'old');
      c.setCellText(0, 0, 'new');
    });
    const read = vi.spyOn(c.engine, 'getContent');
    c.undoLast();
    expect(read).toHaveBeenCalledTimes(6);
    expect(commits.mock.calls[0]![0].changes.map(({ row, col, prev, next }) => [row, col, prev, next])).toEqual([
      [0, 0, 'new', ''], [0, 1, 'first', ''], [49999, 39, 'last', ''],
    ]);
    read.mockClear();
    c.redoLast();
    expect(read).toHaveBeenCalledTimes(6);
    expect(commits.mock.calls[1]![0].changes.map(({ next }) => next)).toEqual(['new', 'first', 'last']);
  });

  it('uses live pre-replay values and drops no-ops and removed addresses', () => {
    const c = new GridController({ rowCount: 2, colCount: 1 });
    const commit = vi.fn();
    c.on('cellcommit', commit);
    c.setCellText(0, 0, 'original');
    c.setCellText(0, 0, 'temporary');
    c.setCellText(0, 0, 'external', { undoable: false });
    c.undoLast();
    expect(commit).toHaveBeenLastCalledWith({
      source: 'undo',
      changes: [{ row: 0, col: 0, physicalRow: 0, physicalCol: 0, prev: 'external', next: 'original' }],
    });
    commit.mockClear();
    c.setCellText(0, 0, 'original');
    c.undoLast();
    c.insertRow(2, ['appended']);
    c.undoLast();
    expect(commit).not.toHaveBeenCalled();
    c.redoLast();
    expect(commit).toHaveBeenCalledOnce();
  });
});
