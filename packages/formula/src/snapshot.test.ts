import { describe, expect, it } from 'vitest';
import { calculateSnapshot, searchSnapshot, SnapshotLimitError } from './index.js';

const rows = [[2, -4, '=A1'], [5, 1, null]] as const;

describe('bounded literal snapshots', () => {
  it('shares formula semantics without evaluating referenced cell text or resolving other workbooks', () => {
    expect(calculateSnapshot(rows, '=SUM(B2:A1)', {
      maxDepth: 2, maxEdges: 4, maxVisits: 4, maxArrayCells: 4, maxFormulaChars: 11,
    })).toEqual({ value: 4, visits: 4, edges: 4, arrayCells: 4 });
    expect(calculateSnapshot(rows, 'C1').value).toBe('=A1');
    expect(calculateSnapshot(rows, '=A4').value).toBeNull();
    expect(calculateSnapshot(rows, '=-A1+B2').value).toBe(-1);
    expect(calculateSnapshot(rows, '1/0')).toMatchObject({ value: null, error: '#DIV/0!' });
    expect(calculateSnapshot(rows, '=INVALID(')).toMatchObject({ error: '#ERROR!' });
    expect(calculateSnapshot(rows, '=REPT("a",99)')).toMatchObject({ error: '#NAME?' });
    expect(calculateSnapshot(rows, '=SUM(A999999999999999999:A999999999999999999)')).toMatchObject({ error: '#ERROR!' });
    expect(calculateSnapshot(rows, '=IF(FALSE,A1,1)', { maxVisits: 0 })).toMatchObject({ edges: 1, visits: 0, value: 1 });
  });

  it('bounds generated arrays including dynamic dimensions before generating any cells', () => {
    expect(calculateSnapshot(rows, 'SUM(SEQUENCE(A1,3))', { maxArrayCells: 6, maxVisits: 1 }))
      .toEqual({ value: 21, visits: 1, edges: 1, arrayCells: 6 });
    expect(calculateSnapshot(rows, 'SEQUENCE(1/0)').error).toBe('#DIV/0!');
    expect(calculateSnapshot(rows, 'SEQUENCE(-1)').error).toBe('#VALUE!');
    expect(() => calculateSnapshot(rows, 'SEQUENCE(1e30,1)')).toThrow('maxArrayCells');
    expect(() => calculateSnapshot(rows, 'SUM(SEQUENCE(10),SEQUENCE(3))', { maxArrayCells: 12 })).toThrow('maxArrayCells');
  });

  it('keeps budget, syntax and runtime failures separate and omits input from errors', () => {
    for (const [expr, limit, maximum] of [
      ['secret()', 'maxFormulaChars', 7], ['SUM(A1:B2)', 'maxEdges', 3], ['1+A1', 'maxDepth', 1],
      ['(((1)))', 'maxDepth', 2], ['A1+A1', 'maxVisits', 1], ['C1', 'maxTextChars', 2],
      ['SUM(A1:B2)', 'maxArrayCells', 3], ['SUM(A1:XFD9999999)', 'maxEdges', 1000],
    ] as const) {
      const run = () => calculateSnapshot(rows, expr, { [limit]: maximum });
      expect(run).toThrow(SnapshotLimitError);
      expect(run).toThrow('Snapshot exceeded ' + limit + ' (' + maximum + ')');
    }
    expect(() => calculateSnapshot(rows, '1', { maxDepth: -1 })).toThrow('Invalid maxDepth');
    expect(() => calculateSnapshot(rows, '-'.repeat(30_000) + '1', { maxFormulaChars: 30_001 })).toThrow('maxDepth');
    expect(() => calculateSnapshot(rows, '-'.repeat(30_000) + '1', { maxFormulaChars: 30_001, maxDepth: 100 })).toThrow('maxDepth');
  });

  it('uses literal search by default, explicitly opts into regex and limits scope and output', () => {
    const text = [['A.', 'Ab', null], [], [0, false]];
    expect(searchSnapshot(text, 'A.', { maxSearchCells: 6, maxTextChars: 10, maxPatternChars: 2, maxMatches: 1 }))
      .toEqual([{ row: 0, col: 0 }]);
    expect(searchSnapshot(text, 'A.', { regex: true })).toEqual([{ row: 0, col: 0 }, { row: 0, col: 1 }]);
    expect(searchSnapshot(text, '')).toEqual([]);
    expect(() => searchSnapshot(text, '[secret', { regex: true })).toThrow('Invalid search pattern');
    expect(() => searchSnapshot(text, 'A', { maxMatches: 1 })).toThrow('maxMatches');
    expect(() => searchSnapshot(text, 'A', { maxSearchCells: 5 })).toThrow('maxSearchCells');
    expect(() => searchSnapshot(text, 'A', { maxTextChars: 9 })).toThrow('maxTextChars');
    expect(() => searchSnapshot(text, 'A', { maxPatternChars: 0 })).toThrow('maxPatternChars');
  });
});
