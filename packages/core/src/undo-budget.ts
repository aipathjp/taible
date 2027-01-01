import type { Command } from './command.js';

export interface UndoCost {
  readonly cells: number;
  /** Estimated retained bytes for the forward and reverse changes. */
  readonly bytes: number;
}

export interface UndoForecast extends UndoCost {
  /** Undoable transactions after recording the proposed changes. */
  readonly depth: number;
  /** Oldest undo entries that would be dropped, including oversized new entries. */
  readonly discarded: number;
  readonly redoDiscarded: number;
  readonly recorded: number;
}

export interface UndoBudget {
  readonly maxCells: number;
  readonly maxBytes: number;
  /** Synchronous observer, called before automatic eviction. Do not mutate history here. */
  beforeDiscard?(forecast: UndoForecast): void;
}

export function checkUndoCost(cost: UndoCost) {
  if (![cost.cells, cost.bytes].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new RangeError('Invalid undo cost');
  }
  return cost;
}

export function commandCost(command: Command): UndoCost {
  // Generic commands have a small fixed estimate unless they report payloads.
  return checkUndoCost(command.historyCost ?? { cells: 1, bytes: 64 + command.label.length * 2 });
}

export function sumCosts(items: readonly UndoCost[]): UndoCost {
  let cells = 0;
  let bytes = 0;
  for (const item of items) {
    cells += item.cells;
    bytes += item.bytes;
  }
  return { cells, bytes };
}

/** A command envelope plus two UTF-16 strings or fixed-size scalar slots.
 * This is a deterministic budget, not a measurement of a JavaScript heap. */
export function cellHistoryCost(before: unknown, after: unknown): UndoCost {
  const size = (value: unknown) => typeof value === 'string' ? value.length * 2 : 8;
  return { cells: 1, bytes: 64 + size(before) + size(after) };
}

export function forecastUndo(
  current: readonly Command[], redo: number, transactions: readonly UndoCost[], limit: number, budget?: UndoBudget,
): UndoForecast {
  const sizes = current.map(commandCost);
  let { cells, bytes } = sumCosts(sizes);
  let discarded = 0;
  for (const transaction of transactions) {
    sizes.push(checkUndoCost(transaction));
    cells += transaction.cells;
    bytes += transaction.bytes;
    // Drop the complete transaction. Retaining older changes across a
    // non-replayable gap could overwrite the newest edit on a later undo.
    while (sizes.length - discarded > limit || (budget && (cells > budget.maxCells || bytes > budget.maxBytes))) {
      const oldest = sizes[discarded++]!;
      cells -= oldest.cells;
      bytes -= oldest.bytes;
    }
  }
  return {
    cells, bytes, depth: sizes.length - discarded, discarded, redoDiscarded: transactions.length ? redo : 0,
    recorded: Math.min(sizes.length - discarded, transactions.length),
  };
}
