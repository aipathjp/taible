import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GridController, TaibleGrid, TaibleTable, jaJP, type TaibleGridHandle } from './index.js';
import { listenGridInput } from './grid-input.js';
import { glide } from './momentum.js';
import { moveWithinForm } from './keyboard.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const root = () => screen.getByRole('grid');
const pos = (x: number, y: number) => ({ clientX: 10 + x * 2, clientY: 20 + y * 2 });
function zoom(node: HTMLElement, width: number, height: number) {
  Object.defineProperties(node, { offsetWidth: { value: width }, offsetHeight: { value: height } });
  vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, width * 2, height * 2));
}

it('projects clicks, drags, header sizing, editor and client rectangles through ancestor zoom', () => {
  const controller = new GridController({ rowCount: 6, colCount: 3 });
  const ref = createRef<TaibleGridHandle>();
  const menus = vi.fn(() => [{ id: 'save', label: 'Save', action: vi.fn() }]);
  const action = vi.fn();
  controller.setColumnType(1, 'link');
  controller.setCellText(0, 1, 'Open');
  render(<TaibleGrid controller={controller} ref={ref} width={348} height={168}
    imeSafeInput onCellAction={action} linkActivation="click" contextMenu={menus} />);
  const grid = root();
  zoom(grid, 348, 168);
  expect(ref.current!.getCellClientRect(0, 1)).toMatchObject({ left: 306, top: 68, width: 200, height: 48 });
  expect(ref.current!.getRowClientRect(2)).toMatchObject({ top: 164, height: 48 });
  expect(ref.current!.getRowClientRects()[2]).toEqual({ row: 2, top: 164, height: 48 });
  const click = pos(198, 36);
  fireEvent.mouseDown(grid, { ...click, button: 2 });
  fireEvent.mouseDown(grid, { ...click, ctrlKey: true });
  expect(controller.getActiveRef()).toBe('A1');
  fireEvent.mouseDown(grid, { ...click, buttons: 1 });
  fireEvent(grid, new Event('lostpointercapture', { bubbles: true }));
  fireEvent.mouseUp(grid, click);
  expect(action).not.toHaveBeenCalled();
  expect(fireEvent.mouseDown(grid, { ...click, buttons: 1 })).toBe(false);
  fireEvent.mouseUp(grid, click);
  expect(action).toHaveBeenCalledOnce();
  fireEvent.contextMenu(grid, click);
  expect(menus).toHaveBeenCalledWith(expect.objectContaining({ row: 0, col: 1 }));
  expect(grid.contains(screen.getByRole('menu'))).toBe(false);
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  fireEvent.mouseDown(grid, { ...click, buttons: 1 });
  fireEvent.mouseMove(grid, { ...pos(288, 86), buttons: 1 });
  fireEvent.mouseUp(grid, pos(288, 86));
  expect(controller.getActiveRef()).toBe('C3');
  expect(action).toHaveBeenCalledOnce();
  fireEvent.doubleClick(grid, pos(288, 86));
  expect(screen.getByTestId('lattica-editor').style.left).toBe('248px');
  fireEvent.keyDown(screen.getByTestId('lattica-editor'), { key: 'Escape' });
  fireEvent.mouseDown(grid, { ...pos(148, 10), buttons: 1 });
  fireEvent.mouseMove(grid, { ...pos(171, 10), buttons: 1 });
  fireEvent.mouseUp(grid);
  expect(controller.getColumnWidth(0)).toBe(123);
});

it('allows form-only traversal, reversed wrapping and skip rules with a finite last cell', () => {
  const c = new GridController({ rowCount: 2, colCount: 3 });
  c.setColumnType(0, 'link');
  c.setColumnEditable(1, false);
  const action = vi.fn();
  render(<TaibleGrid controller={c} enterActivatesLink={false} enterMoves={{ row: 0, col: 1 }}
    wrapNavigation canNavigate={cell => cell.editable} tabMoves={{ row: 1, col: 0 }}
    locale={jaJP} onCellAction={action} />);
  const press = (key: string, shiftKey = false) => fireEvent.keyDown(root(), { key, shiftKey });
  press('Enter');
  expect(c.getActiveRef()).toBe('C1');
  expect(action).not.toHaveBeenCalled();
  press('Enter');
  expect(c.getActiveRef()).toBe('A2');
  press('Enter', true);
  expect(c.getActiveRef()).toBe('C1');
  press('Tab', true);
  expect(c.getActiveRef()).toBe('A2');
  press('Tab');
  expect(c.getActiveRef()).toBe('C1');
  press('F2');
  fireEvent.keyDown(screen.getByTestId('lattica-editor'), { key: 'Tab' });
  expect(c.getActiveRef()).toBe('C2');
  expect(press('Tab')).toBe(true);
  expect(c.getActiveRef()).toBe('C2');
  press('ArrowLeft', true);
  expect(screen.getByRole('gridcell').getAttribute('aria-description')).toContain('読み取り専用');
  expect(screen.getByRole('gridcell').getAttribute('aria-description')).toContain('B2 から C2');
  const never = vi.fn(() => false);
  moveWithinForm(c, -1, 0, { canNavigate: never });
  moveWithinForm(c, 0, 0, { canNavigate: never });
  moveWithinForm(c, 1, NaN, { canNavigate: never });
  moveWithinForm(c, NaN, 1, { canNavigate: never });
  expect(never).toHaveBeenCalledOnce();
  moveWithinForm(c, -1, 1, { wrapNavigation: true });
  expect(c.getActiveRef()).toBe('C1');
  moveWithinForm(c, 1, 0, { wrapNavigation: true, canNavigate: never });
  expect(c.getActiveRef()).toBe('C1');
});

it('binds overlays by stable keys through reorder and closes on disappearance', () => {
  const c = new GridController({ rowCount: 2, colCount: 2 });
  c.setData([['z', 1], ['a', 2]]);
  const close = vi.fn();
  const props = {
    controller: c, rowKeys: ['a', 'b'], cellOverlay: { rowKey: 'a', physicalCol: 1 }, onCellOverlayClose: close,
  };
  const card = ({ row, col, rowKey }: { row: number; col: number; rowKey?: string | number }) =>
    <span>{rowKey} {row} {col}</span>;
  const { rerender } = render(<TaibleGrid {...props} renderCellOverlay={card} />);
  expect(screen.getByText('a 0 1')).toBeTruthy();
  act(() => c.toggleSort(0));
  expect(screen.getByText('a 1 1')).toBeTruthy();
  expect(c.getActiveCell()).toEqual({ row: 1, col: 1 });
  expect(c.getActiveRef()).toBe('B1');
  act(() => c.moveColumn(1, 0));
  expect(screen.getByText('a 1 0')).toBeTruthy();
  rerender(<TaibleGrid {...props} rowKeys={['b', 'a']} renderCellOverlay={card} />);
  expect(screen.getByText('a 0 0')).toBeTruthy();
  act(() => c.hideColumn(0));
  expect(screen.queryByTestId('lattica-cell-overlay')).toBeNull();
  expect(close).toHaveBeenCalled();
  rerender(<TaibleGrid {...props} rowKeys={undefined} renderCellOverlay={card} />);
  expect(screen.queryByTestId('lattica-cell-overlay')).toBeNull();
});

it('continues a released swipe in local pixels and stops on a new gesture, motion setting or boundary', () => {
  const node = document.createElement('div');
  document.body.appendChild(node);
  zoom(node, 200, 140);
  const move = vi.fn((_x: number, _y: number) => true);
  let next!: FrameRequestCallback;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => { next = fn; return 5; });
  const cancelled = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const pref = { matches: false } as MediaQueryList;
  vi.spyOn(window, 'matchMedia').mockReturnValue(pref);
  const dispose = listenGridInput(node, move, true, undefined, true);
  const press = () => fireEvent.touchStart(node, { touches: [{ identifier: 2, ...pos(190, 100) }] });
  press();
  fireEvent.touchEnd(node);
  press();
  fireEvent.touchMove(node, { cancelable: true, touches: [{ identifier: 2, ...pos(110, 97) }] });
  expect(move).toHaveBeenLastCalledWith(80, 0, 0);
  fireEvent.touchEnd(node);
  next(window.performance.now() + 10);
  expect(move).toHaveBeenCalledTimes(2);
  expect(move.mock.calls[1]![0]).toBeGreaterThan(0);
  press();
  expect(fireEvent.touchEnd(node, { cancelable: true })).toBe(false);
  press();
  fireEvent.touchMove(node, { cancelable: true, touches: [{ identifier: 2, ...pos(110, 97) }] });
  fireEvent.touchEnd(node);
  fireEvent.touchStart(document.body);
  expect(cancelled).toHaveBeenCalledWith(5);
  press();
  fireEvent.touchMove(node, { cancelable: true, touches: [{ identifier: 2, ...pos(190, 50) }] });
  fireEvent.touchEnd(node);
  move.mockReturnValue(false);
  next(window.performance.now() + 10);
  expect(move).toHaveBeenLastCalledWith(0, expect.any(Number), 0);
  fireEvent.wheel(node, { deltaY: 20 });
  move.mockClear();
  glide(node, 0.01, true, move);
  next(window.performance.now() + 15);
  glide(node, 1, true, move);
  next(window.performance.now() + 300);
  Object.assign(pref, { matches: true });
  glide(node, 1, true, move);
  next(window.performance.now() + 15);
  Object.assign(pref, { matches: false });
  node.hidden = true;
  glide(node, 1, true, move);
  next(window.performance.now() + 15);
  node.remove();
  glide(node, 1, true, move);
  next(window.performance.now() + 15);
  expect(move).not.toHaveBeenCalled();
  dispose();
});


it('opts table rails into the same input ownership and stops a glide when a picker opens', () => {
  const controller = new GridController({ rowCount: 12, colCount: 2 });
  const keys = Array.from({ length: 12 }, (_, i) => i);
  const props = { controller, touchInertia: true, rowControls: {
    keys, actions: [{ id: 'edit', label: 'Edit', onRequest: vi.fn() }],
  } };
  const { rerender } = render(<TaibleTable {...props} />);
  rerender(<TaibleTable {...props} rowKeys={keys} cellOverlay={{ rowKey: 1, physicalCol: 1 }}
    renderCellOverlay={({ rowKey }) => <button>Row {rowKey}</button>} />);
  expect(screen.getByText('Row 1')).toBeTruthy();
});

it('reveals an overlay at zoom in its scrollable parent and adapts to keyboard resize without trapping scrolling', () => {
  const grid = new GridController({ rowCount: 8, colCount: 4 });
  const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, width: 480, height: 340 });
  vi.stubGlobal('visualViewport', viewport);
  const { unmount } = render(<div data-testid="parent" style={{ overflowY: 'auto', overflowX: 'hidden' }}>
    <TaibleGrid controller={grid} width={360} height={240} cellOverlay={{ row: 5, col: 2 }}
      renderCellOverlay={() => <input />} />
  </div>);
  const layer = screen.getByTestId('lattica-cell-overlay');
  const parent = screen.getByTestId('parent');
  zoom(root(), 360, 240);
  vi.spyOn(parent, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 300, 160));
  Object.defineProperties(layer, {
    offsetWidth: { value: 146 }, offsetHeight: { value: 75 }, scrollHeight: { value: 180 },
  });
  const reveal = vi.spyOn(layer, 'scrollIntoView');
  act(() => viewport.dispatchEvent(new Event('resize')));
  expect(reveal).toHaveBeenCalledOnce();
  expect(parseFloat(layer.style.maxHeight)).toBe(80);
  expect(parseFloat(layer.style.maxWidth)).toBe(150);
  act(() => viewport.dispatchEvent(new Event('scroll')));
  expect(reveal).toHaveBeenCalledOnce();
  unmount();
  vi.unstubAllGlobals();
});
