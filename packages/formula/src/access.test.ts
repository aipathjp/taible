import { describe, expect, it } from 'vitest';
import { SheetEngine, type FormulaAccess } from './engine.js';
import { REF, SPILL } from './errors.js';

describe('restricted sheet expressions', () => {
  const area = { top: 0, left: 0, bottom: 2, right: 1 };
  const result = { row: 0, col: 2 };

  it('snapshots inclusive input rectangles and limits expressions to the designated columns', () => {
    const access = { columns: [2], ranges: [{ ...area }] };
    const sheet = new SheetEngine({ formulaAccess: access });
    access.columns.push(1);
    access.ranges[0]!.right = 5;
    const a = { row: 0, col: 0 };
    const b = { row: 2, col: 1 };
    sheet.setContent(a, 3);
    sheet.setContent(b, '=A1');
    expect(sheet.getValue(b)).toBe('=A1');
    sheet.setContent(b, 5);
    sheet.setContent(result, '=SUM(A1:B3)+-1');
    expect(sheet.getValue(result)).toBe(7);
    sheet.setContent(a, 2);
    expect(sheet.getValue(result)).toBe(6);
    sheet.defineTable('Lines', { row: 0, col: 0, rowCount: 3, headers: ['Amount'] });
    expect(sheet.evaluateFormula('SUM(Lines[Amount])')).toBe(2);
    sheet.defineName('Outside', 'D1');
    for (const text of ['Outside', 'IF(FALSE,D1,A1)', 'C1+A1', 'A1+D1', 'A4', 'SUM(D1:A1)', 'SUM(A1:C3)']) {
      sheet.setContent(result, '=' + text);
      expect(sheet.getValue(result)).toEqual(REF);
      expect(sheet.evaluateFormula(text)).toEqual(REF);
    }
    sheet.setContent(result, '=SEQUENCE(2,2)');
    expect(sheet.getValue(result)).toEqual(SPILL);
    expect(sheet.getValue({ row: 0, col: 3 })).toBeNull();
    expect(String(sheet.evaluateFormula('1+'))).toBe('#ERROR!');
  });

  it('refuses ambiguous modes and malformed physical coordinates', () => {
    const formulaAccess: FormulaAccess = { columns: [2], ranges: [area] };
    expect(() => new SheetEngine({ formulaAccess, formulaPolicy: 'allow' })).toThrow(TypeError);
    for (const ranges of [[{ ...area, top: 3 }], [{ ...area, left: 2 }], [{ ...area, left: -1 }]]) {
      expect(() => new SheetEngine({ formulaAccess: { ...formulaAccess, ranges } })).toThrow(TypeError);
    }
    expect(() => new SheetEngine({ formulaAccess: { ...formulaAccess, columns: [0.5] } })).toThrow(TypeError);
  });
});
