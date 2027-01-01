import type { DateSystem, TextNormalization } from '@ai-path/tb-data';
import { uiText, type Locale } from './i18n.js';

export function TextComparison({ locale, value = {}, onChange }: {
  locale?: Locale;
  value?: TextNormalization;
  onChange: (options: TextNormalization) => void;
}) {
  return <div className="tb-f-row">
    {(['width', 'kana'] as const).map(key =>
      <label key={key}><input type="checkbox" checked={!!value[key]}
        onChange={event => onChange({ ...value, [key]: event.target.checked })} /> {uiText(locale, `filter.${key}`)}</label>)}
    <select aria-label={uiText(locale, 'filter.spaces')} value={value.spaces ?? 'preserve'}
      onChange={event => onChange({ ...value, spaces: event.target.value as TextNormalization['spaces'] })}>
      {(['preserve', 'trim', 'collapse', 'ignore'] as const).map(option =>
        <option key={option} value={option}>{uiText(locale, `filter.${option}`)}</option>)}
    </select>
  </div>;
}

export function DateComparison({ locale, system = 'excel1900', onChange }: {
  locale?: Locale;
  system?: DateSystem;
  onChange: (system: DateSystem) => void;
}) {
  return <select aria-label={uiText(locale, 'filter.dateSystem')} value={system}
    onChange={event => onChange(event.target.value as DateSystem)}>
    <option value="excel1900">Excel 1900</option>
    <option value="excel1904">Excel 1904</option>
    <option value="gregorian">{uiText(locale, 'filter.gregorian')}</option>
  </select>;
}
