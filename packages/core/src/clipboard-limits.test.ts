import { it, expect } from 'vitest';
import { ClipboardBudget } from './clipboard-limits.js';
import { parseClipboard, toClipboardText } from './clipboard.js';

it('measures separate encoded and decoded UTF-8 budgets without including source text in errors', () => {
  const text = 'Aé紙😀';
  expect(parseClipboard({ text }, { limits: { maxBytes: 10 } })).toEqual([[text]]);
  expect(() => parseClipboard({ text }, { limits: { maxBytes: 9 } })).toThrow(/maxBytes/);
  const html = '<table><tr><td>紙</td></tr></table>';
  expect(parseClipboard({ html }, { limits: { maxInputBytes: html.length + 2, maxBytes: 3 } })).toEqual([['紙']]);
  expect(() => parseClipboard({ html }, { limits: { maxInputBytes: html.length + 1 } })).toThrow(/maxInputBytes/);
  expect(() => parseClipboard({ html }, { limits: { maxBytes: 2 } })).toThrow(/maxBytes/);
  expect(() => toClipboardText([[text, '']], { limits: { maxBytes: 10 } })).toThrow(/maxBytes/);
  expect(() => new ClipboardBudget({ maxBytes: 7 }).checkMatrix([['紙', '紙'], ['紙']])).toThrow(/maxBytes/);
});
