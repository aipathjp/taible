import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { assessGridHeight, constrainRenderBudget, GridController, TaibleGrid, TaibleTable } from './index.js';

afterEach(cleanup);
const budget = { maxRows: 10, maxHeight: 350, maxBytes: 500000 };
it('narrows host limits and rejects malformed, elevated or accessor-backed settings', () => {
  expect(constrainRenderBudget(budget, { maxRows: 4 })).toEqual({ ...budget, maxRows: 4 });
  for (const input of [{ maxRows: 11 }, { maxHeight: NaN }, { maxBytes: 1.5 }, { other: 3 }, { maxRows: -1 },
    { get maxRows(): number { throw Error('must not be read'); } }]) {
    expect(() => constrainRenderBudget(budget, input as never)).toThrow(/limit/);
  }
  expect(() => constrainRenderBudget({} as never)).toThrow(/limit/);
});

it('uses actual row heights and includes headers and pinned bands before creating a canvas', () => {
  const controller = new GridController({ rowCount: 50, colCount: 2, frozenRows: 1 });
  controller.resizeRow(0, 48);
  controller.setSummaryRows([{ label: 'Total', cells: {} }]);
  const size = assessGridHeight(controller.geometry(), 400, budget);
  expect(size).toMatchObject({ height: 1272, rows: 50, effectiveHeight: 312, minimumExceeded: false,
    reasons: ['maxRows', 'maxHeight', 'maxBytes'] });
  expect(assessGridHeight(controller.geometry(), 400, { ...budget, maxBytes: 1 })).toMatchObject({
    effectiveHeight: 120, minimumExceeded: true,
  });
  const ui = render(<TaibleGrid controller={controller} autoHeight width={400} renderBudget={budget} />);
  expect(screen.getByRole('grid').style.height).toBe('312px');
  expect(screen.getByRole('grid').dataset.renderLimit).toContain('maxBytes');
  const keys = Array.from({ length: 50 }, (_, i) => i);
  ui.rerender(<TaibleTable controller={controller} autoHeight width={400} renderBudget={budget} rowControls={{ keys }} />);
  expect(screen.getByRole('grid').style.height).toBe('312px');
  ui.rerender(<TaibleTable controller={controller} autoSize="content" renderBudget={budget} rowControls={{ keys }} />);
  ui.rerender(<TaibleTable controller={controller} bodyScroll={{ maxVisibleRows: 3 }} renderBudget={budget} rowControls={{ keys }} />);
  ui.rerender(<TaibleGrid controller={controller} autoSize="content" renderBudget={budget} />);
  expect(screen.getByRole('grid').style.height).toBe('312px');
  ui.rerender(<TaibleGrid controller={controller} bodyScroll={{ maxVisibleRows: 3 }} renderBudget={budget} />);
  expect(screen.getByRole('grid').dataset.renderLimit).toBeUndefined();
  expect(assessGridHeight(new GridController({ rowCount: 1, colCount: 1 }).geometry(), 200, budget).reasons).toEqual([]);
});

it('estimates cell and row payloads and rechecks every member before replaying a completed chunk', async () => {
  const c = new GridController({ rowCount: 2, colCount: 2, undoBudget: { maxCells: 4, maxBytes: 10000 } });
  c.setData([[1, 2], [3, 4]]);
  c.removeRow(0);
  expect(c.undo.usage.nextCells).toBe(2);
  c.undoLast();
  c.insertRow(0, ['text', 0]);
  expect(c.undo.usage.cells).toBe(2);
  c.undoLast();
  const abort = new AbortController();
  const result = await c.applyCellPatches([{ row: 0, col: 0, text: '11' }, { row: 0, col: 1, text: '12' },
    { row: 1, col: 0, text: '13' }], {
    chunkSize: 2, timeBudgetMs: 1000, signal: abort.signal, onProgress: () => abort.abort(),
  });
  expect(result).toMatchObject({ partial: true, applied: 2 });
  expect(c.undo.usage).toEqual({ cells: 2, bytes: 160, nextCells: 2 });
  c.setCellReadOnly(0, 1, true);
  c.undoLast();
  expect(c.getValue(0, 0)).toBe(11);
  c.setCellReadOnly(0, 1, false);
  c.undoLast();
  expect(c.getValue(0, 0)).toBe(1);
  expect(c.getValue(1, 0)).toBe(3);
});
