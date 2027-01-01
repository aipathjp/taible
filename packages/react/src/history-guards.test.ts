import { describe, expect, it, vi } from 'vitest';
import { GridController } from './controller.js';

describe('editing permissions during history replay', () => {
  it.each(['cell', 'column', 'metadata'])('retains the entire paste when a %s lock prevents undo or redo', (kind) => {
    const c = new GridController({ rowCount: 1, colCount: 2 });
    c.setData([['left', 'right']]);
    c.paste([['A', 'B']]);
    const lock = (value: boolean) => {
      if (kind === 'cell') c.setCellReadOnly(0, 0, value);
      if (kind === 'column') c.setColumnEditable(0, !value);
      if (kind === 'metadata') c.setCellMetaProvider((_, col) => ({ readOnly: value && col === 0 }));
    };
    const commit = vi.fn();
    const repaint = vi.fn();
    c.on('cellcommit', commit);
    c.on('change', repaint);
    lock(true);
    repaint.mockClear();
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('A');
    expect(c.getValue(0, 1)).toBe('B');
    expect([c.undo.undoDepth, c.undo.redoDepth]).toEqual([1, 0]);
    expect(commit).not.toHaveBeenCalled();
    expect(repaint).not.toHaveBeenCalled();
    lock(false);
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('left');
    expect(c.getValue(0, 1)).toBe('right');
    expect(commit).toHaveBeenCalledOnce();
    lock(true);
    repaint.mockClear();
    c.redoLast();
    expect(c.getValue(0, 0)).toBe('left');
    expect(c.getValue(0, 1)).toBe('right');
    expect([c.undo.undoDepth, c.undo.redoDepth]).toEqual([0, 1]);
    expect(commit).toHaveBeenCalledOnce();
    expect(repaint).not.toHaveBeenCalled();
    lock(false);
    c.redoLast();
    expect(c.getValue(0, 0)).toBe('A');
    expect(c.getValue(0, 1)).toBe('B');
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('checks the original physical address through sorting, filtering, reordering and hiding', () => {
    const c = new GridController({ rowCount: 2, colCount: 3 });
    c.setData([[2, 'original', 'unchanged'], [1, 'other', 'untouched']]);
    c.setCellText(0, 1, 'written');
    c.toggleSort(0);
    c.moveColumn(1, 0);
    expect(c.getValue(1, 0)).toBe('written');
    c.setCellReadOnly(1, 0, true);
    c.setColumnSetFilter(1, [1]);
    c.hideColumn(0);
    c.undoLast();
    expect(c.engine.getContent({ row: 0, col: 1 })).toBe('written');
    expect(c.undo.undoDepth).toBe(1);
    c.showAllColumns();
    c.clearView();
    c.setCellReadOnly(0, 0, false);
    c.setCellReadOnly(1, 0, true);
    c.setColumnSetFilter(1, [1]);
    c.hideColumn(0);
    c.undoLast();
    expect(c.engine.getContent({ row: 0, col: 1 })).toBe('original');
    let locked = true;
    c.setCellMetaProvider((row, col) => ({ readOnly: row === 0 && col === 1 && locked }));
    c.redoLast();
    expect(c.engine.getContent({ row: 0, col: 1 })).toBe('original');
    expect(c.undo.redoDepth).toBe(1);
    locked = false;
    c.redoLast();
    expect(c.engine.getContent({ row: 0, col: 1 })).toBe('written');
    expect(c.engine.getContent({ row: 1, col: 1 })).toBe('other');
  });

  it('retains a transformed patch chunk and replays stored identifiers only when permitted', async () => {
    const c = new GridController({ rowCount: 2, colCount: 1 });
    const parser = vi.fn((text: string) => text === 'First' ? '001' : '002');
    c.setColumnPasteParser(0, parser);
    await c.applyCellPatches([{ row: 0, col: 0, text: 'First' }, { row: 1, col: 0, text: 'Second' }]);
    c.setColumnEditable(0, false);
    c.undoLast();
    expect(c.getValue(0, 0)).toBe('001');
    expect(c.getValue(1, 0)).toBe('002');
    c.setColumnEditable(0, true);
    c.undoLast();
    expect(c.getValue(0, 0)).toBeNull();
    c.setCellReadOnly(1, 0, true);
    c.redoLast();
    expect(c.getValue(0, 0)).toBeNull();
    expect(c.getValue(1, 0)).toBeNull();
    c.setCellReadOnly(1, 0, false);
    c.redoLast();
    expect(c.getValue(0, 0)).toBe('001');
    expect(c.getValue(1, 0)).toBe('002');
    expect(parser).toHaveBeenCalledTimes(2);
  });

  it('does not replay an authorized programmatic bypass against a currently locked cell', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    c.setCellReadOnly(0, 0, true);
    c.setCellText(0, 0, 'external', { bypassReadOnly: true });
    expect(c.undo.undo()).toBeNull();
    expect(c.getValue(0, 0)).toBe('external');
    c.setCellReadOnly(0, 0, false);
    c.undoLast();
    expect(c.getValue(0, 0)).toBeNull();
    c.setColumnEditable(0, false);
    expect(c.undo.redo()).toBeNull();
    expect(c.getValue(0, 0)).toBeNull();
  });

  it('keeps history when a previously valid address lies outside resized dimensions', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    c.setCellText(1, 1, 'value');
    c.setRowCount(1);
    c.undoLast();
    expect(c.undo.undoDepth).toBe(1);
    c.setRowCount(2);
    c.setColCount(1);
    c.undoLast();
    expect(c.undo.undoDepth).toBe(1);
    c.setColCount(2);
    c.undoLast();
    expect(c.getValue(1, 1)).toBeNull();
  });

  it('leaves row-structure history independent from cell write checks', () => {
    const c = new GridController({ rowCount: 2, colCount: 1 });
    c.setColumnEditable(0, false);
    c.insertRow(1, ['appended']);
    c.undoLast();
    expect(c.getRowCount()).toBe(2);
    c.redoLast();
    expect(c.getValue(1, 0)).toBe('appended');
  });
});
