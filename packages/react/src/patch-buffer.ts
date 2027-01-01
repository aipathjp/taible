import type { CellPatch } from './performance.js';

const ORIGINAL = -1;
const REJECTED = -2;
const UNCHANGED = -3;

function position(row: number, col: number, height: number, width: number): number {
  // Never let typed-array coercion turn malformed coordinates into valid ones.
  // Preserve signed zero too, since the original coordinates reach callbacks.
  if (!Number.isSafeInteger(row) || row < 0 || row >= height || Object.is(row, -0) ||
      !Number.isSafeInteger(col) || col < 0 || col >= width || Object.is(col, -0)) return ORIGINAL;
  const index = row * width + col;
  return Number.isSafeInteger(index) ? index : ORIGINAL;
}

/** A request snapshot sized by the patch count, independent of sheet area. */
export class PatchBuffer {
  private readonly positions: Int32Array | Float64Array;
  private readonly inputs: (string | CellPatch)[];
  private readonly originalKeys: boolean;
  private readonly seen?: Set<string | number>;
  private previous = ORIGINAL;

  constructor(patches: readonly CellPatch[], count: number, height: number, private readonly width: number) {
    const positions = this.positions = height * width > 2 ** 31 ? new Float64Array(count) : new Int32Array(count);
    const inputs = this.inputs = new Array<string | CellPatch>(count);
    let ascending = true;
    let descending = true;
    let columnAscending = true;
    let columnDescending = true;
    let previousCol = NaN;
    let originalKeys = false;
    let previous = NaN;
    for (let i = 0; i < count; i++) {
      const { row, col, text } = patches[i]!;
      const key = position(row, col, height, width);
      if (key === ORIGINAL) {
        // Keep the raw values and use the original string keys for the whole
        // request. A nonnumeric coordinate can share a key with a numeric one.
        originalKeys = true;
        inputs[i] = { row, col, text };
      } else {
        inputs[i] = text;
        if (key < previous) ascending = false;
        if (key > previous) descending = false;
        // A column-major paste orders by column first, then row within a column.
        const columnDelta = col === previousCol ? key - previous : col - previousCol;
        if (columnDelta < 0) columnAscending = false;
        if (columnDelta > 0) columnDescending = false;
        previous = key;
        previousCol = col;
      }
      positions[i] = key;
    }
    this.originalKeys = originalKeys;
    // In a monotone input equal addresses must be adjacent.
    if (originalKeys || !(ascending || descending || columnAscending || columnDescending)) this.seen = new Set();
  }

  read(index: number): CellPatch {
    const key = this.positions[index]!;
    const input = this.inputs[index]!;
    if (key === ORIGINAL) return input as CellPatch;
    return { row: Math.floor(key / this.width), col: key % this.width, text: input as string };
  }

  /** Called once in input order, before checking the first occurrence's permissions. */
  duplicate(index: number, patch: CellPatch): boolean {
    const position = this.positions[index]!;
    if (!this.seen) {
      const duplicate = this.previous === position;
      this.previous = position;
      return duplicate;
    }
    const key = this.originalKeys ? patch.row + ',' + patch.col : position;
    const size = this.seen.size;
    this.seen.add(key);
    return this.seen.size === size;
  }

  finishInspection(): void {
    this.seen?.clear();
  }

  /** Skipped patches no longer need an address during the write phase. */
  skip(index: number, reason: 'unchanged' | 'rejected'): void {
    this.positions[index] = reason === 'unchanged' ? UNCHANGED : REJECTED;
  }

  skipped(index: number): 'unchanged' | 'rejected' | undefined {
    const key = this.positions[index];
    return key === REJECTED ? 'rejected' : key === UNCHANGED ? 'unchanged' : undefined;
  }
}
