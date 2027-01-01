const MIB = 1024 * 1024;

/** The raw DEFLATE limits are independent of any ZIP header's declared size. */
export const defaultInflateLimits = Object.freeze({ maxInputBytes: 16 * MIB, maxOutputBytes: 32 * MIB });

/** Per-file limits. Character counts use JavaScript string length (UTF-16 code units). */
export const defaultXlsxReadLimits = Object.freeze({
  maxInputBytes: defaultInflateLimits.maxInputBytes,
  maxEntries: 2_048,
  maxEntryBytes: defaultInflateLimits.maxOutputBytes,
  maxTotalBytes: 64 * MIB,
  maxSheets: 64,
  maxSharedStrings: 250_000,
  maxSharedStringChars: 4_000_000,
  maxCellChars: 65_536,
  // Repeated shared-string references also cost memory when cloned to another thread.
  maxDecodedChars: 16 * MIB,
  maxRows: 100_000,
  maxColumns: 16_384,
  maxCells: 1_000_000,
});

export type InflateLimits = Partial<Record<keyof typeof defaultInflateLimits, number>>;
export type XlsxReadLimits = Partial<Record<keyof typeof defaultXlsxReadLimits, number>>;
type Limit = keyof InflateLimits | keyof XlsxReadLimits;

/** Contains only the failed limit and its configured ceiling. */
export class ImportLimitError extends RangeError {
  constructor(readonly limit: Limit, readonly maximum: number) {
    super('Import exceeded ' + limit + ' (' + maximum + ')');
    this.name = 'ImportLimitError';
  }
}

export function resolveLimits<K extends Limit>(
  defaults: Readonly<Record<K, number>>,
  options: Partial<Record<K, number>>,
): Record<K, number> {
  const limits: Record<K, number> = { ...defaults };
  for (const key in defaults) {
    const value = options[key] ?? defaults[key];
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(key + ' must be a nonnegative safe integer');
    }
    limits[key] = value;
  }
  return limits;
}

export function checkLimit(key: Limit, count: number, maximum: number): void {
  if (count > maximum) throw new ImportLimitError(key, maximum);
}
