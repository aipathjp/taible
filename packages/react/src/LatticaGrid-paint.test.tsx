import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { watchCanvasDensity } from './canvas-target.js';
import { GridController } from './controller.js';
import { LatticaGrid } from './LatticaGrid.js';
import { createWrapCache } from './measure.js';
import { createMockContext } from './test-utils.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function recordingCanvas() {
  const context = createMockContext();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(context as unknown as CanvasRenderingContext2D);
  return context;
}

it('reads each visible body and summary cell once on scroll without a DOM paint pass', () => {
  const controller = new GridController({ rowCount: 1000, colCount: 20, defaultRowHeight: 20,
    defaultColWidth: 50, rowHeaderWidth: 40, colHeaderHeight: 20, overscan: 0 });
  controller.setSummaryRows([{ label: 'Total', cells: {} }]);
  const text = vi.spyOn(controller, 'getDisplay');
  const footer = vi.spyOn(controller, 'getSummaryDisplay');
  const style = vi.spyOn(controller, 'getCellStyle');
  render(<LatticaGrid controller={controller} width={240} height={120} />);
  text.mockClear();
  footer.mockClear();
  style.mockClear();
  fireEvent.wheel(screen.getByRole('grid'), { deltaY: 20 });
  expect(text.mock.calls).toEqual([1, 2, 3, 4].flatMap(row => [0, 1, 2, 3].map(col => [row, col])));
  expect(style.mock.calls).toEqual(text.mock.calls);
  expect(footer.mock.calls).toEqual([[0, 0], [0, 1], [0, 2], [0, 3]]);
});

it('keeps the visible group fragment, active descendant and action on the same offscreen anchor', () => {
  const controller = new GridController({ rowCount: 20, colCount: 2, overscan: 0 });
  controller.setData(Array.from({ length: 20 }, (_, i) => ['Team ' + i, 'Line ' + i]));
  const onRequest = vi.fn();
  const columns = [{ headerName: 'Team', field: 'group', editable: false }, { headerName: 'Line' }];
  render(<LatticaGrid controller={controller} columns={columns} height={108}
    rowGrouping={{ columns: [0], rowGroupKey: () => 'one' }}
    cellComponents={{ columns: { group: 'team' }, registry: [
      { kind: 'badge', name: 'team', hint: item => item.display, onRequest },
    ] }} />);
  const root = screen.getByRole('grid');
  fireEvent.wheel(root, { deltaY: 200 });
  act(() => {
    root.focus();
    controller.selection.setActive({ row: 9, col: 0 });
  });
  expect(screen.getByRole('gridcell').textContent).toBe('Team 0');
  const badge = screen.getByRole('button', { name: 'Team 0' });
  expect(badge.parentElement!.style.top).toBe(controller.getHeaderHeight() + 'px');
  expect(root.textContent).not.toContain('Team 9');
  fireEvent.click(badge);
  expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ physicalRow: 0, display: 'Team 0' }));
  act(() => controller.applyColumnDefs([{ ...columns[0]!, copyPolicy: 'redact' }, columns[1]!]));
  expect(root.textContent).not.toContain('Team 0');
  expect(screen.queryByTitle('Team 0')).toBeNull();
});

it('keeps the backing store on scroll, resizes changed axes and clears exact fractional-DPR edges', () => {
  vi.stubGlobal('devicePixelRatio', 1);
  const context = recordingCanvas();
  const controller = new GridController({ rowCount: 100, colCount: 8 });
  const ui = render(<LatticaGrid controller={controller} width={241} height={102} />);
  const root = screen.getByRole('grid');
  const canvas = root.querySelector('canvas')!;
  const width = vi.spyOn(canvas, 'width', 'set');
  const height = vi.spyOn(canvas, 'height', 'set');
  fireEvent.wheel(root, { deltaY: 24 });
  fireEvent.resize(window);
  expect(width).not.toHaveBeenCalled();
  expect(height).not.toHaveBeenCalled();
  ui.rerender(<LatticaGrid controller={controller} width={242} height={102} />);
  expect(width.mock.calls).toEqual([[242]]);
  expect(height).not.toHaveBeenCalled();
  context.calls.length = 0;
  vi.stubGlobal('devicePixelRatio', 1.25);
  fireEvent.resize(window);
  expect([canvas.width, canvas.height]).toEqual([303, 128]);
  expect([canvas.style.width, canvas.style.height]).toEqual(['242px', '102px']);
  expect(context.calls.slice(0, 4)).toEqual([
    { method: 'save', args: [] }, { method: 'beginPath', args: [] },
    { method: 'clearRect', args: [0, 0, 303, 128] }, { method: 'scale', args: [1.25, 1.25] },
  ]);
  expect(context.calls.at(-1)?.method).toBe('restore');
  ui.unmount();
  const detached = document.implementation.createHTMLDocument();
  Object.defineProperty(detached, 'defaultView', { value: null });
  expect(watchCanvasDensity(detached.createElement('canvas'), vi.fn())).toBeUndefined();
});

it('reuses only wrapping, evaluating live text and metadata even with unchanged cells', () => {
  const fonts = new EventTarget();
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  try {
    const context = recordingCanvas();
    let wide = false;
    const measure = vi.spyOn(context, 'measureText').mockImplementation(() => ({ width: wide ? 500 : 10 }));
    const controller = new GridController({ rowCount: 1, colCount: 1, defaultRowHeight: 64 });
    controller.setColumnWrap(0, true);
    let value = 'first line';
    let bold = false;
    const displayValue = vi.fn(() => value);
    const cellMeta = vi.fn(() => bold ? { fontWeight: 'bold' as const } : null);
    const props = { controller, displayValue, cellMeta };
    const ui = render(<LatticaGrid {...props} />);
    const text = () => context.calls.filter(c => c.method === 'fillText').map(c => c.args[0]);
    function reset() {
      context.calls.length = 0;
      displayValue.mockClear();
      cellMeta.mockClear();
      measure.mockClear();
    }
    reset();
    ui.rerender(<LatticaGrid {...props} />);
    expect(measure).not.toHaveBeenCalled();
    expect(text()).toEqual(['first line']);
    expect(displayValue).toHaveBeenCalledOnce();
    expect(cellMeta).toHaveBeenCalled();
    reset();
    wide = true;
    act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
    expect(text()).toEqual(['first', 'line']);
    reset();
    wide = false;
    act(() => { fonts.dispatchEvent(new Event('loadingerror')); });
    expect(text()).toEqual(['first line']);
    reset();
    value = 'second line';
    act(() => controller.refreshCellMeta());
    expect(text()).toEqual(['second line']);
    expect(measure).toHaveBeenCalled();
    reset();
    bold = true;
    act(() => controller.refreshCellMeta());
    expect(measure).toHaveBeenCalled();
    reset();
    ui.rerender(<LatticaGrid {...props} theme={{ fontSize: 20 }} />);
    expect(measure).toHaveBeenCalled();
    act(() => controller.setColumnWrap(0, false));
    reset();
    act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
    expect(text()).toEqual(['second line']);
    ui.unmount();
    reset();
    fonts.dispatchEvent(new Event('loadingdone'));
    expect(text()).toEqual([]);
  } finally {
    Reflect.deleteProperty(document, 'fonts');
  }
});

it('limits wrap reuse to one prior viewport on the same canvas, scale and data revision', () => {
  const cache = createWrapCache();
  const context = createMockContext();
  const measure = vi.fn(() => 50);
  const first = cache.begin(context, 1, 1);
  const wrap = (fn: typeof first, text = 'word 0', width = 50, font = '12px sans') => fn(text, width, font, measure);
  for (let i = 0; i < 512; i++) wrap(first, 'word ' + i);
  expect(measure).toHaveBeenCalledTimes(512);
  measure.mockClear();
  wrap(first);
  expect(measure).not.toHaveBeenCalled();
  wrap(first, 'word 512');
  wrap(first, 'word 512');
  expect(measure).toHaveBeenCalledTimes(2);
  const next = cache.begin(context, 1, 1);
  expect(wrap(next)).toEqual(['word 0']);
  expect(measure).toHaveBeenCalledTimes(2);
  expect(wrap(next, 'word 0', 40)).toEqual(['word', '0']);
  expect(measure).toHaveBeenCalledTimes(3);
  const later = cache.begin(context, 1, 1);
  wrap(later, 'word 1');
  expect(measure).toHaveBeenCalledTimes(4);
  measure.mockClear();
  for (let i = 0; i < 2; i++) {
    wrap(later, 'word ' + 'a'.repeat(252));
    wrap(later, 'word 1', 50, 'x'.repeat(257));
  }
  expect(measure).toHaveBeenCalledTimes(4);
  measure.mockClear();
  wrap(cache.begin(context, 2, 1), 'word 1');
  wrap(cache.begin(context, 2, 2), 'word 1');
  wrap(cache.begin(createMockContext(), 2, 2), 'word 1');
  cache.clear();
  wrap(cache.begin(context, 1, 1), 'word 1');
  expect(measure).toHaveBeenCalledTimes(4);
});
