/**
 * IndexMapper — bidirectional translation between *physical* indices (the stable
 * identity of a row/column in the underlying data source) and *visual* indices
 * (the position a user sees after hiding, moving, and re-ordering).
 *
 * This is the foundation for hide/show, move, sort, filter, and trim: every one
 * of those features is expressed as a mutation of the visual order and/or the
 * hidden set, and the rest of Taible only ever asks "what physical index sits
 * at visual position N?" (and vice versa).
 *
 * Natural order needs just a count. A permutation includes hidden items so
 * showing them again restores their positions. Sparse gaps in natural order
 * are searched directly. Dense filters and reorders use lazy lookup arrays.
 *
 * Every mutation invalidates the caches and notifies subscribers.
 */

const maxLength = 0xffff_ffff;

interface VisibleRun {
  start: number;
  end: number;
  skipped: number;
}

function checkedLength(length: number): number {
  if (!Number.isInteger(length) || length < 0 || length > maxLength) {
    throw new RangeError(`Invalid index count: ${length}`);
  }
  return length + 0; // Match Array.length for -0.
}

function validIndex(index: number, length: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < length;
}

function compact(order: number[]): number[] | undefined {
  return order.every((p, i) => Object.is(p, i)) ? undefined : order;
}

/** In visual space gap i has shifted left by i earlier gaps. Adjacent
 * hidden items share a boundary. */
function gapBoundary(gaps: number[], i: number, visual: boolean): number {
  return gaps[i]! - (visual ? i : 0);
}

/** Check a neighboring run first, then use an upper bound for jumps. */
function gapCount(gaps: number[], index: number, visual: boolean, hint = 0): number {
  if ((hint === 0 || gapBoundary(gaps, hint - 1, visual) <= index) &&
      (hint === gaps.length || gapBoundary(gaps, hint, visual) > index)) return hint;
  let lo = 0;
  let hi = gaps.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (gapBoundary(gaps, mid, visual) <= index) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class IndexMapper {
  private count: number;
  /** Physical indices in visual order, including hidden ones. Absent for identity. */
  private order?: number[];
  private hidden = new Set<number>();

  private sparse?: { gaps: number[]; forward: VisibleRun; reverse: VisibleRun };
  private visibleToPhysical?: number[];
  private physicalToVisual?: number[];

  private readonly listeners = new Set<() => void>();

  constructor(length: number) {
    this.count = checkedLength(length);
  }

  /** Total physical count (including hidden). */
  get length(): number {
    return this.count;
  }

  /** Number of not-hidden indices. */
  get visibleCount(): number {
    return this.count - this.hidden.size;
  }

  /**
   * Physical index sitting at the given visible visual position.
   * Returns -1 if `visual` is out of range.
   */
  getPhysicalIndex(visual: number): number {
    if (!validIndex(visual, this.visibleCount)) return -1;
    if (!this.hidden.size) return this.order?.[visual] ?? visual + 0;
    if (this.sparseGaps()) return this.sparseIndex(visual, true);
    return this.visibleOrder()[visual]!;
  }

  /**
   * Visible visual position of the given physical index.
   * Returns -1 if the physical index is hidden or out of range.
   */
  getVisualIndex(physical: number): number {
    if (!validIndex(physical, this.count)) return -1;
    if (this.order === undefined && !this.hidden.size) return physical + 0;
    if (this.sparseGaps()) return this.sparseIndex(physical, false);
    if (!this.physicalToVisual) {
      const visible = this.hidden.size ? this.visibleOrder() : this.order!;
      const inverse = new Array<number>(this.count).fill(-1);
      for (let v = 0; v < visible.length; v++) inverse[visible[v]!] = v;
      this.physicalToVisual = inverse;
    }
    return this.physicalToVisual[physical]!;
  }

  /** Is the given physical index hidden? */
  isHidden(physical: number): boolean {
    return this.hidden.has(physical);
  }

  /**
   * Hide or show the given physical indices. Out-of-range and duplicate entries
   * are ignored. No-op mutations still notify (the caller asked for a change).
   */
  setHidden(physical: number[], hidden: boolean): void {
    for (const p of physical) {
      if (!validIndex(p, this.count)) {
        continue;
      }
      if (hidden) {
        this.hidden.add(p);
      } else {
        this.hidden.delete(p);
      }
    }
    this.markDirtyAndEmit();
  }

  /** Hidden physical indices, sorted ascending. */
  getHidden(): number[] {
    return [...this.hidden].sort((a, b) => a - b);
  }

  /** Physical indices in visual order, excluding hidden ones. */
  getVisibleIndexes(): number[] {
    if (!this.hidden.size) return this.getOrder();
    return this.sparseGaps() ? this.buildVisible() : this.visibleOrder().slice();
  }

  /** Physical indices in visual order, including hidden ones. */
  getOrder(): number[] {
    if (this.order) return this.order.slice();
    const result = new Array<number>(this.count);
    for (let i = 0; i < result.length; i++) result[i] = i;
    return result;
  }

  /**
   * Reorder a run of `count` visible items starting at visual position
   * `fromVisual` so it sits before visual position `toVisual`. Operates in
   * visual space (hidden items keep their relative slots in `order`).
   *
   * Out-of-range / empty / no-op moves leave the order unchanged but still
   * notify.
   */
  move(fromVisual: number, count: number, toVisual: number): void {
    const visibleCount = this.visibleCount;
    if (
      !Number.isInteger(fromVisual) ||
      !Number.isInteger(count) ||
      !Number.isInteger(toVisual) ||
      count <= 0 ||
      fromVisual < 0 ||
      fromVisual + count > visibleCount ||
      toVisual < 0 ||
      toVisual > visibleCount
    ) {
      this.markDirtyAndEmit();
      return;
    }
    // A move that lands inside or immediately after the moved run is a no-op.
    if (toVisual >= fromVisual && toVisual <= fromVisual + count) {
      this.markDirtyAndEmit();
      return;
    }

    // Translate the visible run + target into positions within `order`.
    const movedPhysical = new Array<number>(count);
    for (let i = 0; i < count; i++) movedPhysical[i] = this.getPhysicalIndex(fromVisual + i);
    const moved = new Set(movedPhysical);
    // A target just past the last visible item maps to -1 and appends.
    const targetPhysical = this.getPhysicalIndex(toVisual);

    const result: number[] = [];
    let inserted = false;
    for (let i = 0; i < this.count; i++) {
      const p = this.order?.[i] ?? i;
      if (moved.has(p)) continue;
      if (!inserted && p === targetPhysical) {
        for (const index of movedPhysical) result.push(index);
        inserted = true;
      }
      result.push(p);
    }
    if (!inserted) {
      for (const index of movedPhysical) result.push(index);
    }
    this.order = compact(result);
    this.markDirtyAndEmit();
  }

  /**
   * Replace the entire visual order. `physicalOrder` must be a permutation of
   * `0..length-1` (each physical index exactly once). The hidden set is
   * preserved. Throws RangeError on a malformed permutation.
   */
  setOrder(physicalOrder: number[]): void {
    const n = this.count;
    if (physicalOrder.length !== n) {
      throw new RangeError(
        `setOrder expected a permutation of length ${n}, got length ${physicalOrder.length}`,
      );
    }
    const seen = new Uint8Array(n);
    const next = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const p = physicalOrder[i]!;
      if (!validIndex(p, n) || seen[p]) {
        throw new RangeError(`setOrder requires a permutation of 0..${n - 1}, got invalid entry ${p}`);
      }
      seen[p] = 1;
      next[i] = p;
    }
    this.order = compact(next);
    this.markDirtyAndEmit();
  }

  /** Restore physical order without changing which items are hidden. */
  resetOrder(): void {
    this.order = undefined;
    this.markDirtyAndEmit();
  }

  /**
   * Insert `count` new physical indices starting at physical position
   * `atPhysical`. Existing physical indices >= `atPhysical` shift up by `count`;
   * the new indices are appended into the visual order at the visual position of
   * the (shifted) item that was previously at `atPhysical`, so they appear in
   * source order at the insertion point. New indices are visible.
   *
   * `count <= 0` is a no-op (still notifies). `atPhysical` is clamped to
   * `[0, length]`.
   */
  insert(atPhysical: number, count: number): void {
    if (count <= 0) {
      this.markDirtyAndEmit();
      return;
    }
    const n = this.count;
    const at = Math.max(0, Math.min(atPhysical, n));
    if (!Number.isInteger(at) || !Number.isSafeInteger(count) || count + n > maxLength) {
      throw new RangeError('Invalid insertion position or resulting array length');
    }

    if (this.order) {
      // Avoid passing a large inserted range as splice arguments.
      const position = at === n ? n : this.order.indexOf(at);
      const next = new Array<number>(n + count);
      for (let i = 0; i < n; i++) {
        const p = this.order[i]!;
        next[i < position ? i : i + count] = p >= at ? p + count : p;
      }
      for (let i = 0; i < count; i++) next[position + i] = at + i;
      this.order = compact(next);
    }
    if (this.hidden.size) {
      const shifted = new Set<number>();
      for (const p of this.hidden) shifted.add(p >= at ? p + count : p);
      this.hidden = shifted;
    }
    this.count += count;
    this.markDirtyAndEmit();
  }

  /**
   * Remove the given physical indices. Remaining physical indices are renumbered
   * to stay contiguous (`0..newLength-1`), preserving their visual order, and
   * removed indices are dropped from both the hidden set and the order.
   * Out-of-range / duplicate entries are ignored.
   */
  remove(physical: number[]): void {
    const toRemove = new Set<number>();
    for (const p of physical) {
      if (validIndex(p, this.count)) {
        toRemove.add(p);
      }
    }
    if (toRemove.size === 0) {
      this.markDirtyAndEmit();
      return;
    }

    // Natural order survives removal. Only existing entries need renumbering.
    if (this.order || this.hidden.size) {
      const renumber = this.renumberAfter(toRemove);
      if (this.order) {
        this.order = compact(this.order.filter(p => !toRemove.has(p)).map(renumber));
      }
      const survivors = new Set<number>();
      for (const p of this.hidden) {
        if (!toRemove.has(p)) survivors.add(renumber(p));
      }
      this.hidden = survivors;
    }
    this.count -= toRemove.size;
    this.markDirtyAndEmit();
  }

  /** Reset to the identity order of a new length, with nothing hidden. */
  reset(length: number): void {
    this.count = checkedLength(length);
    this.hidden.clear();
    this.resetOrder();
  }

  /** Subscribe to mutations. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Bound the sparse index to one entry per 32 source items. A dense
   * filter uses constant-time cached lookups for repeated cell reads. */
  private sparseGaps(): boolean {
    return this.order === undefined && this.hidden.size * 32 <= this.count;
  }

  /** A contiguous run of visible items shares an offset. Cache the last
   * run in each direction so interleaved scans only search at gaps. */
  private sparseIndex(index: number, visual: boolean): number {
    const sparse = this.sparse ??= {
      gaps: this.getHidden(),
      forward: { start: 0, end: 0, skipped: 0 },
      reverse: { start: 0, end: 0, skipped: 0 },
    };
    const span = visual ? sparse.forward : sparse.reverse;
    const physical = visual ? index + span.skipped : index;
    if (physical < span.start || physical >= span.end) {
      const neighbor = span.skipped + (physical < span.start ? -1 : 1);
      span.skipped = gapCount(sparse.gaps, index, visual, neighbor);
      span.start = span.skipped === 0 ? 0 : sparse.gaps[span.skipped - 1]! + 1;
      span.end = sparse.gaps[span.skipped] ?? this.count;
    }
    if (visual) return index + span.skipped;
    // A hidden physical index falls just before the following visible run.
    return index < span.start ? -1 : index + 0 - span.skipped;
  }

  private buildVisible(): number[] {
    const visible = new Array<number>(this.visibleCount);
    let position = 0;
    for (let i = 0; i < this.count; i++) {
      const p = this.order?.[i] ?? i;
      if (!this.hidden.has(p)) visible[position++] = p;
    }
    return visible;
  }

  private visibleOrder(): number[] {
    return this.visibleToPhysical ??= this.buildVisible();
  }

  private renumberAfter(removed: Set<number>): (physical: number) => number {
    if (this.sparseGaps()) {
      const gaps = [...removed].sort((a, b) => a - b);
      return p => p - gapCount(gaps, p, false);
    }
    const remap = new Array<number>(this.count);
    let next = 0;
    for (let p = 0; p < this.count; p++) {
      if (!removed.has(p)) remap[p] = next++;
    }
    return p => remap[p]!;
  }

  private markDirtyAndEmit(): void {
    this.sparse = undefined;
    this.visibleToPhysical = undefined;
    this.physicalToVisual = undefined;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}
