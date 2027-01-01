/**
 * SpreadsheetML reader. Only worksheet values are decoded. Formula bodies,
 * external links and macros are never evaluated. Size each rectangular table
 * from actual cell coordinates before allocating any dense rows.
 */
import { columnLabelToIndex } from '@ai-path/tb-core';
import { checkLimit, defaultXlsxReadLimits, resolveLimits, type XlsxReadLimits } from './import-limits.js';
import { openXlsxArchive } from './xlsx-archive.js';
import type { XlsxCell } from './xlsx.js';

export interface ReadSheet {
  name: string;
  rows: XlsxCell[][];
}

export interface ReadWorkbook {
  sheets: ReadSheet[];
}

type Limits = Required<XlsxReadLimits>;
interface Element {
  tag: string;
  body: string;
}

/**
 * Scan non-nesting spreadsheet elements in one forward pass. Avoid searching
 * the same suffix for a closing tag at every malformed opening tag.
 */
function* elements(xml: string, name: string): Generator<Element> {
  const tokens = new RegExp('<(/?)(?:[\\w.-]+:)?' + name + '(?=[\\s/>])[^<>]*>', 'g');
  let tag = '';
  let start = 0;
  for (const match of xml.matchAll(tokens)) {
    const token = match[0];
    if (match[1]) {
      if (!tag) throw new Error('xlsx: unmatched closing tag');
      yield { tag, body: xml.slice(start, match.index) };
      tag = '';
    } else if (tag) {
      throw new Error('xlsx: nested spreadsheet element');
    } else if (token.endsWith('/>')) {
      yield { tag: token, body: '' };
    } else {
      tag = token;
      start = match.index + token.length;
    }
  }
  if (tag) throw new Error('xlsx: incomplete spreadsheet element');
}

/** Only built-in XML entities and numeric references are decoded. */
function xmlUnescape(value: string): string {
  // A literal XML line break and a character reference to CR have distinct meanings.
  return value.replace(/\r\n?/g, '\n').replace(/&(#(?:[xX][\da-fA-F]+|\d+)|amp|lt|gt|quot|apos);/g, (_, body: string) => {
    switch (body) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = body[1]!.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
        if (code > 0x10ffff) throw new Error('xlsx: invalid character reference');
        return String.fromCodePoint(code);
      }
    }
  });
}

function getAttr(tag: string, name: string): string | undefined {
  const match = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tag);
  return match ? xmlUnescape(match[1] ?? match[2]!) : undefined;
}

/** Inline and shared rich text use the same runs and the same per-cell ceiling. */
function readText(xml: string, limits: Limits, sharedChars?: number): string {
  let text = '';
  for (const { body } of elements(xml, 't')) {
    const run = xmlUnescape(body);
    const length = text.length + run.length;
    checkLimit('maxCellChars', length, limits.maxCellChars);
    if (sharedChars !== undefined) checkLimit('maxSharedStringChars', sharedChars + length, limits.maxSharedStringChars);
    text += run;
  }
  return text;
}

function parseSharedStrings(xml: string, limits: Limits): string[] {
  const strings: string[] = [];
  let chars = 0;
  for (const { body } of elements(xml, 'si')) {
    checkLimit('maxSharedStrings', strings.length + 1, limits.maxSharedStrings);
    const text = readText(body, limits, chars);
    chars += text.length;
    strings.push(text);
  }
  return strings;
}

function parseCell({ tag, body }: Element, shared: string[], limits: Limits): XlsxCell {
  const type = getAttr(tag, 't');
  if (type === 'inlineStr') return readText(body, limits);
  for (const value of elements(body, 'v')) {
    const raw = xmlUnescape(value.body);
    if (type === 's') return shared[Number(raw)] ?? '';
    checkLimit('maxCellChars', raw.length, limits.maxCellChars);
    if (type === 'str' || type === 'e' || type === 'd') return raw;
    if (raw === '') return null;
    if (type === 'b') return raw === '1' || raw === 'true';
    return Number(raw);
  }
  return null;
}

function* cells(xml: string, countRecord?: () => void) {
  for (const element of elements(xml, 'c')) {
    countRecord?.();
    const ref = getAttr(element.tag, 'r');
    if (ref === undefined) continue;
    const match = /^([A-Za-z]+)(\d+)$/.exec(ref);
    if (!match || Number(match[2]) < 1) throw new Error('xlsx: invalid cell reference');
    yield { row: Number(match[2]) - 1, col: columnLabelToIndex(match[1]!), element };
  }
}

interface WorkbookBudget {
  chars: number;
  records: number;
  cells: number;
}

export type XlsxDiagnosticCode =
  | 'external' | 'missingSheet' | 'missingAddress' | 'duplicateAddress' | 'merge' | 'unsupported'
  | 'cachedFormula' | 'uncachedFormula' | 'precision' | 'invalidNumber' | 'missingString' | 'styledNumber';
export interface XlsxDiagnostic {
  code: XlsxDiagnosticCode;
  /** Zero-based coordinates. Workbook-level findings omit sheet. */
  sheet?: number;
  row?: number;
  col?: number;
}
export interface InspectedWorkbook extends ReadWorkbook {
  dateSystem: 1900 | 1904;
  counts: Partial<Record<XlsxDiagnosticCode, number>>;
  /** At most 200 details. Counts still include every finding. */
  diagnostics: XlsxDiagnostic[];
  totalDiagnostics: number;
}

function report(book: InspectedWorkbook, code: XlsxDiagnosticCode, sheet?: number, row?: number, col?: number) {
  book.counts[code] = (book.counts[code] ?? 0) + 1;
  book.totalDiagnostics++;
  if (book.diagnostics.length < 200) book.diagnostics.push({ code, sheet, row, col });
}

function inspectCell(
  book: InspectedWorkbook, sheet: number, row: number, col: number,
  { tag, body }: Element, shared: string[], value: XlsxCell,
): XlsxCell {
  const type = getAttr(tag, 't');
  const add = (code: XlsxDiagnosticCode) => report(book, code, sheet, row, col);
  for (const formula of elements(body, 'f')) {
    add(value === null ? 'uncachedFormula' : 'cachedFormula');
    if (/\[[^\]]+\]/.test(formula.body)) add('external');
  }
  if (type && !['n', 'inlineStr', 's', 'str', 'e', 'd', 'b'].includes(type)) add('unsupported');
  for (const raw of elements(body, 'v')) {
    const input = xmlUnescape(raw.body);
    if (type === 's' && shared[Number(input)] === undefined) add('missingString');
    if (typeof value === 'number') {
      if (getAttr(tag, 's') !== undefined) add('styledNumber');
      if (!Number.isFinite(value)) {
        add('invalidNumber');
        return input;
      }
      // Preserve original digits in review mode instead of silently rounding an identifier.
      if (/^[+-]?0\d/.test(input) || input.replace(/\D/g, '').length > 15) {
        add('precision');
        return input;
      }
    }
  }
  return value;
}

function parseWorksheet(
  xml: string, shared: string[], limits: Limits, budget: WorkbookBudget, sheet: number, book?: InspectedWorkbook,
): XlsxCell[][] {
  // Count empty row records as well, without materializing them.
  let rowCount = 0;
  for (const { tag } of elements(xml, 'row')) {
    const index = Number(getAttr(tag, 'r') ?? rowCount + 1);
    if (!Number.isSafeInteger(index) || index < 1) throw new Error('xlsx: invalid row reference');
    checkLimit('maxRows', Math.max(++rowCount, index), limits.maxRows);
  }

  // Two passes bound memory even if many records address the same cell.
  let height = 0;
  let width = 0;
  const countRecord = () => checkLimit('maxCells', ++budget.records, limits.maxCells);
  for (const { row, col } of cells(xml, countRecord)) {
    checkLimit('maxRows', row + 1, limits.maxRows);
    checkLimit('maxColumns', col + 1, limits.maxColumns);
    height = Math.max(height, row + 1);
    width = Math.max(width, col + 1);
  }
  budget.cells += height * width;
  checkLimit('maxCells', budget.cells, limits.maxCells);
  const rows = Array.from({ length: height }, () => new Array<XlsxCell>(width).fill(null));
  const seen = book && new Uint8Array(height * width);
  if (book) {
    for (const { tag } of elements(xml, 'mergeCell')) {
      const first = /^([a-z]+)(\d+)/i.exec(getAttr(tag, 'ref') ?? '');
      if (first) report(book, 'merge', sheet, Number(first[2]) - 1, columnLabelToIndex(first[1]!));
      else report(book, 'unsupported', sheet);
    }
    if (/<(?:[\w.-]+:)?(?:drawing|oleObjects|controls|hyperlinks|tableParts|extLst)(?=[\s/>])/.test(xml)) {
      report(book, 'unsupported', sheet);
    }
    for (const { tag } of elements(xml, 'c')) {
      if (getAttr(tag, 'r') === undefined) report(book, 'missingAddress', sheet);
    }
  }
  for (const { row, col, element } of cells(xml)) {
    let value = parseCell(element, shared, limits);
    if (book && seen) {
      const offset = row * width + col;
      if (seen[offset]) report(book, 'duplicateAddress', sheet, row, col);
      seen[offset] = 1;
      value = inspectCell(book, sheet, row, col, element, shared, value);
    }
    if (typeof value === 'string') checkLimit('maxDecodedChars', budget.chars += value.length, limits.maxDecodedChars);
    rows[row]![col] = value;
  }
  return rows;
}

/**
 * Read an XLSX byte array with configurable bounds. A limit failure throws
 * ImportLimitError before a workbook is returned. No partial sheets escape.
 */
export function readXlsx(bytes: Uint8Array, options: XlsxReadLimits = {}): ReadWorkbook {
  return decodeXlsx(bytes, options);
}

/** Review value-only import losses without evaluating formulas or following references. */
export function inspectXlsx(bytes: Uint8Array, options: XlsxReadLimits = {}): InspectedWorkbook {
  const book: InspectedWorkbook = { sheets: [], dateSystem: 1900, counts: {}, diagnostics: [], totalDiagnostics: 0 };
  book.sheets = decodeXlsx(bytes, options, book).sheets;
  return book;
}

function decodeXlsx(bytes: Uint8Array, options: XlsxReadLimits, book?: InspectedWorkbook): ReadWorkbook {
  const limits = resolveLimits(defaultXlsxReadLimits, options);
  const read = openXlsxArchive(bytes, limits);
  const workbook = read('xl/workbook.xml');
  if (workbook === undefined) throw new Error('xlsx: missing xl/workbook.xml');
  if (book) {
    for (const { tag } of elements(workbook, 'workbookPr')) {
      if (['true', '1'].includes(getAttr(tag, 'date1904') ?? '')) book.dateSystem = 1904;
    }
    for (const _link of elements(workbook, 'externalReference')) report(book, 'external');
  }
  const defs: { name: string; rel: string }[] = [];
  for (const { tag } of elements(workbook, 'sheet')) {
    checkLimit('maxSheets', defs.length + 1, limits.maxSheets);
    defs.push({ name: getAttr(tag, 'name') ?? '', rel: getAttr(tag, 'r:id') ?? getAttr(tag, 'id') ?? '' });
  }

  // Retain only relationships for declared sheets. Targets are archive keys.
  const wanted = new Set(defs.map(def => def.rel));
  const paths = new Map<string, string>();
  for (const { tag } of elements(read('xl/_rels/workbook.xml.rels') ?? '', 'Relationship')) {
    const id = getAttr(tag, 'Id');
    const target = getAttr(tag, 'Target');
    if (getAttr(tag, 'TargetMode') === 'External') {
      if (book) report(book, 'external');
    } else if (id && target && wanted.has(id)) {
      paths.set(id, target.startsWith('/') ? target.slice(1) : 'xl/' + target);
    }
  }
  const shared = parseSharedStrings(read('xl/sharedStrings.xml') ?? '', limits);
  const budget: WorkbookBudget = { records: 0, cells: 0, chars: 0 };
  const sheets = defs.map(({ name, rel }, sheet) => {
    const path = paths.get(rel);
    const xml = path === undefined ? undefined : read(path);
    if (book && xml === undefined) report(book, 'missingSheet', sheet);
    return { name, rows: xml === undefined ? [] : parseWorksheet(xml, shared, limits, budget, sheet, book) };
  });
  return { sheets };
}
