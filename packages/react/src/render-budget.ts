import { summaryBandHeight, type GridGeometry } from './geometry.js';

export interface RenderBudget {
  maxRows: number;
  maxHeight: number;
  /** Estimated RGBA bytes at one device pixel per CSS pixel. */
  maxBytes: number;
}

export function constrainRenderBudget(maximum: RenderBudget, requested: Partial<RenderBudget> = {}): RenderBudget {
  const keys = ['maxRows', 'maxHeight', 'maxBytes'] as const;
  const result = {} as RenderBudget;
  for (const input of [maximum, requested]) {
    const descriptors = Object.getOwnPropertyDescriptors(input);
    if (Reflect.ownKeys(input).some(key => !keys.includes(key as keyof RenderBudget))) throw new TypeError('Unknown render limit');
    for (const key of keys) {
      const field = descriptors[key];
      if (input === requested && !field) continue;
      const value = field?.value as number;
      if (!Number.isSafeInteger(value) || value < 1 || (input === requested && value > maximum[key])) {
        throw new RangeError('Render limit exceeds policy');
      }
      result[key] = value;
    }
  }
  return result;
}

/** Constant-space full-height projection. A viewport retains its pinned rows
 * and one scrollable row even if a host sets a smaller soft budget. */
export function assessGridHeight(geom: GridGeometry, width: number, limits: RenderBudget) {
  const { maxRows, maxHeight, maxBytes } = constrainRenderBudget(limits);
  const { rowSizes } = geom;
  const rows = rowSizes.getCount();
  const fixed = geom.colHeaderHeight + summaryBandHeight(geom);
  const height = fixed + rowSizes.getTotalSize();
  const stride = Math.max(1, Math.ceil(width)) * 4;
  const bytes = Math.ceil(height) * stride;
  const reasons: (keyof RenderBudget)[] = [];
  if (rows > maxRows) reasons.push('maxRows');
  if (height > maxHeight) reasons.push('maxHeight');
  if (bytes > maxBytes) reasons.push('maxBytes');
  const minimum = fixed + rowSizes.getOffset(Math.min(rows, geom.frozenRows + 1));
  const bound = Math.min(fixed + rowSizes.getOffset(Math.min(rows, maxRows)), maxHeight, Math.floor(maxBytes / stride));
  return { rows, height, bytes, reasons, effectiveHeight: Math.max(minimum, bound), minimumExceeded: minimum > bound };
}
