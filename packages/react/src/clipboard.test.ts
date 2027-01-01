import { describe, expect, it, vi } from 'vitest';
import { GridController } from './controller.js';

describe('displayed clipboard values', () => {
  it('retains rounding precision and formula sources on a display round trip, including dependent cells', () => {
    const c = new GridController({ rowCount: 1, colCount: 3 });
    c.setData([[1.2345, '=A1*2', 0.125]]);
    c.setColumnFormat(0, '0.00');
    c.setColumnFormat(2, '0.0%');
    c.selection.selectAll();
    const display = c.copySelection();
    expect(display).toEqual([['1.23', '2.469', '12.5%']]);
    const changes = vi.fn();
    c.on('cellcommit', changes);
    c.paste(display);
    expect(changes).not.toHaveBeenCalled();
    expect(c.undo.canUndo()).toBe(false);
    expect(c.copySelection('edit')).toEqual([['1.2345', '=A1*2', '0.125']]);
    c.paste([['7', '2.469', '25%']]);
    expect(c.copySelection('edit')).toEqual([['7', '=A1*2', '0.25']]);
    expect(c.getValue(0, 1)).toBe(14);
    expect(changes).toHaveBeenCalledOnce();
    c.undoLast();
    expect(c.copySelection()).toEqual(display);
  });

  it('keeps the explicit edit mode for trusted formulas and bypasses display parsers', () => {
    const c = new GridController({ rowCount: 1, colCount: 1, clipboardMode: 'edit' });
    const parser = vi.fn(() => null);
    c.setColumnPasteParser(0, parser);
    c.paste([['=1+1']]);
    expect(c.copySelection()).toEqual([['=1+1']]);
    expect(c.copySelection('display')).toEqual([['2']]);
    c.paste([['=2+2']], 'display');
    expect(parser).toHaveBeenCalledOnce();
    expect(c.getValue(0, 0)).toBe(2);
    c.paste([['=2+2']], 'edit');
    expect(c.getValue(0, 0)).toBe(4);
  });

  it('does not copy gaps between disjoint ranges or a hidden grid', () => {
    const c = new GridController({ rowCount: 1, colCount: 3 });
    c.setData([['first', 'gap', 'last']]);
    c.selection.addRange({ start: { row: 0, col: 2 }, end: { row: 0, col: 2 } });
    expect(c.copySelection()).toEqual([['first', '', 'last']]);
    c.setColumnSetFilter(0, ['absent']);
    expect(c.copySelection()).toEqual([]);
    c.clearView();
    c.hideColumn(2);
    c.hideColumn(1);
    c.hideColumn(0);
    expect(c.copySelection()).toEqual([]);
  });

  it('maps displayed labels through physical columns and refuses ambiguous names or formula results', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    c.setData([[2, 'old'], [1, 'keep']]);
    const parse = vi.fn((label: string) => {
      if (label === 'Unique') return '0007';
      if (label === 'Shared') return null;
      return label;
    });
    c.applyColumnDefs([{ headerName: 'Order' }, { headerName: 'Key', parsePaste: parse }]);
    c.toggleSort(0);
    c.moveColumn(1, 0);
    const rejected = vi.fn();
    const changed = vi.fn();
    c.on('inputreject', rejected);
    c.on('cellcommit', changed);
    c.paste([['Shared'], ['=1+1']]);
    expect(rejected).toHaveBeenCalledTimes(2);
    expect(changed).not.toHaveBeenCalled();
    expect(c.undo.canUndo()).toBe(false);
    expect(c.getValue(0, 0)).toBe('keep');
    c.paste([['Unique']]);
    expect(parse).toHaveBeenLastCalledWith('Unique', { row: 0, col: 0, physicalRow: 1, physicalCol: 1 });
    expect(c.getValue(0, 0)).toBe('0007');
    c.setColumnPasteParser(0, (text, cell) => cell.physicalRow === 1 && text === 'Allowed');
    c.paste([['Allowed'], ['Allowed']]);
    expect(c.getValue(0, 0)).toBe(true);
    expect(c.getValue(1, 0)).toBe(false);
    c.setColumnPasteParser(0, null);
    c.paste([['Unique'], ['']]);
    expect(c.getValue(0, 0)).toBe('0007');
    expect(c.getValue(1, 0)).toBeNull();
    c.applyColumnDefs([{ headerName: 'Order' }, { headerName: 'Key' }]);
    c.paste([['Shared']]);
    expect(c.getValue(0, 0)).toBe('Shared');
  });

  it('normalizes formatted numbers and times, keeps text IDs, and rejects invalid input without partial truncation', () => {
    const c = new GridController({ rowCount: 1, colCount: 6 });
    c.applyColumnDefs([
      { headerName: 'Amount', type: 'number' },
      { headerName: 'Time', type: 'time' },
      { headerName: 'ID', type: 'text', maxLength: 4 },
      { headerName: 'Strict', type: 'number', fullWidthMode: 'reject' },
      { headerName: 'Note' },
      { headerName: 'Result' },
    ]);
    const reject = vi.fn();
    c.on('inputreject', reject);
    c.paste([['１，２３４', '９３０', '0012', '３', '=1+1', 'FALSE']]);
    expect(c.getValue(0, 0)).toBe(1234);
    expect(c.getValue(0, 1)).toBe('09:30');
    expect(c.getValue(0, 2)).toBe('0012');
    expect(c.getValue(0, 3)).toBeNull();
    expect(c.getValue(0, 4)).toBeNull();
    expect(c.getValue(0, 5)).toBe(false);
    expect(reject).toHaveBeenCalledWith({ row: 0, col: 3, raw: '３', reason: 'fullwidth' });
    c.paste([['', '99:99', '01234']]);
    expect(c.getValue(0, 0)).toBeNull();
    expect(c.getValue(0, 1)).toBe('09:30');
    expect(c.getValue(0, 2)).toBe('0012');
    expect(reject).toHaveBeenCalledTimes(4);
  });

  it('skips a matching label before invoking a lossy or ambiguous parser', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    c.setData([['id-42']]);
    c.setDisplayOverride(() => '=Label');
    const parse = vi.fn(() => null);
    c.setColumnPasteParser(0, parse);
    c.paste(c.copySelection());
    c.paste([["'=Label"]]);
    expect(parse).not.toHaveBeenCalled();
    expect(c.getEditText(0, 0)).toBe('id-42');
    expect(c.undo.canUndo()).toBe(false);
  });
});

describe('protected batch writes', () => {
  it('keeps column, cell and metadata restrictions across paste, fill, delete and replace', () => {
    const c = new GridController({ rowCount: 2, colCount: 4 });
    c.setData([['seed', 'seed', 'seed', 'seed'], ['old', 'old', 'old', 'old']]);
    c.setColumnEditable(0, false);
    c.setCellReadOnly(1, 1, true);
    c.setCellMetaProvider((row, col) => ({ readOnly: row === 1 && col === 2 }));
    const commit = vi.fn();
    c.on('cellcommit', commit);
    c.selection.setActive({ row: 1, col: 0 });
    c.paste([['new', 'new', 'new', 'new']]);
    c.selection.selectRow(1);
    expect(c.copySelection()).toEqual([['old', 'old', 'old', 'new']]);
    c.deleteSelection();
    expect(c.copySelection()).toEqual([['old', 'old', 'old', '']]);
    c.selection.selectRow(0);
    c.fillTo(1, 3);
    expect(c.replaceAll('old', 'bad')).toBe(0);
    expect(c.replaceAll('seed', 'ok')).toBe(4);
    c.selection.selectRow(1);
    expect(c.copySelection()).toEqual([['old', 'old', 'old', 'ok']]);
    expect(commit).toHaveBeenCalledTimes(4);
    for (const [event] of commit.mock.calls) {
      for (const change of event.changes) expect(c.isCellEditable(change.row, change.col)).toBe(true);
    }
    c.undoLast();
    expect(c.copySelection()).toEqual([['old', 'old', 'old', 'seed']]);
  });

  it('does not change history, selection or emit data events when every target is locked', () => {
    const c = new GridController({ rowCount: 2, colCount: 2 });
    c.setData([['seed', 'old'], ['old', 'old']]);
    c.setCellMetaProvider(() => ({ readOnly: true }));
    const changes = vi.fn();
    c.on('change', changes);
    c.on('cellcommit', changes);
    c.on('inputreject', changes);
    const parser = vi.fn(() => 'invalid');
    c.setColumnPasteParser(0, parser);
    c.paste([['changed']]);
    c.paste([['=42']], 'edit');
    c.deleteSelection();
    c.fillTo(1, 0);
    c.fillTo(0, 1);
    c.replaceAll('old', 'new');
    expect(parser).not.toHaveBeenCalled();
    expect(changes).not.toHaveBeenCalled();
    expect(c.undo.canUndo()).toBe(false);
    expect(c.copySelection()).toEqual([['seed']]);
  });

  it('rechecks editability after parser and editor callbacks', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    let locked = false;
    c.setCellMetaProvider(() => ({ readOnly: locked }));
    c.setColumnPasteParser(0, () => { locked = true; return 42; });
    const commit = vi.fn();
    c.on('cellcommit', commit);
    c.paste([['42']]);
    locked = false;
    c.setColumnInput(0, { commitTransform: (text) => { locked = true; return text; } });
    c.beginEdit(0, 0, '32');
    c.commitEdit();
    expect(c.getEdit()).toBeNull();
    expect(c.getValue(0, 0)).toBeNull();
    expect(c.undo.canUndo()).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  });
});

describe('visual clipboard shape', () => {
  it('uses the top left for drag selections even when the active cell is the bottom right', () => {
    const c = new GridController({ rowCount: 3, colCount: 3 });
    c.setData([[1.234, '=A1+2', ''], ['a', 'b', ''], ['', '', 'outside']]);
    c.setColumnFormat(0, '0.00');
    c.selection.extendTo({ row: 1, col: 1 });
    c.paste(c.copySelection());
    expect(c.undo.canUndo()).toBe(false);
    expect(c.getValue(2, 2)).toBe('outside');
    c.paste([['7']]);
    expect(c.getValue(0, 0)).toBe(7);
    c.paste([['old']], 'edit');
    expect(c.getValue(1, 1)).toBe('old');
  });

  it('preserves unselected gaps and underlying merged values when copying, pasting and clearing', () => {
    const c = new GridController({ rowCount: 2, colCount: 3 });
    c.setData([['label', 'hidden', 'last'], ['hidden', 'hidden', 'last']]);
    c.selection.addRange({ start: { row: 0, col: 2 }, end: { row: 0, col: 2 } });
    c.paste(c.copySelection());
    expect(c.undo.canUndo()).toBe(false);
    c.selection.setActive({ row: 0, col: 0 });
    c.selection.extendTo({ row: 1, col: 1 });
    c.mergeSelection();
    expect(c.copySelection()).toEqual([['label', ''], ['', '']]);
    c.paste([['changed', 'ignored'], ['ignored', 'ignored']]);
    expect(c.getValue(0, 0)).toBe('changed');
    c.deleteSelection();
    c.unmerge(0, 0);
    expect(c.copySelection()).toEqual([['', 'hidden'], ['hidden', 'hidden']]);
  });

  it('copies the label of a bar without exposing rendering metadata', () => {
    const c = new GridController({ rowCount: 3, colCount: 1 });
    c.setColumnType(0, 'bar');
    c.setData([['{"label":"Plan","ratio":0.25}'], ['{"ratio":0.5}'], ['{invalid']]);
    c.selection.selectAll();
    expect(c.copySelection()).toEqual([['Plan'], [''], ['{invalid']]);
    c.paste(c.copySelection());
    expect(c.undo.canUndo()).toBe(false);
  });

  it('cancels a draft before transforming when its target has become read-only', () => {
    const c = new GridController({ rowCount: 1, colCount: 1 });
    const commitTransform = vi.fn((value: string) => value);
    c.setColumnInput(0, { commitTransform });
    c.beginEdit(0, 0, 'draft');
    c.setCellReadOnly(0, 0, true);
    c.commitEdit();
    expect(commitTransform).not.toHaveBeenCalled();
    expect(c.getEdit()).toBeNull();
    expect(c.undo.canUndo()).toBe(false);
  });
});
