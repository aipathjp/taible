/** Clipboard limits count UTF-16 code units, the same units as String.length. */
export interface ClipboardLimits {
  maxRows?: number;
  maxColumns?: number;
  maxCells?: number;
  maxCellChars?: number;
  maxChars?: number;
  /** UTF-8 ceiling for decoded cells and for serialized output. */
  maxBytes?: number;
  /** UTF-8 ceiling for incoming text or HTML, before parsing. */
  maxInputBytes?: number;
}

export const defaultClipboardLimits: Readonly<Required<ClipboardLimits>> = Object.freeze({
  maxRows: 100_000,
  maxColumns: 16_384,
  maxCells: 250_000,
  maxCellChars: 65_536,
  maxChars: 4_000_000,
  maxBytes: 12_000_000,
  maxInputBytes: 12_000_000,
});

/** Contains the exceeded bound only. Cell contents are never attached to the error. */
export class ClipboardLimitError extends RangeError {
  constructor(readonly limit: keyof ClipboardLimits, readonly maximum: number) {
    super('Clipboard exceeded ' + limit + ' (' + maximum + ')');
    this.name = 'ClipboardLimitError';
  }
}

/** Resolve configured bounds. A per-operation limit can narrow a controller ceiling. */
export function resolveClipboardLimits(
  settings: ClipboardLimits = {},
  ceiling?: Required<ClipboardLimits>,
): Required<ClipboardLimits> {
  const read = (key: keyof ClipboardLimits) => {
    const value = settings[key] ?? ceiling?.[key] ?? defaultClipboardLimits[key];
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(key + ' must be a nonnegative integer');
    return ceiling === undefined ? value : Math.min(ceiling[key], value);
  };
  return {
    maxRows: read('maxRows'), maxColumns: read('maxColumns'), maxCells: read('maxCells'),
    maxCellChars: read('maxCellChars'), maxChars: read('maxChars'), maxBytes: read('maxBytes'), maxInputBytes: read('maxInputBytes'),
  };
}

/** Incremental checks shared by the parsers, serializers and grid selection. */
export class ClipboardBudget {
  readonly limits: Required<ClipboardLimits>;
  private cells = 0;
  private chars = 0;
  private bytes = 0;

  constructor(settings?: ClipboardLimits) {
    this.limits = resolveClipboardLimits(settings);
  }

  check(key: keyof ClipboardLimits, count: number): void {
    if (count > this.limits[key]) throw new ClipboardLimitError(key, this.limits[key]);
  }

  checkPayload(text: string, key: 'maxInputBytes' | 'maxBytes' = 'maxBytes'): void {
    this.check('maxChars', text.length);
    this.check(key, utf8Bytes(text));
  }

  /** Reject a rectangular selection before enumerating cells or resolving display callbacks. */
  checkRange(rows: number, columns: number): void {
    this.check('maxRows', rows);
    this.check('maxColumns', columns);
    this.check('maxCells', rows * columns);
  }

  add(row: number, col: number, text: string): string {
    this.check('maxRows', row + 1);
    this.check('maxColumns', col + 1);
    this.check('maxCells', ++this.cells);
    this.check('maxCellChars', text.length);
    this.check('maxChars', this.chars += text.length);
    this.check('maxBytes', this.bytes += utf8Bytes(text));
    return text;
  }

  /** Accept ragged matrices without charging for cells that are not present. */
  checkMatrix(matrix: ReadonlyArray<readonly string[]>): void {
    this.check('maxRows', matrix.length);
    matrix.forEach((line, row) => {
      this.check('maxColumns', line.length);
      this.check('maxCells', this.cells + line.length);
      line.forEach((text, col) => this.add(row, col, text));
    });
  }
}

function utf8Bytes(text: string): number {
  let length = 0;
  for (const character of text) {
    const point = character.codePointAt(0)!;
    length += point <= 127 ? 1 : point <= 2047 ? 2 : point <= 65535 ? 3 : 4;
  }
  return length;
}
