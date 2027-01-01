import { expect, it } from 'vitest';
import { AsyncRowModel, type RowBlock } from './index.js';

const scope = { scope: 'current', version: 'v4' };
const matched = { count: 5, sum: 15, facets: [{ value: 'A', count: 3 }, { value: 'B', count: 2 }] };
function page(offset: number): RowBlock<number> {
  return {
    total: 5, rows: [1, 2, 3, 4, 5].slice(offset, offset + 2),
    report: { ...scope, offset, matched: structuredClone(matched) },
  };
}

it('separates the ordered, retained cache from the immutable result across repeated reads and eviction', async () => {
  const opts = { ...scope };
  const source = page(2);
  const model = new AsyncRowModel({
    reportScope: opts, blockSize: 2, maxCachedBlocks: 2,
    fetcher: async offset => offset === 2 ? source : page(offset),
  });
  opts.scope = 'other';
  expect(model.getMatchedSummary()).toBeNull();
  const loading = model.ensureRange(2, 2);
  expect(model.getMatchedSummary()).toBeNull();
  await loading;
  Object.assign(source.report!.matched!.facets[0]!, { count: 32 });
  expect(Object.isFrozen(model.getMatchedSummary()!.facets[0])).toBe(true);
  await model.ensureRange(0, 0);
  expect(model.getMatchedSummary()).toEqual(matched);
  const cache = model.getCachedRows();
  expect(cache).toEqual([1, 2, 3, 4]);
  cache.length = 0;
  await model.ensureRange(4, 4);
  expect(model.getCachedRows()).toEqual([1, 2, 5]);
  expect(model.getStats().fetchedRows).toBe(5);
  await model.ensureRange(0, 0);
  expect(model.getMatchedSummary()).toEqual(matched);
  model.invalidate();
  expect(model.getMatchedSummary()).toBeNull();
  expect(model.getCachedRows()).toEqual([]);
});

it('accepts explicit partial reports and an empty complete result without inventing a total', async () => {
  const model = new AsyncRowModel({
    reportScope: scope, blockSize: 2,
    fetcher: async offset => ({ ...page(offset), report: { ...scope, offset, matched: null } }),
  });
  await model.ensureRange(0, 3);
  expect(model.getMatchedSummary()).toBeNull();
  expect(model.getCachedRows()).toEqual([1, 2, 3, 4]);
  const empty = new AsyncRowModel({
    reportScope: scope,
    fetcher: async offset => ({ total: 0, rows: [], report: { ...scope, offset, matched: { count: 0, sum: 0, facets: [] } } }),
  });
  await empty.ensureRange(0, 0);
  expect(empty.getMatchedSummary()).toEqual({ count: 0, sum: 0, facets: [] });
  expect(new AsyncRowModel({ fetcher: async () => page(0) }).getMatchedSummary()).toBeNull();
});

it('requires exact scope, offset, page length and consistent complete facets, retiring a failed aggregate until refresh', async () => {
  for (const bad of [{ ...scope, scope: '' }, { ...scope, version: 'x'.repeat(1025) }, { ...scope, version: 3 as never }]) {
    expect(() => new AsyncRowModel({ reportScope: bad, fetcher: async () => page(0) })).toThrow(TypeError);
  }
  const good = page(2);
  const corrupt = (props: Partial<typeof matched>) => ({ ...good, report: { ...good.report!, matched: { ...matched, ...props } } });
  const invalid: RowBlock<number>[] = [
    { ...good, report: undefined }, { ...good, rows: [3] },
    { ...good, report: { ...good.report!, scope: 'old' } },
    { ...good, report: { ...good.report!, version: 'new' } },
    { ...good, report: { ...good.report!, offset: 1 } },
    { ...good, total: 6 },
    { ...good, report: { ...good.report!, matched: null } },
    corrupt({ count: 4 }), corrupt({ sum: 60 }), corrupt({ sum: Infinity }),
    corrupt({ facets: [{ value: 'C', count: 5 }] }), corrupt({ facets: [{ value: 'A', count: 4 }] }),
    corrupt({ facets: [{ value: 'A', count: 4 }, { value: 'A', count: 1 }] }),
  ];
  for (const bad of [{ value: '', count: 5 }, { value: 'A', count: 0 }, { value: 'A', count: 1.5 }]) {
    invalid.push(corrupt({ facets: [bad] }));
  }
  for (const block of invalid) {
    let bad = true;
    const model = new AsyncRowModel({ reportScope: scope, blockSize: 2,
      fetcher: async offset => offset === 2 && bad ? block : page(offset) });
    await model.ensureRange(0, 0);
    expect(model.getMatchedSummary()).toEqual(matched);
    await expect(model.ensureRange(2, 2)).rejects.toThrow(TypeError);
    expect(model.getCachedRows()).toEqual([1, 2]);
    bad = false;
    await model.ensureRange(2, 2);
    expect(model.getMatchedSummary()).toBeNull();
    model.invalidate();
    await model.ensureRange(2, 2);
    expect(model.getMatchedSummary()).toEqual(matched);
  }
});

it('cannot admit a late page or summary from a retired generation', async () => {
  let resolve!: (block: RowBlock<number>) => void;
  const delayed = new Promise<RowBlock<number>>(accept => { resolve = accept; });
  const model = new AsyncRowModel({
    reportScope: scope, blockSize: 2, fetcher: async offset => offset === 0 ? delayed : page(offset),
  });
  const loading = model.ensureRange(0, 0);
  model.invalidate();
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  await model.ensureRange(2, 2);
  resolve({ ...page(0), report: undefined });
  await delayed;
  expect(model.getMatchedSummary()).toEqual(matched);
  expect(model.getCachedRows()).toEqual([3, 4]);
});
