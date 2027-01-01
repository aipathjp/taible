import { Activity, createRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { layoutChart } from '@ai-path/tb-core';
import { canvasTarget } from './canvas-target.js';
import { paintChart } from './chart-painter.js';
import { GridController } from './controller.js';
import { LatticaChart } from './LatticaChart.js';
import { LatticaGrid, TOOLTIP_DELAY_MS, type LatticaGridHandle } from './LatticaGrid.js';
import { createMockContext } from './test-utils.js';
import { defaultTheme } from './theme.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Canvas and grid lifecycle', () => {
  it('keeps the grid usable without a resize observer and ignores late outside clicks', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const listeners = vi.spyOn(document, 'addEventListener');
    const controller = new GridController({ rowCount: 3, colCount: 2 });
    const ref = createRef<LatticaGridHandle>();
    const view = render(<LatticaGrid controller={controller} fill ref={ref} outsideClickDeselects />);
    expect(ref.current?.getCellClientRect(0, 0)).toBeTruthy();
    const outside = listeners.mock.calls.filter(([type]) => type === 'mousedown');
    expect(outside.length).toBeGreaterThan(0);
    view.unmount();
    for (const [, handler] of outside) {
      if (typeof handler === 'function') handler.call(document, new MouseEvent('mousedown'));
    }
    expect(ref.current).toBeNull();
  });

  it('ignores queued pointer events and stale measurements when a mounted view is hidden', () => {
    const controller = new GridController({ rowCount: 3, colCount: 2 });
    const ref = createRef<LatticaGridHandle>();
    const onClick = vi.fn();
    const menu = vi.fn(() => []);
    const grid = (mode: 'hidden' | 'visible') => (
      <Activity mode={mode}>
        <LatticaGrid controller={controller} ref={ref} onCellClick={onClick} contextMenu={menu} />
      </Activity>
    );
    const view = render(grid('visible'));
    const root = screen.getByTestId('lattica-grid');
    const handle = ref.current!;
    expect(handle.getRowClientRects()).not.toHaveLength(0);
    view.rerender(grid('hidden'));
    expect(root.isConnected).toBe(true);
    expect(ref.current).toBeNull();
    expect(handle.getCellClientRect(0, 0)).toBeNull();
    expect(handle.getRowClientRect(0)).toBeNull();
    expect(handle.getRowClientRects()).toEqual([]);
    const point = { button: 0, clientX: 160, clientY: 62 };
    fireEvent.mouseDown(root, point);
    fireEvent.mouseMove(root, point);
    fireEvent.contextMenu(root, point);
    fireEvent.doubleClick(root, point);
    expect(onClick).not.toHaveBeenCalled();
    expect(menu).not.toHaveBeenCalled();
    expect(controller.getEdit()).toBeNull();
    view.rerender(grid('visible'));
    expect(ref.current?.getCellClientRect(0, 0)).toBeTruthy();
    fireEvent.mouseDown(root, point);
    fireEvent.mouseUp(root, point);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('discards stale header metrics on loss of a 2D context and still exposes the chart label', () => {
    vi.useFakeTimers();
    const controller = new GridController({ rowCount: 3, colCount: 2 });
    const columns = [{ headerName: 'A very long column title', width: 90 }];
    const grid = <LatticaGrid controller={controller} columns={columns} overflowTooltip />;
    const view = render(grid);
    const root = screen.getByTestId('lattica-grid');
    const hover = () => {
      fireEvent.mouseMove(root, { clientX: 60, clientY: 10 });
      act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS));
    };
    hover();
    expect(screen.getByTestId('lattica-tooltip').textContent).toBe(columns[0]!.headerName);
    fireEvent.mouseLeave(root);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    view.rerender(<><LatticaGrid controller={controller} columns={columns} overflowTooltip />
      <LatticaChart spec={{ kind: 'pie', series: [] }} /></>);
    expect(screen.getByTestId('lattica-grid')).toBe(root);
    hover();
    expect(screen.queryByTestId('lattica-tooltip')).toBeNull();
    expect(screen.getByRole('img', { name: 'pie chart' })).toBeTruthy();
  });

  it('uses a safe pixel ratio for a detached document or a bad device scale', () => {
    const canvas = document.createElement('canvas');
    for (const ratio of [0, Infinity, -1, undefined]) {
      vi.stubGlobal('devicePixelRatio', ratio);
      expect(canvasTarget(canvas)?.dpr).toBe(1);
    }
    const detached = document.implementation.createHTMLDocument();
    Object.defineProperty(detached, 'defaultView', { value: null });
    expect(canvasTarget(detached.createElement('canvas'))?.dpr).toBe(1);
  });
});

describe('Chart legend layout', () => {
  it('wraps at the measured width, reserves space for each line and respects a larger inset', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const ctx = createMockContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
    const series = ['前期A', '今期B', '前年同月C'].map((name, i) => ({ name, values: [i + 1] }));
    const view = render(<LatticaChart width={140} height={180} spec={{ kind: 'bar', series }} />);
    const canvas = screen.getByTestId('lattica-chart') as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([280, 360]);
    expect(ctx.calls.find(c => c.method === 'scale')?.args).toEqual([2, 2]);
    const label = (name: string) => ctx.calls.find(c => c.method === 'fillText' && c.args[0] === name)!.args;
    const first = label('前期A');
    expect(label('今期B')[2]).toBe(first[2]);
    const last = label('前年同月C');
    expect(last[1]).toBe(first[1]);
    expect(last[2]).toBeGreaterThan(Number(first[2]));
    const plot = () => ctx.calls.find(c => c.method === 'strokeRect')!.args;
    expect(plot()[1]).toBeGreaterThan(Number(last[2]));
    ctx.calls.length = 0;
    view.rerender(<LatticaChart spec={{ kind: 'line', series, padding: { top: 60, left: 20 } }} />);
    expect(plot().slice(0, 2)).toEqual([20, 60]);
    expect(label('前期A')[1]).toBe(31);
  });

  it('can paint an empty chart and wrap on a minimal context with no text metrics or scale', () => {
    const { scale: _scale, measureText: _measure, ...ctx } = createMockContext();
    const options = { width: 100, height: 130, dpr: 2 };
    paintChart(ctx, layoutChart({ ...options, kind: 'pie', series: [] }), defaultTheme, options);
    expect(ctx.calls.some(c => c.method === 'fillText')).toBe(false);
    const series = ['first', 'next'].map(name => ({ name, values: [1] }));
    paintChart(ctx, layoutChart({ ...options, kind: 'pie', series }), defaultTheme, options);
    const labels = ctx.calls.filter(c => c.method === 'fillText');
    expect(labels[1]!.args[2]).toBeGreaterThan(Number(labels[0]!.args[2]));
  });
});
