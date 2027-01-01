import { expect, it, vi } from 'vitest';
import { UndoManager, cellHistoryCost, type Command } from './index.js';

function command(bytes?: number): Command {
  return {
    label: 'X', historyCost: bytes === undefined ? undefined : { cells: 1, bytes },
    apply: vi.fn(), invert: () => command(0),
  };
}

it('accounts for inverse data, transactions, redo invalidation and the first over-budget write', () => {
  expect(cellHistoryCost('文字', 0)).toEqual({ cells: 1, bytes: 76 });
  const beforeDiscard = vi.fn(() => history.undoDepth);
  const history: UndoManager = new UndoManager({ limit: 2, budget: { maxCells: 3, maxBytes: 72, beforeDiscard } });
  history.execute(command());
  history.transaction(() => { history.execute(command(3)); history.execute(command(3)); });
  expect(history.usage).toEqual({ cells: 3, bytes: 72, nextCells: 2 });
  expect(beforeDiscard).not.toHaveBeenCalled();
  history.undo();
  expect(history.usage).toEqual({ cells: 3, bytes: 72, nextCells: 1 });
  history.redo();
  const forecast = history.preview([{ cells: 1, bytes: 1 }]);
  expect(forecast).toMatchObject({ cells: 3, depth: 2, discarded: 1 });
  history.execute(command(1));
  expect(beforeDiscard).toHaveBeenCalledWith(forecast);
  expect(beforeDiscard).toHaveReturnedWith(2);
  history.undo();
  history.execute(command(5));
  expect(beforeDiscard).toHaveBeenLastCalledWith(expect.objectContaining({ redoDiscarded: 1 }));
  history.execute(command(73));
  expect(history.usage).toEqual({ cells: 0, bytes: 0, nextCells: 0 });
  expect(beforeDiscard).toHaveBeenLastCalledWith(expect.objectContaining({ discarded: 3, recorded: 0 }));
});

it('handles cell-only pressure, disabled history, defaults, invalid sizes and anonymous omissions', () => {
  const history = new UndoManager({ budget: { maxCells: 1, maxBytes: 10000 } });
  history.execute(command(1));
  history.execute(command(2));
  expect(history.usage.bytes).toBe(2);
  history.setEnabled(false);
  expect(history.preview([{ cells: 1, bytes: 4 }])).toMatchObject({ recorded: 0, bytes: 2 });
  expect(history.usage.nextCells).toBe(0);
  expect(() => new UndoManager({ budget: { maxCells: -1, maxBytes: 100 } })).toThrow();
  const standard = new UndoManager({ limit: 1 });
  expect(standard.preview([{ cells: 1, bytes: 1 }, { cells: 2, bytes: 2 }])).toMatchObject({ depth: 1 });
});
