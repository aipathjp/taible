import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GridController, TaibleGrid, type TaibleGridHandle } from './index.js';

afterEach(cleanup);

function sheet(frozen = 0) {
  return new GridController({
    rowCount: 100_000, colCount: 8, frozenRows: frozen, frozenCols: frozen,
    defaultColWidth: 80, defaultRowHeight: 24, rowHeaderWidth: 40, colHeaderHeight: 24,
  });
}

const size = { width: 280, height: 144 };
const surface = 'lattica-ime-surface';
const editor = 'lattica-editor';
const wheel = (grid: HTMLElement, x: number, y: number) =>
  fireEvent.wheel(grid, { deltaX: x, deltaY: y, cancelable: true });

describe('edit target visibility', () => {
  it('brings the composition surface back before a draft or a commit exists', () => {
    const controller = sheet();
    const commit = vi.fn();
    const scroll = vi.fn();
    const ref = createRef<TaibleGridHandle>();
    render(<TaibleGrid {...size} controller={controller} ref={ref} imeSafeInput
      onCellCommit={commit} onScrollChange={scroll} />);
    const grid = screen.getByRole('grid');
    const input = screen.getByTestId(surface);
    wheel(grid, 310, 620);
    expect(ref.current!.getCellClientRect(0, 0)).toBeNull();
    expect(controller.getActiveRef()).toBe('A1');
    scroll.mockClear();

    fireEvent.compositionStart(input);
    expect(ref.current!.getCellClientRect(0, 0)).toMatchObject({ left: 40, top: 24 });
    expect(input.style.left).toBe('40px');
    expect(input.style.top).toBe('24px');
    expect(document.activeElement).toBe(input);
    fireEvent.input(input, { target: { value: 'け' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(controller.getEdit()).toBeNull();
    expect(controller.getActiveRef()).toBe('A1');
    fireEvent.compositionEnd(input, { target: { value: '検査' } });
    const field = screen.getByTestId(editor);
    expect(field.style.top).toBe('24px');
    expect(controller.getEdit()?.draft).toBe('検査');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(controller.getEditText(0, 0)).toBe('検査');
    expect(controller.getActiveRef()).toBe('A2');
    expect(document.activeElement).toBe(screen.getByTestId(surface));
  });

  it.each(['F2', 'x'])('reveals a partly obscured cell behind the frozen bands on %s only once', key => {
    const controller = sheet(1);
    controller.selection.setActive({ row: 2, col: 2 });
    const scroll = vi.fn();
    const commit = vi.fn();
    render(<TaibleGrid {...size} controller={controller} onScrollChange={scroll} onCellCommit={commit} />);
    const grid = screen.getByRole('grid');
    wheel(grid, 96, 30);
    scroll.mockClear();
    fireEvent.keyDown(grid, { key });
    const field = screen.getByTestId(editor);
    expect(scroll).toHaveBeenCalledWith({ left: 80, top: 24 });
    expect(field.style.left).toBe('120px');
    expect(field.style.top).toBe('48px');
    expect(controller.getEdit()?.draft).toBe(key === 'x' ? key : '');

    // Manual scrolling and further typing in an existing session stay independent.
    wheel(grid, 10, 6);
    fireEvent.change(field, { target: { value: 'updated' } });
    expect(scroll).toHaveBeenLastCalledWith({ left: 90, top: 30 });
    expect(scroll).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(commit).not.toHaveBeenCalled();
    expect(controller.getActiveRef()).toBe('C3');
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it('uses the editor address for imperative edits, including the last virtual row', () => {
    const controller = sheet();
    const scroll = vi.fn();
    render(<TaibleGrid {...size} controller={controller} onScrollChange={scroll} />);
    wheel(screen.getByRole('grid'), 12, 8);
    act(() => controller.beginEdit(5, 3));
    expect(scroll).toHaveBeenLastCalledWith({ left: 80, top: 24 });
    expect(controller.getActiveRef()).toBe('A1');
    act(() => controller.cancelEdit());
    act(() => controller.beginEdit(99_999, 7));
    const field = screen.getByTestId(editor);
    expect(field.style.top).toBe('120px');
    expect(field.style.left).toBe('200px');
    expect(scroll).toHaveBeenLastCalledWith({ left: 400, top: 2_399_880 });
    expect(controller.getActiveRef()).toBe('A1');
  });

  it('keeps a pinned cell still and leaves the other grid alone', () => {
    const fixed = sheet(1);
    const other = sheet();
    const scroll = vi.fn();
    render(<>
      <TaibleGrid {...size} controller={fixed} imeSafeInput onScrollChange={scroll} />
      <TaibleGrid {...size} controller={other} imeSafeInput />
    </>);
    const [a, b] = screen.getAllByRole('grid');
    wheel(a!, 280, 620);
    wheel(b!, 140, 300);
    scroll.mockClear();
    const pinned = within(a!).getByTestId(surface);
    const second = within(b!).getByTestId(surface);
    fireEvent.compositionStart(pinned);
    fireEvent.compositionEnd(pinned, { target: { value: '' } });
    expect(pinned.style.top).toBe('24px');
    expect(second.style.top).toBe('-276px');
    act(() => second.focus());
    fireEvent.compositionStart(second);
    expect(second.style.top).toBe('24px');
    expect(document.activeElement).toBe(second);
    expect(scroll).not.toHaveBeenCalled();
  });

  it('keeps the leading edge of an oversized field stable across composition and editing', () => {
    const controller = sheet(1);
    controller.selection.setActive({ row: 2, col: 2 });
    controller.setColumnWidth(2, 320);
    const scroll = vi.fn();
    render(<TaibleGrid {...size} controller={controller} imeSafeInput onScrollChange={scroll} />);
    scroll.mockClear();
    const input = screen.getByTestId(surface);
    fireEvent.compositionStart(input);
    expect(input.style.left).toBe('120px');
    fireEvent.compositionEnd(input, { target: { value: 'draft' } });
    expect(screen.getByTestId(editor).style.left).toBe('120px');
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('reveals the full editor span when the merge anchor is already visible', () => {
    const controller = sheet();
    controller.selection.setActive({ row: 4, col: 2 });
    controller.selection.extendTo({ row: 5, col: 3 });
    controller.mergeSelection();
    controller.selection.setActive({ row: 4, col: 2 });
    render(<TaibleGrid {...size} controller={controller} />);
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'F2' });
    const field = screen.getByTestId(editor);
    expect(field.style.left).toBe('120px');
    expect(field.style.top).toBe('96px');
    expect(field.style.width).toBe('160px');
    expect(field.style.height).toBe('48px');
  });

  it.each(['locked', 'disabled'])('does not interrupt browsing a %s cell', state => {
    const controller = sheet();
    if (state === 'locked') controller.setCellReadOnly(0, 0, true);
    const scroll = vi.fn();
    render(<TaibleGrid {...size} controller={controller} imeSafeInput
      selectionDisabled={state === 'disabled'} onScrollChange={scroll} />);
    const input = screen.getByTestId(surface);
    wheel(screen.getByRole('grid'), 140, 300);
    scroll.mockClear();
    fireEvent.compositionStart(input);
    fireEvent.compositionEnd(input, { target: { value: 'draft' } });
    fireEvent.keyDown(input, { key: 'F2' });
    expect(input.style.top).toBe('-276px');
    expect(controller.getEdit()).toBeNull();
    expect(scroll).not.toHaveBeenCalled();
  });
});
