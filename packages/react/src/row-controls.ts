import type { GridController } from './controller.js';

/** A stable record identifier, independent of both sort order and physical offsets. */
export type RowKey = string | number;

export interface RowTarget {
  /** Current visual position. */
  readonly row: number;
  readonly physicalRow: number;
  /** Use this identifier for application requests. */
  readonly key: RowKey;
}

export interface RowSelection {
  /** Controlled selection. Replace the set on changes, including external clears. */
  readonly selectedKeys: ReadonlySet<RowKey>;
  readonly onChange: (next: Set<RowKey>) => void;
  /**
   * Unavailable rows are excluded from both header state and bulk changes.
   * Supply a new predicate when permissions outside the grid change.
   */
  readonly isSelectable?: (target: RowTarget) => boolean;
  /** Fixed pixel width outside the data columns. Defaults to 40. */
  readonly width?: number;
}

export interface RowAction {
  readonly id: string;
  readonly label: string;
  readonly visible?: (target: RowTarget) => boolean;
  /** Return null to enable the action. A string disables it and explains why. */
  readonly disabledReason?: (target: RowTarget) => string | null;
  /** Only requests the action. The application owns authorization and persistence. */
  readonly onRequest: (target: RowTarget) => void;
}

/** Optional translations. Row numbers in callbacks are zero based. */
export interface RowControlLabels {
  selectAll?: string;
  selectRow?: (target: RowTarget) => string;
  add?: string;
  actions?: (target: RowTarget) => string;
  summary?: (state: ReturnType<typeof rowSelectionState>) => string;
}

export interface RowControls {
  /** One unique key per physical row, including filtered and collapsed rows. */
  readonly keys: readonly RowKey[];
  readonly selection?: RowSelection;
  readonly actions?: readonly RowAction[];
  /** Width of the end rail in pixels. Narrow tables collapse the actions to a chooser. */
  readonly actionWidth?: number;
  readonly labels?: RowControlLabels;
  /** Available without a target row, including in an empty grid. */
  readonly onRequestAdd?: () => void;
}

/** Validate once when the key or action list changes, never on scroll. */
export function validateRowControls({ keys, actions = [] }: RowControls): void {
  const seen = new Set<RowKey>();
  for (const key of keys) {
    if (typeof key === 'string' ? !key.trim() : !Number.isSafeInteger(key)) {
      throw new TypeError('Row keys must be non-empty strings or safe integers');
    }
    if (seen.has(key)) throw new Error('Duplicate row key');
    seen.add(key);
  }
  const ids = new Set<string>();
  for (const { id, label } of actions) {
    if (!id.trim() || !label.trim()) throw new Error('Row actions require an id and a label');
    if (ids.has(id)) throw new Error('Duplicate row action id');
    ids.add(id);
  }
}

export function selectionWidth(selection?: RowSelection): number {
  if (!selection) return 0;
  const width = selection.width ?? 40;
  if (!Number.isFinite(width) || width <= 0) throw new RangeError('Row selection width must be positive');
  return width;
}

/** While a controlled rows update is pending, never bind new keys to old positions. */
export function rowTarget(controller: GridController, keys: readonly RowKey[], row: number): RowTarget | null {
  if (keys.length !== controller.view.rows.length || !Number.isInteger(row)) return null;
  const physicalRow = controller.getPhysicalRow(row);
  return physicalRow < 0 ? null : { row, physicalRow, key: keys[physicalRow]! };
}

function currentTarget(controller: GridController, keys: readonly RowKey[], target: RowTarget): RowTarget | null {
  const current = rowTarget(controller, keys, target.row);
  return current && current.key === target.key && current.physicalRow === target.physicalRow ? current : null;
}

type SelectionQuery = Pick<RowSelection, 'selectedKeys' | 'isSelectable'>;

/**
 * Header state for all rows in the current view, independently of viewport clipping.
 * A selection outside the view (including other pages) remains under caller control.
 * Recompute on row mapping, key, selection or availability changes, not on scroll.
 */
export function rowSelectionState(
  controller: GridController, keys: readonly RowKey[], selection: RowSelection | SelectionQuery,
) {
  return inspectSelection(controller, keys, selection);
}

/**
 * Recheck the current view and permissions for a bulk operation. Results are
 * ordered as displayed, excluding hidden and unavailable selections. The
 * caller still owns the original selection and authorizes any writes.
 */
export function selectedRowKeys(
  controller: GridController, keys: readonly RowKey[], selection: RowSelection | SelectionQuery,
): RowKey[] {
  if (!selection.selectedKeys.size || keys.length !== controller.view.rows.length) return [];
  validateRowControls({ keys });
  const result: RowKey[] = [];
  inspectSelection(controller, keys, selection, result);
  return result;
}

function inspectSelection(
  controller: GridController, keys: readonly RowKey[], selection: SelectionQuery, result?: RowKey[],
) {
  const { selectedKeys, isSelectable } = selection;
  let selectableCount = 0;
  let selectedCount = 0;
  let hiddenCount = selectedKeys.size;
  const count = keys.length === controller.view.rows.length ? controller.getRowCount() : 0;
  // With no availability restrictions, the mapper already knows the total.
  // Once every selected key is accounted for, no more lookups are needed.
  if (!isSelectable) selectableCount = count;
  for (let row = 0; row < count && (isSelectable || hiddenCount > 0); row++) {
    const target = rowTarget(controller, keys, row)!;
    const selected = selectedKeys.has(target.key);
    if (selected) hiddenCount--;
    if (isSelectable) {
      if (!isSelectable(target)) continue;
      selectableCount++;
    }
    if (selected) {
      selectedCount++;
      result?.push(target.key);
    }
  }
  return {
    visibleCount: count,
    selectableCount,
    /** Selected and eligible in this view. */
    selectedCount,
    unavailableCount: count - selectableCount,
    /** Still selected but no longer eligible in this view. */
    unavailableSelectedCount: selectedKeys.size - hiddenCount - selectedCount,
    /** Selected outside this view, irrespective of eligibility. */
    hiddenCount,
    checked: selectableCount > 0 && selectedCount === selectableCount,
    indeterminate: selectedCount > 0 && selectedCount < selectableCount,
  };
}

/** Return a fresh set for the caller, or null for a stale, blocked or unchanged request. */
export function nextRowSelection(
  controller: GridController,
  keys: readonly RowKey[],
  selection: RowSelection,
  target: RowTarget | 'visible',
  checked: boolean,
): Set<RowKey> | null {
  const { selectedKeys, isSelectable } = selection;
  let next: Set<RowKey> | null = null;
  const update = (candidate: RowTarget | null) => {
    if (!candidate || selectedKeys.has(candidate.key) === checked || (isSelectable && !isSelectable(candidate))) return;
    next ??= new Set(selectedKeys);
    if (checked) next.add(candidate.key);
    else next.delete(candidate.key);
  };
  if (target === 'visible') {
    if (keys.length !== controller.view.rows.length) return null;
    const count = controller.getRowCount();
    for (let row = 0; row < count; row++) update(rowTarget(controller, keys, row));
  } else {
    update(currentTarget(controller, keys, target));
  }
  return next;
}

/** Only resolve actions for rows being rendered. Do not expose handlers in the render model. */
export function rowActions(target: RowTarget, actions: readonly RowAction[] = []) {
  return actions
    .filter((action) => action.visible?.(target) !== false)
    .map(({ id, label, disabledReason }) => ({ id, label, disabledReason: disabledReason?.(target) ?? null }));
}

/** Recheck both identity and availability when a button or menu item is activated. */
export function requestRowAction(
  controller: GridController,
  controls: RowControls,
  target: RowTarget,
  id: string,
): boolean {
  const current = currentTarget(controller, controls.keys, target);
  const action = controls.actions?.find((item) => item.id === id);
  if (!current || !action || action.visible?.(current) === false || (action.disabledReason?.(current) ?? null) !== null) {
    return false;
  }
  action.onRequest(current);
  return true;
}
