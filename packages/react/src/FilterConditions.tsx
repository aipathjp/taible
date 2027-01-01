import { DateComparison, TextComparison } from './ComparisonControls.js';
import { useMemo, useState } from 'react';
import { iconColor, type IconSet } from '@ai-path/tb-core';
import type { AutoFilter, AutoFilterCondition as Condition, DatePeriod, FormatMatch } from '@ai-path/tb-data';
import type { GridController } from './controller.js';
import { uiText, type Locale } from './i18n.js';

const kinds = ['text', 'number', 'date', 'period', 'month', 'quarter', 'rank', 'average', 'empty', 'notEmpty'] as const;
const periods: readonly DatePeriod[] = [
  'today', 'yesterday', 'tomorrow', 'thisWeek', 'lastWeek', 'nextWeek',
  'thisMonth', 'lastMonth', 'nextMonth', 'thisQuarter', 'lastQuarter', 'nextQuarter',
  'thisYear', 'lastYear', 'nextYear', 'yearToDate',
];
const comparison = {
  text: ['contains', 'notContains', 'equals', 'notEquals', 'startsWith', 'notStartsWith', 'endsWith', 'notEndsWith'],
  number: ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte', 'between', 'notBetween'],
  date: ['equals', 'notEquals', 'before', 'onOrBefore', 'after', 'onOrAfter', 'between', 'notBetween'],
} as const;

function fresh(kind: Condition['kind']): Condition {
  switch (kind) {
    case 'text': return { kind, op: 'contains', text: '' };
    case 'number': return { kind, op: 'equals', value: NaN };
    case 'date': return { kind, op: 'equals', value: '' };
    case 'period': return { kind, period: 'today' };
    case 'month':
    case 'quarter': return { kind, value: 1 };
    case 'rank': return { kind, position: 'top', count: 10 };
    case 'average': return { kind, position: 'above' };
    default: return { kind };
  }
}

function kindName(locale: Locale | undefined, kind: Condition['kind']) {
  return uiText(locale, kind === 'empty' ? 'filter.emptyCell' : `filter.${kind}`);
}

/** Keep the header hint short and avoid embedding user input or cell values. */
export function filterDescription(locale: Locale | undefined, filter: AutoFilter | null): string {
  const parts = [uiText(locale, 'filter.active')];
  if (filter?.values) parts.push(uiText(locale, 'filter.countValues', { count: filter.values.length }));
  if (filter?.conditions) {
    const names = filter.conditions.map(c => {
      if ('op' in c) return uiText(locale, `filter.${c.op}`);
      if ('period' in c) return uiText(locale, `filter.${c.period}`);
      if ('position' in c) return uiText(locale, `filter.${c.position}`);
      return kindName(locale, c.kind);
    });
    parts.push(names.join(' ' + uiText(locale, `filter.${filter.conjunction ?? 'and'}`) + ' '));
  }
  if (filter?.format) parts.push(uiText(locale, `filter.${filter.format.kind}`));
  return parts.join(' · ');
}

interface FormatProps {
  controller: GridController;
  col: number;
  locale?: Locale;
  value?: FormatMatch;
  onChange: (value?: FormatMatch) => void;
}

const iconSymbols = {
  traffic: ['●', '●', '●'], signs: ['✕', '!', '✓'], arrows: ['↓', '→', '↑'],
  arrows5: ['↓', '↘', '→', '↗', '↑'], triangles: ['▼', '━', '▲'], ratings: ['▂', '▂▄', '▂▄▆', '▂▄▆█'],
} satisfies Record<IconSet, string[]>;

export function FormatPreview({ locale, format }: { locale?: Locale; format: FormatMatch }) {
  const { kind, value } = format;
  if (kind !== 'icon') {
    return <><span className="tb-f-swatch" style={{ backgroundColor: value }} />{uiText(locale, `filter.${kind}`)} · {value}</>;
  }
  const match = /^(traffic|signs|arrows5?|triangles|ratings):([0-4]):([3-5])$/.exec(value);
  if (!match) return <>{uiText(locale, 'filter.icon')} · {value}</>;
  const set = match[1] as IconSet;
  const level = Number(match[2]), total = Number(match[3]);
  const color = iconColor(set, level, total) ?? 'var(--tb-f-active)';
  return <>
    <span className="tb-f-icon" aria-hidden="true" style={{ color }}>{iconSymbols[set][level]}</span>
    {uiText(locale, `filter.${set}`)} {level + 1}/{total}
  </>;
}

/** Read resolved styles only while editing. Color scales can have many distinct shades. */
export function FormatSelect({ controller, col, locale, value, onChange }: FormatProps) {
  const formats = useMemo(() => controller.columnFormatFacets(col), [controller, col]);
  const [page, setPage] = useState(0);
  if (!formats.length && !value) return null;
  const limit = 12;
  const pages = Math.ceil(formats.length / limit);
  return (
    <fieldset className="tb-f-stack">
      <legend>{uiText(locale, 'filter.format')} ({formats.length})</legend>
      <div className="tb-f-row" key={page}>
        <button type="button" aria-pressed={!value} onClick={() => onChange(undefined)}>
          {uiText(locale, 'filter.any')}
        </button>
        {formats.slice(page * limit, (page + 1) * limit).map(({ kind, value: code, count }) => (
          <button type="button" key={kind + ':' + code} className="tb-f-format"
            aria-pressed={kind === value?.kind && code === value.value}
            onClick={() => onChange({ kind, value: code })}>
            <FormatPreview locale={locale} format={{ kind, value: code }} /> ({count})
          </button>
        ))}
      </div>
      {pages > 1 && <div className="tb-f-row">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>{uiText(locale, 'filter.previous')}</button>
        {page + 1} / {pages}
        <button type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{uiText(locale, 'filter.next')}</button>
      </div>}
    </fieldset>
  );
}

interface EditorProps {
  locale?: Locale;
  allowRawTextFilter: boolean;
  condition: Condition;
  update: (value: Condition) => void;
}

function Editor({ locale, condition: c, update, allowRawTextFilter }: EditorProps) {
  const label = (name: Parameters<typeof uiText>[1]) => uiText(locale, name);
  const range = 'op' in c && (c.op === 'between' || c.op === 'notBetween');
  return (
    <>
      <div className="tb-f-row">
        <select aria-label={label('filter.kind')} value={c.kind}
          onChange={event => update(fresh(event.target.value as Condition['kind']))}>
          {kinds.map(kind => <option key={kind} value={kind}>{kindName(locale, kind)}</option>)}
        </select>
        {'op' in c && (
          <select aria-label={label('filter.op')} value={c.op} onChange={event => {
            const op = event.target.value;
            if (c.kind === 'text') update({ ...c, op: op as typeof c.op });
            else {
              const { end: _end, ...base } = c;
              update({ ...base, op } as Condition);
            }
          }}>
            {comparison[c.kind].map(op => <option key={op} value={op}>{label(`filter.${op}`)}</option>)}
          </select>
        )}
        {c.kind === 'period' && (
          <select aria-label={label('filter.period')} value={c.period}
            onChange={event => update({ ...c, period: event.target.value as DatePeriod })}>
            {periods.map(period => <option key={period} value={period}>{label(`filter.${period}`)}</option>)}
          </select>
        )}
        {(c.kind === 'month' || c.kind === 'quarter') && (
          <select aria-label={label('filter.value')} value={c.value}
            onChange={event => update({ ...c, value: Number(event.target.value) })}>
            {Array.from({ length: c.kind === 'month' ? 12 : 4 }, (_, i) => <option key={i}>{i + 1}</option>)}
          </select>
        )}
        {c.kind === 'average' && (
          <select aria-label={label('filter.op')} value={c.position}
            onChange={e => update({ ...c, position: e.target.value as typeof c.position })}>
            <option value="above">{label('filter.above')}</option>
            <option value="below">{label('filter.below')}</option>
          </select>
        )}
      </div>
      {(c.kind === 'date' || c.kind === 'period' || c.kind === 'month' || c.kind === 'quarter') &&
        <div className="tb-f-row">
          <DateComparison locale={locale} system={c.dateSystem} onChange={dateSystem => update({ ...c, dateSystem })} />
          {(c.kind === 'period' || c.kind === 'quarter') &&
            <label>{label('filter.fiscalStart')}<select value={c.fiscalStart ?? 1}
              onChange={event => update({ ...c, fiscalStart: Number(event.target.value) })}>
              {Array.from({ length: 12 }, (_, index) => <option key={index}>{index + 1}</option>)}
            </select></label>}
        </div>}
      {c.kind === 'text' && (
        <>
          <input aria-label={label('filter.value')} maxLength={512} value={c.text}
            onChange={event => update({ ...c, text: event.target.value })} />
          <small>{label('filter.wildcard')}</small>
          <TextComparison locale={locale} value={c.normalize} onChange={normalize => update({ ...c, normalize })} />
          <div className="tb-f-row">
            {allowRawTextFilter && <select aria-label={label('filter.source')} value={c.source ?? 'display'}
              onChange={e => update({ ...c, source: e.target.value as typeof c.source })}>
              <option value="display">{label('filter.display')}</option>
              <option value="raw">{label('filter.raw')}</option>
            </select>}
            <label><input type="checkbox" checked={!!c.caseSensitive}
              onChange={e => update({ ...c, caseSensitive: e.target.checked })} /> {label('filter.case')}</label>
          </div>
        </>
      )}
      {c.kind === 'number' && (
        <div className="tb-f-row">
          <input type="number" step="any" aria-label={label('filter.value')}
            value={Number.isFinite(c.value) ? c.value : ''}
            onChange={event => update({ ...c, value: event.target.valueAsNumber })} />
          {range && <input type="number" step="any" aria-label={label('filter.end')}
            value={Number.isFinite(c.end) ? c.end : ''} placeholder={label('filter.end')}
            onChange={event => update({ ...c, end: event.target.valueAsNumber })} />}
        </div>
      )}
      {c.kind === 'date' && (
        <div className="tb-f-row">
          <input type="date" aria-label={label('filter.value')} value={c.value}
            onChange={event => update({ ...c, value: event.target.value })} />
          {range && <input type="date" aria-label={label('filter.end')} value={c.end ?? ''}
            onChange={event => update({ ...c, end: event.target.value })} />}
        </div>
      )}
      {c.kind === 'rank' && (
        <div className="tb-f-row">
          <select aria-label={label('filter.op')} value={c.position}
            onChange={e => update({ ...c, position: e.target.value as typeof c.position })}>
            <option value="top">{label('filter.top')}</option>
            <option value="bottom">{label('filter.bottom')}</option>
          </select>
          <input type="number" min={1} max={c.percent ? 100 : undefined} aria-label={label('filter.value')}
            value={Number.isFinite(c.count) ? c.count : ''} onChange={e => update({ ...c, count: e.target.valueAsNumber })} />
          <select aria-label={label('filter.unit')} value={c.percent ? '%' : 'items'}
            onChange={e => update({ ...c, percent: e.target.value === '%' })}>
            <option value="items">{label('filter.items')}</option>
            <option value="%">%</option>
          </select>
        </div>
      )}
      {(c.kind === 'rank' || c.kind === 'average') && <small>{label('filter.base')}</small>}
    </>
  );
}

interface ConditionsProps {
  controller: GridController;
  col: number;
  locale?: Locale;
  allowRawTextFilter: boolean;
  defaultKind: Condition['kind'];
  filter: AutoFilter;
  onChange: (filter: AutoFilter) => void;
}

export function FilterConditions({ controller, col, locale, defaultKind, filter, onChange, allowRawTextFilter }: ConditionsProps) {
  const { conditions = [], conjunction = 'and', format } = filter;
  if (!allowRawTextFilter && conditions.some(c => c.kind === 'text' && c.source === 'raw')) {
    return <span>{uiText(locale, 'filter.managed')}</span>;
  }
  const replace = (items: readonly Condition[]) => onChange({
    ...filter, conditions: items, conjunction: items.length > 1 ? conjunction : undefined,
  });
  return (
    <>
      {conditions.map((condition, index) => (
        <div className="tb-f-stack" key={index}>
          {index === 1 && (
            <select aria-label={uiText(locale, 'filter.combine')} value={conjunction}
              onChange={e => onChange({ ...filter, conjunction: e.target.value as typeof conjunction })}>
              <option value="and">{uiText(locale, 'filter.and')}</option>
              <option value="or">{uiText(locale, 'filter.or')}</option>
            </select>
          )}
          <fieldset className="tb-f-stack">
            <legend>
              {uiText(locale, 'filter.condition', { index: index + 1 })}
              <button type="button" aria-label={uiText(locale, 'filter.remove', { index: index + 1 })}
                onClick={() => replace(conditions.filter((_, i) => i !== index))}>×</button>
            </legend>
            <Editor locale={locale} condition={condition} allowRawTextFilter={allowRawTextFilter}
              update={next => replace(conditions.map((old, i) => i === index ? next : old))} />
          </fieldset>
        </div>
      ))}
      {conditions.length < 2 && <button type="button" onClick={() => replace([...conditions, fresh(defaultKind)])}>
        {uiText(locale, 'filter.add')}
      </button>}
      <FormatSelect controller={controller} col={col} locale={locale} value={format}
        onChange={next => onChange({ ...filter, format: next })} />
    </>
  );
}
