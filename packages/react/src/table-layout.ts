import { assessGridHeight } from './render-budget.js';
import { bodyScrollHeight } from './body-scroll.js';
import { summaryBandHeight, visibleRowStrips } from './geometry.js';
import { frameInset } from './surface.js';
import { uiText } from './i18n.js';
import type { GridController } from './controller.js';
import type { LatticaGridProps } from './LatticaGrid.js';
import { rowTarget, selectionWidth, type RowControls, type RowKey, type RowTarget } from './row-controls.js';
import type { GridTheme } from './theme.js';

interface TableSize {
  width: number;
  height: number;
}

/** Rails are outside the data grid, so they never consume a column or scroll with its contents. */
export function tableLayout(
  props: LatticaGridProps,
  controls: RowControls,
  theme: GridTheme,
  measured: TableSize | null,
  measuredStatusHeight: number,
) {
  const geom = props.controller.geometry();
  const gutter = props.showRowNumbers === false ? 0 : geom.rowHeaderWidth;
  const left = selectionWidth(controls.selection);
  const { actions = [], onRequestAdd, actionWidth, labels } = controls;
  const buttonWidth = (s: string) => Math.ceil(Array.from(s).length * theme.fontSize + 2 * theme.cellPaddingX + 8);
  const add = labels?.add ?? uiText(props.locale, 'row.add');
  const actionsWidth = actions.reduce((w, item) => w + buttonWidth(item.label), 0);
  const natural = Math.max(actionsWidth, onRequestAdd ? buttonWidth(add) : 0);
  const desired = actionWidth ?? natural;
  if (actionWidth !== undefined && (!Number.isFinite(actionWidth) || actionWidth <= 0)) {
    throw new RangeError('Row action width must be positive');
  }
  const content = props.autoSize === 'content';
  const fill = !content && !!props.fill;
  const inset = frameInset(theme.borderRadius);
  // ResizeObserver reports the content box, already excluding the inset.
  const width = fill && measured ? measured.width :
    (content ? props.maxWidth ?? Infinity : props.width ?? 640) - 2 * inset;
  const compact = desired < natural || desired > (width - left) * 0.35;
  const right = natural === 0 ? 0 : compact ? Math.min(desired, 44) : desired;
  const gridWidth = Math.max(1, Math.min(
    width - left - right,
    content ? geom.colSizes.getTotalSize() + gutter : Infinity,
  ));

  const statusLineHeight = theme.fontSize + 12;
  const statusHeight = controls.selection ? Math.max(measuredStatusHeight, statusLineHeight) : 0;
  const bodyHeight = geom.colHeaderHeight + geom.rowSizes.getTotalSize() + summaryBandHeight(geom);
  const fixedHeight = (fill && measured?.height) || (props.height || 400) - 2 * inset;
  const capped = bodyScrollHeight(geom, props.bodyScroll);
  const height = capped !== undefined ? capped + statusHeight
    : content ? Math.min(bodyHeight + statusHeight, (props.maxHeight ?? Infinity) - 2 * inset)
    : props.autoHeight ? bodyHeight + statusHeight : fixedHeight;
  const budget = props.renderBudget && (content || props.autoHeight || props.bodyScroll)
    ? assessGridHeight(geom, gridWidth, props.renderBudget) : undefined;
  const gridHeight = Math.max(1, Math.min(height - statusHeight, budget?.effectiveHeight ?? height));
  return {
    fill, left, right, add, compact, statusLineHeight, gridWidth, gridHeight,
    inset, width: left + gridWidth + right + 2 * inset, height: gridHeight + statusHeight + 2 * inset,
  };
}

interface ControlStrip {
  key: string;
  target: RowTarget;
  top: number;
  height: number;
}

/** Clip partial rows at both frozen and summary bands. Leave expanded detail space empty. */
export function controlStrips(
  controller: GridController,
  keys: readonly RowKey[],
  scrollTop: number,
  gridHeight: number,
  fontSize: number,
): ControlStrip[] {
  const geom = controller.geometry();
  const bottom = gridHeight - summaryBandHeight(geom);
  const frozenSize = geom.rowSizes.getOffset(Math.min(geom.frozenRows, geom.rowSizes.getCount()));
  const strips: ControlStrip[] = [];
  for (const strip of visibleRowStrips(geom, scrollTop, gridHeight)) {
    const target = rowTarget(controller, keys, strip.row);
    if (!target) continue;
    const first = geom.colHeaderHeight + (strip.row < geom.frozenRows ? 0 : frozenSize);
    const top = Math.max(first, strip.top);
    const rowHeight = strip.height - (controller.isDetailExpanded(strip.row) ? controller.getDetailHeight() : 0);
    const end = Math.min(bottom, strip.top + rowHeight);
    // Skip a sliver with no room even for one glyph. It must not receive keyboard focus.
    if (end - top < Math.min(rowHeight, fontSize + 2)) continue;
    // Remount a control if the row under a pending pointer/keyboard action changes.
    const key = `${target.row}/${target.physicalRow}/${typeof target.key}/${target.key}`;
    strips.push({ key, target, top, height: end - top });
  }
  return strips;
}
