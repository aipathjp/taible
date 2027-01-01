import { useEffect, useMemo, useState } from 'react';
import type { CellValue } from '@ai-path/tb-core';
import { filterDateKey } from '@ai-path/tb-data';
import type { ColumnFacet } from './controller.js';
import { uiText, type Locale } from './i18n.js';

const PAGE_SIZE = 50;
const searchable = (text: string) => text.normalize('NFKC').toLowerCase();

interface ValueProps {
  locale?: Locale;
  facets: readonly ColumnFacet[];
  dateColumn: boolean;
  selected: ReadonlySet<CellValue>;
  onChange: (next: Set<CellValue>) => void;
  query: string;
}

interface Entry {
  label: string;
  ordinal: number;
  count: number;
  values: CellValue[];
  path?: string;
  testId: string;
}

/** Drill down one calendar level at a time, retaining blank and non-date entries at the root. */
export function FilterValues({ locale, facets, dateColumn, selected, onChange, query }: ValueProps) {
  const [requestedPage, setPage] = useState(0);
  useEffect(() => setPage(0), [query]);
  const [path, setPath] = useState<string>();
  const blank = uiText(locale, 'filter.blank');
  const choices = useMemo(() => {
    const occurrences = new Map<string, number>();
    return facets.map(facet => {
      const label = facet.label || blank;
      const ordinal = (occurrences.get(label) ?? 0) + 1;
      occurrences.set(label, ordinal);
      const date = filterDateKey(dateColumn ? facet.value : facet.label);
      return { ...facet, text: label, ordinal, search: searchable(label), date };
    });
  }, [facets, blank, dateColumn]);
  const hasDates = useMemo(() => choices.some(choice => choice.date), [choices]);
  const { entries, matches } = useMemo(() => {
    const term = searchable(query.trim());
    const matches: CellValue[] = [];
    const groups = new Map<string, Entry>();
    const single: Entry[] = [];
    for (const f of choices) {
      if (path && !f.date?.startsWith(path)) continue;
      if (!f.search.includes(term)) continue;
      matches.push(f.value);
      if (path !== undefined && f.date) {
        const key = f.date.slice(0, path ? path.length + 3 : 4);
        let group = groups.get(key);
        if (!group) {
          group = { label: key, count: 0, values: [], ordinal: 1, testId: 'lattica-filter-date-' + key,
            path: key.length < 10 ? key : undefined };
          groups.set(key, group);
        }
        group.values.push(f.value);
        group.count += f.count;
      } else {
        single.push({ label: f.text, count: f.count, values: [f.value], ordinal: f.ordinal,
          testId: 'lattica-filter-opt-' + (f.label || '(blank)') });
      }
    }
    const entries = [...groups.values()].sort((a, b) => a.label.localeCompare(b.label)).concat(single);
    return { entries, matches };
  }, [choices, query, path]);
  const pages = Math.ceil(entries.length / PAGE_SIZE);
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const toggle = (values: CellValue[], checked: boolean) => {
    const next = new Set(selected);
    for (const value of values) {
      if (checked) next.add(value);
      else next.delete(value);
    }
    onChange(next);
  };
  const visit = (next?: string) => {
    setPath(next);
    setPage(0);
  };
  return (
    <>
      <div className="tb-f-row">
        <button type="button" disabled={!matches.length} onClick={() => toggle(matches, true)}>
          {uiText(locale, 'filter.all')}
        </button>
        <button type="button" disabled={!matches.length} onClick={() => toggle(matches, false)}>
          {uiText(locale, 'filter.none')}
        </button>
        {query.trim() && <button type="button" disabled={!matches.length} onClick={() => onChange(new Set(matches))}>
          {uiText(locale, 'filter.only')}
        </button>}
        <span role="status">{uiText(locale, 'filter.count', { selected: selected.size, total: choices.length })}</span>
      </div>
      {hasDates && <div className="tb-f-row">
        <button type="button" onClick={() => visit(path === undefined ? '' : undefined)}>
          {uiText(locale, path === undefined ? 'filter.calendar' : 'filter.list')}
        </button>
        {path && <button type="button" onClick={() => visit(path.length === 7 ? path.slice(0, 4) : '')}>
          ← {path}
        </button>}
      </div>}
      <div className="tb-f-choices" key={page + '/' + path}>
        {!entries.length && <span>{uiText(locale, 'filter.empty')}</span>}
        {entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(entry => {
          const checked = entry.values.every(v => selected.has(v));
          const partial = !checked && entry.values.some(v => selected.has(v));
          return (
            <div className="tb-f-row" key={entry.label + '/' + entry.ordinal + '/' + entry.testId}>
              <label>
                <input type="checkbox" data-testid={entry.testId} checked={checked}
                  ref={input => { if (input) input.indeterminate = partial; }}
                  onChange={event => toggle(entry.values, event.target.checked)} />
                <span>{entry.label}</span>
                {entry.ordinal > 1 && <small>#{entry.ordinal}</small>}
                <span>{entry.count}</span>
              </label>
              {entry.path && <button type="button" aria-label={uiText(locale, 'filter.expand', { date: entry.path })}
                onClick={() => visit(entry.path)}>›</button>}
            </div>
          );
        })}
      </div>
      {pages > 1 && <div className="tb-f-row">
        <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>{uiText(locale, 'filter.previous')}</button>
        <span>{page + 1} / {pages}</span>
        <button type="button" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>{uiText(locale, 'filter.next')}</button>
      </div>}
    </>
  );
}
