import type { RecordValue } from './record-ledger.js';

export interface RecordField {
  type: 'text' | 'integer' | 'time';
  /** Application-specific representation for an explicit clear. */
  blank: RecordValue;
  min?: number;
  max?: number;
  maxLength?: number;
}
export type ParsedRecordValue =
  | { state: 'value' | 'clear' | 'same'; value: RecordValue }
  | { state: 'invalid' };

/** Preserve the distinction between an explicit clear, a zero and a rejected edit. */
export function parseRecordValue(
  text: string, field: RecordField, previous?: RecordValue,
): ParsedRecordValue {
  if (text === '') return { state: 'clear', value: field.blank };
  if (text.length > (field.maxLength ?? 16_384)) return { state: 'invalid' };
  let value: RecordValue = text;
  const input = text.normalize('NFKC').replace('−', '-');
  if (field.type === 'integer') {
    if (!/^[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(input)) return { state: 'invalid' };
    value = Number(input.replaceAll(',', ''));
    if (!Number.isSafeInteger(value) || value < (field.min ?? -Infinity) || value > (field.max ?? Infinity)) {
      return { state: 'invalid' };
    }
  } else if (field.type === 'time') {
    const match = /^(\d{1,2}):?([0-5]\d)$/.exec(input);
    if (!match || Number(match[1]) > 23) return { state: 'invalid' };
    value = match[1]!.padStart(2, '0') + ':' + match[2];
  }
  return { state: value === previous ? 'same' : 'value', value };
}
