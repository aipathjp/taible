// Keep file and clipboard APIs on the same quoting and formula-protection rules.
import {
  protectClipboardText, serializeDelimited as serialize, type DelimitedOptions as TextOptions,
} from '@ai-path/tb-core';

export { parseDelimited, parseTsv, serializeTsv } from '@ai-path/tb-core';

export interface DelimitedOptions extends TextOptions {
  /** Opt into literal spreadsheet labels on export. Raw CSV remains reversible by default. */
  protectFormulas?: boolean;
}

const controlPrefix = (value: string) => /^[ \u00a0\u3000]*[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u.test(value);

export function serializeDelimited(
  rows: ReadonlyArray<readonly string[]>,
  options: DelimitedOptions = {},
): string {
  const output = options.protectFormulas ? rows.map(row => row.map(value =>
    controlPrefix(value) ? "'" + value : protectClipboardText(value),
  )) : rows;
  return serialize(output, options);
}

export interface SpreadsheetTextOptions {
  /** Unknown destinations get counts only when a change is needed. Prefer typed XLSX. */
  destination?: 'excel' | 'sheets' | 'unknown';
  delimiter?: ',' | '\t';
}

/**
 * Prepare a CSV or TSV for explicit confirmation. Keep numeric signs, quotes
 * and embedded line breaks. Prefix control-led and formula-like labels once.
 * A receiving program can reinterpret text again on subsequent saves.
 */
export function prepareSpreadsheetText(
  rows: ReadonlyArray<readonly string[]>, options: SpreadsheetTextOptions = {},
): { text: string | null; changedCells: number; controlCells: number; formulaCells: number } {
  let controlCells = 0, formulaCells = 0;
  const protectedRows = rows.map(row => row.map(value => {
    if (controlPrefix(value)) {
      controlCells++;
      return "'" + value;
    }
    const label = protectClipboardText(value);
    if (label !== value) formulaCells++;
    return label;
  }));
  const changedCells = controlCells + formulaCells;
  const known = options.destination === 'excel' || options.destination === 'sheets';
  const text = changedCells && !known ? null : serialize(protectedRows, { delimiter: options.delimiter });
  return { text, changedCells, controlCells, formulaCells };
}

export interface SpreadsheetTextRisks {
  /** Distinct cells. A single identifier can have both a leading zero and too many digits. */
  cells: number;
  leadingZeros: number;
  precision: number;
  dates: number;
}

const decimal = /^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?%?$/;
const dateLike = /^(?:\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}(?:[-/](?:\d{2}|\d{4}))?|\d{4}\.\d{1,2}\.\d{1,2}|(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?)(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * Count labels that spreadsheet importers may coerce, before quoting or formula
 * protection. This is a heuristic for common date patterns and 15-digit numeric
 * precision, independent of the receiver's locale. It never rewrites the labels.
 */
export function spreadsheetTextRisks(rows: ReadonlyArray<readonly string[]>): SpreadsheetTextRisks {
  const counts = { cells: 0, leadingZeros: 0, precision: 0, dates: 0 };
  for (const row of rows) {
    for (const value of row) {
      const text = value.normalize('NFKC').trim().replace('−', '-');
      if (dateLike.test(text)) {
        counts.dates++;
      } else if (decimal.test(text)) {
        const mantissa = text.split(/[Ee]/, 1)[0]!.replace(/,/g, '');
        const leading = /^[+-]?0\d/.test(mantissa);
        const long = mantissa.replace(/\D/g, '').replace(/^0+/, '').length > 15;
        if (!leading && !long) continue;
        if (leading) counts.leadingZeros++;
        if (long) counts.precision++;
      } else {
        continue;
      }
      counts.cells++;
    }
  }
  return counts;
}
