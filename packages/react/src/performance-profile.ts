import { checkObject } from './design.js';
import { gridPerformancePresets } from './performance.js';

/** Suggested starting points. A host supplies its own immutable ceilings. */
export const performanceProfiles = Object.freeze({
  small: Object.freeze({
    ...gridPerformancePresets.small, blockSize: 50, maxCachedBlocks: 4, maxConcurrent: 1,
    undoCells: 2_500, undoBytes: 256 * 1024,
  }),
  standard: Object.freeze({
    ...gridPerformancePresets.standard, blockSize: 100, maxCachedBlocks: 8, maxConcurrent: 2,
    undoCells: 10_000, undoBytes: 1024 * 1024,
  }),
  large: Object.freeze({
    ...gridPerformancePresets.large, blockSize: 200, maxCachedBlocks: 12, maxConcurrent: 4,
    undoCells: 25_000, undoBytes: 2560 * 1024,
  }),
});

export type PerformancePreset = keyof typeof performanceProfiles;
export type PerformanceValues = { [F in keyof typeof performanceProfiles.standard]: number };
type ReadLimit = 'blockSize' | 'maxCachedBlocks' | 'maxConcurrent';

export interface PerformancePolicy {
  /** Supply every ceiling, including options that would otherwise inherit a preset. */
  readonly organization: PerformanceValues;
  readonly device?: Partial<PerformanceValues>;
  readonly network?: Partial<Pick<PerformanceValues, ReadLimit>>;
  readonly defaultPreset?: PerformancePreset;
}

export interface PerformanceRequest {
  readonly preset: PerformancePreset;
  /** Explicit values exceeding a ceiling are errors. Presets may be reduced. */
  readonly overrides?: Partial<PerformanceValues>;
}

const sources = ['organization', 'device', 'network'] as const;
export interface PerformanceDifference {
  readonly field: keyof PerformanceValues;
  readonly requested: number;
  readonly effective: number;
  readonly limitedBy: readonly typeof sources[number][];
}

const integer = (min: number, max = Number.MAX_SAFE_INTEGER) => (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const positive = integer(1);
const readRules = { blockSize: positive, maxCachedBlocks: positive, maxConcurrent: positive };
const rules = {
  ...readRules, undoLimit: positive, undoCells: integer(0), undoBytes: integer(0),
  maxCells: integer(0, 1_000_000), chunkSize: integer(1, 10_000), overscan: integer(0, 32),
  timeBudgetMs: (n: unknown) => typeof n === 'number' && n > 0 && n <= 1000,
} satisfies Record<keyof PerformanceValues, (value: unknown) => boolean>;
const fields = Object.keys(rules) as (keyof PerformanceValues)[];
const isPreset = (value: unknown) => typeof value === 'string' && Object.hasOwn(performanceProfiles, value);
function nonempty(input: unknown) {
  checkObject(input, rules);
  return Object.keys(input as object).length > 0;
}

/**
 * Resolve a preview without reading the environment or mutating a grid.
 * Re-resolve against the live policy on approval. Keep policy separate from
 * imported preferences, then spread model and grid into the two constructors.
 * Omit the request to reset to the host's default profile.
 */
export function resolvePerformanceProfile(policy: PerformancePolicy, request?: PerformanceRequest) {
  checkObject(policy, {
    organization: nonempty, device: nonempty, defaultPreset: isPreset,
    network: value => {
      checkObject(value, readRules);
      return Object.keys(value as object).length > 0;
    },
  });
  if (!Object.hasOwn(policy, 'organization') || !fields.every(key => Object.hasOwn(policy.organization, key))) {
    throw new TypeError('Missing performance ceilings');
  }
  const choice = request === undefined ? { preset: policy.defaultPreset ?? 'standard' } : request;
  checkObject(choice, { preset: isPreset, overrides: nonempty });
  if (!Object.hasOwn(choice, 'preset')) throw new TypeError('Missing performance preset');
  const { preset, overrides } = choice;
  const requested = Object.freeze({ ...performanceProfiles[preset], ...overrides });
  const effective = { ...requested };
  const differences: PerformanceDifference[] = [];
  for (const field of fields) {
    const limit = (source: typeof sources[number]) =>
      (policy[source] as Partial<PerformanceValues> | undefined)?.[field] ?? Infinity;
    const value = Math.min(requested[field], ...sources.map(limit));
    if (value === requested[field]) continue;
    if (overrides && Object.hasOwn(overrides, field)) throw new RangeError('Performance limit exceeded for ' + field);
    const limitedBy = Object.freeze(sources.filter(source => limit(source) === value));
    differences.push(Object.freeze({ field, requested: requested[field], effective: value, limitedBy }));
    effective[field] = value;
  }
  const { blockSize, maxCachedBlocks, maxConcurrent, undoCells, undoBytes, ...options } = effective;
  return Object.freeze({
    preset, requested, effective: Object.freeze(effective), differences: Object.freeze(differences),
    model: Object.freeze({ blockSize, maxCachedBlocks, maxConcurrent }),
    grid: Object.freeze({
      ...options, undoBudget: Object.freeze({ maxCells: undoCells, maxBytes: undoBytes }),
    }),
  });
}
