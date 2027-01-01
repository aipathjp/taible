/**
 * Dynamic-array spill behavior of the SheetEngine: a multi-cell array result
 * occupies its anchor plus adjacent cells, blocks on collision (#SPILL!), and
 * propagates to dependents through the dependency graph.
 */

import { describe, it, expect } from 'vitest';
import { SheetEngine } from './engine.js';
import { createDefaultFunctions } from './functions.js';
import { FormulaError } from './errors.js';
import type { Matrix } from './values.js';

const A = (row: number, col: number) => ({ row, col });

/** Seed a 2×2 block A1:B2 = [[1,2],[3,4]]. */
function seedBlock(e: SheetEngine): void {
  e.setContent(A(0, 0), 1);
  e.setContent(A(0, 1), 2);
  e.setContent(A(1, 0), 3);
  e.setContent(A(1, 1), 4);
}

describe('spill — basic', () => {
  it('spills a range into adjacent cells with the anchor showing top-left', () => {
    const e = new SheetEngine();
    seedBlock(e);
    // =A1:B2 anchored at D1 spills a 2x2 block into D1:E2.
    e.setContent(A(0, 3), '=A1:B2');
    expect(e.getValue(A(0, 3))).toBe(1); // anchor (top-left)
    expect(e.getValue(A(0, 4))).toBe(2); // spilled right
    expect(e.getValue(A(1, 3))).toBe(3); // spilled down
    expect(e.getValue(A(1, 4))).toBe(4); // spilled diagonal
  });

  it('only the anchor is a stored cell; spilled cells are virtual', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2');
    // 4 literals + 1 anchor formula = 5 stored cells (spilled cells not stored).
    expect(e.size).toBe(5);
  });

  it('spills a single column (vertical array)', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 10);
    e.setContent(A(1, 0), 20);
    e.setContent(A(2, 0), 30);
    e.setContent(A(0, 2), '=A1:A3');
    expect(e.getValue(A(0, 2))).toBe(10);
    expect(e.getValue(A(1, 2))).toBe(20);
    expect(e.getValue(A(2, 2))).toBe(30);
  });

  it('spills a single row (horizontal array)', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 10);
    e.setContent(A(0, 1), 20);
    e.setContent(A(0, 2), 30);
    e.setContent(A(2, 0), '=A1:C1');
    expect(e.getValue(A(2, 0))).toBe(10);
    expect(e.getValue(A(2, 1))).toBe(20);
    expect(e.getValue(A(2, 2))).toBe(30);
  });

  it('a 1×1 array does not spill (scalarized)', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 7);
    e.setContent(A(0, 2), '=A1:A1');
    expect(e.getValue(A(0, 2))).toBe(7);
    // Nothing spilled below.
    expect(e.getValue(A(1, 2))).toBeNull();
  });

  it('an empty array result does not spill (scalarizes to null)', () => {
    const fns = new Map(createDefaultFunctions());
    fns.set('EMPTYARR', () => [] as Matrix);
    const e = new SheetEngine({ functions: fns });
    e.setContent(A(0, 0), '=EMPTYARR()');
    expect(e.getValue(A(0, 0))).toBeNull();
  });

  it('reports the changed spilled keys from setContent', () => {
    const e = new SheetEngine();
    seedBlock(e);
    const changed = e.setContent(A(0, 3), '=A1:B2');
    // anchor + 3 spilled cells.
    expect(changed.has('0,3')).toBe(true);
    expect(changed.has('0,4')).toBe(true);
    expect(changed.has('1,3')).toBe(true);
    expect(changed.has('1,4')).toBe(true);
  });
});

describe('spill — blocking (#SPILL!)', () => {
  it('watches falsy literals and parse errors that temporarily block a spilled slot', () => {
    const e = new SheetEngine();
    const anchor = A(0, 0);
    const slot = A(0, 1);
    const dependent = A(0, 2);
    e.setContent(anchor, '=SEQUENCE(1,2)');
    e.setContent(dependent, '=B1*2');
    for (const raw of [false, 0, '', '=1+']) {
      expect([...e.setContent(slot, raw)]).toEqual(['0,1', '0,0', '0,2']);
      expect(e.getContent(slot)).toBe(raw);
      expect(e.getValue(anchor)).toMatchObject({ type: '#SPILL!' });
      expect(e.size).toBe(3);
      expect([...e.setContent(slot, null)]).toEqual(['0,1', '0,0', '0,2']);
      expect(e.getContent(slot)).toBeNull();
      expect(e.getValue(slot)).toBe(2);
      expect(e.getValue(dependent)).toBe(4);
      expect(e.size).toBe(2);
    }
  });

  it('reports #SPILL! when a target cell holds its own content', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(1, 4), 'blocker'); // E2 occupied
    e.setContent(A(0, 3), '=A1:B2'); // would spill into E2
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#SPILL!' });
    // The blocker keeps its value; no spill leaks elsewhere.
    expect(e.getValue(A(1, 4))).toBe('blocker');
    expect(e.getValue(A(0, 4))).toBeNull();
    expect(e.getValue(A(1, 3))).toBeNull();
  });

  it('reports #SPILL! when a later array overlaps an existing one', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2'); // D1 -> spills D1:E2 (owns 1,3)
    e.setContent(A(1, 2), '=A1:B2'); // C2 -> would spill C2:D3, hitting D2 (1,3)
    expect(e.getValue(A(1, 2))).toMatchObject({ type: '#SPILL!' });
    // The first array is untouched and keeps owning the contested cell.
    expect(e.getValue(A(0, 3))).toBe(1);
    expect(e.getValue(A(1, 3))).toBe(3);
  });

  it('unblocks and re-spills when the blocker is cleared', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(1, 4), 'blocker');
    e.setContent(A(0, 3), '=A1:B2');
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#SPILL!' });
    e.setContent(A(1, 4), null); // remove blocker
    expect(e.getValue(A(0, 3))).toBe(1);
    expect(e.getValue(A(1, 4))).toBe(4); // now spilled
  });

  it('blocks when content is written into an already-spilled cell', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2');
    expect(e.getValue(A(1, 4))).toBe(4);
    // Writing into a spilled cell forces the anchor to #SPILL!.
    e.setContent(A(1, 4), 99);
    expect(e.getValue(A(1, 4))).toBe(99);
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#SPILL!' });
    // The rest of the spill is withdrawn.
    expect(e.getValue(A(0, 4))).toBeNull();
    expect(e.getValue(A(1, 3))).toBeNull();
  });
});

describe('spill — recalculation & dependents', () => {
  it('re-spills when a source cell changes', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2');
    expect(e.getValue(A(1, 4))).toBe(4);
    e.setContent(A(1, 1), 400); // B2 = 400
    expect(e.getValue(A(1, 4))).toBe(400);
    expect(e.getValue(A(0, 3))).toBe(1); // anchor unchanged
  });

  it('a formula referencing a spilled cell recomputes when the anchor changes', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2'); // spills into E2 (1,4) = 4
    e.setContent(A(5, 5), '=E2*10'); // references a spilled cell
    expect(e.getValue(A(5, 5))).toBe(40);
    e.setContent(A(1, 1), 7); // B2 -> 7, so spilled E2 -> 7
    expect(e.getValue(A(5, 5))).toBe(70);
  });

  it('a dependent recomputes when a cell first becomes spilled-into', () => {
    const e = new SheetEngine();
    seedBlock(e);
    // F1 references E2 while it is still empty.
    e.setContent(A(0, 5), '=E2+1');
    expect(e.getValue(A(0, 5))).toBe(1); // empty -> 0, +1
    // Now spill an array whose E2 slot is 4.
    e.setContent(A(0, 3), '=A1:B2');
    expect(e.getValue(A(0, 5))).toBe(5); // E2 became 4, +1
  });

  it('shrinking an array withdraws stale spilled values', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2'); // 2x2 spill
    expect(e.getValue(A(1, 4))).toBe(4);
    e.setContent(A(0, 3), '=A1:A2'); // now 2x1 — E1/E2 should clear
    expect(e.getValue(A(0, 3))).toBe(1);
    expect(e.getValue(A(1, 3))).toBe(3);
    expect(e.getValue(A(0, 4))).toBeNull();
    expect(e.getValue(A(1, 4))).toBeNull();
  });

  it('replacing the anchor formula with a scalar withdraws the spill', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2');
    expect(e.getValue(A(1, 4))).toBe(4);
    e.setContent(A(0, 3), 'plain');
    expect(e.getValue(A(0, 3))).toBe('plain');
    expect(e.getValue(A(0, 4))).toBeNull();
    expect(e.getValue(A(1, 4))).toBeNull();
  });

  it('clearing the anchor withdraws the spill', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2');
    e.setContent(A(0, 3), null);
    expect(e.getValue(A(0, 3))).toBeNull();
    expect(e.getValue(A(1, 4))).toBeNull();
    expect(e.size).toBe(4); // only the 4 seed literals remain
  });
});

describe('spill — interaction with errors & cycles', () => {
  it('a self-referential array anchor is flagged #CYCLE! and does not spill', () => {
    const e = new SheetEngine();
    // The array references its own anchor cell, forming a cycle.
    e.setContent(A(0, 0), '=A1:B2');
    expect(e.getValue(A(0, 0))).toMatchObject({ type: '#CYCLE!' });
    // No spill registered (B1/A2/B2 stay empty or self).
    expect(e.getValue(A(0, 1))).toBeNull();
  });

  it('withdraws a spill when the anchor becomes part of a cycle', () => {
    const e = new SheetEngine();
    seedBlock(e);
    e.setContent(A(0, 3), '=A1:B2'); // D1 spills; E2 (1,4) = 4
    expect(e.getValue(A(1, 4))).toBe(4);
    // Make A1 reference D1; D1's range reads A1 in turn -> A1 ↔ D1 cycle.
    e.setContent(A(0, 0), '=D1');
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#CYCLE!' });
    expect(e.getValue(A(0, 0))).toMatchObject({ type: '#CYCLE!' });
    // The spill is withdrawn.
    expect(e.getValue(A(1, 4))).toBeNull();
    expect(e.getValue(A(0, 4))).toBeNull();
  });

  it('propagates source errors into the spilled cells', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 1);
    e.setContent(A(1, 0), '=1/0'); // A2 -> #DIV/0!
    e.setContent(A(0, 2), '=A1:A2');
    expect(e.getValue(A(0, 2))).toBe(1);
    const spilled = e.getValue(A(1, 2));
    expect(FormulaError.is(spilled) && spilled.type).toBe('#DIV/0!');
  });
});

describe('spill — withdrawing and reclaiming slots', () => {
  it.each([
    { replacement: 9, result: 9 },
    { replacement: null, result: null },
    { replacement: '=SEQUENCE(1,1)', result: 1 },
    { replacement: '=1+', result: '#ERROR!' },
    { replacement: '=1/0', result: '#DIV/0!' },
    { replacement: '=A1+1', result: '#CYCLE!' },
    { replacement: '=B1+1', result: 1 },
    { replacement: '=C1+1', result: 11 },
    { replacement: '=SEQUENCE(1,2,B1+1)', result: '#CYCLE!' },
    { replacement: '=SEQUENCE(1,2,C1+1)', result: '#CYCLE!' },
  ])('recalculates readers of a lost slot when the anchor becomes $replacement', ({ replacement, result }) => {
    const e = new SheetEngine();
    const anchor = A(0, 0);
    const values = () => [1, 2, 3, 4].map((col) => e.getValue(A(0, col)));
    e.setContent(anchor, '=SEQUENCE(1,2)');
    e.setContent(A(0, 2), '=B1+10');
    e.setContent(A(0, 3), '=C1+1');
    e.setContent(A(0, 4), '=B1*0');
    expect(values()).toEqual([2, 12, 13, 0]);

    const changes = ['0,0', '0,1', '0,2', '0,3'];
    expect([...e.setContent(anchor, replacement)]).toEqual(changes);
    expect(e.getContent(anchor)).toBe(replacement);
    const actual = e.getValue(anchor);
    expect(FormulaError.is(actual) ? actual.type : actual).toBe(result);
    expect(values()).toEqual([null, 10, 11, 0]);

    expect([...e.setContent(anchor, '=SEQUENCE(1,2)')]).toEqual(changes);
    expect(values()).toEqual([2, 12, 13, 0]);
  });

  it('reports only the changed part when shrinking and expanding across rows', () => {
    const e = new SheetEngine();
    const anchor = A(0, 0);
    e.setContent(anchor, '=SEQUENCE(2,2)');
    e.setContent(A(0, 3), '=SUM(A2:B2)');
    e.setContent(A(0, 4), '=B1*2');
    expect([...e.setContent(anchor, '=SEQUENCE(2,2)')]).toEqual(['0,0']);

    const changes = ['0,0', '1,0', '1,1', '0,3'];
    expect([...e.setContent(anchor, '=SEQUENCE(1,2)')]).toEqual(changes);
    expect(e.getValue(A(0, 3))).toBe(0);
    expect(e.getValue(A(0, 4))).toBe(4);
    expect([...e.setContent(anchor, '=SEQUENCE(2,2)')]).toEqual(changes);
    expect(e.getValue(A(0, 3))).toBe(7);
  });

  it('omits transient changes to overlapping slots and their readers', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=SEQUENCE(1,3)');
    e.setContent(A(0, 3), '=C1+1');
    e.setContent(A(0, 4), '=B1+10');
    // The new anchor needs D1 to read an empty C1 before it can restore B1.
    const changed = e.setContent(A(0, 0), '=SEQUENCE(1,2,D1)');
    expect([...changed]).toEqual(['0,0', '0,2', '0,3']);
    expect([0, 1, 2, 3, 4].map((c) => e.getValue(A(0, c)))).toEqual([1, 2, null, 1, 12]);
  });

  it('reports a released slot even when its old array value was blank', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=D1:E1');
    e.setContent(A(0, 2), '=B1+10');
    expect([...e.setContent(A(0, 0), null)]).toEqual(['0,0', '0,1']);
    expect(e.getValue(A(0, 2))).toBe(10);
  });

  it('propagates changes through a second array and its readers', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=SEQUENCE(1,2)');
    e.setContent(A(0, 2), '=SEQUENCE(1,2,B1+5)');
    e.setContent(A(0, 5), '=D1+10');
    e.setContent(A(0, 6), '=F1+1');
    const changes = ['0,0', '0,1', '0,2', '0,3', '0,5', '0,6'];
    expect([...e.setContent(A(0, 0), null)]).toEqual(changes);
    expect(e.getValue(A(0, 6))).toBe(17);
    expect([...e.setContent(A(0, 0), '=SEQUENCE(1,2)')]).toEqual(changes);
    expect(e.getValue(A(0, 6))).toBe(19);
  });

  it('lets another array claim a released slot and wakes its readers', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 1), '=SEQUENCE(2,1)');
    e.setContent(A(1, 0), '=SEQUENCE(1,2,4)');
    e.setContent(A(1, 3), '=B2+10');
    expect(e.getValue(A(1, 0))).toMatchObject({ type: '#SPILL!' });
    expect([...e.setContent(A(0, 1), 9)]).toEqual(['0,1', '1,1', '1,0', '1,3']);
    expect(e.getValue(A(1, 1))).toBe(5);
    expect(e.getValue(A(1, 3))).toBe(15);
    e.setContent(A(1, 1), 0);
    expect(e.getValue(A(1, 0))).toMatchObject({ type: '#SPILL!' });
    e.setContent(A(1, 1), null);
    expect(e.getValue(A(1, 3))).toBe(15);
  });

  it('distinguishes a blocker that reads the anchor from a formula cycle', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=SEQUENCE(1,2)');
    e.setContent(A(0, 2), '=B1+10');
    e.setContent(A(0, 1), '=A1');
    expect(e.getValue(A(0, 0))).toMatchObject({ type: '#SPILL!' });
    expect(e.getValue(A(0, 1))).toMatchObject({ type: '#SPILL!' });
    e.setContent(A(0, 0), 4);
    expect(e.getValue(A(0, 2))).toBe(14);
    e.setContent(A(0, 0), '=SEQUENCE(1,2)');
    e.setContent(A(0, 1), null);
    expect(e.getValue(A(0, 2))).toBe(12);
  });

  it('withdraws live slots even if the top-left error does not change', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=A1');
    e.setContent(A(0, 1), 5);
    e.setContent(A(0, 3), '=A1:B1');
    e.setContent(A(0, 5), '=E1+10');
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#CYCLE!' });
    expect(e.getValue(A(0, 5))).toBe(15);
    expect([...e.setContent(A(0, 1), '=D1')]).toEqual(['0,1', '0,4', '0,5']);
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#CYCLE!' });
    expect(e.getValue(A(0, 4))).toBeNull();
    expect(e.getValue(A(0, 5))).toBe(10);
    e.setContent(A(0, 1), 5);
    expect(e.getValue(A(0, 5))).toBe(15);
  });

  it('refreshes independent readers when an upstream cycle withdraws a spill', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 7);
    e.setContent(A(0, 1), 8);
    e.setContent(A(0, 3), '=A1:B1');
    e.setContent(A(0, 5), '=E1+10');
    expect(e.getValue(A(0, 5))).toBe(18);
    expect(e.setContent(A(0, 0), '=D1')).toEqual(new Set(['0,0', '0,3', '0,4', '0,5']));
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#CYCLE!' });
    expect(e.getValue(A(0, 4))).toBeNull();
    expect(e.getValue(A(0, 5))).toBe(10);
    e.setContent(A(0, 0), 7);
    expect(e.getValue(A(0, 5))).toBe(18);
  });
});
