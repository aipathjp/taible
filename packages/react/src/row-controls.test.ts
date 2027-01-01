import { describe, expect, it, vi } from 'vitest';
import { GridController } from './controller.js';
import {
  nextRowSelection,
  requestRowAction,
  rowActions,
  rowSelectionState,
  selectedRowKeys,
  rowTarget,
  selectionWidth,
  validateRowControls,
  type RowControls,
  type RowKey,
  type RowSelection,
  type RowTarget,
} from './row-controls.js';

const keys = ['a', 'b', 'locked', 0] as const;
const available = (target: RowTarget) => target.key !== 'locked';

function grid() {
  const c = new GridController({ rowCount: 1, colCount: 1 });
  c.setData([[30], [10], [40], [20]]);
  return c;
}

function selected(...items: RowKey[]): RowSelection {
  return { selectedKeys: new Set(items), onChange: vi.fn() };
}

describe('row controls', () => {
  it('requires stable keys across the entire physical range and unique, labelled actions', () => {
    const action = { id: 'edit', label: 'Edit', onRequest: vi.fn() };
    expect(() => validateRowControls({ keys: [0, '0', 'abc'] })).not.toThrow();
    expect(() => validateRowControls({ keys, actions: [action] })).not.toThrow();
    expect(() => validateRowControls({ keys: ['a', 1, 'a'] })).toThrow('Duplicate row key');
    for (const key of ['', ' ', NaN, Infinity, 0.25, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => validateRowControls({ keys: [key] })).toThrow(TypeError);
    }
    for (const invalid of [{ id: '' }, { label: '  ' }]) {
      expect(() => validateRowControls({ keys, actions: [{ ...action, ...invalid }] })).toThrow('label');
    }
    expect(() => validateRowControls({ keys, actions: [action, action] })).toThrow('Duplicate row action');
  });

  it('keeps the checkbox strip independent of data columns', () => {
    expect(selectionWidth()).toBe(0);
    expect(selectionWidth(selected())).toBe(40);
    expect(selectionWidth({ ...selected(), width: 55 })).toBe(55);
    for (const width of [-1, 0, Infinity, NaN]) {
      expect(() => selectionWidth({ ...selected(), width })).toThrow(RangeError);
    }
  });

  it('maps visual positions to keys and fails closed while physical rows are being replaced', () => {
    const c = grid();
    c.toggleSort(0);
    expect(rowTarget(c, keys, 0)).toEqual({ row: 0, physicalRow: 1, key: 'b' });
    expect(rowTarget(c, keys, 1)).toEqual({ row: 1, physicalRow: 3, key: 0 });
    for (const row of [-1, 0.5, 4]) expect(rowTarget(c, keys, row)).toBeNull();
    expect(rowTarget(c, [], 0)).toBeNull();
    expect(rowSelectionState(c, [], selected('a')).selectableCount).toBe(0);
    expect(nextRowSelection(c, [], selected(), 'visible', true)).toBeNull();
  });

  it('selects every matching unlocked row, including offscreen rows, and preserves other pages', () => {
    const c = grid();
    c.toggleSort(0);
    c.setColumnFilter(0, [{ kind: 'gte', value: 20 }]);
    const selection = { ...selected('a', 'b', 'page-2'), isSelectable: available };
    expect(rowSelectionState(c, keys, selection)).toEqual({
      visibleCount: 3, unavailableCount: 1, unavailableSelectedCount: 0,
      selectableCount: 2, selectedCount: 1, hiddenCount: 2, checked: false, indeterminate: true,
    });
    const all = nextRowSelection(c, keys, selection, 'visible', true)!;
    expect(all).toEqual(new Set(['a', 'b', 'page-2', 0]));
    expect(selection.selectedKeys).toEqual(new Set(['a', 'b', 'page-2']));
    expect(selection.onChange).not.toHaveBeenCalled();
    const checked = { ...selection, selectedKeys: all };
    expect(rowSelectionState(c, keys, checked)).toEqual({
      visibleCount: 3, unavailableCount: 1, unavailableSelectedCount: 0,
      selectableCount: 2, selectedCount: 2, hiddenCount: 2, checked: true, indeterminate: false,
    });
    expect(nextRowSelection(c, keys, checked, 'visible', true)).toBeNull();
    expect(nextRowSelection(c, keys, checked, 'visible', false)).toEqual(new Set(['b', 'page-2']));
    c.clearView();
    expect(rowSelectionState(c, keys, checked).hiddenCount).toBe(1);
  });

  it('excludes locked rows even after selection and never checks an empty header', () => {
    const c = grid();
    const selection = { ...selected('locked'), isSelectable: available };
    c.setColumnFilter(0, [{ kind: 'equals', value: 40 }]);
    const empty = {
      visibleCount: 0, unavailableCount: 0, unavailableSelectedCount: 0,
      selectableCount: 0, selectedCount: 0, hiddenCount: 0, checked: false, indeterminate: false,
    };
    expect(rowSelectionState(c, keys, selection)).toEqual({
      ...empty, visibleCount: 1, unavailableCount: 1, unavailableSelectedCount: 1,
    });
    expect(selectedRowKeys(c, keys, selection)).toEqual([]);
    expect(nextRowSelection(c, keys, selection, rowTarget(c, keys, 0)!, false)).toBeNull();
    c.setColumnFilter(0, [{ kind: 'gt', value: 50 }]);
    expect(rowSelectionState(c, keys, selection)).toEqual({ ...empty, hiddenCount: 1 });
    expect(nextRowSelection(c, keys, selection, 'visible', true)).toBeNull();
    c.setData([]);
    expect(rowSelectionState(c, [], selected())).toEqual(empty);
  });

  it('returns only eligible selected keys in view order and retains blocked selections across bulk changes', () => {
    const c = grid();
    const original = selected('a', 0, 'b', 'locked', 'other-page');
    c.toggleSort(0);
    expect(selectedRowKeys(c, keys, original)).toEqual(['b', 0, 'a', 'locked']);
    const restricted = { ...original, isSelectable: available };
    expect(selectedRowKeys(c, keys, restricted)).toEqual(['b', 0, 'a']);
    c.setColumnFilter(0, [{ kind: 'gte', value: 20 }]);
    expect(selectedRowKeys(c, keys, restricted)).toEqual([0, 'a']);
    expect(rowSelectionState(c, keys, restricted)).toEqual({
      visibleCount: 3, selectableCount: 2, selectedCount: 2,
      unavailableCount: 1, unavailableSelectedCount: 1, hiddenCount: 2, checked: true, indeterminate: false,
    });
    const remaining = nextRowSelection(c, keys, restricted, 'visible', false)!;
    expect(remaining).toEqual(new Set(['locked', 'b', 'other-page']));
    const cleared = { ...restricted, selectedKeys: remaining };
    expect(selectedRowKeys(c, keys, cleared)).toEqual([]);
    expect(nextRowSelection(c, keys, cleared, 'visible', true)).toEqual(original.selectedKeys);
    expect(original.onChange).not.toHaveBeenCalled();
    expect(original.selectedKeys).toEqual(new Set(['a', 0, 'b', 'locked', 'other-page']));
    expect(selectedRowKeys(c, [], restricted)).toEqual([]);
    expect(selectedRowKeys(c, keys, { selectedKeys: new Set() })).toEqual([]);
    expect(() => selectedRowKeys(c, ['a', 'b', 0, 0], original)).toThrow('Duplicate row key');
  });

  it('avoids scanning unrestricted rows after all selected keys have been counted', () => {
    const c = grid();
    const lookup = vi.spyOn(c, 'getPhysicalRow');
    expect(rowSelectionState(c, keys, selected()).selectableCount).toBe(4);
    expect(lookup).not.toHaveBeenCalled();
    expect(rowSelectionState(c, keys, selected('a'))).toEqual({
      visibleCount: 4, unavailableCount: 0, unavailableSelectedCount: 0,
      selectableCount: 4, selectedCount: 1, hiddenCount: 0, checked: false, indeterminate: true,
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('only changes a targeted current key and never retargets after changing order or data', () => {
    const c = grid();
    const target = rowTarget(c, keys, 0)!;
    const selection = selected('a', 'b');
    expect(rowSelectionState(c, keys, selection).selectedCount).toBe(2);
    expect(nextRowSelection(c, keys, selection, target, false)).toEqual(new Set(['b']));
    expect(nextRowSelection(c, keys, selected(), target, true)).toEqual(new Set(['a']));
    expect(nextRowSelection(c, keys, selection, { ...target, physicalRow: 3 }, false)).toBeNull();
    expect(nextRowSelection(c, ['x', 'b', 'locked', 0], selection, target, false)).toBeNull();
    c.toggleSort(0);
    expect(nextRowSelection(c, keys, selection, target, false)).toBeNull();
    c.setData([]);
    expect(nextRowSelection(c, [], selection, target, true)).toBeNull();
  });

  it('resolves row actions lazily and rechecks identity, visibility and locks on activation', () => {
    const c = grid();
    c.toggleSort(0);
    const target = rowTarget(c, keys, 0)!;
    const onRequest = vi.fn();
    let visible = true;
    let reason: string | null = null;
    const edit = { id: 'edit', label: 'Edit', onRequest };
    const remove = {
      id: 'remove', label: 'Remove', onRequest,
      visible: (t: RowTarget) => visible && t.key === 'b',
      disabledReason: vi.fn(() => reason),
    };
    const controls: RowControls = { keys, actions: [edit, remove] };
    expect(rowActions(target)).toEqual([]);
    const editState = { id: 'edit', label: 'Edit', disabledReason: null };
    expect(rowActions(rowTarget(c, keys, 1)!, controls.actions)).toEqual([editState]);
    expect(remove.disabledReason).not.toHaveBeenCalled();
    expect(rowActions(target, controls.actions)).toEqual([
      editState, { id: 'remove', label: 'Remove', disabledReason: null },
    ]);
    reason = 'Pending';
    expect(rowActions(target, controls.actions)[1]?.disabledReason).toBe('Pending');
    expect(requestRowAction(c, controls, target, 'remove')).toBe(false);
    reason = null;
    visible = false;
    expect(requestRowAction(c, controls, target, 'remove')).toBe(false);
    expect(requestRowAction(c, controls, target, 'other')).toBe(false);
    expect(requestRowAction(c, { keys }, target, 'edit')).toBe(false);
    expect(onRequest).not.toHaveBeenCalled();
    visible = true;
    expect(requestRowAction(c, controls, target, 'edit')).toBe(true);
    expect(requestRowAction(c, controls, target, 'remove')).toBe(true);
    expect(onRequest).toHaveBeenCalledWith({ row: 0, physicalRow: 1, key: 'b' });
    expect(c.getRowCount()).toBe(4);
    c.setColumnFilter(0, [{ kind: 'gt', value: 10 }]);
    expect(requestRowAction(c, controls, target, 'remove')).toBe(false);
    expect(onRequest).toHaveBeenCalledTimes(2);
  });
});
