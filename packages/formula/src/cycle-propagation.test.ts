import { describe, expect, it } from 'vitest';
import { UndoManager, type Command } from '@ai-path/tb-core';
import { DependencyGraph, splitCycleRemainder, topoSort } from './dependency-graph.js';
import { SheetEngine, type CellContent } from './engine.js';
import { CYCLE, SPILL } from './errors.js';

const cell = (col: number) => ({ row: 0, col });
const values = (engine: SheetEngine, count: number) =>
  Array.from({ length: count }, (_, col) => engine.getValue(cell(col)));

function sheet(...contents: CellContent[]) {
  const engine = new SheetEngine();
  contents.forEach((value, col) => {
    if (value !== null) engine.setContent(cell(col), value);
  });
  return engine;
}

describe('formulas downstream of a cycle', () => {
  it('separates a bridge between two loops without modifying the public topological result', () => {
    const graph = new DependencyGraph();
    const refs = {
      I: ['F', 'H'], F: ['D', 'G'], G: ['C'], E: ['D'], D: ['E', 'C'],
      C: ['B'], B: ['A'], A: ['B', 'P'], H: ['H'], P: [],
    };
    for (const [key, deps] of Object.entries(refs)) graph.setPrecedents(key, deps);
    const get = (key: string) => graph.getPrecedents(key);
    const raw = topoSort(Object.keys(refs), get);
    const split = splitCycleRemainder(raw.cyclic, get);
    expect(split.cyclic).toEqual(new Set(['A', 'B', 'D', 'E', 'H']));
    expect(split.order).toEqual(['C', 'G', 'F', 'I']);
    expect(raw.order).toEqual(['P']);
    expect(raw.cyclic).toEqual(new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']));
  });

  it('propagates direct errors and evaluates handlers in every registration and reload order', () => {
    const formulas = ['=A1+1', '=IFERROR(A1,0)', '=A1+5', '=IFERROR(C1,8)+B1'];
    let orders: number[][] = [[]];
    for (const col of formulas.keys()) {
      orders = orders.flatMap(order => Array.from({ length: order.length + 1 },
        (_, i) => [...order.slice(0, i), col, ...order.slice(i)]));
    }
    expect(orders).toHaveLength(24);
    for (const order of orders) {
      const engine = new SheetEngine();
      for (const col of order) engine.setContent(cell(col), formulas[col]!);
      expect(values(engine, 4)).toEqual([CYCLE, 0, CYCLE, 8]);
      const reloaded = new SheetEngine();
      for (const col of order.reverse()) reloaded.setContent(cell(col), engine.getContent(cell(col)));
      expect(values(reloaded, 4)).toEqual([CYCLE, 0, CYCLE, 8]);
    }
  });

  it('keeps handlers inside the loop circular while evaluating unrelated branches normally', () => {
    const e = sheet('=IFERROR(B1,1)', '=IFERROR(A1,2)', '=IFERROR(B1,3)', '=IF(FALSE,B1,4)', '=ISERROR(B1)', '=IFNA(B1,9)');
    expect(values(e, 6)).toEqual([CYCLE, CYCLE, 3, 4, true, CYCLE]);
    e.setContent(cell(1), 5);
    expect(values(e, 6)).toEqual([5, 5, 5, 4, false, 5]);
    e.setContent(cell(1), '=IFERROR(A1,2)');
    expect(values(e, 6)).toEqual([CYCLE, CYCLE, 3, 4, true, CYCLE]);
  });

  it('updates a shared reader as independent loops are broken and restored', () => {
    const e = sheet(1, '=C1+A1', '=B1', '=E1+A1', '=D1', '=IFERROR(B1,10)+IFERROR(D1,20)+A1');
    expect(e.setContent(cell(0), 2)).toEqual(new Set(['0,0', '0,5']));
    expect(values(e, 6)).toEqual([2, CYCLE, CYCLE, CYCLE, CYCLE, 32]);
    expect(e.setContent(cell(1), 4)).toEqual(new Set(['0,1', '0,2', '0,5']));
    expect(values(e, 6)).toEqual([2, 4, 4, CYCLE, CYCLE, 26]);
    e.setContent(cell(4), 3);
    expect(values(e, 6)).toEqual([2, 4, 4, 5, 3, 11]);
    e.setContent(cell(1), '=C1+A1');
    expect(values(e, 6)).toEqual([2, CYCLE, CYCLE, 5, 3, 17]);
    e.setContent(cell(4), '=D1');
    expect(values(e, 6)).toEqual([2, CYCLE, CYCLE, CYCLE, CYCLE, 32]);
  });

  it('reports only changed results when undoing and redoing a loop with stable fallback values', () => {
    const e = sheet(22, '=IFERROR(A1,22)', '=A1*0', '=IFERROR(C1,0)', '=B1+D1');
    expect(e.setContent(cell(0), '=A1')).toEqual(new Set(['0,0', '0,2']));
    expect(e.setContent(cell(0), '=A1+1')).toEqual(new Set(['0,0']));
    const history = new UndoManager();
    const updates: Set<string>[] = [];
    const edit = (next: CellContent, prev: CellContent): Command => ({
      label: 'edit',
      apply: () => updates.push(e.setContent(cell(0), next)),
      invert: () => edit(prev, next),
    });
    history.execute(edit(5, e.getContent(cell(0))));
    expect(values(e, 5)).toEqual([5, 5, 0, 0, 5]);
    history.undo();
    expect(values(e, 5)).toEqual([CYCLE, 22, CYCLE, 0, 22]);
    history.redo();
    expect(values(e, 5)).toEqual([5, 5, 0, 0, 5]);
    expect(updates).toEqual(Array(3).fill(new Set(['0,0', '0,1', '0,2', '0,4'])));
  });

  it('keeps independent array slots live when the top-left value propagates an error', () => {
    const e = sheet(1, 5, null, '=A1:B1', null, '=E1+10', '=IFERROR(D1,7)');
    expect(e.setContent(cell(0), '=A1')).toEqual(new Set(['0,0', '0,3', '0,6']));
    expect(values(e, 7)).toEqual([CYCLE, 5, null, CYCLE, 5, 15, 7]);
    expect(e.setContent(cell(1), 7)).toEqual(new Set(['0,1', '0,4', '0,5']));
    expect(values(e, 7)).toEqual([CYCLE, 7, null, CYCLE, 7, 17, 7]);
  });

  it('excludes spill occupancy watches from the value graph of a blocked array', () => {
    const e = sheet(2, '=SEQUENCE(1,2,IFERROR(A1,42))', '=IFERROR(B1,9)', '=C1+10');
    expect(e.setContent(cell(0), '=A1')).toEqual(new Set(['0,0']));
    expect(values(e, 4)).toEqual([CYCLE, SPILL, 9, 19]);
    expect(e.setContent(cell(2), null)).toEqual(new Set(['0,1', '0,2', '0,3']));
    expect(values(e, 4)).toEqual([CYCLE, 42, 43, 53]);
    e.setContent(cell(0), 5);
    expect(values(e, 4)).toEqual([5, 5, 6, 16]);
  });

  it('withdraws self-referential spills before evaluating dependents of the anchor and its slot', () => {
    const e = sheet('=SEQUENCE(1,2)', null, '=IFERROR(A1,7)', '=B1+10', '=C1+D1');
    const all = new Set(['0,0', '0,1', '0,2', '0,3', '0,4']);
    expect(e.setContent(cell(0), '=SEQUENCE(1,2,B1+1)')).toEqual(all);
    expect(values(e, 5)).toEqual([CYCLE, null, 7, 10, 17]);
    expect(e.setContent(cell(0), '=SEQUENCE(1,2)')).toEqual(all);
    expect(values(e, 5)).toEqual([1, 2, 1, 12, 13]);
  });

  it('supports long cycles and long downstream chains without recursion', () => {
    const n = 20_000;
    const e = sheet(1, '=IFERROR(A' + n + ',5)');
    for (let row = 1; row < n; row++) e.setContent({ row, col: 0 }, '=A' + row + '+1');
    expect(e.setContent(cell(0), '=A' + n).size).toBe(n + 1);
    expect(values(e, 2)).toEqual([CYCLE, 5]);
    expect(e.setContent(cell(0), '=A1')).toEqual(new Set(['0,0']));
    expect(e.getValue({ row: n - 1, col: 0 })).toBe(CYCLE);
    expect(e.setContent(cell(0), 1).size).toBe(n + 1);
    expect(values(e, 2)).toEqual([1, n]);
  });
});
