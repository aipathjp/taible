import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { CellCodec, CodecOption, ColumnDef } from '@ai-path/tb-core';
import { GridController, LatticaGrid, useLinkedChoices } from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const choices = [{ value: 'east-key', label: 'East' }, { value: 'west-key', label: 'West' }];
const codec: CellCodec = {
  format: value => String(value).endsWith('-key') ? 'Branch' : String(value),
  parse: text => {
    if (text === 'Branch') return { kind: 'choose', choices };
    if (text === 'delete') return { kind: 'clear' };
    if (text === 'skip') return { kind: 'same' };
    if (text === 'bad') return { kind: 'invalid' };
    if (text === 'nan') return { kind: 'value', value: NaN };
    return { kind: 'value', value: text };
  },
  equals: (a, b) => String(a).toUpperCase() === String(b).toUpperCase(),
  toClipboard: display => display + '!',
};
const field = (spec: Partial<ColumnDef>): ColumnDef => ({ headerName: 'Item', ...spec });

function create(...columns: ColumnDef[]) {
  const grid = new GridController({ rowCount: 1, colCount: columns.length, formulaPolicy: 'literal' });
  grid.applyColumnDefs(columns);
  return grid;
}

describe('validated paste previews', () => {
  it('resolves duplicate labels only on confirmation, commits once and retries only failures', async () => {
    const grid = create(field({ codec, copyPolicy: 'display' }), field({ type: 'number', emptyValue: 0 }),
      field({ review: { mode: 'warn', validate: n => Number(n) < 50 } }),
      field({ review: { mode: 'block', validate: async n => Number(n) > 0 } }));
    grid.setData([['old', 2, 3, 4]]);
    grid.setCellText(0, 1, '100');
    grid.paste([['Branch', '5']]);
    expect(grid.getDisplay(0, 1)).toBe('2');
    const committed = vi.fn();
    grid.on('cellcommit', committed);
    const plan = await grid.planPaste([['Branch', '', '60', '-2']]);
    expect(plan).toMatchObject({ changes: 2, warnings: 1, rejected: 2, unchanged: 0 });
    expect(plan.cells.map(cell => cell.status)).toEqual(['choose', 'clear', 'warning', 'invalid']);
    expect(plan.cells[0]!.choices).toEqual(['East', 'West']);
    expect(JSON.stringify(plan)).not.toContain('west-key');
    expect(grid.applyPastePlan(plan).status).toBe('blocked');
    expect(grid.applyPastePlan(plan, { partial: true }).status).toBe('blocked');
    expect(committed).not.toHaveBeenCalled();
    const chosen = await grid.retryPaste(plan, [{ row: 0, col: 0, choice: 1 }]);
    expect(chosen.cells[0]!.resolvedChoice).toBe('West');
    expect(grid.applyPastePlan(chosen, { partial: true, acceptWarnings: true })).toEqual({
      status: 'applied', applied: 3, remaining: 1,
    });
    expect(grid.applyPastePlan(chosen).status).toBe('stale');
    expect(committed).toHaveBeenCalledTimes(1);
    expect(grid.engine.getContent({ row: 0, col: 0 })).toBe('west-key');
    expect(grid.getValue(0, 1)).toBe(0);
    expect(grid.copySelection('edit')).toEqual([['Branch!']]);
    const fix = await grid.retryPaste(chosen, [{ row: 0, col: 3, text: '7' }]);
    expect(fix.cells).toHaveLength(1);
    expect(grid.applyPastePlan(fix).applied).toBe(1);
    await expect(grid.retryPaste(fix)).rejects.toThrow(/stale/);
    expect(grid.getValue(0, 3)).toBe(7);
    grid.undoLast();
    expect(grid.getValue(0, 3)).toBe(4);
    grid.undoLast();
    expect(grid.getDisplay(0, 0)).toBe('old');
    expect(grid.getValue(0, 1)).toBe(2);
    const same = await grid.planPaste([['OLD', '０２']]);
    expect(same.unchanged).toBe(2);
    expect(grid.applyPastePlan(same).applied).toBe(0);
  });

  it('preserves formulas, distinguishes empty storage and rejects invalid conversions', async () => {
    const grid = new GridController({ rowCount: 1, colCount: 8 });
    grid.applyColumnDefs([field({ codec }), field({ type: 'number' }), field({ emptyValue: '' }),
      field({ type: 'number', fullWidthMode: 'reject' }), field({ maxLength: 3 }),
      field({ options: ['OK'] }), field({ type: 'time' }), field({ editable: false })]);
    grid.setData([['a', '=1/3', null, 2, 'ok', 'OK', '09:00', 'locked']]);
    grid.engine.setContent({ row: 0, col: 0 }, '=1/0');
    expect(grid.getDisplay(0, 0)).toBe('#DIV/0!');
    grid.engine.setContent({ row: 0, col: 0 }, 'a');
    grid.setColumnFormat(1, '0.0');
    const plan = await grid.planPaste([['bad', '0.3', '', '３', 'long', 'NO', '99:88', 'x', 'y']]);
    expect(plan.cells.map(item => item.status)).toEqual([
      'invalid', 'same', 'clear', 'invalid', 'invalid', 'invalid', 'invalid', 'protected', 'outside',
    ]);
    expect(grid.applyPastePlan(plan, { partial: true }).applied).toBe(1);
    expect(grid.engine.getContent({ row: 0, col: 2 })).toBe('');
    expect(grid.getEditText(0, 1)).toBe('=1/3');
    expect((await grid.planPaste([['=1', '0.4']])).cells.map(cell => cell.status)).toEqual(['invalid', 'protected']);
    expect((await grid.planPaste([['nan']])).rejected).toBe(1);
    expect((await grid.planPaste([['skip']])).unchanged).toBe(1);
    expect((await grid.planPaste([['']], { blank: 'skip' })).cells[0]!.status).toBe('ignored');
    const clear = await grid.planPaste([['delete']]);
    expect(grid.applyPastePlan(clear).applied).toBe(1);
    expect(grid.getValue(0, 0)).toBeNull();
    const valid = await grid.planPaste([['OK', '930']], { start: { row: 0, col: 5 } });
    expect(grid.applyPastePlan(valid).applied).toBe(1);
    expect(grid.getValue(0, 6)).toBe('09:30');
    grid.setData([[null, 0, '', 1, 'n', null]]);
    const choice = await grid.planPaste([['OK']], { start: { row: 0, col: 5 } });
    expect(grid.applyPastePlan(choice).applied).toBe(1);
    expect((await grid.planPaste([['oops']], { start: { row: 0, col: 1 } })).rejected).toBe(1);
    grid.setColumnValidator(1, () => false);
    expect((await grid.planPaste([['1']], { start: { row: 0, col: 1 } })).rejected).toBe(1);
  });

  it('limits source and converted sizes, protects metadata and never keeps stale approval', async () => {
    const grid = create(field({ codec: { ...codec, parse: () => ({ kind: 'value', value: 'expanded' }) } }));
    await expect(grid.planPaste([['input']], { limits: { maxBytes: 2 } })).rejects.toThrow(/maxBytes/);
    await expect(grid.planPaste([['x']], { limits: { maxBytes: 2 } })).rejects.toThrow(/maxBytes/);
    const plan = await grid.planPaste([['x']]);
    const other = create(field({}));
    const replaced = await other.planPaste([['1']]);
    other.validation.setCellValidator(0, 0, () => false);
    expect(other.applyPastePlan(replaced).status).toBe('stale');
    other.validation.setCellValidator(0, 0, () => true);
    expect(other.applyPastePlan(plan).status).toBe('stale');
    await expect(other.retryPaste(plan)).rejects.toThrow(/stale/);
    grid.setColumnEditable(0, false);
    await expect(grid.retryPaste(plan)).rejects.toThrow(/stale/);
    expect(grid.applyPastePlan(plan).status).toBe('stale');
    let locked = false;
    other.setCellMetaProvider(() => ({ readOnly: locked }));
    const review = await other.planPaste([['1']]);
    locked = true;
    expect(other.applyPastePlan(review).status).toBe('stale');
    locked = false;
    const ok = await other.planPaste([['2']]);
    await expect(other.retryPaste(review)).rejects.toThrow(/stale/);
    expect(other.applyPastePlan(review).status).toBe('stale');
    other.cancelPastePlan();
    expect(other.applyPastePlan(ok).status).toBe('aborted');
    await expect(other.retryPaste(ok)).rejects.toThrow(/aborted/);
    other.beginEdit(0, 0);
    other.applyColumnDefs([field({ emptyValue: 0 })]);
    expect(other.getEdit()).toBeNull();
    const mask = create(field({ codec, copyPolicy: 'redact' }));
    expect(mask.copySelection()).toEqual([['•••']]);
  });

  it('aborts uncooperative checks, ignores late responses and classifies lookup failure without writing', async () => {
    let release!: (ok: boolean) => void;
    const grid = create(field({ review: { mode: 'warn', validate: value => {
      if (value === 'hold') return new Promise<boolean>(done => { release = done; });
      if (value === 'fail') throw new Error('offline');
      return true;
    } } }));
    const slow = grid.planPaste([['hold']]);
    const next = await grid.planPaste([['fail']]);
    await expect(slow).rejects.toThrow(/aborted/);
    release(true);
    expect(next.cells[0]!.status).toBe('failed');
    expect(grid.applyPastePlan(next).status).toBe('blocked');
    const stale = grid.planPaste([['hold']]);
    grid.engine.setContent({ row: 0, col: 0 }, 'replacement');
    release(true);
    await expect(stale).rejects.toThrow(/stale/);
    const stopped = new AbortController();
    const aborted = grid.planPaste([['hold']], { signal: stopped.signal });
    stopped.abort();
    await expect(aborted).rejects.toThrow(/aborted/);
    await expect(grid.planPaste([['z']], { signal: stopped.signal })).rejects.toThrow(/aborted/);
    const signal = new AbortController();
    const ready = await grid.planPaste([['z']], { signal: signal.signal });
    signal.abort();
    expect(grid.applyPastePlan(ready).status).toBe('aborted');
    await expect(grid.retryPaste(ready)).rejects.toThrow(/aborted/);
    expect(grid.getDisplay(0, 0)).toBe('replacement');
  });

  it('snapshots candidate identities and fails closed on ambiguous option lists', async () => {
    const fresh = choices.map(option => ({ ...option }));
    const grid = create(field({ codec: { ...codec, parse: () => ({ kind: 'choose', choices: fresh }) } }));
    const original = await grid.planPaste([['Branch']]);
    fresh[1]!.value = 'replacement';
    const retry = await grid.retryPaste(original, [{ row: 0, col: 0, choice: 1 }]);
    expect(retry.cells[0]!.status).toBe('choose');
    expect(grid.applyPastePlan(retry).status).toBe('blocked');
    fresh[1]!.label = 'East';
    expect((await grid.planPaste([['x']])).cells[0]!.status).toBe('failed');
    fresh[1] = { label: 'West', value: 'east-key' };
    expect((await grid.planPaste([['x']])).cells[0]!.status).toBe('failed');
    fresh.length = 0;
    expect((await grid.planPaste([['x']])).cells[0]!.status).toBe('failed');
  });

  it('normalizes full-width numerals identically at review and at commit', async () => {
    const parse = vi.fn<CellCodec['parse']>(text =>
      text === 'clear' ? { kind: 'clear' } : { kind: 'value', value: Number(text) });
    const grid = create(field({ type: 'number', emptyValue: 0, codec: { format: String, parse } }));
    const value = await grid.planPaste([['５']]);
    expect(grid.applyPastePlan(value).applied).toBe(1);
    expect(parse.mock.calls.map(([text]) => text)).toEqual(['5', '5']);
    expect(grid.getValue(0, 0)).toBe(5);
    const clear = await grid.planPaste([['clear']]);
    expect(grid.applyPastePlan(clear).applied).toBe(1);
    expect(grid.getValue(0, 0)).toBe(0);
  });

  it('rejects lookup changes and outages immediately before applying the approved choice', async () => {
    let phase = 'ready';
    const grid = create(field({ codec: { ...codec, parse: () => {
      if (phase === 'failed') throw new Error('offline');
      if (phase === 'unique') return { kind: 'value', value: 'replacement' };
      return { kind: 'choose', choices };
    } } }));
    const initial = await grid.planPaste([['Branch']]);
    const resolved = await grid.retryPaste(initial, [{ row: 0, col: 0, choice: 0 }]);
    phase = 'unique';
    expect(grid.applyPastePlan(resolved).status).toBe('stale');
    phase = 'failed';
    expect(grid.applyPastePlan(resolved).status).toBe('stale');
    expect(grid.undo.canUndo()).toBe(false);
    expect(grid.getValue(0, 0)).toBeNull();
  });

  it('lets a pending edit or cancellation interrupt an uncommitted batch', async () => {
    const grid = create(field({}));
    const current = await grid.planPaste([['1']]);
    grid.beginEdit(0, 0);
    expect(grid.applyPastePlan(current).status).toBe('stale');
    grid.cancelEdit();
    const rows = Array.from({ length: 513 }, () => ['test']);
    const pending = grid.planPaste(rows);
    setTimeout(() => grid.cancelPastePlan(), 0);
    await expect(pending).rejects.toThrow(/aborted/);
    expect(grid.getValue(0, 0)).toBeNull();
  });

  it('delivers a matrix once before either native or menu paste, even on reviewed columns', async () => {
    const c = create(field({ emptyValue: 0 }));
    const onPastePreview = vi.fn();
    const onPasteLimit = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { readText: async () => '2' } });
    render(<LatticaGrid controller={c} onPastePreview={onPastePreview} onPasteLimit={onPasteLimit} clipboardLimits={{ maxInputBytes: 1 }} />);
    const grid = screen.getByRole('grid');
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '紙');
    fireEvent.paste(grid, { clipboardData });
    expect(onPasteLimit).toHaveBeenCalledWith(expect.objectContaining({ limit: 'maxInputBytes', maximum: 1 }));
    clipboardData.setData('text/plain', '1');
    fireEvent.paste(grid, { clipboardData });
    fireEvent.contextMenu(grid, { clientX: 60, clientY: 40 });
    fireEvent.mouseDown(screen.getByText('Paste'));
    await waitFor(() => expect(onPastePreview.mock.calls).toEqual([[[['1']]], [[['2']]]]));
    expect(c.getValue(0, 0)).toBeNull();
  });
});

it('keys candidate requests by both parent and row, retaining prior selections on empty and failure', async () => {
  let finish!: (items: readonly CodecOption[]) => void;
  let fail!: (error: Error) => void;
  const load = vi.fn((row: string | number, parent: unknown) => {
    if (parent === 'slow') return new Promise<readonly CodecOption[]>((done, reject) => { finish = done; fail = reject; });
    if (parent === 'missing') return Promise.resolve([]);
    if (row === 'duplicate') return Promise.resolve([...choices, choices[0]!]);
    return Promise.resolve(choices);
  });
  const { result, rerender } = renderHook(({ rowKey, parent }) =>
    useLinkedChoices({ rowKey, parent, load, selected: ['old', 'east-key'] }),
    { initialProps: { rowKey: 'a', parent: 'slow' } });
  expect(result.current.status).toBe('pending');
  rerender({ rowKey: 'b', parent: 'present' });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => finish([]));
  expect(result.current.unavailable).toEqual(['old']);
  rerender({ rowKey: 'a', parent: 'slow' });
  rerender({ rowKey: 'a', parent: 'missing' });
  await act(async () => fail(new Error('offline')));
  await waitFor(() => expect(result.current.status).toBe('empty'));
  expect(result.current.unavailable).toEqual(['old', 'east-key']);
  rerender({ rowKey: 'duplicate', parent: 'present' });
  await waitFor(() => expect(result.current.status).toBe('failed'));
  act(() => result.current.reload());
  await waitFor(() => expect(result.current.status).toBe('failed'));
  expect(load).toHaveBeenCalledTimes(6);
});
