import { useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GridController, TaibleGrid } from './index.js';

afterEach(cleanup);
const cell = (row: number, col: number) => ({ clientX: 72 + col * 100, clientY: 36 + row * 24 });
const grid = () => screen.getByRole('grid');

function make() {
  const c = new GridController({ rowCount: 8, colCount: 5 });
  c.setData(Array.from({ length: 8 }, (_, row) =>
    Array.from({ length: 5 }, (_, col) => String.fromCharCode(65 + col) + (row + 1))));
  c.setColumnType(1, 'link');
  return c;
}

function dragAgain(c: GridController) {
  fireEvent.mouseDown(grid(), { ...cell(3, 0), buttons: 1 });
  fireEvent.mouseMove(grid(), { ...cell(4, 1), buttons: 1 });
  fireEvent.mouseMove(grid(), { ...cell(5, 3), buttons: 1 });
  fireEvent.mouseUp(grid());
  expect(c.copySelection()).toEqual([
    ['A4', 'B4', 'C4', 'D4'], ['A5', 'B5', 'C5', 'D5'], ['A6', 'B6', 'C6', 'D6'],
  ]);
}

describe('interrupted grid gestures', () => {
  it.each(['click', 'link', 'portal', 'read-only'])('leaves focus in a synchronous %s dialog', mode => {
    const c = make();
    const disabled = mode === 'read-only';
    const calls: string[] = [];
    function Example() {
      const [visible, setVisible] = useState(false);
      const panel = visible && <div role="dialog">
        <button onClick={() => setVisible(false)}>Close</button>
      </div>;
      const open = () => {
        flushSync(() => setVisible(true));
        screen.getByRole('button', { name: 'Close' }).focus();
      };
      return <>
        <TaibleGrid controller={c} selectionDisabled={disabled}
          onCellClick={() => {
            calls.push('click');
            expect(c.copySelection()).toEqual([[disabled ? 'A1' : 'B3']]);
            if (mode === 'click') open();
          }}
          onCellAction={() => {
            calls.push('action');
            if (mode !== 'click') open();
          }} />
        {mode === 'portal' ? createPortal(panel, document.body) : panel}
      </>;
    }
    render(<Example />);
    expect(fireEvent.mouseDown(grid(), { ...cell(2, 1), buttons: 1 })).toBe(false);
    const close = screen.getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    expect(calls).toEqual(['click', 'action']);
    fireEvent.click(close);
    fireEvent.mouseMove(grid(), { ...cell(6, 4), buttons: 1 });
    expect(c.copySelection()).toEqual([[disabled ? 'A1' : 'B3']]);
    expect(c.undo.canUndo()).toBe(false);
  });

  it('does not start a drag after a handled press or a synchronous unmount', () => {
    const c = make();
    const { rerender, unmount } = render(<TaibleGrid controller={c} onCellClick={(_, e) => e.preventDefault()} />);
    fireEvent.mouseDown(grid(), cell(1, 1));
    fireEvent.mouseMove(grid(), { ...cell(2, 2), buttons: 1 });
    expect(c.copySelection()).toEqual([['B2']]);
    rerender(<TaibleGrid controller={c} onCellClick={unmount} />);
    fireEvent.mouseDown(grid(), cell(0, 1));
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it.each(['hover', 'secondary', 'other window', 'cancel', 'hidden', 'pagehide', 'escape', 'focus', 'native drag'])(
    'stops after %s even if mouseup never reaches the window', reason => {
      const c = make();
      render(<><TaibleGrid controller={c} /><button>Close</button></>);
      fireEvent.mouseDown(grid(), { ...cell(2, 1), buttons: 1 });
      const point = cell(6, 4);
      switch (reason) {
        case 'hover': fireEvent.mouseMove(grid(), { ...point, buttons: 0 }); break;
        case 'secondary': fireEvent.mouseMove(grid(), { ...point, buttons: 2 }); break;
        case 'other window': {
          const other = window.open('about:blank');
          expect(other).not.toBeNull();
          fireEvent.mouseMove(grid(), { ...point, buttons: 1, view: other });
          other!.close();
          break;
        }
        case 'cancel': fireEvent.pointerCancel(grid()); break;
        case 'hidden': fireEvent(document, new Event('visibilitychange')); break;
        case 'pagehide': fireEvent(window, new Event('pagehide')); break;
        case 'escape': fireEvent.keyDown(grid(), { key: 'Escape' }); break;
        case 'focus': act(() => screen.getByRole('button', { name: 'Close' }).focus()); break;
        case 'native drag': fireEvent.dragStart(grid()); break;
      }
      fireEvent.mouseMove(grid(), { ...point, buttons: 1 });
      expect(c.copySelection()).toEqual([['B3']]);
      dragAgain(c);
      expect(c.undo.canUndo()).toBe(false);
    },
  );

  it('cannot apply a pending fill or resize after losing the primary button', () => {
    const c = make();
    const commit = vi.fn(), resize = vi.fn();
    render(<TaibleGrid controller={c} onColumnResize={resize} onCellCommit={commit} />);
    fireEvent.mouseDown(screen.getByTestId('lattica-fill-handle'), { buttons: 1 });
    fireEvent.mouseMove(grid(), { ...cell(3, 0), buttons: 1 });
    fireEvent.mouseMove(grid(), { ...cell(5, 0), buttons: 0 });
    fireEvent.mouseUp(grid());
    expect(c.getDisplay(3, 0)).toBe('A4');
    expect(commit).not.toHaveBeenCalled();
    fireEvent.mouseDown(grid(), { clientX: 148, clientY: 10, buttons: 1 });
    fireEvent.mouseMove(grid(), { clientX: 200, clientY: 10, buttons: 0 });
    fireEvent.mouseMove(grid(), { clientX: 230, clientY: 10, buttons: 1 });
    fireEvent.mouseUp(grid());
    expect(c.getColumnWidth(0)).toBe(100);
    expect(resize).not.toHaveBeenCalled();
  });
});
