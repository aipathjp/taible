import { describe, it, expect, vi } from 'vitest';
import { DependencyGraph } from './dependency-graph.js';
import { SheetEngine } from './engine.js';
import { FormulaError } from './errors.js';
import type { FunctionImpl } from './evaluator.js';

const A = (row: number, col: number) => ({ row, col });

describe('literals', () => {
  it('stores and reads literal values', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 42);
    e.setContent(A(0, 1), 'hello');
    e.setContent(A(0, 2), true);
    expect(e.getValue(A(0, 0))).toBe(42);
    expect(e.getValue(A(0, 1))).toBe('hello');
    expect(e.getValue(A(0, 2))).toBe(true);
    expect(e.size).toBe(3);
  });

  it('clears a cell set to null', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 1);
    e.setContent(A(0, 0), null);
    expect(e.getValue(A(0, 0))).toBeNull();
    expect(e.size).toBe(0);
  });

  it('returns null for an unset cell', () => {
    expect(new SheetEngine().getValue(A(5, 5))).toBeNull();
  });
});

describe('independent cell writes', () => {
  it('reports a fresh seed even for a repeated write or clearing an empty cell', () => {
    const e = new SheetEngine();
    const cell = A(3, 5);
    for (const raw of [null, 0, -0, false, '', '00053', '=', 'text', null]) {
      const first = e.setContent(cell, raw);
      const next = e.setContent(cell, raw);
      expect([...first]).toEqual(['3,5']);
      expect([...next]).toEqual(['3,5']);
      expect(next).not.toBe(first);
      expect(e.getValue(cell)).toBe(raw);
      expect(e.getContent(cell)).toBe(raw);
      expect(e.size).toBe(raw === null ? 0 : 1);
    }
  });

  it('avoids graph work on ordinary imports and unrelated updates in a mixed sheet', () => {
    const e = new SheetEngine();
    const clear = vi.spyOn(DependencyGraph.prototype, 'clear');
    const walk = vi.spyOn(DependencyGraph.prototype, 'collectAffected');
    try {
      for (let row = 0; row < 10_000; row++) e.setContent(A(row, 0), row);
      expect(e.size).toBe(10_000);
      expect(walk).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      e.setContent(A(0, 1), '=A1+1');
      walk.mockClear();
      clear.mockClear();
      e.setContent(A(1, 0), false);
      e.setContent(A(2, 0), null);
      expect(walk).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect([...e.setContent(A(0, 0), 8)]).toEqual(['0,0', '0,1']);
      expect(e.getValue(A(0, 1))).toBe(9);
      expect(walk).toHaveBeenCalledOnce();
    } finally {
      walk.mockRestore();
      clear.mockRestore();
    }
  });

  it('reevaluates a dependent function even when the seed value repeats', () => {
    let calls = 0;
    const functions = new Map<string, FunctionImpl>([['TICK', () => ++calls]]);
    const e = new SheetEngine({ functions });
    e.setContent(A(0, 0), 1);
    e.setContent(A(0, 1), '=A1+TICK()');
    expect(e.getValue(A(0, 1))).toBe(2);
    expect([...e.setContent(A(0, 0), 1)]).toEqual(['0,0', '0,1']);
    expect(e.getValue(A(0, 1))).toBe(3);
  });

  it('retains notification order while replacing references and parse errors with literals', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 1);
    e.setContent(A(0, 1), '=A1*2');
    e.setContent(A(0, 2), '=A1*3');
    e.setContent(A(0, 3), '=B1+C1');
    expect([...e.setContent(A(0, 0), 2)]).toEqual(['0,0', '0,1', '0,2', '0,3']);
    expect([...e.setContent(A(0, 1), false)]).toEqual(['0,1', '0,3']);
    expect([...e.setContent(A(0, 2), '=1+')]).toEqual(['0,2', '0,3']);
    expect(e.getContent(A(0, 2))).toBe('=1+');
    expect(e.getValue(A(0, 3))).toMatchObject({ type: '#ERROR!' });
    expect([...e.setContent(A(0, 0), 5)]).toEqual(['0,0']);
    expect([...e.setContent(A(0, 2), '00053')]).toEqual(['0,2', '0,3']);
    expect(e.getValue(A(0, 2))).toBe('00053');
    expect(e.getValue(A(0, 3))).toBe(53);
    expect(e.size).toBe(4);
  });
});

describe('cell formula policy', () => {
  it('keeps formula-like data inert, including invalid syntax, spilling arrays and registered functions', () => {
    let calls = 0;
    const functions = new Map<string, FunctionImpl>([['PING', () => ++calls]]);
    const e = new SheetEngine({ formulaPolicy: 'literal', functions });
    expect(e.formulaPolicy).toBe('literal');
    for (const raw of ['=', '=A1', '=1+2', '=SEQUENCE(5)', '=(', '=PING()']) {
      e.setContent(A(0, 0), raw);
      expect(e.getValue(A(0, 0))).toBe(raw);
      expect(e.getContent(A(0, 0))).toBe(raw);
      expect(e.getValue(A(1, 0))).toBeNull();
    }
    expect(calls).toBe(0);
    expect(e.evaluateFormula('=PING()')).toBe(1);
    expect(e.evaluateFormula('=A1')).toBe('=PING()');
    expect(calls).toBe(1);
    expect(Reflect.set(e, 'formulaPolicy', 'allow')).toBe(false);
    e.setContent(A(0, 1), '=PING()');
    expect(calls).toBe(1);
  });

  it('allows trusted cells by default and rejects unknown policies', () => {
    for (const e of [new SheetEngine(), new SheetEngine({ formulaPolicy: 'allow' })]) {
      expect(e.formulaPolicy).toBe('allow');
      e.setContent(A(0, 0), '=3+4');
      expect(e.getValue(A(0, 0))).toBe(7);
    }
    for (const policy of [false, 'execute', null]) {
      expect(() => new SheetEngine({ formulaPolicy: policy as never })).toThrow(TypeError);
    }
  });
});

describe('formulas', () => {
  it('computes a formula referencing literals', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 10);
    e.setContent(A(0, 1), 20);
    e.setContent(A(0, 2), '=A1+B1');
    expect(e.getValue(A(0, 2))).toBe(30);
  });

  it('recomputes dependents when a precedent changes', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 1);
    e.setContent(A(0, 1), '=A1*2');
    e.setContent(A(0, 2), '=B1+1');
    expect(e.getValue(A(0, 2))).toBe(3);
    const changed = e.setContent(A(0, 0), 10);
    expect(e.getValue(A(0, 1))).toBe(20);
    expect(e.getValue(A(0, 2))).toBe(21);
    // The seed and both dependents changed.
    expect(changed.has('0,0')).toBe(true);
    expect(changed.has('0,1')).toBe(true);
    expect(changed.has('0,2')).toBe(true);
  });

  it('supports a chain of dependencies in topological order', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 2);
    e.setContent(A(1, 0), '=A1+1'); // A2 = 3
    e.setContent(A(2, 0), '=A2*A2'); // A3 = 9
    e.setContent(A(3, 0), '=A3-A1'); // A4 = 7
    expect(e.getValue(A(3, 0))).toBe(7);
    e.setContent(A(0, 0), 3);
    expect(e.getValue(A(1, 0))).toBe(4);
    expect(e.getValue(A(2, 0))).toBe(16);
    expect(e.getValue(A(3, 0))).toBe(13);
  });

  it('aggregates over a range that updates incrementally', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 1);
    e.setContent(A(1, 0), 2);
    e.setContent(A(2, 0), 3);
    e.setContent(A(3, 0), '=SUM(A1:A3)');
    expect(e.getValue(A(3, 0))).toBe(6);
    e.setContent(A(1, 0), 20);
    expect(e.getValue(A(3, 0))).toBe(24);
  });
});

describe('circular references', () => {
  it('marks a direct cycle as #CYCLE!', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=B1');
    e.setContent(A(0, 1), '=A1');
    expect(e.getValue(A(0, 0))).toMatchObject({ type: '#CYCLE!' });
    expect(e.getValue(A(0, 1))).toMatchObject({ type: '#CYCLE!' });
  });

  it('marks a self-reference as #CYCLE!', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=A1+1');
    expect(e.getValue(A(0, 0))).toMatchObject({ type: '#CYCLE!' });
  });

  it('recovers when the cycle is broken', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=B1');
    e.setContent(A(0, 1), '=A1');
    e.setContent(A(0, 1), 5);
    expect(e.getValue(A(0, 0))).toBe(5);
    expect(e.getValue(A(0, 1))).toBe(5);
  });

  it('leaves an already-#CYCLE! cell unchanged on re-evaluation', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=B1');
    e.setContent(A(0, 1), '=A1');
    // Re-assert the cycle; A1 is already #CYCLE! and stays so.
    e.setContent(A(0, 0), '=B1+0');
    expect(e.getValue(A(0, 0))).toMatchObject({ type: '#CYCLE!' });
  });
});

describe('content round-trip', () => {
  it('returns formula source with leading =', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=1+2');
    expect(e.getContent(A(0, 0))).toBe('=1+2');
    expect(e.getValue(A(0, 0))).toBe(3);
  });
  it('returns literal content unchanged', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 7);
    expect(e.getContent(A(0, 0))).toBe(7);
    expect(e.getContent(A(9, 9))).toBeNull();
  });
  it('treats a bare = or short string as a literal', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=');
    expect(e.getValue(A(0, 0))).toBe('=');
  });
});

describe('parse errors', () => {
  it('stores #ERROR! for an unparseable formula', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), '=1+');
    const v = e.getValue(A(0, 0));
    expect(FormulaError.is(v) && v.type).toBe('#ERROR!');
  });
  it('recomputes dependents of a now-broken formula', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 5);
    e.setContent(A(0, 1), '=A1');
    e.setContent(A(0, 1), '=@@@');
    const v = e.getValue(A(0, 1));
    expect(FormulaError.is(v)).toBe(true);
  });
});

describe('evaluateFormula (one-off)', () => {
  it('evaluates without storing', () => {
    const e = new SheetEngine();
    expect(e.evaluateFormula('=2*21')).toBe(42);
    expect(e.evaluateFormula('SUM(1,2,3)')).toBe(6);
    expect(e.size).toBe(0);
  });
  it('returns #ERROR! for invalid syntax (parse and lex)', () => {
    const e = new SheetEngine();
    expect(e.evaluateFormula('=1+')).toMatchObject({ type: '#ERROR!' });
    expect(e.evaluateFormula('=@')).toMatchObject({ type: '#ERROR!' });
  });
});

describe('value-equality short-circuiting', () => {
  it('reports no change when a dependent re-evaluates to the same value', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 1);
    e.setContent(A(0, 1), '=A1>0'); // TRUE
    const changed = e.setContent(A(0, 0), 2); // A1 changes, B1 stays TRUE
    expect(e.getValue(A(0, 1))).toBe(true);
    expect(changed.has('0,1')).toBe(false);
  });

  it('detects a change from an error value to a number', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 0);
    e.setContent(A(0, 1), '=10/A1'); // #DIV/0!
    expect(e.getValue(A(0, 1))).toMatchObject({ type: '#DIV/0!' });
    const changed = e.setContent(A(0, 0), 2); // now 5
    expect(e.getValue(A(0, 1))).toBe(5);
    expect(changed.has('0,1')).toBe(true);
  });

  it('detects a change from a number to an error (one side error)', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 5);
    e.setContent(A(0, 1), '=10/A1'); // 2
    expect(e.getValue(A(0, 1))).toBe(2);
    const changed = e.setContent(A(0, 0), 0); // -> #DIV/0!
    expect(changed.has('0,1')).toBe(true);
  });

  it('detects a change between two different error types', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 0);
    e.setContent(A(0, 1), '=10/A1'); // #DIV/0!
    const changed = e.setContent(A(0, 0), 'x'); // 10/"x" -> #VALUE!
    expect(e.getValue(A(0, 1))).toMatchObject({ type: '#VALUE!' });
    expect(changed.has('0,1')).toBe(true);
  });

  it('reports no change when a cell stays the same error type', () => {
    const e = new SheetEngine();
    e.setContent(A(0, 0), 1);
    e.setContent(A(0, 1), '=A1/0'); // always #DIV/0! regardless of A1
    const changed = e.setContent(A(0, 0), 2); // A1 changes but B1 stays #DIV/0!
    expect(e.getValue(A(0, 1))).toMatchObject({ type: '#DIV/0!' });
    expect(changed.has('0,1')).toBe(false);
  });
});

describe('custom function registry', () => {
  it('uses an injected registry', () => {
    const functions = new Map<string, FunctionImpl>([
      ['DOUBLE', (args, evaluate) => (evaluate(args[0]!) as number) * 2],
    ]);
    const e = new SheetEngine({ functions });
    e.setContent(A(0, 0), '=DOUBLE(21)');
    expect(e.getValue(A(0, 0))).toBe(42);
  });
});

describe('resetting sheet storage', () => {
  it('removes every address and dependency while preserving registered definitions', () => {
    class ReloadableSheet extends SheetEngine {
      reset() { this.resetCells(); }
    }
    const functions = new Map<string, FunctionImpl>([
      ['DOUBLE', (args, evaluate) => (evaluate(args[0]!) as number) * 2],
    ]);
    const e = new ReloadableSheet({ functions });
    e.defineName('ScaleFactor', '=3');
    e.defineTable('Amounts', { row: 0, col: 0, rowCount: 1, headers: ['Units'] });
    e.setContent(A(0, 0), 7);
    e.setContent(A(0, 1), 8);
    e.setContent(A(0, 2), '=A1:B1');
    e.setContent(A(0, 4), '=D1*2');
    e.setContent(A(0, 5), '=1+');
    e.setContent(A(999999, 200), 25);
    expect(e.getValue(A(0, 4))).toBe(16);

    e.reset();
    expect(e.size).toBe(0);
    for (const address of [A(0, 0), A(0, 2), A(0, 3), A(0, 4), A(0, 5), A(999999, 200)]) {
      expect(e.getContent(address)).toBeNull();
      expect(e.getValue(address)).toBeNull();
    }
    e.setContent(A(1, 0), '=DOUBLE(ScaleFactor)');
    expect(e.getValue(A(1, 0))).toBe(6);
    const collect = vi.spyOn(DependencyGraph.prototype, 'collectAffected');
    try {
      e.setContent(A(0, 0), 9);
      e.setContent(A(0, 3), 15);
      expect(collect).not.toHaveBeenCalled();
    } finally {
      collect.mockRestore();
    }
    e.setContent(A(0, 1), '=Amounts[Units]');
    expect(e.getValue(A(0, 1))).toBe(9);
  });
});
