import { DateComparison, TextComparison } from './ComparisonControls.js';
import { useState } from 'react';
import type { SortConfig } from '@ai-path/tb-data';
import { FormatPreview, FormatSelect } from './FilterConditions.js';
import type { GridController } from './controller.js';
import { uiText, type Locale } from './i18n.js';

interface SortProps {
  controller: GridController;
  col: number;
  locale?: Locale;
  columns: readonly string[];
  levels: readonly SortConfig[];
  sortColumns: readonly number[];
  maxLevels: number;
  onChange: (levels: SortConfig[]) => void;
}

const modes = ['auto', 'text', 'number', 'date', 'display', 'natural'] as const;

/** Edit one level at a time. Only the active column needs a scan for formats. */
export function SortLevels({ controller, col, locale, columns, levels, sortColumns, maxLevels, onChange }: SortProps) {
  const [active, select] = useState(() => Math.max(0, levels.findIndex(level => level.col === col)));
  const label = (key: Parameters<typeof uiText>[1]) => uiText(locale, key);
  const level = levels[active];
  const update = (patch: Partial<SortConfig>) => {
    onChange(levels.map((item, i) => i === active ? { ...item, ...patch } : item));
  };
  const move = (offset: number) => {
    const next = [...levels];
    next.splice(active, 1);
    next.splice(active + offset, 0, level!);
    select(active + offset);
    onChange(next);
  };
  function add() {
    const used = new Set(levels.map(item => item.col));
    const candidate = used.has(col) ? sortColumns.find(index => !used.has(index)) ?? col : col;
    select(levels.length);
    onChange([...levels, { col: candidate, direction: 'asc' }]);
  }
  if (maxLevels === 0) return <span>{label('sort.full')}</span>;
  return (
    <>
      {levels.length === 0 && <div className="tb-f-row">
        <button type="button" autoFocus onClick={() => onChange([{ col, direction: 'asc' }])}>{label('sort.asc')}</button>
        <button type="button" onClick={() => onChange([{ col, direction: 'desc' }])}>{label('sort.desc')}</button>
      </div>}
      {levels.length > 0 && (
        <div role="group" aria-label={label('sort.levels')} className="tb-f-levels">
          {levels.map(({ col: index, direction, format }, i) => (
            <button key={i} type="button" autoFocus={active === i} aria-pressed={active === i} onClick={() => select(i)}>
              <span>{i + 1}</span>
              <span>{columns[index]}{format && <span className="tb-f-format"><FormatPreview locale={locale} format={format} /></span>}</span>
              <span>{direction === 'asc' ? '↑' : '↓'}</span>
            </button>
          ))}
        </div>
      )}
      <div className="tb-f-row">
        <button type="button" onClick={add} disabled={levels.length >= maxLevels}>{label('sort.add')}</button>
        {level && <>
          <button type="button" onClick={() => move(-1)} disabled={active === 0}>{label('sort.up')}</button>
          <button type="button" onClick={() => move(1)} disabled={active === levels.length - 1}>{label('sort.down')}</button>
          <button type="button" onClick={() => {
            select(Math.max(active - 1, 0));
            onChange(levels.filter((_, index) => active !== index));
          }}>{label('sort.delete')}</button>
        </>}
      </div>
      {level && (
        <fieldset className="tb-f-stack">
          <legend>{uiText(locale, 'sort.level', { level: active + 1 })}</legend>
          <select value={level.col} aria-label={label('sort.column')}
            onChange={event => update({ col: Number(event.target.value), format: undefined })}>
            {sortColumns.map(i => <option key={i} value={i}>{i + 1} · {columns[i]}</option>)}
          </select>
          <div className="tb-f-row">
            <select value={level.direction} aria-label={label('sort.direction')}
              onChange={e => update({ direction: e.target.value as SortConfig['direction'] })}>
              <option value="asc">{label(level.format ? 'sort.first' : 'sort.asc')}</option>
              <option value="desc">{label(level.format ? 'sort.last' : 'sort.desc')}</option>
            </select>
            <select disabled={!!level.format} value={level.mode ?? 'auto'} aria-label={label('sort.mode')}
              onChange={e => update({ mode: e.target.value as SortConfig['mode'], dateSystem: undefined })}>
              {modes.map(mode => (
                <option key={mode} value={mode}>
                  {label(mode === 'auto' || mode === 'natural' ? `sort.${mode}` : `filter.${mode}`)}
                </option>
              ))}
            </select>
          </div>
          <FormatSelect key={level.col} controller={controller} col={level.col} locale={locale} value={level.format}
            onChange={format => update({ format })} />
          <div className="tb-f-row">
            <select disabled={!!level.format} aria-label={label('sort.locale')} value={level.locale ?? ''}
              onChange={e => update({ locale: (e.target.value || undefined) as SortConfig['locale'] })}>
              <option value="">{label('sort.auto')}</option>
              <option value="ja">{label('sort.ja')}</option>
              <option value="en">{label('sort.en')}</option>
            </select>
            <label><input disabled={!!level.format} type="checkbox" checked={!!level.caseSensitive}
              onChange={e => update({ caseSensitive: e.target.checked })} /> {label('filter.case')}</label>
          </div>
          {!level.format && level.mode === 'date' && <DateComparison locale={locale} system={level.dateSystem}
            onChange={dateSystem => update({ dateSystem })} />}
          {!level.format && level.mode !== 'number' && level.mode !== 'date' &&
            <TextComparison locale={locale} value={level.normalize} onChange={normalize => update({ normalize })} />}
          <textarea disabled={!!level.format} aria-label={label('sort.custom')} placeholder={label('sort.custom')} rows={3}
            value={level.customOrder?.join('\n') ?? ''}
            onChange={e => update({ customOrder: e.target.value ? e.target.value.split('\n') : undefined })} />
        </fieldset>
      )}
    </>
  );
}
