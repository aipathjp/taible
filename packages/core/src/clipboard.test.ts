import { describe, it, expect } from 'vitest';
import { ClipboardBudget, ClipboardLimitError, resolveClipboardLimits, defaultClipboardLimits } from './clipboard-limits.js';
import { parseClipboard, parseHtmlTable, protectClipboardText, toClipboardHtml, toClipboardText } from './clipboard.js';
import { parseNumberInput } from './number-input.js';

describe('spreadsheet clipboard representations', () => {
  const html = '<table><tr><th>other</th></tr></table>';
  it('uses the plain representation including explicitly empty text, with opt-in HTML priority', () => {
    expect(parseClipboard({ text: '0012\t"note\r\n""A"""', html })).toEqual([['0012', 'note\r\n"A"']]);
    expect(parseClipboard({ text: '', html })).toEqual([]);
    expect(parseClipboard({ html })).toEqual([['other']]);
    expect(parseClipboard({ text: '12', html }, { prefer: 'html' })).toEqual([['other']]);
    expect(parseClipboard({ text: '12', html: '<p>x</p>' }, { prefer: 'html' })).toEqual([['12']]);
    expect(parseClipboard({})).toEqual([]);
    expect(parseClipboard({ html: '<p>x</p>' })).toEqual([]);
  });

  it('preserves signed quantities and protects formula-like display labels in TSV and HTML', () => {
    const labels = ['=A2', '\t +SUM(1)', '−A1', ' ＠text', '＝calc', '-name', '+item'];
    const amounts = ['−１２．５％', '-¥1,000', '+20%', ' +1.2e-9', '-£ 1,234.50', 'ordinary'];
    const matrix = [[...labels, ...amounts, 'a\t"b"\nc']];
    const protectedValues = [[...labels.map((text) => "'" + text), ...amounts, 'a\t"b"\nc']];
    expect(parseClipboard({ text: toClipboardText(matrix) })).toEqual(protectedValues);
    expect(parseClipboard({ html: toClipboardHtml(matrix) })).toEqual(protectedValues);
    expect(parseClipboard({ text: toClipboardText(matrix, { mode: 'edit' }) })).toEqual(matrix);
    expect(parseClipboard({ html: toClipboardHtml(matrix, { mode: 'edit' }) })).toEqual(matrix);
    expect(protectClipboardText("'=A1")).toBe("'=A1");
    expect(parseNumberInput('  ')).toBeNull();
    expect(parseNumberInput('9'.repeat(500))).toBeNull();
    expect(parseNumberInput('-€ 12,000.25')).toBe(-12000.25);
    expect(parseNumberInput('15%')).toBe(0.15);
  });

  it('extracts inert text and pads merged cells without misaligning subsequent columns', () => {
    const markup = '<table><style>.x{}</style><tr></tr><tr><th rowspan="2">A</th><td colspan=2>B</td></tr>' +
      '<tr><td><span>C</span><script><b>ignored</b></script><br/>D</td><td>&lt;&nbsp;&quot;&#39;&amp;&gt;</td></tr></table>';
    expect(parseHtmlTable(markup)).toEqual([['A', 'B', ''], ['', 'C\nD', '< "\'&>']]);
    expect(parseHtmlTable('<tr></td></tr><tr><td>unfinished')).toEqual([]);
    expect(parseHtmlTable(toClipboardHtml([['<b>&\r\nnext\rline']]))).toEqual([['<b>&\nnext\nline']]);
  });
});

describe('clipboard resource bounds', () => {
  it('checks nonnegative integers and narrows the controller limits for one operation', () => {
    expect(resolveClipboardLimits()).toEqual(defaultClipboardLimits);
    for (const maxCells of [-1, 0.5, NaN, Infinity]) {
      expect(() => resolveClipboardLimits({ maxCells })).toThrow(/maxCells/);
    }
    const ceiling = resolveClipboardLimits({ maxRows: 2, maxColumns: 3 });
    expect(resolveClipboardLimits({ maxRows: 20, maxCells: 0 }, ceiling))
      .toEqual({ ...ceiling, maxCells: 0 });
    const budget = new ClipboardBudget({ maxRows: 2, maxColumns: 2, maxCells: 3 });
    expect(() => budget.checkRange(2, 2)).toThrow(/maxCells/);
    budget.checkMatrix([['1', '2'], ['3']]);
    expect(() => budget.add(0, 1, 'sensitive')).toThrow(new ClipboardLimitError('maxCells', 3));
  });

  it('rejects oversize TSV during parsing, including quoted fields and separators', () => {
    expect(() => parseClipboard({ text: 'a\nb' }, { limits: { maxRows: 1 } })).toThrow(/maxRows/);
    expect(() => parseClipboard({ text: '\t' }, { limits: { maxColumns: 1 } })).toThrow(/maxColumns/);
    expect(() => parseClipboard({ text: 'a\tb\nc' }, { limits: { maxCells: 2 } })).toThrow(/maxCells/);
    expect(() => parseClipboard({ text: '"a""b"' }, { limits: { maxCellChars: 2 } })).toThrow(/maxCellChars/);
    expect(() => parseClipboard({ text: '😀' }, { limits: { maxChars: 1 } })).toThrow(/maxChars/);
    expect(parseClipboard({ text: '😀', html: 'x'.repeat(80) }, { limits: { maxChars: 2 } })).toEqual([['😀']]);
    expect(() => toClipboardText([['a', 'b']], { limits: { maxChars: 2 } })).toThrow(/maxChars/);
    expect(() => toClipboardText([['=x']], { limits: { maxCellChars: 2 } })).toThrow(/maxCellChars/);
    expect(() => toClipboardHtml([['&']], { limits: { maxChars: 5 } })).toThrow(/maxChars/);
  });

  it('checks HTML before expansion and keeps cumulative merged areas bounded', () => {
    expect(() => parseHtmlTable('<tr><td colspan=99999999>A</td></tr>')).toThrow(/maxColumns/);
    expect(() => parseHtmlTable('<tr><td rowspan=99999999>A</td></tr>')).toThrow(/maxRows/);
    expect(() => parseHtmlTable('<tr><td rowspan=3 colspan=3>A</td></tr>', { maxCells: 7 })).toThrow(/maxCells/);
    expect(() => parseHtmlTable('<tr><td rowspan=2>A</td><td>B</td></tr><tr></tr>', { maxCells: 2 })).toThrow(/maxCells/);
    expect(() => parseClipboard({ text: 'a', html: '<tr><td>x</td></tr>' }, { prefer: 'html', limits: { maxChars: 2 } })).toThrow(/maxChars/);
  });
});
