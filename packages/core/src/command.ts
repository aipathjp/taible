/**
 * Command pattern + UndoManager.
 *
 * A {@link Command} knows how to apply itself and produce its inverse. The
 * {@link UndoManager} keeps undo/redo stacks and supports batching multiple
 * commands into a single transaction so that a compound edit (e.g. a paste
 * spanning many cells) is undone atomically.
 */

import { checkUndoCost, commandCost, forecastUndo, sumCosts, type UndoCost, type UndoBudget } from './undo-budget.js';

export interface Command {
  /** Retained payload estimate, evaluated after the first successful apply. */
  readonly historyCost?: UndoCost;
  /** A human-readable label, useful for menus / tests. */
  readonly label: string;
  /**
   * Optional, side-effect-free preflight for history replay. Undo checks the
   * inverse and redo checks the original. A missing guard permits replay.
   * The caller remains responsible for authorizing the initial execution.
   */
  canApply?(): boolean;
  /** Perform the command's effect. */
  apply(): void;
  /** Build the command that reverses this one (called after apply). */
  invert(): Command;
}

/** Compose several commands into one atomic command. */
export class CompositeCommand implements Command {
  readonly label: string;
  private readonly commands: readonly Command[];

  constructor(commands: readonly Command[], label = 'composite') {
    this.commands = commands;
    this.label = label;
  }

  private cost?: UndoCost;
  get historyCost(): UndoCost {
    return this.cost ??= sumCosts(this.commands.map(commandCost));
  }

  canApply(): boolean {
    return this.commands.every((command) => command.canApply === undefined || command.canApply());
  }

  apply(): void {
    for (const cmd of this.commands) {
      cmd.apply();
    }
  }

  invert(): Command {
    // Invert in reverse order.
    const inverted = [...this.commands].reverse().map((c) => c.invert());
    return new CompositeCommand(inverted, `undo:${this.label}`);
  }
}

export interface UndoManagerOptions {
  /** Maximum undo depth; older entries are discarded. Default 100. */
  limit?: number;
  budget?: UndoBudget;
}

export class UndoManager {
  private readonly undoStack: Command[] = [];
  private readonly redoStack: Command[] = [];
  private readonly limit: number;
  private readonly budget?: UndoBudget;

  private batching = false;
  private batch: Command[] = [];
  private enabled = true;

  constructor(options: UndoManagerOptions = {}) {
    this.limit = options.limit ?? 100;
    if (options.budget) {
      checkUndoCost({ cells: options.budget.maxCells, bytes: options.budget.maxBytes });
      this.budget = { ...options.budget };
    }
    if (!Number.isSafeInteger(this.limit) || this.limit < 1) {
      throw new RangeError('limit must be a positive safe integer');
    }
  }

  /**
   * Enable or disable history. While disabled, commands passed to
   * {@link execute} still apply their effect but nothing is recorded, and
   * {@link undo} / {@link redo} are no-ops. Existing history is retained and
   * becomes usable again once re-enabled. Useful for temporarily pausing
   * history (e.g. outside an edit mode, or during programmatic row loads).
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Apply a command and push it onto the undo stack (clearing redo). */
  execute(command: Command): void {
    command.apply();
    this.record(command);
  }

  /** Record an already-applied command without re-applying it. */
  private record(command: Command): void {
    if (!this.enabled) {
      return;
    }
    if (this.batching) {
      this.batch.push(command);
      return;
    }
    if (this.budget) {
      const next = this.preview([commandCost(command)]);
      try {
        if (next.discarded || next.redoDiscarded) this.budget.beforeDiscard?.(next);
      } finally {
        this.undoStack.push(command);
        this.undoStack.splice(0, next.discarded);
        this.redoStack.length = 0;
      }
      return;
    }
    this.undoStack.push(command);
    if (this.undoStack.length > this.limit) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  /**
   * Run `fn`, grouping every command executed inside it into one transaction.
   * Nested transactions flatten into the outermost one.
   */
  transaction(fn: () => void, label = 'transaction'): void {
    if (this.batching) {
      fn();
      return;
    }
    this.batching = true;
    this.batch = [];
    try {
      fn();
    } finally {
      this.batching = false;
      // Commit whatever was applied — even on throw — so the already-applied
      // effects remain undoable.
      if (this.batch.length === 1) {
        this.record(this.batch[0]!);
      } else if (this.batch.length > 1) {
        this.record(new CompositeCommand(this.batch, label));
      }
      this.batch = [];
    }
  }

  /** Estimate the undo stack after a sequence of atomic transactions. */
  preview(transactions: readonly UndoCost[] = []) {
    return forecastUndo(this.undoStack, this.redoStack.length, this.enabled ? transactions : [], this.limit, this.budget);
  }

  /** Retained undo and redo payload, including the next reversal's scope. */
  get usage() {
    const next = this.undoStack.at(-1);
    return {
      ...sumCosts([...this.undoStack, ...this.redoStack].map(commandCost)),
      nextCells: next && this.enabled ? commandCost(next).cells : 0,
    };
  }

  canUndo(): boolean {
    return this.enabled && this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.enabled && this.redoStack.length > 0;
  }

  /** Undo the most recent command. Denied replay returns null and leaves both stacks intact. */
  undo(): Command | null {
    if (!this.enabled) {
      return null;
    }
    const command = this.undoStack.at(-1);
    if (command === undefined) {
      return null;
    }
    const inverse = command.invert();
    if (inverse.canApply !== undefined && !inverse.canApply()) return null;
    this.undoStack.pop();
    inverse.apply();
    this.redoStack.push(command);
    return command;
  }

  /** Redo the most recently undone command. A denied command remains available for retry. */
  redo(): Command | null {
    if (!this.enabled) {
      return null;
    }
    const command = this.redoStack.at(-1);
    if (command === undefined) {
      return null;
    }
    if (command.canApply !== undefined && !command.canApply()) return null;
    this.redoStack.pop();
    command.apply();
    this.undoStack.push(command);
    return command;
  }

  /** Drop all history, including pending entries if data is replaced mid-transaction. */
  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.batch = [];
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get redoDepth(): number {
    return this.redoStack.length;
  }
}
