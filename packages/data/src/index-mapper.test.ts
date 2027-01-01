import { describe, it, expect, vi } from 'vitest';

import { IndexMapper } from './index-mapper.js';

describe('IndexMapper', () => {
  describe('construction & identity', () => {
    it('builds an identity order 0..length-1', () => {
      const m = new IndexMapper(4);
      expect(m.length).toBe(4);
      expect(m.visibleCount).toBe(4);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3]);
      expect(m.getHidden()).toEqual([]);
      for (let i = 0; i < 4; i++) {
        expect(m.getPhysicalIndex(i)).toBe(i);
        expect(m.getVisualIndex(i)).toBe(i);
        expect(m.isHidden(i)).toBe(false);
      }
    });

    it('supports an empty mapper', () => {
      const m = new IndexMapper(0);
      expect(m.length).toBe(0);
      expect(m.visibleCount).toBe(0);
      expect(m.getVisibleIndexes()).toEqual([]);
      expect(m.getPhysicalIndex(0)).toBe(-1);
      expect(m.getVisualIndex(0)).toBe(-1);
    });

    it('throws RangeError on negative length', () => {
      expect(() => new IndexMapper(-1)).toThrow(RangeError);
    });
  });

  describe('out-of-range lookups', () => {
    it('returns -1 for out-of-range visual and physical', () => {
      const m = new IndexMapper(3);
      expect(m.getPhysicalIndex(-1)).toBe(-1);
      expect(m.getPhysicalIndex(3)).toBe(-1);
      expect(m.getPhysicalIndex(99)).toBe(-1);
      expect(m.getVisualIndex(-1)).toBe(-1);
      expect(m.getVisualIndex(3)).toBe(-1);
      expect(m.getVisualIndex(99)).toBe(-1);
    });
  });

  describe('hide / unhide', () => {
    it('hides indices and shifts visible positions', () => {
      const m = new IndexMapper(5);
      m.setHidden([1, 3], true);
      expect(m.visibleCount).toBe(3);
      expect(m.getVisibleIndexes()).toEqual([0, 2, 4]);
      expect(m.isHidden(1)).toBe(true);
      expect(m.isHidden(3)).toBe(true);
      expect(m.isHidden(0)).toBe(false);
      expect(m.getVisualIndex(1)).toBe(-1);
      expect(m.getVisualIndex(3)).toBe(-1);
      expect(m.getVisualIndex(2)).toBe(1);
      expect(m.getVisualIndex(4)).toBe(2);
      expect(m.getPhysicalIndex(0)).toBe(0);
      expect(m.getPhysicalIndex(1)).toBe(2);
      expect(m.getPhysicalIndex(2)).toBe(4);
      expect(m.getPhysicalIndex(3)).toBe(-1);
    });

    it('unhides indices, restoring their original slot', () => {
      const m = new IndexMapper(5);
      m.setHidden([1, 3], true);
      m.setHidden([1], false);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 4]);
      expect(m.isHidden(1)).toBe(false);
      expect(m.isHidden(3)).toBe(true);
    });

    it('ignores duplicate and out-of-range entries', () => {
      const m = new IndexMapper(3);
      m.setHidden([1, 1, 5, -2], true);
      expect(m.getHidden()).toEqual([1]);
      expect(m.visibleCount).toBe(2);
    });

    it('getHidden returns sorted ascending', () => {
      const m = new IndexMapper(6);
      m.setHidden([4, 0, 2], true);
      expect(m.getHidden()).toEqual([0, 2, 4]);
    });

    it('getOrder returns the full visual order including hidden indices as a copy', () => {
      const m = new IndexMapper(5);
      m.setHidden([2], true);
      m.move(0, 1, 4);
      const order = m.getOrder();
      expect(order).toEqual([1, 2, 3, 4, 0]);
      order[0] = 99;
      expect(m.getOrder()).toEqual([1, 2, 3, 4, 0]);
    });
  });

  describe('round-trips after hide + move', () => {
    it('keeps getPhysicalIndex/getVisualIndex consistent', () => {
      const m = new IndexMapper(6); // 0 1 2 3 4 5
      m.setHidden([2], true); // visible: 0 1 3 4 5
      m.move(0, 2, 5); // move visible run [0,1] to the end
      const visible = m.getVisibleIndexes();
      expect(visible).toEqual([3, 4, 5, 0, 1]);
      for (let v = 0; v < visible.length; v++) {
        const p = m.getPhysicalIndex(v);
        expect(p).toBe(visible[v]);
        expect(m.getVisualIndex(p)).toBe(v);
      }
      // Hidden remains hidden and stays in stable order slot.
      expect(m.isHidden(2)).toBe(true);
      expect(m.getVisualIndex(2)).toBe(-1);
    });
  });

  describe('move', () => {
    it('moves a run backward (toward the start)', () => {
      const m = new IndexMapper(5); // 0 1 2 3 4
      m.move(3, 1, 1); // move [3] before visual position 1
      expect(m.getVisibleIndexes()).toEqual([0, 3, 1, 2, 4]);
    });

    it('moves a run forward (toward the end)', () => {
      const m = new IndexMapper(5);
      m.move(1, 2, 4); // move [1,2] before visual position 4
      expect(m.getVisibleIndexes()).toEqual([0, 3, 1, 2, 4]);
    });

    it('moves a run to the very end (append branch)', () => {
      const m = new IndexMapper(4);
      m.move(0, 1, 4); // toVisual === visibleCount
      expect(m.getVisibleIndexes()).toEqual([1, 2, 3, 0]);
    });

    it('treats a move into its own range as a no-op (toVisual within run)', () => {
      const m = new IndexMapper(5);
      m.move(1, 2, 2); // toVisual inside [1,3)
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3, 4]);
    });

    it('treats a move immediately after the run as a no-op', () => {
      const m = new IndexMapper(5);
      m.move(1, 2, 3); // toVisual === fromVisual + count
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3, 4]);
    });

    it('treats a move to its own start as a no-op', () => {
      const m = new IndexMapper(5);
      m.move(2, 1, 2); // toVisual === fromVisual
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3, 4]);
    });

    it('ignores out-of-range / invalid moves', () => {
      const m = new IndexMapper(4);
      m.move(-1, 1, 0); // fromVisual < 0
      m.move(0, 0, 1); // count <= 0
      m.move(2, 5, 0); // fromVisual + count > visibleCount
      m.move(0, 1, -1); // toVisual < 0
      m.move(0, 1, 5); // toVisual > visibleCount
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3]);
    });

    it('moves correctly when hidden items sit between visible ones', () => {
      const m = new IndexMapper(5); // 0 1 2 3 4
      m.setHidden([2], true); // visible: 0 1 3 4
      m.move(2, 1, 0); // move visible [3] to front
      expect(m.getVisibleIndexes()).toEqual([3, 0, 1, 4]);
      // The hidden item 2 stays in the stable order between former neighbours.
      expect(m.isHidden(2)).toBe(true);
    });
  });

  describe('setOrder', () => {
    it('replaces the visual order with a valid permutation', () => {
      const m = new IndexMapper(4);
      m.setOrder([3, 1, 0, 2]);
      expect(m.getVisibleIndexes()).toEqual([3, 1, 0, 2]);
      expect(m.getPhysicalIndex(0)).toBe(3);
      expect(m.getVisualIndex(3)).toBe(0);
    });

    it('preserves the hidden set across reordering', () => {
      const m = new IndexMapper(4);
      m.setHidden([1], true);
      m.setOrder([3, 1, 0, 2]);
      expect(m.isHidden(1)).toBe(true);
      expect(m.getVisibleIndexes()).toEqual([3, 0, 2]);
    });

    it('throws on wrong length', () => {
      const m = new IndexMapper(3);
      expect(() => m.setOrder([0, 1])).toThrow(RangeError);
      expect(() => m.setOrder([0, 1, 2, 3])).toThrow(RangeError);
    });

    it('throws on duplicate entries', () => {
      const m = new IndexMapper(3);
      expect(() => m.setOrder([0, 1, 1])).toThrow(RangeError);
    });

    it('throws on out-of-range entries', () => {
      const m = new IndexMapper(3);
      expect(() => m.setOrder([0, 1, 5])).toThrow(RangeError);
      expect(() => m.setOrder([0, 1, -1])).toThrow(RangeError);
    });

    it('throws on non-integer entries', () => {
      const m = new IndexMapper(3);
      expect(() => m.setOrder([0, 1, 1.5])).toThrow(RangeError);
    });
  });

  describe('insert', () => {
    it('inserts at the start', () => {
      const m = new IndexMapper(3); // 0 1 2
      m.insert(0, 2);
      expect(m.length).toBe(5);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3, 4]);
    });

    it('inserts in the middle', () => {
      const m = new IndexMapper(3); // 0 1 2
      m.insert(1, 2);
      expect(m.length).toBe(5);
      // existing 1,2 became 3,4; new are 1,2
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3, 4]);
    });

    it('inserts at the end (append branch)', () => {
      const m = new IndexMapper(3);
      m.insert(3, 2);
      expect(m.length).toBe(5);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3, 4]);
    });

    it('clamps atPhysical beyond the end to length', () => {
      const m = new IndexMapper(2);
      m.insert(99, 1);
      expect(m.length).toBe(3);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2]);
    });

    it('clamps negative atPhysical to 0', () => {
      const m = new IndexMapper(2);
      m.insert(-5, 1);
      expect(m.length).toBe(3);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2]);
    });

    it('is a no-op for count <= 0', () => {
      const m = new IndexMapper(3);
      m.insert(1, 0);
      expect(m.length).toBe(3);
      m.insert(1, -2);
      expect(m.length).toBe(3);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2]);
    });

    it('remaps hidden indices across an insert', () => {
      const m = new IndexMapper(4); // 0 1 2 3
      m.setHidden([0, 2], true);
      m.insert(2, 1); // physical >=2 shift up by 1; new index 2 is visible
      expect(m.length).toBe(5);
      // hidden 0 stays 0, hidden 2 -> 3
      expect(m.getHidden()).toEqual([0, 3]);
      // visible order: 1, 2(new), 4
      expect(m.getVisibleIndexes()).toEqual([1, 2, 4]);
    });

    it('respects a reordered visual order when inserting', () => {
      const m = new IndexMapper(3); // physical 0 1 2
      m.setOrder([2, 0, 1]); // visual: 2 0 1
      m.insert(1, 1); // physical >=1 shift up: 2->3, 1->2; new index 1
      // order entries: 3, 0, 2 ; new 1 spliced before shifted entry (at+count===2)
      expect(m.getVisibleIndexes()).toEqual([3, 0, 1, 2]);
    });
  });

  describe('remove', () => {
    it('removes a single index and renumbers', () => {
      const m = new IndexMapper(4); // 0 1 2 3
      m.remove([1]);
      expect(m.length).toBe(3);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2]); // old 2,3 -> 1,2
    });

    it('removes multiple indices', () => {
      const m = new IndexMapper(5); // 0 1 2 3 4
      m.remove([1, 3]);
      expect(m.length).toBe(3);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2]); // old 0,2,4
    });

    it('drops removed indices from the hidden set and remaps survivors', () => {
      const m = new IndexMapper(5); // 0 1 2 3 4
      m.setHidden([1, 4], true);
      m.remove([1]); // remove a hidden one; survivor hidden 4 -> 3
      expect(m.length).toBe(4);
      expect(m.getHidden()).toEqual([3]);
      expect(m.getVisibleIndexes()).toEqual([0, 1, 2]); // old 0,2,3
    });

    it('preserves a reordered visual order through removal', () => {
      const m = new IndexMapper(4);
      m.setOrder([3, 2, 1, 0]);
      m.remove([2]); // survivors 3,1,0 renumbered: 0->0,1->1,3->2
      expect(m.getVisibleIndexes()).toEqual([2, 1, 0]);
    });

    it('ignores out-of-range and duplicate entries', () => {
      const m = new IndexMapper(3);
      m.remove([1, 1, 9, -1]);
      expect(m.length).toBe(2);
      expect(m.getVisibleIndexes()).toEqual([0, 1]);
    });

    it('is a no-op (but notifies) when nothing valid is removed', () => {
      const m = new IndexMapper(3);
      const listener = vi.fn();
      m.subscribe(listener);
      m.remove([9, -1]);
      expect(m.length).toBe(3);
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe('reset', () => {
    it('returns to identity of the new length, clearing hidden & order', () => {
      const m = new IndexMapper(3);
      m.setHidden([0], true);
      m.setOrder([2, 1, 0]);
      m.reset(2);
      expect(m.length).toBe(2);
      expect(m.visibleCount).toBe(2);
      expect(m.getHidden()).toEqual([]);
      expect(m.getVisibleIndexes()).toEqual([0, 1]);
    });

    it('throws RangeError on negative length', () => {
      const m = new IndexMapper(3);
      expect(() => m.reset(-1)).toThrow(RangeError);
    });
  });

  describe('subscribe', () => {
    it('notifies on every mutation', () => {
      const m = new IndexMapper(3);
      const listener = vi.fn();
      m.subscribe(listener);
      m.setHidden([0], true);
      m.move(0, 1, 2);
      m.setOrder([0, 1, 2]);
      m.insert(0, 1);
      m.remove([0]);
      m.reset(2);
      expect(listener).toHaveBeenCalledTimes(6);
    });

    it('stops notifying after unsubscribe', () => {
      const m = new IndexMapper(3);
      const listener = vi.fn();
      const unsubscribe = m.subscribe(listener);
      m.setHidden([0], true);
      unsubscribe();
      m.setHidden([1], true);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('supports multiple independent subscribers', () => {
      const m = new IndexMapper(2);
      const a = vi.fn();
      const b = vi.fn();
      m.subscribe(a);
      m.subscribe(b);
      m.reset(2);
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
    });
  });
});

describe('large index changes', () => {
  it('grows by 250,000 rows, then moves the whole run with hidden neighbors', () => {
    const m = new IndexMapper(3);
    m.setOrder([2, 1, 0]);
    m.setHidden([1], true);
    m.insert(1, 250_000);
    expect(m.length).toBe(250_003);
    expect(m.getPhysicalIndex(0)).toBe(250_002);
    expect(m.getPhysicalIndex(1)).toBe(1);
    expect(m.getPhysicalIndex(250_000)).toBe(250_000);
    expect(m.getHidden()).toEqual([250_001]);
    m.move(1, 250_000, 0);
    expect(m.getPhysicalIndex(0)).toBe(1);
    expect(m.getVisualIndex(250_000)).toBe(249_999);
    expect(m.getVisualIndex(250_001)).toBe(-1);
    m.move(0, 250_000, m.visibleCount);
    expect(m.getPhysicalIndex(1)).toBe(0);
    expect(m.getPhysicalIndex(2)).toBe(1);
    expect(m.getVisualIndex(250_000)).toBe(m.visibleCount - 1);
  });

  it('rejects impossible growth before modifying hidden indices', () => {
    const m = new IndexMapper(2);
    m.setHidden([1], true);
    expect(() => m.insert(0.5, 1)).toThrow(RangeError);
    expect(() => m.insert(0, NaN)).toThrow(RangeError);
    expect(() => m.insert(0, 0xffff_ffff)).toThrow(RangeError);
    expect(m.getHidden()).toEqual([1]);
    expect(m.getOrder()).toEqual([0, 1]);
  });
});

describe('implicit physical order', () => {
  it('supports bounded changes at the maximum array length, including sparse hidden rows', () => {
    const limit = 0xffff_ffff;
    const m = new IndexMapper(limit);
    expect(m.getPhysicalIndex(limit - 1)).toBe(limit - 1);
    expect(m.getVisualIndex(limit - 1)).toBe(limit - 1);
    expect(m.getPhysicalIndex(limit)).toBe(-1);
    m.move(1, 2, 3);
    m.move(1, 2, limit + 1);
    m.setHidden([limit - 1, 102, 2, 1, 0], true);
    expect(m.getPhysicalIndex(0)).toBe(3);
    expect(m.getPhysicalIndex(99)).toBe(103);
    expect(m.getPhysicalIndex(m.visibleCount - 1)).toBe(limit - 2);
    expect(m.getVisualIndex(103)).toBe(99);
    expect(m.getVisualIndex(limit - 1)).toBe(-1);
    expect(() => m.insert(0, 1)).toThrow(RangeError);
    m.remove([limit - 2, 2, 0, 101, 101, limit]);
    expect(m.length).toBe(limit - 4);
    expect(m.getHidden()).toEqual([0, 99, limit - 5]);
    m.insert(99, 4);
    expect(m.length).toBe(limit);
    expect(m.getHidden()).toEqual([0, 103, limit - 1]);
    expect(m.getPhysicalIndex(98)).toBe(99);
    m.setHidden(m.getHidden(), false);
    expect(m.getPhysicalIndex(limit - 1)).toBe(limit - 1);
    m.reset(0);
    m.insert(0, limit);
    expect(m.getVisualIndex(limit - 1)).toBe(limit - 1);
  });

  it('round-trips adjacent gaps before and after adding a denser filter or changing order', () => {
    const m = new IndexMapper(128);
    const all = Array.from({ length: m.length }, (_, i) => i);
    const gaps = [127, 3, 2, 1];
    const visible = all.filter(p => !gaps.includes(p));
    m.setHidden(gaps, true);
    expect(m.getVisualIndex(-0)).toBe(0);
    expect(m.getVisualIndex(3)).toBe(-1);
    expect(m.getPhysicalIndex(-0)).toBe(0);
    expect(m.getPhysicalIndex(1)).toBe(4);
    expect(m.getVisibleIndexes()).toEqual(visible);
    m.setHidden([4], true);
    expect(m.getVisualIndex(4)).toBe(-1);
    expect(m.getVisualIndex(5)).toBe(1);
    expect(m.getPhysicalIndex(1)).toBe(5);
    m.setHidden([4], false);
    expect(m.getPhysicalIndex(1)).toBe(4);
    m.setOrder(all.slice().reverse());
    expect(m.getPhysicalIndex(0)).toBe(126);
    expect(m.getVisualIndex(126)).toBe(0);
    m.resetOrder();
    expect(m.getHidden()).toEqual(gaps.slice().reverse());
    expect(m.getVisibleIndexes()).toEqual(visible);
    for (const [v, p] of visible.entries()) {
      expect(m.getPhysicalIndex(v)).toBe(p);
      expect(m.getVisualIndex(p)).toBe(v);
    }
  });

  it('keeps both mappings accurate across adjacent gaps and reverse scans', () => {
    const source = Array.from({ length: 512 }, (_, i) => i);
    const m = new IndexMapper(source.length);
    const gaps = [0, 1, 59, 60, 61, 99, 198, 254, 386, 510, 511];
    m.setHidden(gaps, true);
    const visible = source.filter(p => !gaps.includes(p));
    const positions = source.map(p => visible.indexOf(p));
    for (const scan of [source, source.slice().reverse(), [99, 98, 60, 61, 62, 58, 508, 3, 1, 0]]) {
      const actual = scan.map(i => [m.getPhysicalIndex(i), m.getVisualIndex(i)]);
      expect(actual).toEqual(scan.map(i => [visible[i] ?? -1, positions[i]]));
    }
    m.setHidden([0, 60, 510], false);
    expect(m.getPhysicalIndex(0)).toBe(0);
    expect(m.getVisualIndex(60)).toBe(58);
    expect(m.getPhysicalIndex(m.visibleCount - 1)).toBe(510);
  });

  it('returns detached snapshots in natural, sparse, dense and reordered views', () => {
    const m = new IndexMapper(64);
    function checkCopies() {
      const order = m.getOrder();
      const hidden = m.getHidden();
      const visible = m.getVisibleIndexes();
      m.getOrder().reverse();
      m.getHidden().fill(0);
      m.getVisibleIndexes().splice(0);
      expect(m.getOrder()).toEqual(order);
      expect(m.getHidden()).toEqual(hidden);
      expect(m.getVisibleIndexes()).toEqual(visible);
    }
    checkCopies();
    m.setHidden([3], true);
    checkCopies();
    m.setHidden([2, 4], true);
    checkCopies();
    m.move(0, 2, 5);
    checkCopies();
    m.setHidden([2, 3, 4], false);
    checkCopies();
  });

  it('recovers natural order after a move, a removal or a replacement permutation', () => {
    const m = new IndexMapper(4);
    m.move(0, 1, 4);
    m.move(3, 1, 0);
    expect(m.getOrder()).toEqual([0, 1, 2, 3]);
    m.setOrder([3, 0, 1, 2]);
    m.insert(4, 2);
    expect(m.getOrder()).toEqual([3, 0, 1, 2, 4, 5]);
    m.setHidden([3, 4], true);
    m.remove([3, 5]);
    expect(m.getHidden()).toEqual([3]);
    expect(m.getOrder()).toEqual([0, 1, 2, 3]);
    m.setOrder([0, 1, 2, 3]);
    m.remove([0, 1, 2, 3]);
    expect(m.getOrder()).toEqual([]);
    expect(m.visibleCount).toBe(0);
    m.setOrder([]);
    m.resetOrder();
    expect(m.getPhysicalIndex(-0)).toBe(-1);
  });

  it('preserves array indexing at signed zero and ignores invalid positions without losing events', () => {
    const m = new IndexMapper(-0);
    expect(m.length).toBe(0);
    m.reset(4);
    expect(m.getPhysicalIndex(-0)).toBe(0);
    expect(m.getVisualIndex(-0)).toBe(0);
    const changed = vi.fn();
    m.subscribe(changed);
    for (const p of [NaN, 0.25, Infinity, -Infinity]) {
      expect(m.getPhysicalIndex(p)).toBe(-1);
      expect(m.getVisualIndex(p)).toBe(-1);
      m.setHidden([p], true);
      m.remove([p]);
      m.move(p, 1, 2);
      m.move(0, p, 2);
      m.move(0, 1, p);
    }
    expect(changed).toHaveBeenCalledTimes(20);
    expect(m.getHidden()).toEqual([]);
    expect(m.getVisibleIndexes()).toEqual([0, 1, 2, 3]);
    m.setOrder([-0, 1, 2, 3]);
    expect(m.getPhysicalIndex(-0)).toBe(-0);
    expect(m.getVisualIndex(-0)).toBe(0);
    expect(() => m.setOrder([-0, 0, 2, 3])).toThrow(RangeError);
  });

  it('rejects malformed lengths and permutations before replacing the current view', () => {
    const m = new IndexMapper(3);
    const order = [1, 0, 2];
    m.setOrder(order);
    order.fill(0);
    m.setHidden([2], true);
    expect(m.getVisualIndex(1)).toBe(0);
    const changed = vi.fn();
    m.subscribe(changed);
    for (const length of [-1, 1.5, NaN, Infinity, 0x1_0000_0000]) {
      expect(() => new IndexMapper(length)).toThrow(RangeError);
      expect(() => m.reset(length)).toThrow(RangeError);
    }
    expect(() => m.setOrder(new Array<number>(3))).toThrow(RangeError);
    expect(() => m.setOrder([0, NaN, 2])).toThrow(RangeError);
    expect(m.getOrder()).toEqual([1, 0, 2]);
    expect(m.getHidden()).toEqual([2]);
    expect(m.getPhysicalIndex(0)).toBe(1);
    expect(changed).not.toHaveBeenCalled();
  });
});
