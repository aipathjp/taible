/**
 * SizeManager — maps between index and pixel offset along one axis, supporting
 * a default size plus sparse per-index overrides (variable row heights /
 * column widths).
 *
 * Conversions are O(log n) via a lazily-built prefix-sum over the *overridden*
 * indices only; unoverridden runs are computed arithmetically from the default
 * size. This keeps memory proportional to the number of customized rows/cols,
 * not the total count — essential for million-row grids.
 */

export interface SizeManagerOptions {
  /** Number of indices on this axis. */
  count: number;
  /** Default size (px) for indices without an override. */
  defaultSize: number;
  /** Minimum allowed size (px) when resizing. */
  minSize?: number;
}

export class SizeManager {
  private count: number;
  private defaultSize: number;
  private readonly minSize: number;
  private readonly overrides = new Map<number, number>();

  /** Sorted list of overridden indices; rebuilt lazily after mutation. */
  private sortedKeys: number[] = [];
  /** Cumulative *extra* size (override - default) up to and including sortedKeys[i]. */
  private prefixExtra: number[] = [];
  private dirty = false;
  private signature?: string;

  constructor(options: SizeManagerOptions) {
    if (options.count < 0) {
      throw new RangeError(`count must be >= 0, got ${options.count}`);
    }
    if (options.defaultSize <= 0) {
      throw new RangeError(`defaultSize must be > 0, got ${options.defaultSize}`);
    }
    this.count = options.count;
    this.defaultSize = options.defaultSize;
    this.minSize = options.minSize ?? 1;
  }

  /** Number of indices. */
  getCount(): number {
    return this.count;
  }

  /** Set the number of indices (e.g. after inserting/removing rows). */
  setCount(count: number): void {
    if (count < 0) {
      throw new RangeError(`count must be >= 0, got ${count}`);
    }
    if (count === this.count) return;
    // Growing the axis doesn't affect any existing prefix.
    if (count < this.count) {
      for (const key of this.overrides.keys()) {
        if (key >= count) this.resetSize(key);
      }
    }
    this.count = count;
    this.signature = undefined;
  }

  /** Size (px) of a single index. */
  getSize(index: number): number {
    return this.overrides.get(index) ?? this.defaultSize;
  }

  /** Sparse per-index size overrides. Returns a copy so callers cannot mutate internals. */
  getOverrides(): ReadonlyMap<number, number> {
    return new Map(this.overrides);
  }

  /** Override the size of one index (clamped to minSize). */
  setSize(index: number, size: number): void {
    if (index < 0 || index >= this.count) {
      throw new RangeError(`index ${index} out of bounds [0, ${this.count})`);
    }
    const clamped = Math.max(this.minSize, size);
    if (this.overrides.get(index) === clamped) return;
    this.overrides.set(index, clamped);
    this.invalidate();
  }

  /** Remove an override, reverting the index to the default size. */
  resetSize(index: number): void {
    if (this.overrides.delete(index)) {
      this.invalidate();
    }
  }

  private invalidate(): void {
    this.dirty = true;
    this.signature = undefined;
  }

  /** Total extent, using the same summation order as the final pixel offset. */
  getTotalSize(): number {
    this.rebuild();
    return this.count * this.defaultSize + (this.prefixExtra.at(-1) ?? 0);
  }

  /** @internal Exact, insertion-order-independent layout key, shared across frames. */
  getLayoutSignature(): string {
    if (this.signature === undefined) {
      const total = this.getTotalSize();
      const overrides = this.sortedKeys.map(i => `${i}:${this.overrides.get(i)}`).join(',');
      this.signature = `${this.count}*${total}|${overrides}`;
    }
    return this.signature;
  }

  /** Pixel offset of the leading edge of `index`. */
  getOffset(index: number): number {
    if (index <= 0) {
      return 0;
    }
    const clamped = Math.min(index, this.count);
    const base = clamped * this.defaultSize;
    return this.overrides.size === 0 ? base : base + this.extraBefore(clamped);
  }

  /**
   * Find the index whose span contains `offset`. Clamps to [0, count-1].
   * Returns 0 for an empty axis.
   */
  getIndexAt(offset: number): number {
    if (this.count === 0 || !(offset > 0)) return 0;
    if (offset >= this.getTotalSize()) return this.count - 1;

    // Find the first override ending after the target. Leading edges from the
    // previous override's end through this override all share the same extra.
    // With no overrides the search is empty, even for billions of indices.
    let lo = 0;
    let hi = this.sortedKeys.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const end = (this.sortedKeys[mid]! + 1) * this.defaultSize + this.prefixExtra[mid]!;
      if (end <= offset) lo = mid + 1;
      else hi = mid;
    }
    const extra = lo === 0 ? 0 : this.prefixExtra[lo - 1]!;
    const last = this.sortedKeys[lo] ?? this.count - 1;
    const index = Math.min(last, Math.floor((offset - extra) / this.defaultSize));
    // Division can round to either side of a fractional pixel boundary. Use
    // the same multiply-and-add as getOffset to settle the adjacent edges.
    if (index * this.defaultSize + extra > offset) return index - 1;
    if (index < last && (index + 1) * this.defaultSize + extra <= offset) return index + 1;
    return index;
  }

  /** Sum of (override - default) for all overridden indices strictly below `index`. */
  private extraBefore(index: number): number {
    this.rebuild();
    // Largest position p with sortedKeys[p] < index.
    let lo = 0;
    let hi = this.sortedKeys.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.sortedKeys[mid]! < index) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo === 0 ? 0 : this.prefixExtra[lo - 1]!;
  }

  private rebuild(): void {
    if (!this.dirty) {
      return;
    }
    this.sortedKeys = [...this.overrides.keys()].sort((a, b) => a - b);
    this.prefixExtra = new Array(this.sortedKeys.length);
    let acc = 0;
    for (let i = 0; i < this.sortedKeys.length; i++) {
      acc += this.overrides.get(this.sortedKeys[i]!)! - this.defaultSize;
      this.prefixExtra[i] = acc;
    }
    this.dirty = false;
  }
}
