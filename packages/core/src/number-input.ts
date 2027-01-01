// Optional sign, optional currency symbol, grouped or plain digits, optional
// decimals, optional trailing percent.
const FORMATTED_NUMBER = /^([-+]?)\s*(?:[$¥€£]\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(%?)$/;

/**
 * Parse a user-typed value into a number, accepting plain numbers and common
 * human formats: thousands separators (`1,234`), a leading currency symbol
 * (`$1,000`, `¥500`), and a trailing percent (`50%` → 0.5). Returns null when
 * the text is not numeric, so callers keep it as text.
 */
export function parseNumberInput(raw: string): number | null {
  const t = raw.trim();
  if (t === '') {
    return null;
  }
  const plain = Number(t);
  if (Number.isFinite(plain)) {
    return plain;
  }
  const m = FORMATTED_NUMBER.exec(t);
  if (m === null) {
    return null;
  }
  // A long, syntactically valid number can still overflow the numeric range.
  let value = Number(m[2]!.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  if (m[1] === '-') {
    value = -value;
  }
  if (m[3] === '%') {
    value /= 100;
  }
  return value;
}
