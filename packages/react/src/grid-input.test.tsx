import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GridController, TaibleGrid, TaibleGroup, TaibleTable, jaJP, type TaibleGridHandle } from './index.js';

afterEach(cleanup);

const grid = () => screen.getByRole('grid');
const make = () => new GridController({ rowCount: 20, colCount: 6 });
const point = (clientX: number, clientY: number, identifier = 1) => ({ clientX, clientY, identifier });
const start = (target: HTMLElement, ...touches: ReturnType<typeof point>[]) => fireEvent.touchStart(target, { touches });
const move = (target: HTMLElement, ...touches: ReturnType<typeof point>[]) =>
  fireEvent.touchMove(target, { touches, cancelable: true });
const horizontal = () => screen.getByRole('scrollbar', { name: 'Scroll columns' });
const vertical = () => screen.getByRole('scrollbar', { name: 'Scroll rows' });

describe('viewport input', () => {
  it('locks the swipe axis, ignores taps, and yields an outward swipe to the page', () => {
    const c = make();
    const scroll = vi.fn();
    const onCellClick = vi.fn();
    render(<TaibleGrid controller={c} width={248} height={120} onScrollChange={scroll} onCellClick={onCellClick} />);
    const surface = grid().querySelector('canvas')!;
    scroll.mockClear();
    start(surface, point(200, 50));
    expect(move(surface, point(196, 55))).toBe(true);
    fireEvent.touchEnd(surface);
    expect(move(surface, point(100, 20))).toBe(true);
    expect(scroll).not.toHaveBeenCalled();
    start(surface, point(200, 50));
    expect(move(surface, point(120, 32))).toBe(false);
    expect(move(surface, point(120, 20))).toBe(true);
    expect(move(surface, point(110, 10))).toBe(false);
    expect(scroll).toHaveBeenLastCalledWith({ left: 90, top: 0 });
    fireEvent.touchEnd(surface);
    start(surface, point(68, 110));
    expect(move(surface, point(72, 60))).toBe(false);
    expect(move(surface, point(108, 60))).toBe(true);
    expect(move(surface, point(82, 53))).toBe(false);
    expect(scroll).toHaveBeenLastCalledWith({ left: 90, top: 57 });
    expect(move(surface, point(70, -500))).toBe(false);
    expect(move(surface, point(60, -510))).toBe(true);
    expect(scroll).toHaveBeenLastCalledWith({ left: 90, top: 384 });
    expect(c.selection.getState().active).toEqual({ row: 0, col: 0 });
    expect(onCellClick).not.toHaveBeenCalled();
  });

  it('leaves cancelled, multi-finger, already-handled and native input gestures untouched', () => {
    const c = make();
    const scroll = vi.fn();
    render(<TaibleGrid controller={c} width={248} height={120} onScrollChange={scroll} />);
    const node = grid();
    const a = point(140, 96);
    const b = point(64, 30, 9);
    scroll.mockClear();
    start(node, a, b);
    move(node, b);
    start(node, a);
    move(node, a, b);
    move(node, point(40, 72));
    start(node, a);
    move(node, b);
    start(node, a);
    fireEvent.touchCancel(node);
    move(node, point(50, 60));
    start(node, a);
    fireEvent.touchMove(node, { touches: [point(23, 81)], cancelable: false });
    const canvas = node.querySelector('canvas')!;
    canvas.addEventListener('touchmove', event => event.preventDefault(), { once: true });
    start(canvas, a);
    move(canvas, point(64, 45));
    act(() => c.beginEdit(0, 0));
    const field = screen.getByTestId('lattica-editor');
    start(field, a);
    expect(move(field, point(34, 45))).toBe(true);
    expect(scroll).not.toHaveBeenCalled();
  });

  it('uses visible row height and scrollable page size for wheel lines and pages through fixed rails', () => {
    const c = new GridController({ rowCount: 40, colCount: 8, frozenRows: 1, frozenCols: 1 });
    c.resizeRow(1, 36);
    const scroll = vi.fn();
    const controls = { keys: Array.from({ length: 40 }, (_, i) => i),
      selection: { selectedKeys: new Set<number>(), onChange: vi.fn() },
      actions: [{ id: 'open', label: 'Open', onRequest: vi.fn() }] };
    const view = (touchScroll?: boolean) => <TaibleTable controller={c} rowControls={controls}
      touchScroll={touchScroll} width={540} bodyScroll={{ maxHeight: 120 }}
      summaryRows={[{ cells: {} }]} onScrollChange={scroll} />;
    const { rerender } = render(view());
    const left = screen.getByTestId('taible-row-selection');
    const right = screen.getByTestId('taible-row-actions');
    fireEvent.wheel(left, { deltaY: 1, deltaMode: 1 });
    expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: 36 });
    const page = Number.parseFloat(grid().style.width) - 148;
    fireEvent.wheel(right, { deltaX: 1, deltaY: 1, deltaMode: 2 });
    expect(scroll).toHaveBeenLastCalledWith({ left: page, top: 132 });
    start(left, point(12, 148));
    move(left, point(12, 78));
    expect(scroll).toHaveBeenLastCalledWith({ left: page, top: 202 });
    fireEvent.touchEnd(left);
    start(right, point(45, 110));
    move(right, point(20, 112));
    expect(scroll).toHaveBeenLastCalledWith({ left: page + 25, top: 202 });
    fireEvent.touchEnd(right);
    rerender(view(false));
    for (const node of [grid(), left, right]) {
      start(node, point(15, 118));
      expect(move(node, point(17, 68))).toBe(true);
    }
    expect(scroll).toHaveBeenLastCalledWith({ left: page + 25, top: 202 });
  });

  it('keeps vertical swipes native on autoHeight grids and respects hidden bars and changed sizing', () => {
    const c = make();
    const scroll = vi.fn();
    const { rerender } = render(<TaibleGrid controller={c} width={248} autoHeight
      locale={jaJP} onScrollChange={scroll} />);
    expect(screen.getByRole('scrollbar', { name: '列を移動' })).toBeTruthy();
    start(grid(), point(222, 70));
    expect(move(grid(), point(219, 28))).toBe(true);
    start(grid(), point(222, 70));
    expect(move(grid(), point(169, 69))).toBe(false);
    expect(scroll).toHaveBeenLastCalledWith({ left: 53, top: 0 });
    expect(fireEvent.wheel(grid(), { deltaX: 2, deltaY: 96, cancelable: true })).toBe(true);
    expect(scroll).toHaveBeenLastCalledWith({ left: 55, top: 0 });
    rerender(<TaibleGrid controller={c} width={248} height={140} scrollbars="none" />);
    expect(screen.queryByRole('scrollbar')).toBeNull();
    rerender(<TaibleGrid controller={c} width={980} height={120} locale={jaJP} />);
    expect(screen.getByRole('scrollbar', { name: '行を移動' })).toBeTruthy();
    rerender(<TaibleGrid controller={c} width={980} autoHeight />);
    expect(screen.queryByRole('scrollbar')).toBeNull();
  });
});

describe('mouse and keyboard scrolling', () => {
  it('inherits a group nonce for scrollbar styles', () => {
    render(<TaibleGroup title="List" nonce="page" tables={[
      { id: 'one', title: 'Items', controller: make(), fill: false, width: 200, height: 100 },
    ]} />);
    expect(grid().querySelector('style')?.getAttribute('nonce')).toBe('page');
  });

  it('reaches both final edges by dragging and clicking the tracks, independent of selection', () => {
    const c = make();
    const ref = createRef<TaibleGridHandle>();
    const onCellClick = vi.fn();
    render(<TaibleGrid controller={c} ref={ref} width={248} height={120} onCellClick={onCellClick} />);
    expect(horizontal().getAttribute('aria-controls')).toBe(grid().id);
    expect(vertical().getAttribute('aria-orientation')).toBe('vertical');
    fireEvent.mouseDown(horizontal(), { clientX: 10 });
    fireEvent.mouseMove(document.body, { buttons: 1, clientX: 300 });
    fireEvent.mouseUp(document.body);
    expect(horizontal().getAttribute('aria-valuenow')).toBe('400');
    fireEvent.mouseDown(vertical(), { clientY: 83, button: 2 });
    expect(vertical().getAttribute('aria-valuenow')).toBe('0');
    fireEvent.mouseDown(vertical(), { clientY: 83 });
    fireEvent.mouseUp(vertical());
    expect(vertical().getAttribute('aria-valuenow')).toBe('384');
    expect(ref.current!.getCellClientRect(19, 5)).toMatchObject({ left: 148, top: 96, width: 100, height: 24 });
    fireEvent.wheel(vertical(), { deltaY: -1 });
    expect(vertical().getAttribute('aria-valuenow')).toBe('383');
    expect(c.selection.getState().active).toEqual({ row: 0, col: 0 });
    expect(onCellClick).not.toHaveBeenCalled();
  });

  it('supports line, page and endpoint navigation without moving the active cell', () => {
    const c = make();
    render(<TaibleGrid controller={c} width={248} height={120} />);
    for (const [node, first, page, last] of [
      [horizontal(), 'ArrowRight', 200, 400], [vertical(), 'ArrowDown', 96, 384],
    ] as const) {
      const value = () => Number(node.getAttribute('aria-valuenow'));
      expect(fireEvent.keyDown(node, { key: 'Tab' })).toBe(true);
      fireEvent.keyDown(node, { key: first });
      expect(value()).toBe(24);
      fireEvent.keyDown(node, { key: 'PageDown' });
      expect(value()).toBe(24 + page);
      fireEvent.keyDown(node, { key: 'End' });
      expect(value()).toBe(last);
      fireEvent.keyDown(node, { key: 'Home' });
      expect(value()).toBe(0);
    }
    expect(c.selection.getState().active).toEqual({ row: 0, col: 0 });
  });
});
