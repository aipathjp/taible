import { ClipboardBudget, type ClipboardLimits } from './clipboard-limits.js';
import { parseTsv, serializeTsv } from './delimited.js';
import { parseNumberInput } from './number-input.js';

/** Edit mode is for trusted interchange and allows spreadsheet formulas. */
export type ClipboardMode = 'display' | 'edit';
export interface ClipboardWriteOptions {
  mode?: ClipboardMode;
  limits?: ClipboardLimits;
}
export interface ClipboardReadOptions {
  /** Plain displayed TSV wins unless HTML is explicitly preferred. */
  prefer?: 'text' | 'html';
  limits?: ClipboardLimits;
}

/** Prefix formula-like labels while preserving ordinary signed amounts and percentages. */
export function protectClipboardText(text: string): string {
  if (!/^\s*[=+@＝＋－＠−-]/u.test(text)) return text;
  const numeric = text.normalize('NFKC').replace('−', '-');
  return parseNumberInput(numeric) === null ? "'" + text : text;
}

type Matrix = ReadonlyArray<readonly string[]>;

function serializeClipboard(matrix: Matrix, options: ClipboardWriteOptions, encode: (rows: Matrix) => string): string {
  const budget = new ClipboardBudget(options.limits);
  budget.checkMatrix(matrix);
  const rows = options.mode === 'edit' ? matrix : matrix.map((line) => line.map((text) => {
    const safe = protectClipboardText(text);
    budget.check('maxCellChars', safe.length);
    return safe;
  }));
  const payload = encode(rows);
  budget.checkPayload(payload);
  return payload;
}

/** Build the text/plain TSV payload. Formula protection is enabled by default. */
export function toClipboardText(matrix: Matrix, options: ClipboardWriteOptions = {}): string {
  return serializeClipboard(matrix, options, serializeTsv);
}

/** Build a text/html table with escaped cell contents and no executable markup. */
export function toClipboardHtml(matrix: Matrix, options: ClipboardWriteOptions = {}): string {
  return serializeClipboard(matrix, options, (rows) => {
    const table = rows.map((row) => {
      const cells = row.map((text) => {
        const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          .replace(/\r\n?|\n/g, '<br>');
        return '<td>' + escaped + '</td>';
      });
      return '<tr>' + cells.join('') + '</tr>';
    });
    return '<table><tbody>' + table.join('') + '</tbody></table>';
  });
}

/** Parse only the chosen representation. An oversized payload never falls through to hidden data. */
export function parseClipboard(
  input: { text?: string; html?: string },
  options: ClipboardReadOptions = {},
): string[][] {
  if (input.html !== undefined && (input.text === undefined || options.prefer === 'html')) {
    const rows = parseHtmlTable(input.html, options.limits);
    if (rows.length > 0) return rows;
  }
  if (input.text === undefined) return [];
  return parseTsv(input.text, options.limits ?? {});
}

function decode(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

/**
 * Read well-formed spreadsheet table fragments as inert text. A single token
 * scan avoids repeated searches for missing closing tags. Merge followers are
 * empty cells so values after a span stay in their original columns.
 */
export function parseHtmlTable(html: string, limits?: ClipboardLimits): string[][] {
  const budget = new ClipboardBudget(limits);
  budget.checkPayload(html, 'maxInputBytes');
  const rows: string[][] = [];
  const coveredUntil: number[] = [];
  let row: string[] = [];
  let inRow = false;
  let field: string | null = null;
  let attributes = '';
  let skip = '';
  let offset = 0;
  const push = (text: string) => row.push(budget.add(rows.length, row.length, text));
  const pad = () => {
    while ((coveredUntil[row.length] ?? 0) > rows.length) push('');
  };

  for (const tag of html.matchAll(/<(\/?)([a-z][\w:-]*)([\s/][^<>]*)?>/gi)) {
    const name = tag[2]!.toLowerCase();
    const closing = tag[1] === '/';
    if (!skip && field !== null) field += html.slice(offset, tag.index);
    offset = tag.index! + tag[0].length;
    if (skip) {
      if (closing && name === skip) skip = '';
    } else if (name === 'script' || name === 'style') {
      skip = name;
    } else if (name === 'tr') {
      if (closing && inRow) {
        pad();
        if (row.length) rows.push(row);
      }
      row = [];
      field = null;
      inRow = !closing;
    } else if (inRow && (name === 'td' || name === 'th')) {
      if (!closing) {
        field = '';
        attributes = tag[3] ?? '';
      } else if (field !== null) {
        pad();
        const columns = Math.max(1, Number(/\scolspan\s*=\s*["']?(\d+)/i.exec(attributes)?.[1] ?? 1));
        const height = Math.max(1, Number(/\srowspan\s*=\s*["']?(\d+)/i.exec(attributes)?.[1] ?? 1));
        budget.check('maxRows', rows.length + height);
        budget.check('maxColumns', row.length + columns);
        budget.check('maxCells', columns * height);
        for (let i = 0; i < columns; i++) {
          coveredUntil[row.length] = rows.length + height;
          push(i === 0 ? decode(field) : '');
        }
        field = null;
      }
    } else if (field !== null && name === 'br') {
      field += '\n';
    }
  }
  return rows;
}
