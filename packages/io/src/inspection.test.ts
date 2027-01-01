import { expect, it } from 'vitest';
import { buildZip, inspectXlsx, matrixToXlsx, readXlsx } from './index.js';

const enc = (name: string, text: string) => ({ name, data: new TextEncoder().encode(text) });
function file(data: string) {
  return buildZip([
    enc('xl/workbook.xml', '<workbookPr/><workbookPr date1904="true"/><externalReference r:id="e"/>' +
      '<sheet name="A" r:id="a"/><sheet name="B" r:id="e"/>'),
    enc('xl/_rels/workbook.xml.rels', '<Relationship Id="a" Target="data.xml"/>' +
      '<Relationship Id="e" TargetMode="External" Target="https://unavailable.invalid/sheet"/>'),
    enc('xl/sharedStrings.xml', '<si><t>code</t></si>'),
    enc('xl/data.xml', data),
  ]);
}

it('summarizes cached formulas and worksheet features, retaining precise digits without following links', () => {
  const bytes = file(
    '<c r="A1"><f>1+1</f><v>12</v></c><c r="B1"><f>[2]Other!A1</f></c>' +
    '<c r="A2"><v>12345678901234567890</v></c><c r="B2" s="2"><v>0003</v></c>' +
    '<c r="A3" t="s"><v>10</v></c><c r="B3" t="unknown"><v>abc</v></c>' +
    '<c/><c r="A4"/><c r="A4" t="s"><v>0</v></c><drawing/><mergeCell ref="B1:B2"/><mergeCell/>',
  );
  const result = inspectXlsx(bytes);
  expect(result.dateSystem).toBe(1904);
  expect(result.sheets[0]?.rows).toEqual([[12, null], ['12345678901234567890', '0003'], ['', 'abc'], ['code', null]]);
  expect(result.sheets[1]?.rows).toEqual([]);
  expect(result.counts).toEqual({
    cachedFormula: 1, uncachedFormula: 1, external: 3, precision: 2, missingString: 1, invalidNumber: 1,
    styledNumber: 1, unsupported: 3, missingAddress: 1, merge: 1, duplicateAddress: 1, missingSheet: 1,
  });
  expect(result.totalDiagnostics).toBe(result.diagnostics.length);
  expect(result.diagnostics).toContainEqual({ code: 'precision', sheet: 0, row: 1, col: 1 });
  expect(result.diagnostics).toContainEqual({ code: 'merge', sheet: 0, row: 0, col: 1 });
  expect(JSON.stringify(result.diagnostics)).not.toContain('unavailable');
  expect(readXlsx(bytes).sheets[0]?.rows[1]?.[1]).toBe(3);
  expect(inspectXlsx(matrixToXlsx([[true, '=A1']]))).toMatchObject({ dateSystem: 1900, diagnostics: [] });
});

it('caps diagnostic details while accounting for every record and repeated decoded string', () => {
  const repeated = file('<c r="A1" t="s"><v>0</v></c>'.repeat(205));
  expect(inspectXlsx(repeated, { maxDecodedChars: 820 })).toMatchObject({
    counts: { duplicateAddress: 204 }, diagnostics: { length: 200 }, totalDiagnostics: 207,
  });
  expect(() => readXlsx(repeated, { maxDecodedChars: 819 })).toThrow('maxDecodedChars');
  expect(() => inspectXlsx(file('<c r="A1"><v>0003</v></c>'), { maxDecodedChars: 3 })).toThrow('maxDecodedChars');
});
