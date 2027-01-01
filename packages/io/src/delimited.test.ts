import { expect, it } from 'vitest';
import { parseDelimited, prepareSpreadsheetText, serializeDelimited } from './index.js';

it('opts into spreadsheet-safe CSV labels without changing the reversible file codec', () => {
  const rows = [['=1+2', '  +A1', '-A2', '\t@label', '＝式', '-¥1,250.50', '+12%', 'line\n"two"', '']];
  expect(parseDelimited(serializeDelimited(rows))).toEqual(rows);
  const protectedCsv = serializeDelimited(rows, { protectFormulas: true });
  expect(parseDelimited(protectedCsv)).toEqual([
    ["'=1+2", "'  +A1", "'-A2", "'\t@label", "'＝式", '-¥1,250.50', '+12%', 'line\n"two"', ''],
  ]);
  expect(serializeDelimited([['#1', '=A;B']], { delimiter: ';', protectFormulas: true })).toBe("#1;\"'=A;B\"");
});


it('reports spreadsheet changes before export, preserving legitimate negatives and embedded newlines', () => {
  const input = [['@Code', '=1+1', '  +X', '－ABC', '-¥1,200', '-10%', '-10', '１２３', 'a\nb', '"', ''],
    ['\t=2', ' \nabc', '\u0000danger', '\u200b@title', '\uFEFFh', "'@already"]];
  expect(prepareSpreadsheetText(input)).toEqual({ text: null, changedCells: 9, controlCells: 5, formulaCells: 4 });
  expect(prepareSpreadsheetText([['-1', '-2']])).toMatchObject({ text: '-1,-2', changedCells: 0 });
  for (const destination of ['excel', 'sheets'] as const) {
    for (const delimiter of [',', '\t'] as const) {
      const prepared = prepareSpreadsheetText(input, { destination, delimiter });
      expect(serializeDelimited(input, { delimiter, protectFormulas: true })).toBe(prepared.text);
      const result = parseDelimited(prepared.text!, { delimiter });
      expect(result).toEqual([
        ["'@Code", "'=1+1", "'  +X", "'－ABC", '-¥1,200', '-10%', '-10', '１２３', 'a\nb', '"', ''],
        ["'\t=2", "' \nabc", "'\u0000danger", "'\u200b@title", "'\uFEFFh", "'@already"],
      ]);
      expect(prepareSpreadsheetText(result, { destination, delimiter }).changedCells).toBe(0);
    }
  }
  expect(input[0]![0]).toBe('@Code');
});
