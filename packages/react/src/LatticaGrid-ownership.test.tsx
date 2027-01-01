import { useState } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GridController, LatticaGrid, TaibleTable } from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const origin = { row: 0, col: 0 };
const make = () => new GridController({ rowCount: 40, colCount: 6 });

describe('input ownership', () => {
  it.each(['local', 'portal', 'detail'])('isolates a %s input without disabling native editing or scrolling', kind => {
    const c = make();
    c.setCellText(0, 0, 'saved');
    c.setColumnType(0, 'link');
    const action = vi.fn();
    const close = vi.fn();
    const scroll = vi.fn();
    const input = <input aria-label="Search" defaultValue="draft" />;
    if (kind === 'detail') c.toggleDetail(0);
    render(<LatticaGrid controller={c} width={260} height={200} onCellAction={action}
      cellOverlay={kind === 'detail' ? null : origin} onCellOverlayClose={close}
      onScrollChange={scroll} renderDetail={() => input}
      renderCellOverlay={() => kind === 'portal' ? createPortal(input, document.body) : input} />);
    scroll.mockClear();
    const field = screen.getByRole('textbox');
    field.focus();
    const point = { clientX: 164, clientY: 90 };
    fireEvent.mouseDown(field, point);
    fireEvent.mouseMove(field, point);
    fireEvent.mouseUp(field, point);
    fireEvent.doubleClick(field, point);
    expect(fireEvent.contextMenu(field, point)).toBe(true);
    expect(fireEvent.wheel(field, { deltaX: 99, deltaY: 120 })).toBe(true);
    for (const key of ['Enter', 'ArrowDown', 'Tab', 'Delete', 'Backspace', 'F2', 'a']) {
      expect(fireEvent.keyDown(field, { key })).toBe(true);
    }
    expect(fireEvent.keyDown(field, { key: 'z', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(field, { key: 'Escape', isComposing: true })).toBe(true);
    const data = new DataTransfer();
    data.setData('text/plain', 'native');
    expect(fireEvent.paste(field, { clipboardData: data })).toBe(true);
    expect(fireEvent.copy(field, { clipboardData: data })).toBe(true);
    expect(data.getData('text/plain')).toBe('native');
    expect(c.getEdit()).toBeNull();
    expect(c.getEditText(0, 0)).toBe('saved');
    expect(c.selection.getState().active).toEqual(origin);
    expect(scroll).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(kind === 'detail' ? 0 : 1);
    expect(document.activeElement).toBe(kind === 'detail' ? field : screen.getByRole('grid'));
  });

  it('gives the inner grid exclusive ownership of input, drag, wheel, clipboard and Escape', () => {
    const outer = make(), inner = make();
    outer.setCellText(0, 0, 'outer');
    inner.setCellText(0, 0, 'inner');
    const click = vi.fn(), close = vi.fn(), scroll = vi.fn();
    render(<LatticaGrid controller={outer} width={380} height={280} onCellClick={click}
      onScrollChange={scroll} cellOverlay={origin} onCellOverlayClose={close}
      renderCellOverlay={() => <LatticaGrid controller={inner} width={250} height={160} />} />);
    scroll.mockClear();
    const nested = screen.getAllByRole('grid')[1]!;
    const point = { clientX: 65, clientY: 40 };
    fireEvent.mouseDown(nested, point);
    fireEvent.mouseMove(nested, { buttons: 1, clientX: 160, clientY: 70 });
    fireEvent.mouseUp(nested);
    fireEvent.mouseDown(nested, point);
    fireEvent.mouseUp(nested);
    fireEvent.keyDown(nested, { key: 'Escape' });
    const data = new DataTransfer();
    data.setData('text/plain', 'pasted');
    fireEvent.paste(nested, { clipboardData: data });
    expect(inner.getEditText(0, 0)).toBe('pasted');
    fireEvent.keyDown(nested, { key: 'ArrowRight' });
    expect(inner.selection.getState().active.col).toBe(1);
    fireEvent.wheel(nested, { deltaY: 66 });
    expect(scroll).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(outer.selection.getState().active).toEqual(origin);
    expect(outer.getEditText(0, 0)).toBe('outer');
  });

  it('respects consumed Escape and returns focus on explicit close', () => {
    const c = make();
    function Example() {
      const [open, setOpen] = useState(true);
      return <LatticaGrid controller={c} cellOverlay={open ? origin : null} onCellOverlayClose={() => setOpen(false)}
        renderCellOverlay={({ close }) => <button onKeyDown={e => e.preventDefault()} onClick={close}>Return</button>} />;
    }
    render(<Example />);
    const button = screen.getByRole('button', { name: 'Return' });
    button.focus();
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.getByTestId('lattica-cell-overlay')).toBeTruthy();
    fireEvent.click(button);
    expect(screen.queryByTestId('lattica-cell-overlay')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('grid'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(c.selection.getState().active.row).toBe(1);
  });

  it('holds an IME conversion until completion and leaves focus in the next grid on blur', () => {
    const first = make(), second = make();
    render(<><LatticaGrid controller={first} imeSafeInput /><LatticaGrid controller={second} imeSafeInput /></>);
    const [a, b] = screen.getAllByRole('grid');
    const ime = within(a!).getByTestId('lattica-ime-surface');
    expect(document.activeElement).toBe(ime);
    fireEvent.compositionStart(ime);
    fireEvent.input(ime, { target: { value: 'か' } });
    fireEvent.keyDown(ime, { key: 'Enter' });
    expect(first.getEdit()).toBeNull();
    fireEvent.compositionEnd(ime, { target: { value: '確認' } });
    const editor = screen.getByTestId('lattica-editor');
    expect(first.getEdit()?.draft).toBe('確認');
    expect(screen.getByTestId<HTMLTextAreaElement>('lattica-editor').selectionStart).toBe(2);
    fireEvent.keyDown(editor, { key: 'Enter', keyCode: 229 });
    expect(first.getEdit()?.draft).toBe('確認');
    fireEvent.mouseDown(b!, { clientX: 60, clientY: 35 });
    expect(first.getEditText(0, 0)).toBe('確認');
    const next = within(b!).getByTestId('lattica-ime-surface');
    expect(document.activeElement).toBe(next);
    fireEvent.keyDown(next, { key: 'Enter', isComposing: true });
    expect(second.selection.getState().active).toEqual(origin);
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    expect(second.selection.getState().active.col).toBe(1);
  });

  it('appends after the first typed character unless selection was explicitly requested', () => {
    const c = make();
    const { rerender } = render(<LatticaGrid controller={c} />);
    const grid = screen.getByRole('grid');
    fireEvent.keyDown(grid, { key: 'a' });
    const editor = screen.getByTestId<HTMLTextAreaElement>('lattica-editor');
    expect(editor.selectionStart).toBe(1);
    expect(editor.selectionEnd).toBe(1);
    fireEvent.keyDown(editor, { key: 'Escape' });
    rerender(<LatticaGrid controller={c} editSelection="all" />);
    fireEvent.keyDown(grid, { key: 'b' });
    const override = screen.getByTestId<HTMLTextAreaElement>('lattica-editor');
    expect(override.selectionStart).toBe(0);
    expect(override.selectionEnd).toBe(1);
  });

  it('clears rejected or cancelled IME input before the next cell', () => {
    const c = make();
    c.setCellReadOnly(0, 0, true);
    render(<LatticaGrid controller={c} imeSafeInput />);
    const surface = screen.getByTestId<HTMLTextAreaElement>('lattica-ime-surface');
    fireEvent.input(surface, { target: { value: 'locked' } });
    expect(surface.value).toBe('');
    expect(c.getEdit()).toBeNull();
    fireEvent.compositionStart(surface);
    fireEvent.input(surface, { target: { value: 'cancelled' } });
    fireEvent.blur(surface);
    expect(surface.value).toBe('');
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    fireEvent.input(surface, { target: { value: 'new' } });
    expect(c.getEdit()).toMatchObject({ row: 0, col: 1, draft: 'new' });
  });

  it('keeps native date input clicks and composition inside the current edit session', () => {
    const c = make();
    const clicked = vi.fn();
    c.setColumnType(0, 'date');
    render(<LatticaGrid controller={c} onCellClick={clicked} />);
    act(() => c.beginEdit(0, 0, '2026-01-12'));
    const input = screen.getByTestId('lattica-editor-date');
    fireEvent.mouseDown(input, { clientX: 68, clientY: 38 });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(c.getEdit()?.draft).toBe('2026-01-12');
    expect(clicked).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(c.getEditText(0, 0)).toBe('2026-01-12');
    expect(c.selection.getState().active.row).toBe(1);
  });

  it('sorts and opens the new first row without selecting a column or moving the page', () => {
    const c = make();
    c.setData([['A', 1, 2, 3, 50], ['B', 1, 2, 3, 10]]);
    const onRequest = vi.fn();
    render(<TaibleTable controller={c} rowControls={{
      keys: ['A', 'B'], actions: [{ id: 'open', label: 'Open', onRequest }], actionWidth: 120,
    }} width={860} height={320} />);
    const grid = screen.getByRole('grid');
    const focus = vi.spyOn(grid, 'focus');
    const sort = screen.getByTestId('lattica-sort-4');
    fireEvent.mouseDown(sort, { clientX: 510, clientY: 12 });
    fireEvent.click(sort);
    expect(focus).not.toHaveBeenCalled();
    expect(c.selection.getState().active).toEqual(origin);
    expect(c.getDisplay(0, 0)).toBe('B');
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]!);
    expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ key: 'B', physicalRow: 1 }));
    fireEvent.mouseDown(grid, { clientX: 72, clientY: 42 });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });
});

describe('cell overlay placement', () => {
  it('flips a large panel upwards and clamps its bounds to the visible part of the grid', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 5, offsetTop: 14, width: 280, height: 180 });
    vi.stubGlobal('visualViewport', viewport);
    const c = make();
    const { unmount } = render(<LatticaGrid controller={c} width={400} height={260}
      cellOverlay={{ row: 5, col: 2 }} renderCellOverlay={() => <input />} />);
    const layer = screen.getByTestId('lattica-cell-overlay');
    Object.defineProperties(layer, {
      offsetWidth: { value: 180 }, offsetHeight: { value: 94 }, scrollHeight: { value: 128 },
    });
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(layer.style.left).toBe('105px');
    expect(layer.style.top).toBe('50px');
    expect(layer.style.maxHeight).toBe('130px');
    viewport.height = 9;
    viewport.offsetTop = 150;
    act(() => viewport.dispatchEvent(new Event('scroll')));
    expect(layer.style.top).toBe('150px');
    expect(layer.style.maxHeight).toBe('9px');
    unmount();
  });
});

describe('drag ownership', () => {
  it('finishes a four-step resize across filter and sort buttons without activating either', () => {
    const c = make();
    c.setColumnWidth(1, 237);
    const onColumnResize = vi.fn();
    render(<LatticaGrid controller={c} onColumnResize={onColumnResize} />);
    const grid = screen.getByRole('grid');
    const sort = screen.getByTestId('lattica-sort-1');
    const filter = screen.getByTestId('lattica-filter-1');
    const edge = { clientX: 384, clientY: 12 };
    const original = c.selection.getState();
    fireEvent.mouseDown(screen.getAllByRole('columnheader')[1]!, edge);
    for (const [i, node] of [sort, filter, grid, sort].entries()) {
      fireEvent.mouseMove(node, { buttons: 1, clientX: edge.clientX - Math.round(65 * (i + 1) / 4), clientY: 12 });
    }
    fireEvent.mouseUp(sort);
    fireEvent.click(sort, { detail: 1 });
    expect(c.getSortDirection(1)).toBeNull();
    expect(screen.queryByTestId('lattica-filter-panel')).toBeNull();
    expect(c.selection.getState()).toEqual(original);
    expect(c.getColumnWidth(1)).toBe(172);
    expect(onColumnResize).toHaveBeenCalledExactlyOnceWith({ col: 1, physicalCol: 1, width: 172 });
    fireEvent.mouseMove(grid, edge);
    expect(c.getColumnWidth(1)).toBe(172);
    fireEvent.mouseDown(sort);
    fireEvent.click(sort, { detail: 1 });
    expect(c.getSortDirection(1)).toBe('asc');
  });

  it('owns a drag through an outside release and clears it on blur or a different controller', () => {
    const a = make(), b = make();
    const resized = vi.fn();
    const view = (c = a) => <><LatticaGrid controller={c} onColumnResize={resized} /><LatticaGrid controller={b} /></>;
    const { rerender } = render(view());
    const [first, second] = screen.getAllByRole('grid');
    const edge = { clientX: 148, clientY: 8 };
    fireEvent.mouseDown(first!, edge);
    fireEvent.mouseMove(document.body, { buttons: 1, clientX: 170, clientY: 8 });
    fireEvent.mouseUp(second!);
    fireEvent.mouseMove(first!, edge);
    expect(a.getColumnWidth(0)).toBe(122);
    expect(b.getColumnWidth(0)).toBe(100);
    expect(resized).toHaveBeenCalledExactlyOnceWith({ col: 0, physicalCol: 0, width: 122 });
    const next = { clientX: 170, clientY: 8 };
    fireEvent.mouseDown(first!, next);
    fireEvent.blur(window);
    fireEvent.mouseMove(first!, edge);
    expect(a.getColumnWidth(0)).toBe(122);
    fireEvent.mouseDown(first!, next);
    fireEvent.blur(first!);
    fireEvent.mouseMove(first!, edge);
    expect(a.getColumnWidth(0)).toBe(122);
    fireEvent.mouseDown(first!, next);
    rerender(view(make()));
    fireEvent.mouseMove(first!, edge);
    expect(a.getColumnWidth(0)).toBe(122);
    expect(resized).toHaveBeenCalledTimes(1);
  });

  it('keeps selection local, cancels a fill dropped elsewhere and accepts a release over header controls', () => {
    const a = make(), b = make();
    a.setCellText(0, 0, 'item');
    render(<><LatticaGrid controller={a} /><LatticaGrid controller={b} /></>);
    const [first, second] = screen.getAllByRole('grid');
    const sort = within(first!).getByTestId('lattica-sort-0');
    const nub = () => within(first!).getByTestId('lattica-fill-handle');
    const hover = { buttons: 1, clientX: 65, clientY: 86 };
    fireEvent.mouseDown(nub());
    fireEvent.mouseMove(first!, hover);
    fireEvent.mouseUp(second!);
    fireEvent.mouseUp(first!);
    expect(a.getDisplay(2, 0)).toBe('');
    fireEvent.mouseDown(nub());
    fireEvent.mouseMove(first!, hover);
    fireEvent.mouseUp(sort, { button: 2 });
    expect(a.getDisplay(2, 0)).toBe('');
    fireEvent.mouseDown(nub());
    fireEvent.mouseMove(first!, hover);
    fireEvent.mouseMove(sort, { buttons: 1, clientX: 110, clientY: 12 });
    fireEvent.mouseUp(sort);
    expect(a.getDisplay(2, 0)).toBe('item');
    fireEvent.mouseDown(first!, { clientX: 60, clientY: 38 });
    fireEvent.mouseMove(first!, hover);
    fireEvent.mouseMove(second!, { buttons: 1, clientX: 160, clientY: 120 });
    fireEvent.mouseUp(document.body);
    fireEvent.mouseMove(first!, { clientX: 260, clientY: 160 });
    expect(a.selection.getState().ranges[0]!.end).toEqual({ row: 2, col: 0 });
    expect(b.selection.getState().active).toEqual(origin);
    expect(b.getDisplay(2, 0)).toBe('');
  });

  it.each([{ button: 2 }, { ctrlKey: true }])('reserves context gestures %o for the menu', modifiers => {
    const c = make();
    c.setRowTree([{ row: 0, children: [{ row: 1 }, { row: 2 }] }]);
    c.setColumnType(1, 'link');
    c.setCellText(1, 1, 'Open');
    const action = vi.fn();
    const menu = vi.fn();
    render(<LatticaGrid controller={c} onCellAction={action} onCellClick={action}
      contextMenu={() => [{ id: 'open', label: 'Request', action: menu }]} />);
    const grid = screen.getByRole('grid');
    const point = { clientX: 165, clientY: 57, ...modifiers };
    const initial = c.selection.getState();
    fireEvent.mouseDown(grid, point);
    fireEvent.doubleClick(grid, point);
    fireEvent.mouseDown(screen.getByTestId('lattica-fill-handle'), modifiers);
    fireEvent.mouseMove(grid, { clientX: 64, clientY: 67 });
    fireEvent.mouseUp(grid);
    fireEvent.click(screen.getByTestId('lattica-sort-1'), modifiers);
    fireEvent.click(screen.getByTestId('lattica-filter-1'), modifiers);
    fireEvent.click(screen.getByTestId('lattica-rowgroup-0'), modifiers);
    expect(action).not.toHaveBeenCalled();
    expect(c.getSortDirection(1)).toBeNull();
    expect(c.getEdit()).toBeNull();
    expect(c.isRowCollapsed(0)).toBe(false);
    expect(c.selection.getState()).toEqual(initial);
    expect(screen.queryByTestId('lattica-filter-panel')).toBeNull();
    fireEvent.contextMenu(grid, point);
    const item = screen.getByText('Request');
    fireEvent.mouseDown(item, modifiers);
    expect(menu).not.toHaveBeenCalled();
    fireEvent.mouseDown(item);
    expect(menu).toHaveBeenCalledTimes(1);
  });
});
