import type { CellPadding, ColumnDef, VerticalAlign } from '@ai-path/tb-core';

export type CellLayoutOptions = Pick<ColumnDef, 'cellPadding' | 'verticalAlign'>;
export type CellLayoutTheme = CellLayoutOptions & { cellPaddingX: number };

/** Resolved insets for a single text box, with coordinates in CSS pixels. */
export interface CellTextLayout extends Required<CellPadding> {
  readonly verticalAlign: VerticalAlign;
}

const sides = new Set(['top', 'right', 'bottom', 'left']);

/** Also used for untrusted design JSON. Never evaluate a supplied getter. */
export function isCellPadding(value: unknown): value is CellPadding {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !sides.has(key)) return false;
    const field = Object.getOwnPropertyDescriptor(value, key)!;
    if (!field.enumerable || !Number.isFinite(field.value) || field.value < 0 || field.value > 256) return false;
  }
  return true;
}

export function isVerticalAlign(value: unknown): value is VerticalAlign {
  return value === 'middle' || value === 'top' || value === 'bottom';
}

export function checkCellLayout(options: CellLayoutOptions): void {
  if (options.cellPadding !== undefined && !isCellPadding(options.cellPadding)) {
    throw new RangeError('Cell padding must contain only finite side lengths between 0 and 256 pixels');
  }
  if (options.verticalAlign !== undefined && !isVerticalAlign(options.verticalAlign)) {
    throw new TypeError('Expected top, middle or bottom for vertical alignment');
  }
}

/**
 * Themes and column definitions are checked when installed. Only dynamic
 * cell metadata needs validating here. Leave the legacy text path allocation
 * free when no layer specifies placement.
 */
export function resolveCellLayout(
  theme: CellLayoutTheme,
  column?: CellLayoutOptions,
  cell?: CellLayoutOptions | null,
): CellTextLayout | undefined {
  if (cell) checkCellLayout(cell);
  const a = cell?.cellPadding;
  const b = column?.cellPadding;
  const c = theme.cellPadding;
  const verticalAlign = cell?.verticalAlign ?? column?.verticalAlign ?? theme.verticalAlign;
  if (!a && !b && !c && verticalAlign === undefined) return undefined;
  return {
    top: a?.top ?? b?.top ?? c?.top ?? 0,
    right: a?.right ?? b?.right ?? c?.right ?? theme.cellPaddingX,
    bottom: a?.bottom ?? b?.bottom ?? c?.bottom ?? 0,
    left: a?.left ?? b?.left ?? c?.left ?? theme.cellPaddingX,
    verticalAlign: verticalAlign ?? 'middle',
  };
}

/**
 * Place a line or a wrapped block inside the inset rectangle. Oversized
 * blocks start at the top, preserving their first line. Saturating each
 * inset keeps the result inside the cell even for a one-pixel column.
 */
export function textBlock(
  rect: { x: number; y: number; width: number; height: number },
  layout: CellTextLayout,
  blockHeight: number,
) {
  const left = Math.min(rect.width, layout.left);
  const top = Math.min(rect.height, layout.top);
  const width = Math.max(0, rect.width - left - layout.right);
  const available = Math.max(0, rect.height - top - layout.bottom);
  const height = Math.min(blockHeight, available);
  const factor = layout.verticalAlign === 'top' ? 0 : layout.verticalAlign === 'bottom' ? 1 : 0.5;
  return { x: rect.x + left, y: rect.y + top + (available - height) * factor, width, height };
}

/** Match the built-in numeric renderer where no alignment is specified. */
export function textAlignment(type: string | undefined, align: ColumnDef['align']) {
  return align ?? (type === 'number' || type === 'numeric' ? 'right' : 'left');
}
