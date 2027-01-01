import { describe, expect, it } from 'vitest';
import {
  buildZip, matrixToXlsx, prepareSpreadsheetText, readXlsx, spreadsheetTextRisks, writeStyledXlsx,
} from './index.js';

describe('spreadsheet text import risks', () => {
  it('counts distinct identifiers and dates without modifying CSV or TSV labels', () => {
    const rows = [['00053', '0001234567890123456'], ['9999999999999999', '2026-08-01']];
    expect(spreadsheetTextRisks(rows)).toEqual({ cells: 4, leadingZeros: 2, precision: 2, dates: 1 });
    for (const delimiter of [',', '\t'] as const) {
      const result = prepareSpreadsheetText(rows, { destination: 'excel', delimiter });
      expect(result.changedCells).toBe(0);
      expect(result.text?.split(/\r?\n/)).toEqual(rows.map(row => row.join(delimiter)));
    }
  });

  it('checks significant digits without casting long text to numbers or counting the exponent', () => {
    expect(spreadsheetTextRisks([[
      ' -００３ ', '−021', '0.0001234567890123456', '12,345,678,901,234,567', '−.1234567890123456E+12',
    ]])).toEqual({ cells: 5, leadingZeros: 2, precision: 3, dates: 0 });
    expect(spreadsheetTextRisks([[], [
      '0', '0.50', '-880.00', '1,240.50', '-.125', '123456789012345E120', '1.7%', '', "'001", '=1/2', 'id-2025-01',
    ]])).toEqual({ cells: 0, leadingZeros: 0, precision: 0, dates: 0 });
  });

  it('flags local short dates and ISO timestamps without claiming a particular calendar interpretation', () => {
    expect(spreadsheetTextRisks([[
      '1/2', '2026年7月3日', '２０２６／０６／０１', '7-3-26', '2025.09.17', '2026-01-01T12:30:00+09:00',
    ]])).toEqual({ cells: 6, leadingZeros: 0, precision: 0, dates: 6 });
  });
});

describe('spreadsheet XML line endings', () => {
  it('normalizes literal line breaks before decoding references in cached, shared and inline text', () => {
    const entry = (name: string, xml: string) => ({ name: 'xl/' + name, data: new TextEncoder().encode(xml) });
    const bytes = buildZip([
      entry('workbook.xml', '<sheet name="S" r:id="d"/>'),
      entry('_rels/workbook.xml.rels', '<Relationship Id="d" Target="worksheets/data.xml"/>'),
      entry('sharedStrings.xml', '<si><r><t>A\r\nB</t></r><r><t>\rC&#xD;</t></r></si>'),
      entry('worksheets/data.xml', '<c r="A1" t="inlineStr"><is><t>A\rB\r\nC&#13;</t></is></c>' +
        '<c r="B1" t="str"><v>A\nB\r\nC&#xD;</v></c><c r="C1" t="s"><v>0</v></c>'),
    ]);
    const expected = 'A\nB\nC\r';
    expect(readXlsx(bytes, { maxCellChars: 6, maxSharedStringChars: 6 }).sheets[0]!.rows)
      .toEqual([[expected, expected, expected]]);
  });

  it('round-trips literal CR, CRLF, LF and entity-like labels through both writers', () => {
    const values = ['A\rB\r\nC\nD', 'A&#13;B', '00053', '12345678901234567890', '2026-06-01'];
    const styled = writeStyledXlsx({ sheets: [{ name: 'S', rows: [values.map(value => ({ value }))] }] });
    for (const bytes of [matrixToXlsx([values], 'S'), styled]) {
      const xml = new TextDecoder().decode(bytes);
      expect(xml).toContain('A&#13;B&#13;\nC\nD');
      expect(xml).toContain('A&amp;#13;B');
      expect(readXlsx(bytes).sheets[0]!.rows).toEqual([values]);
    }
  });
});
