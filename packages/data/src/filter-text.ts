export interface TextNormalization {
  /** Fold full-width ASCII, ideographic space and half-width kana, not unrelated compatibility symbols. */
  width?: boolean;
  /** Compare hiragana and katakana alike. No Kanji readings are guessed. */
  kana?: boolean;
  spaces?: 'preserve' | 'trim' | 'collapse' | 'ignore';
}

/** Prepare only the comparison key. Never change the original or displayed cell. */
export function textKey(value: string, sensitive = false, options?: TextNormalization): string {
  let key = value;
  if (options?.width) key = key.replace(/[\uff01-\uff9f\u3000]+/gu, part => part.normalize('NFKC'));
  if (options?.kana) key = key.normalize('NFC').replace(/[ぁ-ゖゝゞ]/gu, ch => String.fromCharCode(ch.charCodeAt(0) + 96));
  switch (options?.spaces) {
    case 'trim': key = key.trim(); break;
    case 'collapse': key = key.trim().replace(/\s+/gu, ' '); break;
    case 'ignore': key = key.replace(/\s+/gu, ''); break;
  }
  return sensitive ? key : key.toLowerCase();
}

/** Wildcards over Unicode code points. A bit set denotes a reachable
 * position in the pattern. A star can stay in place or skip one position.
 * Consecutive stars are folded, so a single epsilon step always suffices. */
function wildcard(pattern: string, prefix: boolean, suffix: boolean) {
  const letters = new Map<string, bigint>();
  let star = 0n, any = 0n, cursor = 1n;
  const many = () => {
    if ((star & (cursor >> 1n)) === 0n) {
      star |= cursor;
      cursor <<= 1n;
    }
  };
  if (prefix) many();
  const chars = [...pattern];
  for (let i = 0; i < chars.length; i++) {
    let ch = chars[i]!;
    if (ch === '*') {
      many();
      continue;
    }
    if (ch === '?') {
      any |= cursor;
    } else {
      if (ch === '~' && ['~', '*', '?'].includes(chars[i + 1]!)) ch = chars[++i]!;
      letters.set(ch, (letters.get(ch) ?? 0n) | cursor);
    }
    cursor <<= 1n;
  }
  if (suffix) many();
  const advance = (state: bigint) => state | ((state & star) << 1n);
  return (value: string) => {
    let state = advance(1n);
    for (const ch of value) {
      const matches = any | (letters.get(ch) ?? 0n);
      state = advance((state & star) | ((state & matches) << 1n));
      if (!state) return false;
    }
    return (state & cursor) !== 0n;
  };
}

/** Excel-style *, ? and ~ without evaluating expressions or regular expressions. */
export function textTest(operator: string, text: string, caseSensitive = false, options?: TextNormalization) {
  const normalized = (s: string) => textKey(s, caseSensitive, options);
  // Width folding must not turn a full-width literal into a wildcard.
  const usesPattern = /[*?~]/.test(text);
  const target = normalized(usesPattern && options?.width ? text.replace(/[＊？～]/gu, ch => '~' + ch) : text);
  const op = operator.toLowerCase();
  const prefix = op.endsWith('contains') || op.endsWith('endswith');
  const suffix = op.endsWith('contains') || op.endsWith('startswith');
  const match = usesPattern ? wildcard(target, prefix, suffix)
    : prefix && suffix ? (s: string) => s.includes(target)
      : prefix ? (s: string) => s.endsWith(target)
        : suffix ? (s: string) => s.startsWith(target)
          : (s: string) => s === target;
  const negate = op.startsWith('not');
  return (value: string) => negate !== match(normalized(value));
}
