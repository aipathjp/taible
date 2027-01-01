import type { GridMetrics } from '@ai-path/tb-data';
import type { UndoBudget } from '@ai-path/tb-core';
import type { ClipboardMode } from './controller.js';

/** Spread a preset into GridControllerOptions and override individual settings as needed. */
export const gridPerformancePresets = {
  small: { undoLimit: 100, overscan: 4, maxCells: 10_000, chunkSize: 250, timeBudgetMs: 12 },
  standard: { undoLimit: 100, overscan: 2, maxCells: 100_000, chunkSize: 500, timeBudgetMs: 8 },
  large: { undoLimit: 25, overscan: 1, maxCells: 1_000_000, chunkSize: 1_000, timeBudgetMs: 6 },
} as const;

export interface CellPatchLimits {
  /** Reject larger requests before any writes. Maximum 1,000,000. Zero disables nonempty requests. */
  maxCells?: number;
  /** Maximum input cells per undoable transaction, 1–10,000. */
  chunkSize?: number;
  /** Soft time budget between yields, in milliseconds. One cell is always processed atomically. */
  timeBudgetMs?: number;
}

export interface GridPerformanceOptions extends CellPatchLimits {
  /** Maximum history entries (one per transaction), default 100. */
  undoLimit?: number;
  undoBudget?: UndoBudget;
  /** Opt in to anonymous patch counters. */
  metrics?: GridMetrics;
  /** Extra rows and columns on each side of the viewport. Clamped to 0–32, default 2. */
  overscan?: number;
}

export function resolveOverscan(value: number = gridPerformancePresets.standard.overscan): number {
  return Number.isFinite(value) ? Math.min(32, Math.max(0, Math.floor(value))) : gridPerformancePresets.standard.overscan;
}

export function resolvePatchLimits(
  settings: CellPatchLimits,
  defaults: Required<CellPatchLimits> = gridPerformancePresets.standard,
): Required<CellPatchLimits> {
  const maxCells = settings.maxCells ?? defaults.maxCells;
  const chunkSize = settings.chunkSize ?? defaults.chunkSize;
  const timeBudgetMs = settings.timeBudgetMs ?? defaults.timeBudgetMs;
  if (!Number.isSafeInteger(maxCells) || maxCells < 0 || maxCells > 1_000_000) {
    throw new RangeError('maxCells must be an integer from 0 to 1000000');
  }
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 10_000) {
    throw new RangeError('chunkSize must be an integer from 1 to 10000');
  }
  if (!Number.isFinite(timeBudgetMs) || timeBudgetMs <= 0 || timeBudgetMs > 1000) {
    throw new RangeError('timeBudgetMs must be positive and at most 1000');
  }
  return { maxCells, chunkSize, timeBudgetMs };
}

/** A single change in visual coordinates at the start of the request. */
export interface CellPatch {
  readonly row: number;
  readonly col: number;
  readonly text: string;
}

export interface CellPatchProgress {
  readonly total: number;
  readonly applied: number;
  readonly unchanged: number;
  /** Includes duplicates after the first occurrence, invalid coordinates, protected cells and invalid input. */
  readonly rejected: number;
  /** Unprocessed cells. Includes the failing entry if conversion threw. */
  readonly remaining: number;
  readonly chunks: number;
}

export type CellPatchStatus = 'completed' | 'aborted' | 'stale' | 'limit' | 'failed';

export interface CellPatchResult extends CellPatchProgress {
  readonly status: CellPatchStatus;
  /** Some cells have been written and others have not been processed. No automatic rollback. */
  readonly partial: boolean;
  /** Original exception on failure. */
  readonly error?: unknown;
}

export interface CellPatchOptions extends CellPatchLimits {
  /** Defaults to the controller clipboard mode. Use edit only for trusted formula input. */
  mode?: ClipboardMode;
  signal?: AbortSignal;
  /** Called with an independent snapshot after each nonempty input chunk. */
  onProgress?: (progress: CellPatchProgress) => void;
  /** Optional cooperative scheduler. By default a timer yields control to the browser. */
  yieldToHost?: () => void | Promise<void>;
}

export const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
