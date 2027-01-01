import type { DatePeriod } from './auto-filter.js';

export type DateSystem = 'excel1900' | 'excel1904' | 'gregorian';

const dayMs = 86_400_000;

/**
 * Civil calendar key used by date filtering, date grouping and sorting.
 * Accepts Gregorian YYYY-MM-DD (also Y/M/D and Y.M.D with a four-digit
 * year) and Excel 1900 date serials. The fictitious 1900-02-29 is invalid.
 * Never parse locale-dependent dates or shift days by a UTC offset.
 */
export function filterDateKey(value: unknown, system: DateSystem = 'excel1900'): string | null {
  if (typeof value === 'number') {
    if (system === 'gregorian') return null;
    const day = Math.floor(value);
    if (system === 'excel1904') {
      return day >= 0 && day <= 2_957_003 ? new Date(Date.UTC(1904, 0, 1) + day * dayMs).toISOString().slice(0, 10) : null;
    }
    if (!(day >= 0 && day <= 2_958_465) || day === 60) return null;
    return new Date(Date.UTC(1899, 11, 31) + (day > 60 ? day - 1 : day) * dayMs).toISOString().slice(0, 10);
  }
  if (typeof value !== 'string' || value.length > 10) return null;
  const parts = /^([1-9]\d{3})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(value);
  if (!parts) return null;
  const year = Number(parts[1]), month = Number(parts[3]), day = Number(parts[4]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** Use the local calendar for "today" and UTC arithmetic for whole-day
 * comparisons. A fixed reference date can be supplied for reproducible views. */
export function periodTest(period: DatePeriod, today?: string, fiscalStart = 1): (date: string) => boolean {
  const now = new Date();
  const key = today ?? [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  if (typeof key !== 'string' || filterDateKey(key) !== key) throw new TypeError('Invalid reference date');
  const reference = new Date(key + 'T00:00:00Z');
  const year = reference.getUTCFullYear(), month = reference.getUTCMonth();
  const time = reference.getTime();
  const first = fiscalStart - 1;
  let start: number, end: number;
  if (period === 'yearToDate') {
    start = Date.UTC(year, first > month ? first - 12 : first, 1);
    end = time + dayMs;
  } else if (period === 'yesterday' || period === 'today' || period === 'tomorrow') {
    start = time + (period === 'yesterday' ? -1 : period === 'today' ? 0 : 1) * dayMs;
    end = start + dayMs;
  } else {
    const offset = period.startsWith('last') ? -1 : period.startsWith('next') ? 1 : 0;
    if (period.endsWith('Week')) {
      start = time + (offset * 7 - (reference.getUTCDay() + 6) % 7) * dayMs;
      end = start + 7 * dayMs;
    } else {
      const length = period.endsWith('Month') ? 1 : period.endsWith('Quarter') ? 3 : 12;
      const fromMonth = first + (Math.floor((month - first) / length) + offset) * length;
      start = Date.UTC(year, fromMonth, 1);
      end = Date.UTC(year, fromMonth + length, 1);
    }
  }
  return date => {
    const day = Date.parse(date);
    return day >= start && day < end;
  };
}
