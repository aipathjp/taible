import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GridController, GridEditSession, SessionSaveError, TaibleGrid, jaJP, type TaibleGridHandle } from './index.js';

afterEach(cleanup);
const make = () => new GridController({ rowCount: 3, colCount: 2 });
const flush = async (session: GridEditSession) => {
  let result!: boolean;
  await act(async () => { result = await session.flush(); });
  return result;
};

it('waits for one form, not another controller, and keeps edits made during a pending save', async () => {
  const c = make();
  const other = make();
  other.beginEdit(0, 0, 'other');
  let finish!: () => void;
  const save = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const session = new GridEditSession(save);
  render(<TaibleGrid controller={c} editSession={session} rowKeys={['alpha','beta','gamma']} />);
  expect(await flush(session)).toBe(true);
  act(() => c.beginEdit(1, 0, '23'));
  expect(await session.waitForSave()).toBe(false);
  await act(async () => {
    const first = session.flush();
    expect(session.flush()).toBe(first);
    expect(session.waitForSave()).toBe(first);
    await Promise.resolve();
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith([expect.objectContaining({
      rowKey: 'beta', value: 23, physicalRow: 1, physicalCol: 0,
    })], expect.any(AbortSignal));
    c.setCellText(1, 1, 'second', { source: 'form' });
    finish();
    expect(await first).toBe(false);
  });
  expect(other.getEdit()?.draft).toBe('other');
  expect(await session.waitForSave()).toBe(false);
  save.mockResolvedValue(undefined);
  expect(await flush(session)).toBe(true);
  expect(await session.waitForSave()).toBe(true);
  expect(save).toHaveBeenCalledTimes(2);
});

it('keeps failed drafts for retry, focuses by current row key and announces failures without content', async () => {
  const c = make();
  const save = vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValue(undefined);
  const session = new GridEditSession(save);
  const mount = (keys?: string[]) => <TaibleGrid controller={c} locale={jaJP} rowKeys={keys} editSession={session} />;
  const { rerender } = render(mount(['a', 'b', 'c']));
  act(() => c.setCellText(0, 0, 'item', { source: 'form' }));
  rerender(mount(['b', 'c', 'a']));
  expect(await flush(session)).toBe(false);
  expect(screen.getByRole('alert').textContent).toContain('保存できません');
  expect(screen.getByRole('alert').textContent).not.toContain('private');
  expect(c.getActiveCell()).toEqual({ row: 2, col: 0 });
  expect(document.activeElement).toBe(screen.getByRole('grid'));
  save.mockRejectedValueOnce(new Error());
  rerender(mount());
  expect(await flush(session)).toBe(false);
  expect(await flush(session)).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
  act(() => { c.setCellText(0, 0, 'second', { source: 'form' }); c.hideColumn(0); });
  save.mockRejectedValueOnce(new Error());
  expect(await flush(session)).toBe(false);
  expect(await flush(session)).toBe(true);
});

it('leaves unfinished composition, a rejected value and a cancelled draft out of the save callback', async () => {
  const c = make();
  const save = vi.fn(async () => {});
  const session = new GridEditSession(save);
  const ref = createRef<TaibleGridHandle>();
  render(<TaibleGrid ref={ref} controller={c} editSession={session} />);
  act(() => c.beginEdit(0, 0, 'draft'));
  const edit = screen.getByTestId('lattica-editor');
  fireEvent.compositionStart(edit);
  fireEvent.blur(edit);
  expect(await flush(session)).toBe(false);
  expect(ref.current!.commitEditing()).toBe(false);
  expect(screen.getByRole('alert').textContent).toContain('composing');
  expect(c.getEdit()?.draft).toBe('draft');
  fireEvent.compositionEnd(edit);
  act(() => session.cancel());
  expect(c.getEdit()).toBeNull();
  act(() => {
    c.setColumnType(1, 'number');
    c.setColumnFullWidthMode(1, 'reject');
    c.beginEdit(1, 1, '２');
  });
  expect(await flush(session)).toBe(false);
  expect(screen.getByRole('alert').textContent).toContain('Input rejected');
  expect(c.getActiveCell()).toEqual({ row: 1, col: 1 });
  act(() => { c.setCellText(0, 1, '1', { source: 'form' }); c.setCellText(0, 0, 'a', { source: 'form' }); });
  expect(await flush(session)).toBe(false);
  expect(save).not.toHaveBeenCalled();
  act(() => c.setCellText(1, 1, '2', { source: 'form' }));
  expect(await flush(session)).toBe(true);
});

it('cancels before and after dispatch and releases pending work when the form unmounts', async () => {
  const c = make();
  let record!: AbortSignal;
  let complete!: () => void;
  const session = new GridEditSession((_, signal) => {
    record = signal;
    return new Promise<void>((resolve, reject) => {
      signal.addEventListener('abort', reject);
      complete = resolve;
    });
  });
  const { unmount } = render(<TaibleGrid controller={c} editSession={session} />);
  act(() => c.setCellText(0, 1, 'two', { source: 'form' }));
  await act(async () => {
    const early = session.flush();
    session.cancel();
    expect(await early).toBe(false);
    const late = session.flush();
    await Promise.resolve();
    complete();
    session.cancel();
    expect(await late).toBe(false);
    const active = session.flush();
    await Promise.resolve();
    unmount();
    expect(record.aborted).toBe(true);
    expect(await active).toBe(false);
  });
});

it('focuses the explicitly rejected change and releases an unresponsive save on cancel', async () => {
  const c = make();
  let count = 0;
  const session = new GridEditSession(async (batch, signal) => {
    if (count++ === 0) throw new SessionSaveError(batch[1]!);
    if (count === 2) {
      session.cancel();
      expect(signal.aborted).toBe(true);
      throw new Error('aborted');
    }
    await new Promise(() => {});
  });
  render(<TaibleGrid controller={c} editSession={session} />);
  act(() => c.paste([['item', '3']]));
  expect(await flush(session)).toBe(false);
  expect(c.getActiveRef()).toBe('B1');
  expect(await flush(session)).toBe(false);
  await act(async () => {
    const task = session.flush();
    await Promise.resolve();
    session.cancel();
    expect(await task).toBe(false);
  });
});
