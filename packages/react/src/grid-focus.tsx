import { columnIndexToLabel, toA1, type HeaderLayout } from '@ai-path/tb-core';
import { cellAria, rowAria } from './aria.js';
import { checkboxChecked, parseBarValue } from './cell-types.js';
import type { GridController } from './controller.js';
import type { Rect } from './geometry.js';
import { uiText, type Locale } from './i18n.js';

function accessibleText(controller: GridController, row: number, col: number, locale?: Locale): string {
  const type = controller.getColumnType(col);
  const text = controller.getDisplay(row, col);
  if (type === 'checkbox' || type === 'boolean') {
    return uiText(locale, checkboxChecked(controller.getValue(row, col) ?? text) ? 'grid.checked' : 'grid.unchecked');
  }
  if (type === 'bar') {
    const bar = parseBarValue(text);
    return bar === null ? text : bar.label ?? '';
  }
  return text;
}

/** Cell and editor names share visual coordinates and the physical header
 *  path. Keep values and drafts out of the editor's accessible name. */
export function cellLocation(controller: GridController, layout: HeaderLayout | null, row: number, col: number) {
  const leaf = controller.getPhysicalCol(col);
  const heading = layout?.rows.map(band =>
    band.find(h => h.startLeaf <= leaf && leaf < h.endLeaf)?.label.trim().replace(/\s+/g, ' '),
  ).filter(Boolean).join(' / ') || columnIndexToLabel(col);
  return { row: row + 1, col: col + 1, heading };
}

/** Mirror just the painted selection anchor. Overscan, covered values, edit
 *  drafts and storage keys must never become an accessibility buffer. */
export function gridFocus(
  id: string,
  controller: GridController,
  layout: HeaderLayout | null,
  visibleRect: (row: number, col: number) => Rect | null,
  locale?: Locale,
) {
  const active = controller.getActiveCell();
  const merge = controller.getMerge(active.row, active.col);
  const { row, col } = merge ?? active;
  if (!visibleRect(merge && 'grouped' in merge ? active.row : row, col)) return;

  const text = accessibleText(controller, row, col, locale);
  const label = uiText(locale, 'grid.cell', {
    ...cellLocation(controller, layout, row, col), value: text || uiText(locale, 'filter.blank'),
  });
  const readOnly = !controller.isCellEditable(row, col);
  const { start, end } = controller.selection.getSelectionBounds();
  const description = [
    readOnly && uiText(locale, 'grid.readOnly'),
    (start.row !== end.row || start.col !== end.col) &&
      uiText(locale, 'grid.range', { from: toA1(start), to: toA1(end) }),
  ].filter(Boolean).join(' · ');
  return { id: id + '-cell-' + row + '-' + col, row, col, label, text, readOnly, description };
}

/** A real owned descendant for a canvas grid. No live region: leaving the
 *  grid for a dialog or an editor also ends its announcements. */
export function FocusedRow({ cell }: { cell: NonNullable<ReturnType<typeof gridFocus>> }) {
  return (
    <div {...rowAria(cell.row)} style={{
      position: 'absolute', top: 0, left: 0, width: 1, height: 1, overflow: 'hidden',
      pointerEvents: 'none', clipPath: 'inset(50%)', whiteSpace: 'pre',
    }}>
      <div id={cell.id} {...cellAria(cell.row, cell.col, { selected: true, readonly: cell.readOnly })}
        aria-label={cell.label} aria-description={cell.description || undefined}>{cell.text}</div>
    </div>
  );
}
