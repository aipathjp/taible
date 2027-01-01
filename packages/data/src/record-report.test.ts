import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordReport, type RecordPageRequest, type RecordReportScope } from './record-report.js';
import { recordConnection, RecordWindow, requestRecords, TemporaryRecordError } from './record-network.js';
import type { StoredRecord } from './record-ledger.js';

const scope: RecordReportScope = {
  scope: 'tenant.actor.roles1', revision: 3, connection: 'stock', fields: ['area', 'item', 'qty'],
  complete: true, period: '2026-01', row: 'area', column: 'item', measure: 'qty', missing: 'omit',
  fingerprint: input => input,
};
const records: StoredRecord[] = [
  { key: 'a', revision: 1, deletedAt: null, values: { area: 'A', item: 'X', qty: 5, secret: true } },
  { key: 'b', revision: 2, deletedAt: null, values: { area: 'B', item: 'X', qty: 10 } },
  { key: 'c', revision: 3, deletedAt: null, values: { area: 'A', item: 'Y', qty: 8 } },
  { key: 'd', revision: 4, deletedAt: null, values: { area: 'A', item: 'X', qty: 1 } },
  { key: 'e', revision: 5, deletedAt: null, values: {} },
  { key: 'f', revision: 6, deletedAt: null, values: { qty: null, area: 'B' } },
  { key: 'g', revision: 7, deletedAt: 1, values: { area: 'A', item: 'X', qty: 100 } },
];
const request: RecordPageRequest = {
  query: { sort: [{ field: 'qty', direction: 'desc' }] }, offset: 0, limit: 2,
};

describe('record reports', () => {
  it('shares a version, typed query and filtered source across page, subtotals, total and every drill', () => {
    const report = recordReport(records, scope, request);
    const { page, details } = report;
    expect(page.rows.map(r => r.key)).toEqual(['b', 'c']);
    expect(page.page.sum).toBe(18);
    expect(page.matched).toEqual({ count: 4, sum: 24, missing: 2 });
    expect(details(page.stamp)).toHaveLength(6);
    expect(details(page.stamp).some(r => 'secret' in r.values)).toBe(false);
    for (const { count, sum, missing, ...slice } of [page.matched, ...page.groups]) {
      const source = details(page.stamp, slice);
      expect(source).toHaveLength(count + missing);
      expect(source.reduce((n, r) => n + Number(r.values.qty ?? 0), 0)).toBe(sum);
    }
    const other = recordReport(records, { ...scope, missing: 'zero' }, request);
    expect(other.page.matched.count).toBe(6);
    expect(() => other.details(page.stamp)).toThrow();
    const zero = recordReport(records, scope, { ...request, query: { filters: [{ field: 'area', filter: { values: [] } }] } });
    expect(zero.page.rows).toHaveLength(0);
    expect(zero.page.matched.sum).toBe(0);
  });

  it('counts authorized facet candidates across all pages, retaining other filters and typed blanks', () => {
    const query = { filters: [
      { field: 'area', filter: { values: ['A'] } }, { field: 'item', filter: { values: ['X'] } },
    ] };
    const { page } = recordReport(records, scope, { query, offset: 0, limit: 1 });
    expect(page.rows).toHaveLength(1);
    expect(page.facets).toEqual({
      row: [{ value: 'A', count: 2 }, { value: 'B', count: 1 }],
      column: [{ value: 'X', count: 2 }, { value: 'Y', count: 1 }],
    });
    const changed = recordReport(records.slice(1), { ...scope, revision: 4 }, { ...request, query }).page;
    expect(changed.stamp).not.toBe(page.stamp);
    expect(changed.facets.row).toEqual([{ value: 'B', count: 1 }, { value: 'A', count: 1 }]);
    const typed = records.map((item, index) => ({ ...item, values: { ...item.values, area: [0, '0', false, '', null, null, 0][index]! } }));
    const { facets } = recordReport(typed, scope, { ...request, query: {} }).page;
    expect(facets.row.map(item => item.value)).toEqual([0, '0', false, '', null]);
    expect(facets.row.at(-1)?.count).toBe(2);
    const empty = recordReport([], scope, request).page.facets;
    expect(empty).toEqual({ row: [], column: [] });
    expect(() => recordReport(records, { ...scope, column: 'secret' }, request)).toThrow();
  });

  it('distinguishes matching rows from page targets and checks exclusions, locks, duplicates and access revisions', () => {
    const report = recordReport(records, scope, request);
    const { stamp, pageStamp } = report.page;
    const all = { mode: 'all', stamp, excluded: ['a', 'a'] } as const;
    const page = { mode: 'page', stamp: pageStamp, excluded: ['b'] } as const;
    const targets = report.targets(all, r => r.key !== 'b');
    expect(targets).toMatchObject({ duplicates: 1, excluded: 1, locked: 1 });
    expect(targets.rows.map(row => row.key)).toEqual(['c', 'd', 'e', 'f']);
    expect(report.targets(page, () => true).rows.map(r => r.key)).toEqual(['c']);
    expect(() => report.targets({ ...page, excluded: ['d'] }, () => true)).toThrow();
    const next = recordReport(records, scope, { ...request, offset: 2 });
    expect(next.targets(all, () => true).rows).toHaveLength(5);
    expect(() => next.targets(page, () => true)).toThrow();
    const partial = recordReport(records, { ...scope, complete: false }, request);
    expect(partial.page.complete).toBe(false);
    expect(() => partial.targets(all, () => true)).toThrow();
    for (const patch of [{ revision: 4 }, { scope: 'other' }, { connection: 'new' }, { period: '2026-02' }]) {
      const view = recordReport(records, { ...scope, ...patch }, request);
      expect(() => view.targets(all, () => true)).toThrow();
    }
    expect(() => recordReport(records, scope, { ...request, limit: 251 })).toThrow();
    expect(() => recordReport(records, { ...scope, measure: 'secret' }, request)).toThrow();
    expect(() => recordReport(records, scope, { ...request, offset: -1 })).toThrow();
    expect(() => recordReport([...records, records[0]!], scope, request)).toThrow();
    expect(() => recordReport(records, scope, { ...request, query: { sort: [{ field: 'secret', direction: 'asc' }] } })).toThrow();
  });
});

describe('registered record connections', () => {
  afterEach(() => vi.useRealTimers());
  it('never invokes an unknown, unapproved or malformed target', () => {
    const adapter = vi.fn();
    const registry = new Map([['orders', adapter]]);
    const allowed = (_: string, operation: string) => operation === 'read';
    expect(() => recordConnection(registry, { connection: 'other' }, 'read', allowed)()).toThrow();
    expect(() => recordConnection(registry, { connection: 'orders' }, 'save', allowed)()).toThrow();
    const extra = { connection: 'orders', url: 'arbitrary' };
    expect(() => recordConnection(registry, extra, 'read', allowed)()).toThrow();
    expect(adapter).not.toHaveBeenCalled();
    recordConnection(registry, { connection: 'orders' }, 'read', allowed)();
    expect(adapter).toHaveBeenCalledOnce();
  });

  it('invalidates both pending and cached data on a scope change', async () => {
    const window = new RecordWindow<number>();
    const a = window.load('a', async () => 1);
    const b = window.load('b', async () => { throw new Error(); });
    const c = window.load('c', async () => 3);
    expect(await Promise.all([a, b, c])).toEqual([undefined, undefined, 3]);
    expect(window.read('a')).toBeUndefined();
    expect(window.read('c')).toBe(3);
    window.clear();
    expect(window.read('c')).toBeUndefined();
    await expect(window.load('d', async () => { throw new Error('denied'); })).rejects.toThrow('denied');
  });

  const policy = { attempts: 3, timeoutMs: 1000, mode: 'read' } as const;
  it('bounds time and attempts and never retries permanent failures or non-idempotent writes', async () => {
    const temporary = vi.fn(async () => { throw new TemporaryRecordError(); });
    const terminal = vi.fn(async () => { throw new Error('denied'); });
    await expect(requestRecords(terminal, policy)).rejects.toThrow('denied');
    expect(terminal).toHaveBeenCalledOnce();
    await expect(requestRecords(temporary, { ...policy, mode: 'write' })).rejects.toThrow();
    expect(temporary).toHaveBeenCalledOnce();
    await expect(requestRecords(temporary, { ...policy, attempts: 1 })).rejects.toThrow();
    for (const invalid of [0, -1, 6, 1.2, Infinity]) {
      await expect(requestRecords(temporary, { ...policy, attempts: invalid })).rejects.toThrow(RangeError);
    }
    for (const invalid of [0, -1, 120001, 1.2]) {
      await expect(requestRecords(temporary, { ...policy, timeoutMs: invalid })).rejects.toThrow(RangeError);
    }
    for (const invalid of [0.1, -1, 60001]) {
      await expect(requestRecords(async () => { throw new TemporaryRecordError(invalid); }, policy)).rejects.toThrow();
    }
    vi.useFakeTimers();
    const timeout = expect(requestRecords(() => new Promise(() => {}), policy)).rejects.toThrow('interrupted');
    await vi.advanceTimersByTimeAsync(1001);
    await timeout;
  });

  it('honors server backoff, retries only safe requests, and releases timers on cancellation', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let n = 0;
    const request = requestRecords(async () => {
      if (++n <= 2) throw new TemporaryRecordError(n === 1 ? 2000 : 0);
      return 'ok';
    }, { ...policy, mode: 'deduplicated-write', signal: controller.signal });
    await vi.advanceTimersByTimeAsync(1999);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(n).toBe(2);
    await vi.advanceTimersByTimeAsync(501);
    expect(await request).toBe('ok');
    const interrupted = expect(requestRecords(async () => { throw new TemporaryRecordError(); },
      { ...policy, signal: controller.signal })).rejects.toThrow('interrupted');
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();
    await interrupted;
    await expect(requestRecords(async () => 1, { ...policy, signal: controller.signal })).rejects.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });
});
