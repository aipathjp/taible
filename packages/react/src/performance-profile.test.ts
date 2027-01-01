// @vitest-environment node
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AsyncRowModel } from '@ai-path/tb-data';
import {
  GridController, gridPerformancePresets, performanceProfiles, resolvePerformanceProfile, TaibleGrid,
  type PerformancePolicy, type PerformancePreset,
} from './index.js';

const organization = {
  ...performanceProfiles.large, undoLimit: 100, timeBudgetMs: 12, overscan: 4,
};
const live = { organization };

it('retains the existing presets, resets to the host default and is safe for server rendering', () => {
  for (const preset of Object.keys(performanceProfiles) as PerformancePreset[]) {
    const resolved = resolvePerformanceProfile({ ...live, defaultPreset: preset });
    expect(resolved.grid).toMatchObject(gridPerformancePresets[preset]);
    expect(resolved.requested).toEqual(performanceProfiles[preset]);
    expect(resolved.effective).toEqual(resolved.requested);
    expect(resolved.differences).toEqual([]);
    const controller = new GridController({ rowCount: 1, colCount: 1, ...resolved.grid });
    expect(renderToStaticMarkup(createElement(TaibleGrid, { controller }))).toContain('lattica-grid');
  }
  expect(resolvePerformanceProfile(live).preset).toBe('standard');
});

it('reports the tightest ceiling for every reduced value, including ties, without mutating any input', () => {
  const policy = { organization: { ...organization, maxConcurrent: 2, undoCells: 1000 },
    device: { maxConcurrent: 2, undoBytes: 8192, chunkSize: 4 },
    network: { maxConcurrent: 2, blockSize: 30 } };
  const plan = resolvePerformanceProfile(policy, { preset: 'large', overrides: { timeBudgetMs: 0.5, maxCachedBlocks: 3 } });
  expect(plan.model).toEqual({ maxConcurrent: 2, maxCachedBlocks: 3, blockSize: 30 });
  expect(plan.grid).toMatchObject({ timeBudgetMs: 0.5, chunkSize: 4, undoBudget: { maxCells: 1000, maxBytes: 8192 } });
  expect(plan.differences).toContainEqual({
    field: 'maxConcurrent', requested: 4, effective: 2, limitedBy: ['organization', 'device', 'network'],
  });
  expect(plan.differences).toContainEqual({ field: 'blockSize', requested: 200, effective: 30, limitedBy: ['network'] });
  expect(plan.differences).toHaveLength(5);
  policy.network.blockSize = 1;
  expect(plan.effective.blockSize).toBe(30);
  expect(Object.isFrozen(plan.grid.undoBudget)).toBe(true);
  expect(Object.isFrozen(plan.differences[0]!.limitedBy)).toBe(true);
  expect(performanceProfiles.large.blockSize).toBe(200);
});

it('rejects malformed and excessive personal settings, unknown keys, executable fields and missing policy data', () => {
  const getter = vi.fn();
  const invalid = [
    {}, null, { preset: '' }, { preset: 'constructor' }, { preset: 'large', endpoint: 'other' },
    { preset: 'small', overrides: {} }, { preset: 'small', overrides: null },
    { preset: 'large', overrides: Object.defineProperty({}, 'maxCells', { enumerable: true, get: getter }) },
    ...[{ maxConcurrent: 2.1 }, { blockSize: 0 }, { maxCachedBlocks: NaN }, { undoLimit: -1 }, { undoBytes: -1 },
      { undoCells: Number.MAX_SAFE_INTEGER + 1 }, { timeBudgetMs: '' }, { timeBudgetMs: 0 }, { timeBudgetMs: 1001 },
      { maxCells: 1_000_001 }, { overscan: 33 }, { chunkSize: 10_001 }, { metrics: () => {} }, { canEdit: true }]
      .map(overrides => ({ preset: 'small', overrides })),
  ];
  for (const input of invalid) expect(() => resolvePerformanceProfile(live, input as never)).toThrow();
  expect(getter).not.toHaveBeenCalled();
  for (const policy of [{}, { organization: { maxCells: 100 } }, { ...live, device: {} }, { ...live, network: {} },
    { ...live, defaultPreset: 'other' }, { ...live, network: { undoCells: 2 } }, { ...live, send: true }]) {
    expect(() => resolvePerformanceProfile(policy as PerformancePolicy)).toThrow();
  }
  for (const overrides of [{ blockSize: 51 }, { maxCells: 31 }, { undoLimit: 101 }]) {
    expect(() => resolvePerformanceProfile({
      ...live, network: { blockSize: 50 }, device: { maxCells: 30 },
    }, { preset: 'small', overrides })).toThrow(RangeError);
  }
});

it('applies read, patch and undo limits to independent real engines, including zero write capability', async () => {
  const profile = resolvePerformanceProfile(live, { preset: 'standard', overrides: {
    blockSize: 2, maxCachedBlocks: 1, maxConcurrent: 1, maxCells: 3, undoLimit: 1, chunkSize: 1, undoBytes: 80,
  } });
  const sheet = new GridController({ rowCount: 3, colCount: 1, ...profile.grid });
  const patches = [0, 1, 2].map(row => ({ row, col: 0, text: String(row + 1) }));
  const rows = new AsyncRowModel({ ...profile.model, fetcher: async (offset, limit) => ({
    rows: Array.from({ length: limit }, (_, i) => offset + i), total: 4,
  }) });
  await rows.ensureRange(0, 3);
  expect(rows.getCachedRows()).toEqual([2, 3]);
  expect(await sheet.applyCellPatches(patches)).toMatchObject({ applied: 3, chunks: 3 });
  expect(sheet.undo.undoDepth).toBe(1);
  sheet.undoLast();
  expect(sheet.getValue(1, 0)).toBe(2);
  expect(sheet.getValue(2, 0)).toBeNull();
  const disabled = resolvePerformanceProfile({ ...live, device: { maxCells: 0, undoCells: 0, overscan: 0 } });
  const other = new GridController({ rowCount: 3, colCount: 1, ...disabled.grid });
  expect(await other.applyCellPatches(patches)).toMatchObject({ status: 'limit', applied: 0 });
  expect(other.getValue(1, 0)).toBeNull();
});
