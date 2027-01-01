/**
 * LatticaGrid — the React view over a {@link GridController}.
 *
 * The cell body is painted on a single `<canvas>` (bypassing React's
 * reconciliation for the hot path), while headers, the row-number gutter, and
 * the active-cell editor are DOM for accessibility, multi-level grouping, and
 * IME-aware Japanese input. Scrolling is wheel/keyboard driven and clamped via
 * pure helpers; all non-trivial math lives in the tested pure modules.
 */

import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  HeaderModel,
  isGroup,
  type ColumnDef,
  type ClipboardLimits,
  type ColumnNode,
  type GridStateSnapshot,
  type SummaryRowSpec,
} from '@ai-path/tb-core';
import type {
  CellCommitEvent,
  ClipboardMode,
  CellMetaProvider,
  DisplayOverride,
  GridController,
  EditState,
  InputRejectEvent,
  RowsChangeEvent,
} from './controller.js';
import {
  DEFAULT_HEADER_LINE_HEIGHT,
  DEFAULT_HEADER_PADDING_Y,
  headerFont,
  resolveTheme,
  type GridTheme,
} from './theme.js';
import { useGridClipboard, type ClipboardOperation } from './clipboard.js';
import { toggleSortConfig } from '@ai-path/tb-data';
import { computeColumnSizing, headerIndices, type GridColumnSizing } from './column-sizing.js';
import { uiText, type Locale } from './i18n.js';
import { FilterPanel } from './FilterPanel.js';
import { filterDescription } from './FilterConditions.js';
import { clientFrame, clientRect, localPoint } from './client-frame.js';
import { useTableSync, type TableSyncBinding } from './table-sync.js';
import type { RowGrouping } from './row-grouping.js';
import { bindComponents, ComponentCells, type CellComponents } from './cell-components.js';
import { CellOverlay } from './CellOverlay.js';
import { frameInset, surfaceMaterial, tint, usePane, useSurfaceTheme } from './surface.js';
import { textAlignment, textBlock } from './cell-layout.js';
import { buildPaintScene, sceneWindow } from './scene.js';
import { canvasMeasurer, createWrapCache, wrapLineHeight, wrapText, type MeasureText } from './measure.js';
import { paintScene } from './painter.js';
import { canvasTarget, watchCanvasDensity } from './canvas-target.js';
import {
  cellRect,
  columnX,
  hitTest,
  layoutSignatureParts,
  rowStripRect,
  spanSize,
  summaryBandHeight,
  visibleRowStrips,
  type GridGeometry,
  type HitResult,
  type Rect,
} from './geometry.js';
import {
  headerChromeWidth, headerActionWidth, HEADER_RESIZE_GAP,
  isCellTextClipped,
  isHeaderLabelClipped,
  paintsCellText,
  type CellTextFit,
} from './overflow.js';
import type { GridEditSession, SessionNotice } from './edit-session.js';
import { validateRowControls, type RowKey } from './row-controls.js';
import { interpretKey, moveWithinForm, type FormNavigation, type EnterMoves, type KeyInput } from './keyboard.js';
import { assessGridHeight, type RenderBudget } from './render-budget.js';
import { bodyScrollHeight, type BodyScrollOptions } from './body-scroll.js';
import { useGridInput } from './grid-input.js';
import { cellLocation, FocusedRow, gridFocus } from './grid-focus.js';
import { GridScrollbars } from './GridScrollbars.js';
import { scrollToCell, scrollToTarget, clampScroll, type ScrollOffset } from './scroll.js';
import {
  indexHeaderBands,
  positionHeaderBands,
  computeHeaderRowHeights,
  rowHeaderCells,
  type PositionedHeader,
} from './headers.js';
import type { EditorRegistry } from './editors.js';
import { buildMenu, type MenuItem, type MenuItemSpec } from './menu.js';
import { useMouseDrag } from './mouse-drag.js';
import { hitResizeHandle } from './resize.js';
import { registerGridInstance } from './grid-registry.js';

/**
 * Built-in context-menu presets:
 * - `'none'` — no grid menu; the browser's own context menu applies.
 * - `'clipboard-only'` — Copy (and Cut when the active cell is editable) only.
 * - `'full'` — the built-in default menu (same as omitting the prop).
 */
export type ContextMenuPreset = 'none' | 'clipboard-only' | 'full';

export interface LatticaGridProps extends FormNavigation {
  controller: GridController;
  /** Built-in UI labels only. Defaults to English and leaves cell values and formats unchanged. */
  locale?: Locale;
  /** Optional multi-level column definitions; defaults to A, B, C… letters. */
  columns?: readonly ColumnNode[];
  /**
   * Fit defined columns to the fixed or measured grid width. Pass `{}` for
   * automatic widths, or supply `rules` keyed by leaf id or field. Explicit
   * user widths win until `controller.resetColumnWidths()`. Minimum widths
   * may overflow horizontally. Ignored with `autoSize="content"`.
   */
  columnSizing?: GridColumnSizing;
  /** Controlled record rows bound through leaf column `field` values. */
  rows?: ReadonlyArray<object>;
  theme?: Partial<GridTheme>;
  /**
   * Route Japanese/CJK IME input through an always-focused hidden textarea (opt-in).
   *
   * The grid root is a `div[tabindex=0]`.
   * A div is not an editable element, so while focus sits there the IME cannot compose.
   * Typing `sakurai` produced `あくらい` — `interpretKey` treats the first character as
   * `{ type: 'edit', initial }` and opens the editor with it as the draft, so the IME
   * never receives it. `editSelection='end'` only changes it to `sあくらい`.
   * Verified against real Chromium via CDP `Input.imeSetComposition`.
   *
   * With this enabled a transparent textarea is kept focused over the active cell, so
   * composition is alive *before* the first keystroke and the whole conversion lands.
   * Commits still flow through beginEdit → updateDraft → commitEdit, so validation and
   * persistence paths are unchanged.
   *
   * Opt-in because it changes where DOM focus lives, which callers may depend on.
   * Recommended for any grid that accepts Japanese text.
   *
   * @defaultValue false
   */
  imeSafeInput?: boolean;
  /** Fixed pixel width (ignored when `autoSize` or `fill` is set). Defaults to 640. */
  width?: number;
  /** Fixed pixel height (ignored when `autoSize` or `fill` is set). Defaults to 400. */
  height?: number;
  /** Size to grid content. When set, `width`, `height`, and `fill` are ignored. */
  autoSize?: 'content';
  /** Maximum auto-sized width; overflow remains scrollable. */
  maxWidth?: number;
  /** Maximum auto-sized height; overflow remains scrollable. */
  maxHeight?: number;
  /** Expand to fill the parent element (measured via ResizeObserver). Size the
   *  parent however you like — e.g. `width:100%; height:100vh`. Ignored when
   *  `autoSize` is set. */
  fill?: boolean;
  /**
   * Show every row: the grid's height becomes header + all rows + summary
   * band, vertical virtualization is bypassed, and there is no internal
   * vertical scrolling — wheel/keyboard vertical scrolling passes through to
   * the page. Horizontal scrolling is unchanged. Height follows row-count and
   * row-height changes automatically. Overrides `height` (and the vertical
   * half of `fill`); ignored when `autoSize` is set. Intended for
   * report-style grids of at most a few hundred rows — every row is painted,
   * so very large grids are the caller's performance responsibility.
   */
  autoHeight?: boolean;
  /**
   * Cap only the scrolling data area. Takes priority over every other height
   * setting while preserving fill or content width. Use false to opt out of
   * a parent group's default.
   */
  bodyScroll?: BodyScrollOptions | false;
  /** Host ceiling for content-sized and full-height views. */
  renderBudget?: RenderBudget;
  /** Enable one-finger swipes. Disable when the host already forwards touch movement. Default true. */
  touchScroll?: boolean;
  /** Let a released swipe decelerate. Off by default, honors reduced motion. */
  touchInertia?: boolean;
  /** Show mouse- and keyboard-operable tracks on overflowing axes. Default auto. */
  scrollbars?: 'auto' | 'none';
  /** CSP nonce for built-in scrollbar and column-menu rules. */
  nonce?: string;
  /** Extra rows and columns rendered around the viewport, overriding the controller (0–32). */
  overscan?: number;
  className?: string;
  /** ID of an external heading that names this grid for assistive technology. */
  ariaLabelledBy?: string;
  style?: CSSProperties;
  /**
   * Right-click context menu: a builder function, or a restriction preset
   * (`'none' | 'clipboard-only' | 'full'`). Defaults to the built-in menu
   * (equivalent to `'full'`). Edit items (Cut / Paste / Clear contents) are
   * omitted automatically when the active cell is not editable.
   */
  contextMenu?: ContextMenuPreset | ((target: HitResult) => MenuItemSpec[]);
  /** Enter movement delta; overrides the controller option. Default {row:1,col:0}. */
  enterMoves?: EnterMoves;
  /** Plain Enter begins editing instead of moving; overrides the controller option. */
  enterBeginsEditing?: boolean;
  /** Tab moves within the grid; false leaves Tab to the browser. Overrides the controller option. */
  tabNavigation?: boolean;
  /** Clicking outside the grid hides selection visuals (default true). Overrides the controller option. */
  outsideClickDeselects?: boolean;
  /** View-only mode: no selection visuals / UI selection / UI editing. Overrides the controller option. */
  selectionDisabled?: boolean;
  /**
   * Display mode copies formatted values including displayValue, prefixing
   * formula-like labels with an apostrophe for external spreadsheets.
   * Use edit only for trusted input: it copies and evaluates original formulas.
   * Overrides the controller option.
   */
  clipboardMode?: ClipboardMode;
  /** Intercept bounded native and menu paste before mutation. Use planPaste
   * to validate the matrix and applyPastePlan after confirmation. */
  onPastePreview?: (matrix: string[][]) => void;
  /** Additional size diagnostics, free of cell contents. */
  onPasteLimit?: (error: import('@ai-path/tb-core').ClipboardLimitError) => void;
  /** Optional stricter clipboard bounds for this instance. */
  clipboardLimits?: ClipboardLimits;
  /** Clipboard access, validation or size checks failed. No clipboard contents are disclosed. */
  onClipboardError?: (operation: ClipboardOperation) => void;
  /** Render the detail panel for an expanded master row (by physical row index). */
  renderDetail?: (physicalRow: number) => ReactNode;
  /** Pinned summary (footer) rows aggregated over the visible rows. Always
   *  drawn at the grid's bottom edge; read-only and outside the selection. */
  summaryRows?: readonly SummaryRowSpec[];
  /** Show the auto-numbered row header gutter. Defaults to true. */
  showRowNumbers?: boolean;
  /** Enable the header sort UI. Defaults to true. */
  sortable?: boolean;
  /** Show clickable sort icons when sorting is enabled. Defaults to true. */
  showSortIcons?: boolean;
  /** Enable the header filter UI. Defaults to true. */
  filterable?: boolean;
  /** Expose stored values as a text-condition source. Defaults to display labels only. */
  allowRawTextFilter?: boolean;
  /** Show filter icons when filtering is enabled. Defaults to true. */
  showFilterIcons?: boolean;
  /**
   * Runs after selection and before a link action. Moving focus to a dialog,
   * or calling event.preventDefault(), prevents grid focus and drag selection
   * for the remainder of the press.
   */
  onCellClick?: (hit: { row: number; col: number }, event: ReactMouseEvent<HTMLDivElement>) => void;
  /** スクロール位置が変わったとき */
  onScrollChange?: (scroll: ScrollOffset) => void;
  /**
   * Fired when the rendered layout changes — scroll, grid resize, row-height /
   * column-width changes, row/column count changes, view reflows (sort /
   * filter / hide), and header-height changes. Debounced to one call per
   * animation frame, so bursts collapse into a single notification. Use it to
   * re-measure external aligned UIs (deletion rails, criteria strips) via
   * {@link LatticaGridHandle.getRowClientRects} and friends.
   */
  onLayoutChange?: () => void;
  /** Fired once a column-border drag is committed and the width actually changed. */
  onColumnResize?: (change: { col: number; physicalCol: number; width: number }) => void;
  /** Fired when controller view state changes through user-facing view operations. */
  onViewStateChange?: (snapshot: GridStateSnapshot) => void;
  /** Fired after user-facing cell writes are committed. */
  onCellCommit?: (event: CellCommitEvent) => void;
  /** Fired when input fails the width, conversion, option or validation policy. */
  onInputReject?: (event: InputRejectEvent) => void;
  /**
   * Fired when a `link`-type cell is activated: clicked, or plain Enter is
   * pressed while the cell is active. `link` cells treat Enter as an action —
   * never as edit-begin — independent of `enterBeginsEditing`, and the action
   * fires regardless of cell editability (read-only view grids included).
   * Empty cells and non-`link` columns never fire.
   */
  onCellAction?: (event: CellActionEvent) => void;
  /** Wait for a click without dragging to activate a link. Enter is unchanged. */
  linkActivation?: 'press' | 'click';
  /** Fired after `controller.insertRow` / `removeRow` (and their undo/redo) mutate the row set. */
  onRowsChange?: (event: RowsChangeEvent) => void;
  /** Existing values are selected on edit. Type-to-edit and initial IME text
   *  place the caret at the end unless an explicit policy is supplied. */
  editSelection?: 'all' | 'end' | 'preserve';
  /**
   * Registry of custom cell editors. Columns whose `editor` kind is registered
   * here mount the registered factory over the cell instead of a built-in
   * editor; unregistered kinds silently fall back to the text editor.
   */
  editors?: EditorRegistry;
  /**
   * Display-only cell text override, wired to
   * {@link GridController.setDisplayOverride}. Called with the physical (data)
   * coordinates and the base display text. Return a string to replace the
   * painted text and default copy output, or null to keep the base display.
   * Stored values and clipboardMode="edit" are unchanged. Pass `null` to clear an override set
   * earlier; leave undefined to keep any override set directly on the
   * controller.
   */
  displayValue?: DisplayOverride | null;
  /**
   * Per-cell meta provider (Handsontable `cells()` 相当), wired to
   * {@link GridController.setCellMetaProvider}. Called with the physical
   * (data) coordinates on every paint; return `{ background, color,
   * fontWeight, readOnly }` or null. Styles paint above conditional formats
   * and below the selection visuals; `readOnly` OR-composes with
   * `setCellReadOnly` / `setColumnEditable`. External state the provider
   * reads (e.g. a pending-save Map) is re-applied each frame — call
   * `controller.refreshCellMeta()` after mutating it to force a repaint.
   * Pass `null` to clear a provider set earlier; leave undefined to keep any
   * provider set directly on the controller.
   */
  cellMeta?: CellMetaProvider | null;
  /** Explicit form membership. Other tables retain their own drafts. */
  editSession?: GridEditSession;
  /** Stable keys in physical row order, shared by keyed overlays and form saves. */
  rowKeys?: readonly RowKey[];
  rowGrouping?: RowGrouping;
  sync?: TableSyncBinding;
  cellComponents?: CellComponents;
  /** A visual cell or a stable row key and physical column. The latter follows
   * sorting and closes when filtered out or scrolled off screen. */
  cellOverlay?: { row: number; col: number } | { rowKey: RowKey; physicalCol: number } | null;
  /** Render a controlled overlay anchored to `cellOverlay`. */
  renderCellOverlay?: (ctx: {
    rowKey?: RowKey;
    row: number;
    col: number;
    rect: { left: number; top: number; width: number; height: number };
    close: () => void;
  }) => ReactNode;
  /** Called when the grid requests that the controlled cell overlay close. */
  onCellOverlayClose?: () => void;
  /**
   * Generic hover tooltip content for a (visual) cell. Return a string to show
   * it in the shared tooltip overlay after the hover delay, or null for none.
   * A cell comment (see `controller.setComment`) takes priority when both exist.
   */
  cellTooltip?: (row: number, col: number) => string | null;
  /**
   * Show a cell's full text in the hover tooltip **when — and only when — the
   * painted text does not fit its cell**. Canvas text is hard-clipped (there
   * is no `text-overflow: ellipsis` and no `scrollWidth`), so long values are
   * cut with no visual cue; this restores the "hover a truncated cell to read
   * it" affordance of a DOM table. Cells whose text fully fits show nothing.
   *
   * Column-header labels that do not fit their header box (after the collapse
   * caret and the sort / filter buttons) get the same treatment.
   *
   * A cell comment and a `cellTooltip` string both still win over the
   * truncated text. Truncation is measured on the hovered cell only (one
   * `measureText` call per newly hovered cell) — nothing is added to the paint
   * path.
   *
   * Defaults to true when fitting columns with `columnSizing`, otherwise false.
   */
  overflowTooltip?: boolean;
  /**
   * When empty-cell placeholder hints are shown (see
   * `controller.setColumnPlaceholder` / `ColumnDef.placeholder`):
   * `'editable'` (default) paints them only in cells the user can edit;
   * `'always'` paints them in read-only cells too. The cell being edited
   * never shows its placeholder.
   */
  placeholderMode?: 'editable' | 'always';
}

/** Hover dwell time (ms) before the cell tooltip appears. */
export const TOOLTIP_DELAY_MS = 500;

/** What the pointer currently rests on, for tooltip purposes. */
type HoverTarget =
  | { kind: 'cell'; row: number; col: number }
  | { kind: 'header'; header: PositionedHeader };

/** Where a visible tooltip is anchored: a (scrollable) cell or a fixed rect. */
type TooltipAnchor = { kind: 'cell'; row: number; col: number } | { kind: 'rect'; rect: Rect };

/** Payload of {@link LatticaGridProps.onCellAction} (visual coordinates). */
export interface CellActionEvent {
  row: number;
  col: number;
  /** Raw cell value. */
  value: unknown;
  /** Formatted display text. */
  display: string;
}

export interface LatticaGridHandle {
  getCellClientRect(row: number, col: number): DOMRect | null;
  /**
   * The full-width strip of a visual row in viewport coordinates (the
   * row-full-width companion of {@link getCellClientRect}, reflecting the
   * current scroll), or null when the row is out of range or not visible.
   */
  getRowClientRect(row: number): DOMRect | null;
  /**
   * Viewport top/height of every currently visible row (frozen rows first,
   * then the scrolled window) — one call positions an external rail UI.
   */
  getRowClientRects(): Array<{ row: number; top: number; height: number }>;
  focus(): void;
  scrollCellIntoView(row: number, col: number): void;
  /** Commit the in-flight edit through the normal commit path; true if one existed. */
  commitEditing(): boolean;
  /** Cancel the in-flight edit (discarding the draft); true if one existed. */
  cancelEditing(): boolean;
}

interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
}

function leafColumnDefs(nodes: readonly ColumnNode[]): ColumnDef[] {
  const out: ColumnDef[] = [];
  const visit = (node: ColumnNode): void => {
    if (isGroup(node)) {
      node.children.forEach(visit);
    } else {
      out.push(node);
    }
  };
  nodes.forEach(visit);
  return out;
}

function effectiveGeometry(geom: GridGeometry, showRowNumbers: boolean): GridGeometry {
  return showRowNumbers ? geom : { ...geom, rowHeaderWidth: 0 };
}

function rowViewportTop(geom: GridGeometry, row: number) {
  return geom.colHeaderHeight + (row < geom.frozenRows ? 0 : geom.rowSizes.getOffset(geom.frozenRows));
}

function editorRect(
  controller: GridController, geom: GridGeometry, row: number, col: number, left = 0, top = 0,
): Rect {
  const rect = cellRect(geom, left, top, row, col);
  const merge = controller.getMerge(row, col);
  if (merge !== null && merge.row === row && merge.col === col) {
    rect.width = spanSize(geom.colSizes, col, merge.colspan);
    rect.height = spanSize(geom.rowSizes, row, merge.rowspan);
  }
  return rect;
}

function clampAutoSize(size: number, max: number | undefined, inset: number): number {
  return max === undefined ? size : Math.min(size, Math.max(0, max - inset * 2));
}

function primaryClick(event: ReactMouseEvent) {
  return event.button === 0 && !event.ctrlKey;
}

function stopControlClick(event: ReactMouseEvent) {
  event.stopPropagation();
}

function isComposing(event: ReactKeyboardEvent) {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function activateHeaderButton(event: ReactKeyboardEvent<HTMLSpanElement>) {
  event.stopPropagation();
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    event.currentTarget.click();
  }
}

const LatticaGridImpl = forwardRef<LatticaGridHandle, LatticaGridProps>(function LatticaGrid(
  props,
  ref,
): ReactElement {
  const {
    controller,
    locale,
    columns,
    rows,
    summaryRows,
    onCellClick,
    onScrollChange,
    onColumnResize,
    onViewStateChange,
    onCellCommit,
    onInputReject,
    onCellAction,
    onRowsChange,
    cellOverlay: anchor,
    renderCellOverlay,
    onCellOverlayClose,
    editors,
    displayValue,
    cellMeta,
    cellTooltip,
  } = props;
  const theme = useSurfaceTheme(useMemo(() => resolveTheme(props.theme), [props.theme]));
  const material = surfaceMaterial(theme);
  const glass = material === 'glass';
  const { rowKeys, editSession, wrapNavigation, canNavigate, enterActivatesLink, tabMoves } = props;
  const keyed = anchor && 'rowKey' in anchor ? anchor : null;
  const rowKey = keyed?.rowKey;
  const mappedRow = useMemo(() => {
    if (rowKey === undefined || !rowKeys) return -1;
    validateRowControls({ keys: rowKeys });
    return rowKeys.indexOf(rowKey);
  }, [rowKey, rowKeys]);
  const cellOverlay = useMemo(() => {
    if (!anchor || 'row' in anchor) return anchor;
    const row = controller.view.rows.getVisualIndex(mappedRow);
    const col = controller.view.cols.getVisualIndex(anchor.physicalCol);
    return row < 0 || col < 0 ? null : { row, col };
  }, [anchor, mappedRow, controller, controller.dataRevision]);
  const overscan = props.overscan ?? controller.overscan;
  const autoSize = props.autoSize;
  const fill = props.fill ?? false;
  // autoHeight (all rows shown, page owns vertical scrolling) is meaningless
  // under autoSize='content', which already sizes to the full content height.
  const autoHeight = (props.autoHeight ?? false) && autoSize !== 'content' && !props.bodyScroll;
  const inset = frameInset(theme.borderRadius);
  const framed = theme.borderRadius !== undefined;
  const pane = usePane(theme, framed ? theme.headerBackground : theme.background);
  const fixedWidth = Math.max(0, (props.width ?? 640) - inset * 2);
  const fixedHeight = Math.max(0, (props.height ?? 400) - inset * 2);
  const sizing = columns !== undefined && autoSize !== 'content' ? props.columnSizing : undefined;
  const fitColumns = sizing !== undefined;
  const placedColumns = theme.cellPadding !== undefined || theme.verticalAlign !== undefined ||
    controller.hasColumnTextLayout();
  const fitLayout = fitColumns || theme.useThemeSizing === true || placedColumns;
  const fitHeaders = fitLayout || theme.headerLevels !== undefined;
  const overflowTooltip = props.overflowTooltip ?? fitHeaders;
  const showRowNumbers = props.showRowNumbers ?? true;
  const sortable = props.sortable ?? true;
  const showSortIcons = props.showSortIcons ?? true;
  const filterable = props.filterable ?? true;
  const allowRawTextFilter = props.allowRawTextFilter === true;
  const showFilterIcons = props.showFilterIcons ?? true;
  const editSelection = props.editSelection;
  const placeholderMode = props.placeholderMode ?? 'editable';
  // Behavior options: an explicit prop wins, then the controller option.
  const enterMoves = props.enterMoves ?? controller.enterMoves;
  const enterBeginsEditing = props.enterBeginsEditing ?? controller.enterBeginsEditing;
  const tabNavigation = props.tabNavigation ?? controller.tabNavigation;
  const outsideClickDeselects = props.outsideClickDeselects ?? controller.outsideClickDeselects;
  const selectionDisabled = props.selectionDisabled ?? controller.selectionDisabled;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editorRef = useRef<HTMLElement | null>(null);
  const customContainerRef = useRef<HTMLDivElement | null>(null);
  const activeCustomRef = useRef<{ commitOnOutsideClick: boolean } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const typedEntry = useRef<ReturnType<typeof controller.getEdit>>(null);
  const { active: drag, start: startDrag } = useMouseDrag(controller);
  const resized = useRef(false);
  /** Identity of the currently hovered tooltip target ("c<row>:<col>" / "h<id>"). */
  const hoverKeyRef = useRef<string | null>(null);
  const tooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Canvas-backed text measurer, refreshed by the paint effect. */
  const measureRef = useRef<MeasureText | undefined>(undefined);
  /** Positioned column headers of the latest render, for header hit-testing. */
  const colHeadersRef = useRef<readonly PositionedHeader[]>([]);

  const [scroll, setScroll] = useState<ScrollOffset>({ left: 0, top: 0 });
  // Never pass a previous controller's draft to a newly mounted editor,
  // even during the first render before effect cleanup.
  const [{ inputOwner, dataGeneration }, setInputOwner] = useState({ inputOwner: controller, dataGeneration: 0 });
  const current = inputOwner === controller;
  const [storedEdit, setEdit] = useState<EditState | null>(null);
  const edit = current ? storedEdit : null;
  const menuRef = useRef<HTMLDivElement>(null);
  const [storedMenu, setMenu] = useState<MenuState | null>(null);
  const menu = current ? storedMenu : null;
  const [storedPanel, setFilterPanel] = useState<{ col: number; x: number; y: number } | null>(null);
  const filterPanel = current ? storedPanel : null;
  const listId = 'lattica-editor-options-' + useId();
  useEffect(() => setFilterPanel(null), [controller, columns, filterable, sortable, allowRawTextFilter]);
  const [measured, setMeasured] = useState<{ w: number; h: number } | null>(null);
  const [storedTooltip, setTooltip] = useState<{ text: string; anchor: TooltipAnchor } | null>(null);
  const tooltip = current ? storedTooltip : null;
  const [gridFocused, setGridFocused] = useState(false);
  const [notice, announce] = useState<SessionNotice>();
  /** True after a click outside the grid (outsideClickDeselects); hides selection visuals. */
  const [deselected, setDeselected] = useState(false);
  const [, force] = useReducer((n: number) => n + 1, 0);
  /** Selection visuals are suppressed in view-only mode or while deselected. */
  const selectionHidden = selectionDisabled || deselected;
  const [clipboardFailed, setClipboardFailed] = useState(false);
  const { transfer, handleClipboard, cancel: cancelClipboard, imeSurfaceRef, ownsInput } = useGridClipboard(
    controller, props.clipboardMode ?? controller.clipboardMode, selectionDisabled,
    props.onClipboardError ?? (() => setClipboardFailed(true)), props.clipboardLimits, props.onPastePreview, props.onPasteLimit,
  );

  const ownsSurface = useCallback((root: HTMLDivElement, target: Element) =>
    target === root || target === imeSurfaceRef.current || (root.contains(target) &&
      target.closest('[role="grid"],[data-taible-control],button,[role="button"],input,textarea,select,[contenteditable],[role="menu"]') === root),
  [imeSurfaceRef]);
  const ownsPointer = useCallback((event: ReactMouseEvent<HTMLDivElement>) =>
    ownsSurface(event.currentTarget, event.target as Element), [ownsSurface]);

  const focusGrid = useCallback(() => {
    (imeSurfaceRef.current ?? rootRef.current)?.focus({ preventScroll: true });
  }, [imeSurfaceRef]);
  const closeOverlay = useCallback(() => {
    onCellOverlayClose?.();
    focusGrid();
  }, [onCellOverlayClose, focusGrid]);

  // Menu actions capture a controller and trust mode. Retire stale actions.
  useEffect(() => setMenu(null), [controller, columns, filterable, sortable, props.clipboardMode, props.clipboardLimits, selectionDisabled, locale]);
  useEffect(() => {
    if (menu) menuRef.current!.querySelector<HTMLElement>('[role="menuitem"]')!.focus({ preventScroll: true });
  }, [menu]);

  const [headerRevision, refreshHeaders] = useReducer((n: number) => n + 1, 0);
  const headerModelRef = useRef<HeaderModel | null>(null);
  const boundDefs = useRef<ColumnDef[]>([]);
  if (columns !== undefined && headerModelRef.current === null) {
    headerModelRef.current = new HeaderModel(columns);
    boundDefs.current = leafColumnDefs(columns);
  }
  // A collapsed tree numbers its remaining leaves contiguously. Rebind
  // spans to their original fields before matching visual columns or labels.
  const model = headerModelRef.current;
  const definitions = boundDefs.current;
  const binding = useMemo(() => {
    if (!model) return null;
    const tree = model.getLayout();
    const indices = headerIndices(definitions, tree);
    const byPhysical = new Map(indices.map(i => [i, definitions[i]!]));
    const rows = indices.length === definitions.length ? tree.rows : tree.rows.map(band =>
      band.map(cell => ({
        ...cell, startLeaf: indices[cell.startLeaf]!, endLeaf: indices[cell.endLeaf - 1]! + 1,
      })));
    return { layout: { ...tree, rows }, byPhysical };
  }, [model, definitions, headerRevision]);
  const layout = binding?.layout ?? null;
  const components = useMemo(() => binding && props.cellComponents
    ? bindComponents(props.cellComponents, binding.byPhysical) : null, [binding, props.cellComponents]);
  useEffect(() => {
    if (!props.rowGrouping) return;
    controller.setRowGrouping(props.rowGrouping);
    return () => controller.setRowGrouping(null);
  }, [controller, props.rowGrouping]);
  const allowed = useCallback((col: number, key: 'filterable' | 'sortable') => {
    if (!(key === 'filterable' ? filterable : sortable)) return false;
    if (controller.isOutputMasked(col)) return false;
    if (!binding) return true;
    const def = binding.byPhysical.get(controller.getPhysicalCol(col));
    return def !== undefined && def[key] !== false;
  }, [binding, controller, filterable, sortable]);
  const permitted = (key: 'filterable' | 'sortable') => {
    const columns: number[] = [];
    for (let index = 0; index < controller.getColCount(); index++) {
      if (allowed(index, key)) columns.push(index);
    }
    return columns;
  };
  const toggleColumnSort = (col: number, additive: boolean) => {
    const sortColumns = permitted('sortable');
    const current = controller.getSortConfigs().filter(key => allowed(key.col, 'sortable'));
    if (controller.sortLevelCount === 64 && !current.some(key => key.col === col) && (additive || !current.length)) return;
    controller.applyViewQuery({ sort: toggleSortConfig(current, col, additive) }, { sortColumns });
  };

  // Multi-line header labels ("\n" in headerName) expand their header row by
  // headerLineHeight per extra line; single-line layouts keep the base band.
  const headerLineHeight = Math.max(
    theme.headerLineHeight ?? DEFAULT_HEADER_LINE_HEIGHT,
    fitHeaders ? wrapLineHeight(theme.fontSize) : 0,
  );
  const headerPaddingY = theme.headerPaddingY ?? DEFAULT_HEADER_PADDING_Y;
  const headerHeights = computeHeaderRowHeights(layout, {
    baseHeight: fitHeaders
      ? Math.max(controller.getBaseHeaderHeight(), (layout?.depth || 1) * Math.max(
          theme.colHeaderHeight, headerLineHeight + 2 * headerPaddingY,
        ))
      : controller.getBaseHeaderHeight(),
    lineHeight: headerLineHeight,
    paddingY: headerPaddingY,
  });
  const geom = {
    ...effectiveGeometry(controller.geometry(), showRowNumbers),
    colHeaderHeight: headerHeights.total,
  };

  // Keep the controller's effective header height in sync so external strip
  // UIs can align via controller.getHeaderHeight(). No-op when unchanged.
  useEffect(() => {
    controller.setHeaderHeight(headerHeights.total);
  }, [controller, headerHeights.total]);
  const contentWidth = geom.rowHeaderWidth + geom.colSizes.getTotalSize();
  // The pinned summary band adds to the content height so `autoSize` grids
  // show every data row above the footer.
  const contentHeight = geom.colHeaderHeight + geom.rowSizes.getTotalSize() + summaryBandHeight(geom);
  // Sizing priority: autoSize='content' ignores width/height/fill, then fill,
  // then fixed width/height. Clamped auto-size keeps normal scrolling active.
  const width =
    autoSize === 'content'
      ? clampAutoSize(contentWidth, props.maxWidth, inset)
      : fill && measured !== null
        ? measured.w
        : fixedWidth;
  // autoHeight pins the client height to the full content height. That single
  // equality makes the pure modules do the rest: `maxScroll` yields maxTop=0
  // (every scroll clamp keeps top at 0) and `computeVisibleWindow` covers all
  // rows (vertical virtualization is naturally bypassed).
  const requestedHeight = bodyScrollHeight(geom, props.bodyScroll) ?? (
    autoSize === 'content'
      ? clampAutoSize(contentHeight, props.maxHeight, inset)
      : autoHeight
        ? contentHeight
        : fill && measured !== null
          ? measured.h
          : fixedHeight
  );

  const budget = props.renderBudget && (autoHeight || autoSize === 'content' || props.bodyScroll)
    ? assessGridHeight(geom, width, props.renderBudget) : undefined;
  const height = Math.min(requestedHeight, budget?.effectiveHeight ?? requestedHeight);

  const getVisibleCellRect = useCallback(
    (row: number, col: number): { x: number; y: number; width: number; height: number } | null => {
      if (row < 0 || col < 0 || row >= controller.getRowCount() || col >= controller.getColCount()) {
        return null;
      }
      const rect = cellRect(geom, scroll.left, scroll.top, row, col);
      const left = geom.rowHeaderWidth + (col < geom.frozenCols ? 0 : geom.colSizes.getOffset(geom.frozenCols));
      const visible = rect.x + rect.width > left && rect.x < width &&
        rect.y + rect.height > rowViewportTop(geom, row) && rect.y < height - summaryBandHeight(geom);
      return visible ? rect : null;
    },
    [controller, geom, height, scroll.left, scroll.top, width],
  );

  // Growing the viewport or shrinking the filtered view must not leave the
  // scroll position beyond the last row. This also resets top for autoHeight.
  useEffect(() => {
    setScroll((prev) => {
      const next = clampScroll(geom, prev, width, height);
      return next.left === prev.left && next.top === prev.top ? prev : next;
    });
  }, [width, height, contentWidth, contentHeight]);

  useTableSync(props.sync, controller, binding?.byPhysical, rowKeys, geom, width, height, scroll.left, setScroll);

  // Measure the container when filling, so the canvas matches its parent.
  useEffect(() => {
    const el = rootRef.current;
    if (autoSize === 'content' || !fill || el === null || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr !== undefined) {
        const w = Math.max(0, Math.floor(cr.width));
        const h = Math.max(0, Math.floor(cr.height));
        setMeasured((prev) => prev?.w === w && prev.h === h ? prev : { w, h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [autoSize, fill, framed]);

  // A presentation-only change to the columns is not a new data load.
  const loaded = useRef<{
    controller: GridController;
    rows: typeof rows;
    fields: Pick<ColumnDef, 'field' | 'preserveText'>[];
  } | null>(null);
  useEffect(() => {
    if (rows === undefined || columns === undefined) {
      loaded.current = null;
      return;
    }
    const fields = leafColumnDefs(columns).map(({ field, preserveText }) => ({ field, preserveText: preserveText === true }));
    const prior = loaded.current;
    if (prior?.controller === controller && prior.rows === rows && fields.length === prior.fields.length &&
        fields.every(({ field, preserveText }, i) => field === prior.fields[i]!.field &&
          preserveText === prior.fields[i]!.preserveText)) return;
    controller.setRecords(rows, fields);
    loaded.current = { controller, rows, fields };
  }, [columns, controller, rows]);

  // Bind the controlled summary-row specs. Leaving the prop unset keeps any
  // rows installed imperatively via `controller.setSummaryRows`.
  useEffect(() => {
    if (summaryRows === undefined) {
      return;
    }
    controller.setSummaryRows(summaryRows);
  }, [controller, summaryRows]);

  useEffect(() => {
    if (columns === undefined) {
      headerModelRef.current = null;
      force();
      return;
    }
    headerModelRef.current?.setColumns(columns);
    boundDefs.current = leafColumnDefs(columns);
    controller.applyColumnDefs(boundDefs.current, fitColumns);
    force();
  }, [columns, controller, fitColumns]);

  const ensureVisible = useCallback((target?: Pick<EditState, 'row' | 'col'>) => {
    const { row, col } = target ?? controller.getActiveCell();
    const extent = target && editorRect(controller, geom, row, col);
    setScroll((previous) => {
      const next = scrollToTarget(geom, previous, width, height, row, col, extent);
      return next.left === previous.left && next.top === previous.top ? previous : next;
    });
  }, [controller, geom, width, height]);
  const form = useRef({ rowKeys, ensureVisible, focusGrid });
  useEffect(() => { form.current = { rowKeys, ensureVisible, focusGrid }; });

  useEffect(() => {
    const offChange = controller.on('change', () => force());
    // Only opening an editor should move the viewport. Draft updates and
    // browsing with the same selection must not snap back on each render.
    const offEdit = controller.on('edit', (e) => {
      if (e !== null && !selectionDisabled) form.current.ensureVisible(e);
      setEdit(e);
    });
    return () => {
      offChange();
      offEdit();
    };
  }, [controller, selectionDisabled]);

  // External edit control: force-commit / cancel the in-flight edit through
  // the controller's normal edit lifecycle (the DOM editor keeps the draft in
  // sync via updateDraft, so no editor read-back is needed here).
  const commitEditing = useCallback((): boolean => {
    if (controller.getEdit() === null || composingRef.current) {
      return false;
    }
    controller.commitEdit();
    return true;
  }, [controller]);
  const cancelEditing = useCallback((): boolean => {
    composingRef.current = false;
    if (controller.getEdit() === null) {
      return false;
    }
    controller.cancelEdit();
    return true;
  }, [controller]);

  // While mounted, expose commit/cancel to the module-level grid registry so
  // commitAllEditing()/cancelAllEditing() can reach every live grid.
  useEffect(
    () => registerGridInstance({ commit: commitEditing, cancel: cancelEditing }),
    [commitEditing, cancelEditing],
  );

  // Any selection activity (mouse, keyboard, or programmatic) re-shows it.
  useEffect(() => controller.selection.subscribe(() => setDeselected(false)), [controller]);

  // Clicking outside the grid hides the selection visuals (Excel-like).
  useEffect(() => {
    if (!outsideClickDeselects || selectionDisabled) {
      return;
    }
    const onDocMouseDown = (ev: MouseEvent): void => {
      const root = rootRef.current;
      if (root === null) {
        return;
      }
      if (!root.contains(ev.target as Node | null)) {
        setDeselected(true);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [outsideClickDeselects, selectionDisabled]);

  useEffect(() => {
    if (onViewStateChange === undefined) {
      return;
    }
    return controller.on('viewstate', onViewStateChange);
  }, [controller, onViewStateChange]);

  // Wire the displayValue prop to the controller's display override. Setting
  // it emits a controller change, so the canvas repaints on every prop change.
  // An undefined prop leaves overrides set directly on the controller alone.
  useEffect(() => {
    if (displayValue === undefined) {
      return;
    }
    controller.setDisplayOverride(displayValue);
    return () => controller.setDisplayOverride(null);
  }, [controller, displayValue]);

  // Wire the cellMeta prop to the controller's cell-meta provider. Same
  // contract as displayValue: setting emits a controller change (repaint), and
  // an undefined prop leaves providers set directly on the controller alone.
  useEffect(() => {
    if (cellMeta === undefined) {
      return;
    }
    controller.setCellMetaProvider(cellMeta);
    return () => controller.setCellMetaProvider(null);
  }, [controller, cellMeta]);

  useEffect(() => {
    if (onCellCommit === undefined) {
      return;
    }
    return controller.on('cellcommit', onCellCommit);
  }, [controller, onCellCommit]);

  useEffect(() => {
    return controller.on('inputreject', event => {
      announce(`grid.reject.${event.reason}`);
      onInputReject?.(event);
    });
  }, [controller, onInputReject]);

  useEffect(() => {
    if (onRowsChange === undefined) {
      return;
    }
    return controller.on('rowschange', onRowsChange);
  }, [controller, onRowsChange]);

  // Identity of the *edit session*, not the draft.
  //
  // The editor focus effect used to depend on `edit`
  // itself. `updateDraft` returns a new object on every keystroke, so the effect re-ran
  // per key and re-applied `select()` / `setSelectionRange()`, wiping the caret. The
  // visible symptom was "typing one character clears the whole cell" — you could never
  // amend existing text. Reproduced with the bare grid, so it was not a caller problem,
  // and no `editSelection` value avoided it.
  //
  // Keying on row/col means the caret is positioned once when the session opens and is
  // left alone while the user types (which is also what IME composition requires).
  const editSessionKey = edit === null ? null : `${dataGeneration}:${edit.row}:${edit.col}`;

  // An IME surface returning after a blur must not reclaim focus from another
  // grid or input. Avoid scrolling the page when it first takes focus.
  useEffect(() => {
    const surface = imeSurfaceRef.current;
    const root = rootRef.current!;
    const doc = root.ownerDocument;
    if (surface && (doc.activeElement === doc.body || doc.activeElement === root)) focusGrid();
    // Replacing the frame or the input can detach a focused node without a blur.
    setGridFocused(doc.activeElement === root || (surface !== null && doc.activeElement === surface));
  }, [dataGeneration, editSessionKey, props.imeSafeInput, framed, focusGrid, imeSurfaceRef]);

  // Focus the editor when an edit begins. `<select>` has no select() method.
  useEffect(() => {
    const el = editorRef.current;
    if (edit !== null && el !== null) {
      el.focus({ preventScroll: true });
      // Selecting a freshly typed character would replace it with the second.
      const placement = editSelection ?? (typedEntry.current === edit ? 'end' : 'all');
      if (placement === 'all' && (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) {
        el.select();
      } else if (
        placement === 'end' &&
        // Date inputs don't support the selection API (throws in Chrome).
        (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text'))
      ) {
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }, [editSessionKey, editSelection, framed]);

  useEffect(() => {
    onScrollChange?.(scroll);
  }, [scroll, onScrollChange]);

  // Latest onLayoutChange callback; a ref so callback identity churn neither
  // re-runs the notifier below nor re-schedules a pending frame.
  const onLayoutChangeRef = useRef(props.onLayoutChange);
  useEffect(() => {
    onLayoutChangeRef.current = props.onLayoutChange;
  });
  const layoutSigRef = useRef<ReturnType<typeof layoutSignatureParts> | null>(null);
  const layoutFrameRef = useRef<number | null>(null);

  // Layout-change notifier: after every commit, compare the pure layout
  // signature (scroll, client size, header bands, per-axis sizes/counts) and
  // notify external aligned UIs at requestAnimationFrame granularity — bursts
  // within one frame collapse into a single onLayoutChange call.
  useEffect(() => {
    const signature = layoutSignatureParts(geom, scroll.left, scroll.top, width, height);
    const previous = layoutSigRef.current;
    // Keep the latest axis keys even if a replacement manager has equal sizes.
    layoutSigRef.current = signature;
    if (previous?.every((part, i) => part === signature[i])) return;
    // The mount-time layout is the baseline, not a change.
    if (previous === null || onLayoutChangeRef.current === undefined || layoutFrameRef.current !== null) {
      return;
    }
    layoutFrameRef.current = requestAnimationFrame(() => {
      layoutFrameRef.current = null;
      onLayoutChangeRef.current?.();
    });
  });

  // Cancel a pending layout notification on unmount.
  useEffect(
    () => () => {
      if (layoutFrameRef.current !== null) {
        cancelAnimationFrame(layoutFrameRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (cellOverlay === null || cellOverlay === undefined || onCellOverlayClose === undefined) {
      return;
    }
    const revision = controller.dataRevision;
    return controller.on('change', () => {
      if (keyed && revision !== controller.dataRevision) return;
      const { active } = controller.selection.getState();
      if (active.row !== cellOverlay.row || active.col !== cellOverlay.col) {
        onCellOverlayClose();
      }
    });
  }, [cellOverlay, controller, onCellOverlayClose, keyed]);

  useImperativeHandle(
    ref,
    () => ({
      getCellClientRect(row, col) {
        const root = rootRef.current;
        if (root === null) {
          return null;
        }
        const rect = getVisibleCellRect(row, col);
        if (rect === null) {
          return null;
        }
        return clientRect(root, rect);
      },
      getRowClientRect(row) {
        const root = rootRef.current;
        if (root === null) {
          return null;
        }
        if (row < 0 || row >= controller.getRowCount()) {
          return null;
        }
        const rect = rowStripRect(geom, scroll.left, scroll.top, row, width);
        const bottom = height - summaryBandHeight(geom);
        if (rect.width <= 0 || rect.y >= bottom || rect.y + rect.height <= rowViewportTop(geom, row)) {
          return null;
        }
        return clientRect(root, rect);
      },
      getRowClientRects() {
        const root = rootRef.current;
        if (root === null) {
          return [];
        }
        const rootRect = clientFrame(root);
        return visibleRowStrips(geom, scroll.top, height).map((strip) => ({
          row: strip.row,
          top: rootRect.top + strip.top * rootRect.sy,
          height: strip.height * rootRect.sy,
        }));
      },
      focus: focusGrid,
      scrollCellIntoView(row, col) {
        if (row < 0 || col < 0 || row >= controller.getRowCount() || col >= controller.getColCount()) {
          return;
        }
        setScroll((prev) => scrollToCell(geom, prev, width, height, row, col));
      },
      commitEditing,
      cancelEditing,
    }),
    [controller, geom, getVisibleCellRect, height, scroll.left, scroll.top, width, commitEditing, cancelEditing, focusGrid],
  );

  const viewport = {
    overscan, geom, scrollLeft: scroll.left, scrollTop: scroll.top, clientWidth: width, clientHeight: height,
  };
  const wrapping = useMemo(createWrapCache, [
    controller, columns, rows, theme, headerRevision, displayValue, cellMeta,
  ]);
  useEffect(() => () => wrapping.clear(), [wrapping]);
  useEffect(() => watchCanvasDensity(canvasRef.current!, force), []);

  // Build the body after effects have applied controlled data and permissions.
  useEffect(() => {
    const target = canvasTarget(canvasRef.current);
    if (!target) {
      // Never measure a new header with a context from an earlier paint.
      measureRef.current = undefined;
      wrapping.clear();
      return;
    }
    const { canvas, ctx, dpr } = target;
    // One canvas-backed measurer per paint, shared by text wrapping and the
    // hover truncation probe (see `clippedCellText`) so both use exactly the
    // metrics the text is painted with.
    const measure = canvasMeasurer(ctx);
    measureRef.current = measure;
    // Keep zoomed text sharp while bounding the extra backing-store cost.
    const density = dpr * Math.min(2, Math.max(1, clientFrame(rootRef.current!).sx));
    // Setting either dimension, even to its current value, resets the canvas.
    const pixelWidth = Math.round(width * density);
    const pixelHeight = Math.round(height * density);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const getBaseStyle =
      theme.readOnlyCellBackground === undefined && theme.editableCellBackground === undefined
        ? undefined
        : (r: number, c: number) => {
            const editable = controller.isCellEditable(r, c);
            const background = editable ? theme.editableCellBackground : theme.readOnlyCellBackground;
            return background === undefined ? null : { background };
          };
    // Wrap wiring is only assembled when a wrap column exists — otherwise the
    // scene builder sees no wrap accessor and pays zero extra cost per cell.
    const wrapEnabled = controller.hasWrapColumns();
    // Placeholder wiring is likewise assembled only when a column declares a
    // hint. The cell being edited never shows its placeholder, and in
    // 'editable' mode (the default) read-only cells hide theirs too.
    const getPlaceholder = controller.hasPlaceholderColumns()
      ? (r: number, c: number): string | undefined => {
          if (edit !== null && edit.row === r && edit.col === c) {
            return undefined;
          }
          const hint = controller.getColumnPlaceholder(c);
          if (hint === undefined) {
            return undefined;
          }
          if (placeholderMode === 'editable' && !controller.isCellEditable(r, c)) {
            return undefined;
          }
          return hint;
        }
      : undefined;
    const placedCells = placedColumns || controller.getCellMetaProvider() !== null;
    if (!wrapEnabled) wrapping.clear();
    const scene = buildPaintScene({
      ...viewport,
      selection: controller.selection,
      getDisplay: (r, c) => components?.has(controller.getPhysicalCol(c)) && !controller.isOutputMasked(c)
        ? ' ' : controller.getDisplay(r, c),
      getType: (_r, c) => controller.getColumnType(c),
      getAlign: (_r, c) => controller.getColumnAlign(c),
      getValue: (r, c) => controller.getValue(r, c),
      getBaseStyle,
      getCfStyle: (r, c) => controller.getCellStyle(r, c),
      getCellMeta: (r, c) => controller.getCellMeta(r, c),
      getTextLayout: placedCells ? (r, c, meta) => controller.getCellTextLayout(r, c, theme, meta) : undefined,
      getSummaryTextLayout: placedColumns ? c => controller.getColumnTextLayout(c, theme) : undefined,
      getVisual: (r, c) => controller.getCellVisual(r, c),
      getSparkline: (r, c, w, h) => controller.getCellSparkline(r, c, w, h),
      getMerge: (r, c) => controller.getMerge(r, c),
      getWrap: wrapEnabled ? (_r, c) => controller.getColumnWrap(c) : undefined,
      measureText: wrapEnabled ? measure : undefined,
      font: `${theme.fontSize}px ${theme.fontFamily}`,
      wrapPaddingX: theme.cellPaddingX,
      hasComment: (r, c) => controller.hasComment(r, c),
      getPlaceholder,
      getSummaryDisplay: (s, c) => controller.getSummaryDisplay(s, c),
      hideSelection: selectionHidden,
    }, wrapEnabled ? wrapping.begin(ctx, density, controller.dataRevision) : wrapText);
    paintScene(ctx, scene, theme, { width, height, dpr: density });
  });

  // Canvas pixels do not update automatically when a web font becomes ready.
  useEffect(() => {
    const fonts = canvasRef.current!.ownerDocument.fonts;
    fonts?.addEventListener('loadingdone', refreshHeaders);
    fonts?.addEventListener('loadingerror', refreshHeaders);
    return () => {
      fonts?.removeEventListener('loadingdone', refreshHeaders);
      fonts?.removeEventListener('loadingerror', refreshHeaders);
    };
  }, []);

  useEffect(() => {
    if (!fitLayout) return;
    return () => controller.setColumnLayout(null);
  }, [controller, fitLayout]);

  // Bind after the definition and paint effects. A render with new columns
  // still has the previous header layout, and the canvas is measured on mount.
  useEffect(() => {
    if (!fitLayout) return;
    // Leave room for the active editor's two-pixel top and bottom borders.
    const metrics = theme.useThemeSizing ? theme : undefined;
    const line = wrapLineHeight(theme.fontSize);
    let minimum = metrics ? line + 4 : Math.max(theme.defaultRowHeight, line);
    if (placedColumns) {
      // Column placement can be sized without evaluating every row's metadata.
      for (let col = 0; col < controller.getColCount(); col++) {
        const pad = controller.getColumnTextLayout(col, theme);
        if (pad) minimum = Math.max(minimum, Math.ceil(line + pad.top + pad.bottom));
      }
    }
    if (!fitColumns) {
      controller.setColumnLayout(null, minimum, metrics);
      return;
    }
    const current = headerModelRef.current!.getLayout();
    const count = leafColumnDefs(columns!).length;
    const measure = sizing.measure ?? measureRef.current;
    controller.setColumnLayout((visibleColumns, manualWidths) => {
      // Controlled records may resize the controller before the next tree binds.
      if (controller.view.cols.length > count) return undefined;
      return computeColumnSizing(columns!, {
        rules: sizing.rules, measure, theme, layout: current,
        viewportWidth: width, rowHeaderWidth: geom.rowHeaderWidth,
        filterIcon: filterable && showFilterIcons, sortIcon: sortable && showSortIcons,
        visibleColumns, manualWidths,
      }).widths;
    }, minimum, metrics);
  }, [
    controller, columns, fitColumns, fitLayout, sizing?.rules, sizing?.measure, theme,
    headerRevision, width, geom.rowHeaderWidth, filterable, showFilterIcons, sortable, showSortIcons,
    placedColumns, geom.colSizes.getCount(),
  ]);

  const clearTooltipTimer = useCallback(() => {
    if (tooltipTimerRef.current !== null) {
      clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = null;
    }
  }, []);

  // Cancel a pending tooltip timer on unmount.
  useEffect(() => clearTooltipTimer, [clearTooltipTimer]);

  useEffect(() => {
    const reset = () => {
      drag.current?.();
      clearTooltipTimer();
      hoverKeyRef.current = null;
      setTooltip(null);
      setMenu(null);
      setFilterPanel(null);
      setEdit(null);
      announce(undefined);
      typedEntry.current = null;
      activeCustomRef.current = null;
      composingRef.current = false;
      // A queued composition event belongs to the old DOM node.
      setInputOwner(previous => ({ inputOwner: controller, dataGeneration: previous.dataGeneration + 1 }));
    };
    if (!current) reset();
    return controller.on('datareplace', reset);
  }, [controller, current, clearTooltipTimer, drag]);

  /**
   * The cell's own display text when the painter is clipping it, else null.
   * Off unless `overflowTooltip` is set. Reuses the paint-time measurer and
   * the paint-time font so the verdict matches what is actually on screen.
   */
  const clippedCellText = useCallback(
    (row: number, col: number): string | null => {
      const measure = measureRef.current;
      if (!overflowTooltip || measure === undefined) {
        return null;
      }
      if (!paintsCellText(controller.getColumnType(col))) {
        return null;
      }
      const merge = controller.getMerge(row, col);
      const cellWidth =
        merge === null ? geom.colSizes.getSize(col) : spanSize(geom.colSizes, merge.col, merge.colspan);
      const cellHeight =
        merge === null ? geom.rowSizes.getSize(row) : spanSize(geom.rowSizes, merge.row, merge.rowspan);
      // A sparkline replaces the cell's text entirely — nothing to truncate.
      if (controller.getCellSparkline(row, col, cellWidth, cellHeight) !== null) {
        return null;
      }
      const text = controller.getDisplay(row, col);
      const meta = controller.getCellMeta(row, col);
      const fit: CellTextFit = {
        text,
        width: cellWidth,
        height: cellHeight,
        paddingX: theme.cellPaddingX,
        align: controller.getColumnAlign(col),
        textLayout: controller.getCellTextLayout(row, col, theme, meta),
        lineHeight: wrapLineHeight(theme.fontSize),
        font: (meta?.fontWeight === 'bold' ? 'bold ' : '') + `${theme.fontSize}px ${theme.fontFamily}`,
        measure,
      };
      if (controller.getColumnWrap(col)) {
        fit.wrap = { lineHeight: wrapLineHeight(theme.fontSize) };
      }
      return isCellTextClipped(fit) ? text : null;
    },
    [controller, geom, overflowTooltip, theme],
  );

  /** The header's own label when the header box is cutting it off, else null. */
  const clippedHeaderLabel = useCallback(
    (header: PositionedHeader): string | null => {
      const measure = measureRef.current;
      if (measure === undefined) {
        return null;
      }
      const font = headerFont(theme, header.depth);
      const leaf = header.col !== undefined;
      const chromeWidth = headerChromeWidth({
        collapsible: header.collapsible,
        collapsed: header.collapsed,
        filterIcon: leaf && allowed(header.col!, 'filterable') && showFilterIcons,
        sortIcon: leaf && allowed(header.col!, 'sortable') && showSortIcons,
        fontSize: theme.fontSize,
        font,
        measure,
      });
      const clipped = isHeaderLabelClipped({
        label: header.label,
        width: header.width - 1,
        // Group headers are centered with no left padding; leaves are inset.
        paddingX: header.isGroup ? 0 : theme.cellPaddingX,
        chromeWidth,
        font,
        measure,
      });
      return clipped ? header.label : null;
    },
    [allowed, showFilterIcons, showSortIcons, theme],
  );

  /**
   * Track the hovered tooltip target and drive the shared overlay: entering a
   * cell with content (comment first, then `cellTooltip`, then clipped text) —
   * or a column header whose label is clipped — schedules the tooltip after
   * {@link TOOLTIP_DELAY_MS}; leaving hides it immediately. Moves within the
   * same target keep the pending timer / visible tooltip.
   */
  const updateHover = useCallback(
    (target: HoverTarget | null) => {
      const key =
        target === null
          ? null
          : target.kind === 'cell'
            ? `c${target.row}:${target.col}`
            : `h${target.header.id}`;
      if (key === hoverKeyRef.current) {
        return;
      }
      hoverKeyRef.current = key;
      clearTooltipTimer();
      setTooltip(null);
      if (target === null) {
        return;
      }
      const text =
        target.kind === 'cell'
          ? controller.isOutputMasked(target.col) ? null : (controller.getComment(target.row, target.col) ??
            cellTooltip?.(target.row, target.col) ??
            clippedCellText(target.row, target.col))
          : clippedHeaderLabel(target.header);
      if (text === null) {
        return;
      }
      const anchor: TooltipAnchor =
        target.kind === 'cell'
          ? { kind: 'cell', row: target.row, col: target.col }
          : {
              kind: 'rect',
              rect: {
                x: target.header.x,
                y: target.header.y,
                width: target.header.width,
                height: target.header.height,
              },
            };
      tooltipTimerRef.current = setTimeout(() => {
        tooltipTimerRef.current = null;
        setTooltip({ text, anchor });
      }, TOOLTIP_DELAY_MS);
    },
    [cellTooltip, clearTooltipTimer, clippedCellText, clippedHeaderLabel, controller],
  );

  /**
   * The link-action payload for a (visual) cell, or null when the cell is not
   * an actionable link: non-`link` column, or empty display text.
   */
  const linkActionAt = useCallback(
    (row: number, col: number): CellActionEvent | null => {
      if (controller.getColumnType(col) !== 'link') {
        return null;
      }
      const display = controller.getDisplay(row, col);
      if (display === '') {
        return null;
      }
      return { row, col, value: controller.getValue(row, col), display };
    },
    [controller],
  );

  /** Fire `onCellAction` for an actionable link cell; true when it was one. */
  const fireLinkAction = useCallback(
    (row: number, col: number): boolean => {
      const action = linkActionAt(row, col);
      if (action === null) {
        return false;
      }
      onCellAction?.(action);
      return true;
    },
    [linkActionAt, onCellAction],
  );

  useEffect(() => editSession?.attach({
    controller,
    keys: () => form.current.rowKeys,
    composing: () => composingRef.current,
    commit: commitEditing,
    cancel: cancelEditing,
    announce,
    focus: () => {
      form.current.ensureVisible();
      form.current.focusGrid();
    },
  }), [controller, editSession, commitEditing, cancelEditing]);

  const dispatchKey = useCallback(
    (input: KeyInput): boolean => {
      // View-only mode: the grid is keyboard-inert (copy stays programmatic).
      if (selectionDisabled) {
        return false;
      }
      const action = interpretKey(input, controller.getEdit() !== null, {
        enterMoves,
        enterBeginsEditing,
        tabNavigation,
        tabMoves,
      });
      const move = (dr: number, dc: number) => {
        if ((input.key === 'Tab' || input.key === 'Enter') && (wrapNavigation || canNavigate)) {
          return moveWithinForm(controller, dr, dc, { wrapNavigation, canNavigate });
        }
        controller.selection.move(dr, dc);
        return true;
      };
      switch (action.type) {
        case 'move':
          if (action.extend) {
            controller.selection.extend(action.dRow, action.dCol);
          } else if (!move(action.dRow, action.dCol) && input.key === 'Tab') {
            // Let focus leave a form at its boundary, including fully locked sheets.
            return false;
          }
          ensureVisible();
          return true;
        case 'edit': {
          const { active } = controller.selection.getState();
          controller.beginEdit(active.row, active.col, action.initial);
          if (action.initial !== undefined) typedEntry.current = controller.getEdit();
          return true;
        }
        case 'commit':
          controller.commitEdit();
          move(action.dRow, action.dCol);
          ensureVisible();
          return true;
        case 'cancel':
          controller.cancelEdit();
          return true;
        case 'delete':
          controller.deleteSelection();
          return true;
        case 'undo':
          controller.undoLast();
          return true;
        case 'redo':
          controller.redoLast();
          return true;
        // Let the browser dispatch the native copy/paste event.
        case 'copy':
        case 'paste':
        case 'none':
          return false;
      }
    },
    [controller, ensureVisible, enterMoves, enterBeginsEditing, tabNavigation, tabMoves, wrapNavigation, canNavigate, selectionDisabled],
  );

  const openFilterPanel = useCallback((col: number, x: number, y: number) => {
    const bounds = clientFrame(rootRef.current!);
    setFilterPanel({ col, x: bounds.left + x * bounds.sx, y: bounds.top + y * bounds.sy });
  }, []);

  const openColumnMenu = useCallback((e: ReactKeyboardEvent, col: number) => {
    if (!e.altKey || e.key !== 'ArrowDown' || isComposing(e)) return false;
    if (controller.getEdit() || col >= controller.getColCount()) return false;
    if (!allowed(col, 'filterable') && !allowed(col, 'sortable')) return false;
    e.preventDefault();
    e.stopPropagation();
    openFilterPanel(col, columnX(geom, scroll.left, col), geom.colHeaderHeight);
    return true;
  }, [allowed, controller, geom, scroll.left, openFilterPanel]);

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!ownsInput(e) || e.defaultPrevented || composingRef.current || isComposing(e)) return;
      if (openColumnMenu(e, controller.getActiveCell().col)) return;
      if (e.key === 'Escape' && cellOverlay !== null && cellOverlay !== undefined && renderCellOverlay !== undefined) {
        closeOverlay();
        e.preventDefault();
        return;
      }
      // Plain Enter on an actionable `link` cell fires the cell action instead
      // of editing or navigating — independent of `enterBeginsEditing`.
      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !selectionDisabled &&
        controller.getEdit() === null
      ) {
        const { active } = controller.selection.getState();
        if (enterActivatesLink !== false && fireLinkAction(active.row, active.col)) {
          e.preventDefault();
          return;
        }
      }
      const handled = dispatchKey({
        key: e.key,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
      });
      if (handled) {
        e.preventDefault();
      }
    },
    [openColumnMenu, cellOverlay, controller, dispatchKey, enterActivatesLink, fireLinkAction, ownsInput, closeOverlay, renderCellOverlay, selectionDisabled],
  );

  /**
   * The data's edge in view coordinates. Pointer interactions and the header
   * chrome stop here rather than at the canvas edge, so the area past the last
   * column/row reads as empty space instead of a phantom column/row.
   */
  const contentEdge = useCallback((): { right: number; bottom: number } => {
    const g = geom;
    const bandH = summaryBandHeight(g);
    const bottom = g.colHeaderHeight + g.rowSizes.getTotalSize() - scroll.top;
    return {
      right: g.rowHeaderWidth + g.colSizes.getTotalSize() - scroll.left,
      // The pinned summary band is chrome, not cells: pointer interactions
      // stop above it, exactly like the space past the last row.
      bottom: bandH === 0 ? bottom : Math.min(bottom, height - bandH),
    };
  }, [geom, scroll, height]);

  const startCellDrag = useCallback((fill: boolean, link?: { row: number; col: number; x: number; y: number }) => {
    const root = rootRef.current!;
    const here = (event: MouseEvent) =>
      event.target instanceof root.ownerDocument.defaultView!.Element &&
      event.target.closest('[role="grid"],[data-taible-control]') === root;
    const revision = controller.dataRevision;
    const hitAt = (event: MouseEvent) => {
      const { x, y } = localPoint(clientFrame(root), event);
      return hitTest(geom, scroll.left, scroll.top, x, y);
    };
    const stationary = (event: MouseEvent) => {
      const hit = hitAt(event);
      return hit.region === 'cell' && hit.row === link!.row && hit.col === link!.col &&
        Math.hypot(event.clientX - link!.x, event.clientY - link!.y) <= 3;
    };
    let target: { row: number; col: number } | null = null;
    startDrag(root, event => {
      if (link && !stationary(event)) link = undefined;
      if (!here(event)) return;
      const hit = hitAt(event);
      if (hit.region === 'cell') {
        target = { row: hit.row, col: hit.col };
        if (!fill && !selectionDisabled) controller.selection.extendTo(target);
      }
    }, event => {
      if (link && here(event) && stationary(event) && revision === controller.dataRevision) {
        fireLinkAction(link.row, link.col);
      }
      // Dropping a fill onto another grid or outside the page must not write.
      if (fill && target && here(event)) controller.fillTo(target.row, target.col);
    });
  }, [controller, geom, scroll, startDrag, fireLinkAction, selectionDisabled]);

  const onMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!primaryClick(e) || !ownsPointer(e)) return;
      const root = rootRef.current;
      if (root === null) {
        return;
      }
      // A custom editor that opted in commits its draft on any mouse-down
      // outside its container (inside clicks stop propagation and never reach
      // this handler). Without the option, the factory owns the lifecycle.
      const activeCustom = activeCustomRef.current;
      if (activeCustom !== null && activeCustom.commitOnOutsideClick) {
        controller.commitEdit();
      }
      const { x, y } = localPoint(clientFrame(root), e);
      // A drag starting on a header border resizes that column/row instead of selecting.
      const border = hitResizeHandle(geom, scroll.left, scroll.top, x, y);
      if (border !== null) {
        e.preventDefault();
        focusGrid();
        const { type, index } = border;
        const start = type === 'col' ? x : y;
        const size = type === 'col' ? controller.getColumnWidth(index) : controller.getRowHeight(index);
        const physicalCol = type === 'col' ? controller.getPhysicalCol(index) : null;
        startDrag(root, event => {
          const current = localPoint(clientFrame(root), event);
          const delta = (type === 'col' ? current.x : current.y) - start;
          const next = Math.max(8, size + delta);
          if (type === 'col') {
            resized.current = true;
            controller.resizeCol(index, next);
          } else {
            controller.resizeRow(index, next);
          }
        }, () => {
          if (physicalCol === null) return;
          const width = controller.getColumnWidth(index);
          if (width !== size) onColumnResize?.({ col: index, physicalCol, width });
        });
        return;
      }
      // Clicks past the last column/row hit nothing — keep focus, keep selection.
      const edge = contentEdge();
      if (x >= edge.right || y >= edge.bottom) {
        focusGrid();
        return;
      }
      const hit = hitTest(geom, scroll.left, scroll.top, x, y);
      if (hit.region === 'cell') {
        const doc = root.ownerDocument;
        const before = doc.activeElement;
        const focused = doc.hasFocus();
        if (!selectionDisabled) {
          if (e.shiftKey) {
            controller.selection.extendTo({ row: hit.row, col: hit.col });
          } else {
            controller.selection.setActive({ row: hit.row, col: hit.col });
          }
        }
        // A link still reports the click first, even in a view-only grid.
        onCellClick?.({ row: hit.row, col: hit.col }, e);
        const defer = props.linkActivation === 'click';
        if (!defer) fireLinkAction(hit.row, hit.col);
        // A callback may have opened and focused a dialog (including a
        // portal). Do not let either the grid or the native press take it back.
        const after = doc.activeElement;
        if (e.defaultPrevented || !root.isConnected || (focused && !doc.hasFocus()) ||
          (after !== before && after !== root && after !== imeSurfaceRef.current)) {
          e.preventDefault();
          return;
        }
        // The native canvas press would focus its tab-indexed parent after
        // our handler, blur the IME surface and cancel this very drag.
        if (imeSurfaceRef.current) e.preventDefault();
        focusGrid();
        const link = defer && !e.shiftKey && controller.getColumnType(hit.col) === 'link'
          ? { row: hit.row, col: hit.col, x: e.clientX, y: e.clientY } : undefined;
        if (!selectionDisabled || link) startCellDrag(false, link);
        return;
      }
      if (!selectionDisabled) {
        switch (hit.region) {
          case 'colHeader':
            controller.selection.selectColumn(hit.col);
            break;
          case 'rowHeader':
            controller.selection.selectRow(hit.row);
            break;
          case 'corner':
            controller.selection.selectAll();
            break;
        }
      }
      focusGrid();
    },
    [ownsPointer, focusGrid, controller, geom, scroll, contentEdge, fireLinkAction, onCellClick,
      selectionDisabled, startCellDrag, startDrag, onColumnResize, imeSurfaceRef, props.linkActivation],
  );

  const onMouseMove = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (drag.current || !ownsPointer(e)) return;
      const root = rootRef.current;
      if (root === null) {
        return;
      }
      const { x, y } = localPoint(clientFrame(root), e);

      // Idle hover: show a resize cursor when over a header border, a pointer
      // cursor over actionable link cells, and drive the comment / custom cell
      // tooltip for hovered body cells (plus clipped column-header labels when
      // `overflowTooltip` is on).
      const border = hitResizeHandle(geom, scroll.left, scroll.top, x, y);
      let hoverCell: { row: number; col: number } | null = null;
      let hoverTarget: HoverTarget | null = null;
      if (border === null) {
        const edge = contentEdge();
        if (x < edge.right && y < edge.bottom) {
          const hit = hitTest(geom, scroll.left, scroll.top, x, y);
          if (hit.region === 'cell') {
            hoverCell = { row: hit.row, col: hit.col };
            hoverTarget = { kind: 'cell', row: hit.row, col: hit.col };
          }
        }
        if (hoverTarget === null && overflowTooltip && y < geom.colHeaderHeight && x >= geom.rowHeaderWidth) {
          const header = colHeadersRef.current.find(
            (h) => x >= h.x && x < h.x + h.width && y >= h.y && y < h.y + h.height,
          );
          if (header !== undefined) {
            hoverTarget = { kind: 'header', header };
          }
        }
      }
      root.style.cursor =
        border !== null
          ? border.type === 'col'
            ? 'col-resize'
            : 'row-resize'
          : hoverCell !== null && linkActionAt(hoverCell.row, hoverCell.col) !== null
            ? 'pointer'
            : '';
      updateHover(hoverTarget);
    },
    [drag, ownsPointer, geom, scroll, contentEdge, linkActionAt, overflowTooltip, updateHover],
  );

  const onMouseLeave = useCallback(() => {
    updateHover(null);
  }, [updateHover]);

  const closeFilterPanel = useCallback(() => {
    setFilterPanel(null);
    focusGrid();
  }, [focusGrid]);

  /** Edit menu items only make sense when the active cell accepts edits. */
  const activeCellEditable = useCallback((): boolean => {
    const { active } = controller.selection.getState();
    return controller.isCellEditable(active.row, active.col);
  }, [controller]);

  const copyItem = useCallback(
    (): MenuItem => ({ id: 'copy', label: uiText(locale, 'menu.copy'), action: () => void transfer('copy') }),
    [locale, transfer],
  );

  const cutItem = useCallback(
    (): MenuItem => ({ id: 'cut', label: uiText(locale, 'menu.cut'), action: () => void transfer('cut') }),
    [locale, transfer],
  );

  /** The `'clipboard-only'` preset: Copy, plus Cut when editing is allowed. */
  const clipboardOnlyMenu = useCallback(
    (): MenuItemSpec[] => [copyItem(), activeCellEditable() && cutItem()],
    [activeCellEditable, copyItem, cutItem],
  );

  const defaultMenu = useCallback(
    (hit: HitResult): MenuItemSpec[] => {
      const canEdit = activeCellEditable();
      const items: MenuItemSpec[] = [
        copyItem(),
        canEdit && cutItem(),
        (canEdit || !!props.onPastePreview) && { id: 'paste', label: uiText(locale, 'menu.paste'), action: () => void transfer('paste') },
        canEdit && { id: 'clear', label: uiText(locale, 'menu.clear'), action: () => controller.deleteSelection() },
        { id: 'sep1', separator: true },
        { id: 'undo', label: uiText(locale, 'menu.undo'), disabled: !controller.undo.canUndo(), action: () => controller.undoLast() },
        { id: 'redo', label: uiText(locale, 'menu.redo'), disabled: !controller.undo.canRedo(), action: () => controller.redoLast() },
      ];
      // Column-header actions: hide the clicked column / reveal all.
      if (hit.region === 'colHeader' && hit.col >= 0) {
        const col = hit.col;
        const colX = columnX(geom, scroll.left, col);
        items.push({ id: 'sep2', separator: true });
        const canFilter = allowed(col, 'filterable');
        if ((canFilter && !showFilterIcons) || (!canFilter && allowed(col, 'sortable'))) {
          items.push({
            id: 'filter-col',
            label: uiText(locale, canFilter ? 'menu.filter' : 'sort.advanced'),
            action: () => openFilterPanel(col, colX, geom.colHeaderHeight),
          });
        }
        items.push(
          { id: 'hide-col', label: uiText(locale, 'menu.hideColumn'), action: () => controller.hideColumn(col) },
          { id: 'show-all-cols', label: uiText(locale, 'menu.showColumns'), action: () => controller.showAllColumns() },
        );
      }
      return items;
    },
    [activeCellEditable, controller, copyItem, cutItem, transfer, props.onPastePreview, allowed, geom, openFilterPanel, scroll.left, showFilterIcons, locale],
  );

  const onContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!ownsPointer(e)) return;
      const spec = props.contextMenu;
      // 'none': no grid menu at all — leave the browser's default menu alone.
      if (spec === 'none' || (selectionDisabled && typeof spec !== 'function')) {
        return;
      }
      e.preventDefault();
      const root = rootRef.current;
      if (root === null) {
        return;
      }
      const { x, y } = localPoint(clientFrame(root), e);
      // No menu for the empty space past the last column/row.
      const edge = contentEdge();
      if (x >= edge.right || y >= edge.bottom) {
        return;
      }
      const hit = hitTest(geom, scroll.left, scroll.top, x, y);
      const items = buildMenu(
        typeof spec === 'function' ? spec(hit) : spec === 'clipboard-only' ? clipboardOnlyMenu() : defaultMenu(hit),
      );
      // An all-filtered-out menu (e.g. clipboard-only on a read-only grid
      // could be empty if Copy were removed) renders nothing, not an empty box.
      if (items.length === 0) {
        return;
      }
      setMenu({ x: e.clientX, y: e.clientY, items });
    },
    [ownsPointer, controller, geom, scroll, props, clipboardOnlyMenu, defaultMenu, contentEdge, selectionDisabled],
  );

  const closeMenu = useCallback(() => {
    setMenu(null);
    focusGrid();
  }, [focusGrid]);

  const runMenuItem = useCallback((item: MenuItem) => {
    if (item.disabled === true || item.action === undefined) {
      return;
    }
    // Move focus before asynchronous clipboard work so the menu blur cannot cancel it.
    closeMenu();
    item.action();
  }, [closeMenu]);

  const onDoubleClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!primaryClick(e) || !ownsPointer(e)) return;
      // View-only mode: no UI-initiated editing.
      if (selectionDisabled) {
        return;
      }
      const root = rootRef.current;
      if (root === null) {
        return;
      }
      // Ignore double-clicks past the last column/row (the mousedown was ignored
      // there too, so editing would target an unrelated cell).
      const { x, y } = localPoint(clientFrame(root), e);
      const edge = contentEdge();
      if (x >= edge.right || y >= edge.bottom) {
        return;
      }
      const { active } = controller.selection.getState();
      controller.beginEdit(active.row, active.col);
    },
    [ownsPointer, controller, contentEdge, selectionDisabled],
  );

  const gridId = useId();
  const metrics = useGridInput({
    ref: rootRef, controller, framed, touch: props.touchScroll ?? true, accepts: ownsSurface,
    inertia: !!props.touchInertia && !edit && !cellOverlay && !filterPanel && !menu,
    geom, width, height, scroll, setScroll,
  });

  const scene = sceneWindow(viewport);
  const focusedCell = gridFocused && !selectionHidden && edit === null
    ? gridFocus(gridId, controller, layout, getVisibleCellRect, locale)
    : undefined;
  const multipleSorts = controller.getSortConfigs().length > 1;
  // The controller replaces the visual size manager on column moves and hides.
  // Scrolling alone can reuse the same mapping, even for a deep header tree.
  const headerBands = useMemo(() => indexHeaderBands(layout,
    (leaf) => binding && !binding.byPhysical.has(leaf) ? -1 : controller.view.cols.getVisualIndex(leaf),
  ), [layout, binding, controller, geom.colSizes]);
  const colHeaders = positionHeaderBands(geom, scroll.left, scene.visibleCols, headerBands, headerHeights.rows);
  const rowHeaders = rowHeaderCells(geom, scroll.top, scene.visibleRows);

  // Clip scrolling titles and their buttons behind the frozen columns.
  const pinnedWidth = geom.colSizes.getOffset(geom.frozenCols);
  const pinnedHeight = glass ? geom.rowSizes.getOffset(Math.min(geom.frozenRows, geom.rowSizes.getCount())) : 0;
  const pinnedHeader = (h: PositionedHeader) =>
    h.col === undefined ? h.frozenGroup : h.col < geom.frozenCols;
  const orderedColHeaders = [
    ...colHeaders.filter(h => !pinnedHeader(h)),
    ...colHeaders.filter(pinnedHeader),
  ];
  const orderedRowHeaders = [
    ...rowHeaders.filter((h) => h.row >= geom.frozenRows),
    ...rowHeaders.filter((h) => h.row < geom.frozenRows),
  ];
  // Hit-test the topmost (last painted) title first, including pinned groups.
  colHeadersRef.current = orderedColHeaders.slice().reverse();

  // The header band and the row gutter stop at the data's edge (not the canvas
  // edge) so a grid wider/taller than its content shows plain background — not
  // a phantom header strip or gutter — past the last column/row.
  const headerBandWidth = Math.max(
    0,
    Math.min(width, geom.rowHeaderWidth + geom.colSizes.getTotalSize() - scroll.left) -
      geom.rowHeaderWidth,
  );
  const gutterHeight = Math.max(
    0,
    Math.min(height - summaryBandHeight(geom), geom.colHeaderHeight + geom.rowSizes.getTotalSize() - scroll.top) -
      geom.colHeaderHeight,
  );

  const editRect = edit !== null
    ? editorRect(controller, geom, edit.row, edit.col, scroll.left, scroll.top)
    : null;

  // IME defect #1 (2026-08-08): rect of the *selected* cell while not editing.
  // The hidden composition textarea is parked here so the IME has a real editable
  // element focused before the first keystroke.
  const imeActive =
    current && props.imeSafeInput === true ? controller.selection.getState().active : null;
  const imeRect =
    imeActive !== null && edit === null
      ? cellRect(geom, scroll.left, scroll.top, imeActive.row, imeActive.col)
      : null;

  // The IME needs a visible anchor before the regular editor exists.
  const startImeInput = () => {
    composingRef.current = true;
    const cell = controller.getActiveCell();
    if (!selectionDisabled && controller.isCellEditable(cell.row, cell.col)) ensureVisible(cell);
  };

  // Uncontrolled while composing. Always discard consumed or rejected input
  // so a later editable cell cannot inherit text typed on a locked cell.
  const finishImeInput = (surface: HTMLTextAreaElement) => {
    const value = surface.value;
    surface.value = '';
    if (value === '' || selectionDisabled) return;
    const { row, col } = controller.selection.getState().active;
    controller.beginEdit(row, col, value);
    typedEntry.current = controller.getEdit();
    setEdit(typedEntry.current);
  };

  // Resolve a custom editor for the edited column: the column must name an
  // editor kind and the registry must have it. Otherwise the built-in editors
  // below render as usual (unknown kinds fall back to the plain text editor).
  const customEditorKind = edit !== null ? controller.getColumnEditor(edit.col) : undefined;
  const customEntry =
    customEditorKind !== undefined && editors !== undefined
      ? (editors.resolve(customEditorKind) ?? null)
      : null;

  // Mount the custom editor factory into its host container for one edit
  // session. Commit/cancel run through the controller so custom editors join
  // the normal pipeline (sanitization, validation, undo, cellcommit 'edit').
  // `editRect` is intentionally not a dependency: it is a fresh object every
  // render and only the mount-time rectangle is handed to the factory.
  useEffect(() => {
    const container = customContainerRef.current;
    if (customEntry === null || edit === null || editRect === null || container === null || controller.getEdit() === null) {
      return;
    }
    const session = { commitOnOutsideClick: customEntry.commitOnOutsideClick };
    activeCustomRef.current = session;
    const instance = customEntry.factory({
      value: edit.draft,
      rect: editRect,
      container,
      row: edit.row,
      col: edit.col,
      commit: (next) => {
        if (activeCustomRef.current !== session) return;
        controller.updateDraft(next);
        controller.commitEdit();
        focusGrid();
      },
      cancel: () => {
        if (activeCustomRef.current !== session) return;
        controller.cancelEdit();
        focusGrid();
      },
    });
    instance.focus?.();
    return () => {
      activeCustomRef.current = null;
      instance.destroy?.();
      container.replaceChildren();
    };
  }, [controller, customEntry, edit, framed, focusGrid]);
  const overlayRect =
    cellOverlay !== null && cellOverlay !== undefined && renderCellOverlay !== undefined
      ? getVisibleCellRect(cellOverlay.row, cellOverlay.col)
      : null;
  useEffect(() => {
    if (!keyed) return;
    if (!cellOverlay || !overlayRect) {
      closeOverlay();
      return;
    }
    const current = controller.getActiveCell();
    if (current.row !== cellOverlay.row || current.col !== cellOverlay.col) {
      controller.selection.setActive(cellOverlay);
    }
  }, [keyed, cellOverlay, overlayRect, closeOverlay, controller]);
  // Cell-anchored tooltips follow the scroll (and vanish with their cell);
  // header-anchored ones already carry their own header-band rect.
  const tooltipRect =
    tooltip === null
      ? null
      : tooltip.anchor.kind === 'cell'
        ? getVisibleCellRect(tooltip.anchor.row, tooltip.anchor.col)
        : tooltip.anchor.rect;

  // Fill handle nub at the bottom-right corner of the selection (hidden while
  // editing and whenever the selection itself is hidden).
  const selBounds = controller.selection.getSelectionBounds();
  const fillNubRect =
    edit === null && !selectionHidden
      ? cellRect(geom, scroll.left, scroll.top, selBounds.end.row, selBounds.end.col)
      : null;

  /**
   * Render the active-cell editor. The DOM widget varies by the column's editor
   * kind: a `<select>` for dropdowns, a date input, an autocomplete input backed
   * by a `<datalist>`, or the default IME-aware textarea.
   */
  const renderEditor = (e: EditState, rect: { x: number; y: number; width: number; height: number }) => {
    const kind = controller.getEditorKind(e.col);
    const editorLabel = uiText(locale, 'grid.editor', cellLocation(controller, layout, e.row, e.col));
    const options = controller.getCellOptions(e.row, e.col) ?? [];
    const baseStyle: CSSProperties = {
      position: 'absolute',
      left: rect.x,
      top: rect.y,
      width: rect.width,
      height: rect.height,
      margin: 0,
      border: `2px solid ${theme.activeBorder}`,
      boxSizing: 'border-box',
      font: `${theme.fontSize}px ${theme.fontFamily}`,
      padding: `0 ${theme.cellPaddingX}px`,
      outline: 'none',
      background: theme.background,
      color: theme.textColor,
      lineHeight: theme.useThemeSizing ? `${wrapLineHeight(theme.fontSize)}px` : undefined,
    };
    const meta = controller.getCellMeta(e.row, e.col);
    const placement = controller.getCellTextLayout(e.row, e.col, theme, meta);
    if (placement) {
      const line = wrapLineHeight(theme.fontSize);
      const font = (meta?.fontWeight === 'bold' ? 'bold ' : '') + baseStyle.font;
      const wrap = controller.getColumnWrap(e.col);
      const measure = measureRef.current;
      const lines = wrap && measure
        ? wrapText(e.draft, Math.max(1, rect.width - placement.left - placement.right), font, measure).length
        : 1;
      const block = textBlock(rect, placement, line * lines);
      const top = block.y - rect.y;
      const left = block.x - rect.x;
      const right = Math.max(0, rect.width - block.width - left);
      const bottom = Math.max(0, rect.height - block.height - top);
      // An inset outline leaves even a zero-pixel padding exact.
      baseStyle.border = 0;
      baseStyle.boxShadow = `inset 0 0 0 2px ${theme.activeBorder}`;
      baseStyle.font = font;
      baseStyle.textAlign = textAlignment(controller.getColumnType(e.col), controller.getColumnAlign(e.col));
      baseStyle.padding = `${top}px ${right}px ${bottom}px ${left}px`;
      baseStyle.lineHeight = line + 'px';
      baseStyle.minWidth = 0;
      baseStyle.whiteSpace = wrap ? 'pre-wrap' : 'pre';
      baseStyle.overflow = 'hidden';
    }
    const change = (value: string): void => {
      controller.updateDraft(value);
      setEdit(controller.getEdit());
    };
    const blur = () => {
      if (editSession && composingRef.current) {
        announce('grid.composing');
        return;
      }
      composingRef.current = false;
      controller.commitEdit();
    };
    const keyDown = (ev: ReactKeyboardEvent): void => {
      if (composingRef.current || isComposing(ev)) return;
      const handled = dispatchKey({ key: ev.key, shiftKey: ev.shiftKey, ctrlKey: false, metaKey: false, altKey: false });
      if (handled) {
        ev.preventDefault();
        ev.stopPropagation();
        focusGrid();
      }
    };

    if (kind === 'dropdown' && options.length <= 100) {
      return (
        <select
          ref={(el) => { editorRef.current = el; }}
          data-testid="lattica-editor-select"
          aria-label={editorLabel}
          value={e.draft}
          onChange={(ev) => {
            controller.updateDraft(ev.target.value);
            controller.commitEdit();
          }}
          onKeyDown={(ev) => {
            keyDown(ev);
          }}
          onBlur={blur}
          style={baseStyle}
        >
          <option value="" />
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }

    if (kind === 'date') {
      return (
        <input
          ref={(el) => { editorRef.current = el; }}
          type="date"
          data-testid="lattica-editor-date"
          aria-label={editorLabel}
          value={e.draft}
          onChange={(ev) => change(ev.target.value)}
          onKeyDown={(ev) => {
            keyDown(ev);
          }}
          onBlur={blur}
          style={baseStyle}
        />
      );
    }

    if (kind === 'autocomplete' || kind === 'dropdown') {
      // Large dropdowns use the same searchable, bounded list as autocomplete.
      const query = e.draft.normalize('NFKC').toLowerCase();
      const suggestions: string[] = [];
      for (const option of options) {
        if (option.normalize('NFKC').toLowerCase().includes(query)) suggestions.push(option);
        if (suggestions.length === 100) break;
      }
      return (
        <>
          <input
            ref={(el) => { editorRef.current = el; }}
            list={listId}
            data-testid={kind === 'dropdown' ? 'lattica-editor-select' : 'lattica-editor-autocomplete'}
            aria-label={editorLabel}
            value={e.draft}
            onChange={(ev) => change(ev.target.value)}
            onKeyDown={(ev) => {
              keyDown(ev);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onBlur={blur}
            style={baseStyle}
          />
          <datalist id={listId} data-testid="lattica-editor-datalist">
            {suggestions.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </>
      );
    }

    // Default: IME-aware textarea (text / number / checkbox columns).
    return (
      <textarea
        ref={(el) => { editorRef.current = el; }}
        data-testid="lattica-editor"
        aria-label={editorLabel}
        value={e.draft}
        onChange={(ev) => change(ev.target.value)}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        onKeyDown={(ev) => {
          if (composingRef.current || isComposing(ev)) return;
          const handled = dispatchKey({
            key: ev.key,
            shiftKey: ev.shiftKey,
            ctrlKey: ev.ctrlKey,
            metaKey: ev.metaKey,
            altKey: ev.altKey,
          });
          if (handled) {
            ev.preventDefault();
            ev.stopPropagation();
            focusGrid();
          }
        }}
        onBlur={blur}
        style={{ ...baseStyle, resize: 'none' }}
      />
    );
  };

  // A backdrop filter establishes a containing block for fixed descendants.
  // Keep the menu and its full-screen dismiss target in viewport coordinates.
  const viewportMenu = (node: ReactElement) =>
    glass || clientFrame(rootRef.current!).sx !== 1 ? createPortal(node, rootRef.current!.ownerDocument.body) : node;

  const grid = (
    <div
      ref={rootRef}
      id={gridId}
      role="grid"
      lang={locale?.id}
      aria-labelledby={props.ariaLabelledBy}
      aria-activedescendant={focusedCell?.id}
      aria-multiselectable={!selectionDisabled}
      aria-readonly={selectionDisabled || undefined}
      aria-rowcount={controller.getRowCount()}
      aria-colcount={controller.getColCount()}
      tabIndex={0}
      data-testid="lattica-grid"
      data-render-limit={budget && height < requestedHeight ? budget.reasons.join(' ') : undefined}
      data-material={material}
      className={props.className}
      data-ime-safe={props.imeSafeInput === true ? 'true' : undefined}
      style={{
        position: 'relative',
        width: autoSize !== 'content' && fill ? '100%' : width,
        // autoHeight always uses the computed pixel height (all rows), even
        // when `fill` still drives the width from the parent element.
        height: autoSize !== 'content' && fill && !autoHeight && !props.bodyScroll ? '100%' : height,
        overflow: 'hidden',
        outline: gridFocused ? '2px solid ' + theme.activeBorder : 'none',
        outlineOffset: -2,
        ...(framed ? { background: glass ? 'transparent' : theme.background } : pane),
        userSelect: 'none',
        ...props.style,
      }}
      onKeyDown={onKeyDown}
      onCopy={handleClipboard}
      onCut={handleClipboard}
      onPaste={handleClipboard}
      onFocus={event => {
        const owned = ownsInput(event);
        setGridFocused(owned);
        if (owned) setDeselected(false);
      }}
      onBlur={event => {
        cancelClipboard();
        if (ownsInput(event)) {
          setGridFocused(false);
          drag.current?.();
        }
      }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      onContextMenu={onContextMenu}
      onDoubleClick={onDoubleClick}
    >
      <canvas ref={canvasRef} style={{
        width, height, position: 'absolute', top: 0, left: 0,
        // Keep overscan text out of the translucent column and row headers.
        clipPath: glass ? 'inset(' + geom.colHeaderHeight + 'px 0 0 ' + geom.rowHeaderWidth + 'px)' : undefined,
      }} />
      {components && <ComponentCells registry={components} grid={controller} keys={rowKeys}
        nonce={props.nonce} scene={scene} viewport={viewport} theme={theme} />}

      {/* Column header band (DOM, multi-level). Ends at the last column. */}
      <div
        onMouseDownCapture={() => { resized.current = false; }}
        onClickCapture={event => {
          // A resize ending above a header can synthesize a click on it.
          if (!primaryClick(event) || (resized.current && event.detail > 0)) event.stopPropagation();
        }}
        style={{
          position: 'absolute',
          top: 0,
          left: geom.rowHeaderWidth,
          width: headerBandWidth,
          height: geom.colHeaderHeight,
          overflow: 'hidden',
          background: glass ? 'transparent' : theme.headerBackground,
          borderBottom: `1px solid ${theme.headerGridLineColor}`,
        }}
      >
        {orderedColHeaders.map((h) => {
          const level = theme.headerLevels?.[h.depth ?? 0];
          const background = level?.background ?? theme.headerBackground;
          const clip = geom.rowHeaderWidth + (pinnedHeader(h) ? 0 : pinnedWidth) - h.x;
          // Overscan keeps the controls mounted but outside the tab sequence.
          const tabIndex = h.width > clip && h.x < geom.rowHeaderWidth + headerBandWidth ? 0 : -1;
          const leaf = h.col !== undefined;
          const withFilter = leaf && allowed(h.col!, 'filterable') && showFilterIcons;
          const canSort = leaf && allowed(h.col!, 'sortable');
          const withSort = canSort && showSortIcons;
          const actionCount = Number(withFilter) + Number(withSort);
          const active = leaf && controller.hasColumnFilter(h.col!);
          const detail = active ? filterDescription(locale, controller.getColumnAutoFilter(h.col!)) : '';
          const direction = leaf ? controller.getSortDirection(h.col!) : null;
          const priority = direction && controller.getSortPriority(h.col!);
          const sortHint = priority ? uiText(locale, 'header.priority', {
            level: priority, direction: uiText(locale, direction === 'asc' ? 'sort.asc' : 'sort.desc'),
          }) : '';
          const actionWidth = headerActionWidth(theme.fontSize);
          const available = Math.max(0, h.width - theme.cellPaddingX - HEADER_RESIZE_GAP - 1);
          const slot = Math.min(actionWidth, available / Math.max(1, actionCount));
          const actionStyle: CSSProperties = {
            width: slot, flex: 'none', height: Math.min(h.height, actionWidth),
            display: 'inline-flex', justifyContent: 'center', alignItems: 'center',
            border: 0, padding: 0, borderRadius: 4, overflow: 'hidden', outlineOffset: -2, outlineColor: 'currentColor',
            cursor: 'pointer', userSelect: 'none', background: 'transparent', color: 'inherit',
            font: 'inherit', fontSize: Math.min(theme.fontSize, slot),
          };
          return <div
            key={h.id}
            role="columnheader"
            aria-sort={priority === 1 ? direction === 'asc' ? 'ascending' : 'descending' : undefined}
            title={[detail, sortHint].filter(Boolean).join(' · ') || undefined}
            onKeyDownCapture={leaf ? e => { openColumnMenu(e, h.col!); } : undefined}
            data-taible-control={h.collapsible ? '' : undefined}
            onClick={
              h.collapsible
                ? () => {
                    headerModelRef.current?.toggle(h.id);
                    refreshHeaders();
                  }
                : canSort && !showSortIcons
                  ? (e) => {
                      toggleColumnSort(h.col!, e.shiftKey);
                      force();
                    }
                : undefined
            }
            style={{
              position: 'absolute',
              left: h.x - geom.rowHeaderWidth,
              top: h.y,
              width: h.width,
              height: h.height,
              boxSizing: 'border-box',
              background: glass ? tint(background, '93') : background,
              clipPath: clip > 0 ? 'inset(0 0 0 ' + clip + 'px)' : undefined,
              borderRight: `1px solid ${theme.headerGridLineColor}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: h.isGroup ? 'center' : 'flex-start',
              paddingLeft: h.isGroup ? 0 : theme.cellPaddingX,
              paddingRight: actionCount ? HEADER_RESIZE_GAP : 0,
              paddingTop: headerPaddingY,
              paddingBottom: headerPaddingY,
              whiteSpace: 'pre-line',
              overflow: fitHeaders || actionCount ? 'hidden' : undefined,
              lineHeight: `${headerLineHeight}px`,
              fontFamily: theme.fontFamily,
              fontSize: theme.fontSize,
              fontWeight: level?.fontWeight,
              color: level?.color ?? theme.headerTextColor,
              cursor: h.collapsible || (canSort && !showSortIcons) ? 'pointer' : 'default',
            }}
          >
            {h.collapsible ? (h.collapsed ? '▸ ' : '▾ ') : ''}
            {fitHeaders || actionCount
              ? <span style={{
                  whiteSpace: 'pre', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
                  flex: level?.align ? 1 : undefined, textAlign: level?.align,
                }}>{h.label}</span>
              : h.label}
            {!h.isGroup && h.col !== undefined && (
              <>
                {withFilter && (
                  <button type="button"
                    tabIndex={tabIndex}
                    aria-pressed={active}
                    aria-haspopup="dialog"
                    aria-expanded={filterPanel?.col === h.col}
                    onMouseDown={stopControlClick}
                    onKeyDown={(e) => e.stopPropagation()}
                    aria-label={`filter column ${h.col}`}
                    title={detail || uiText(locale, 'header.filter', { column: h.col + 1 })}
                    data-testid={`lattica-filter-${h.col}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openFilterPanel(h.col!, h.x, geom.colHeaderHeight);
                    }}
                    style={{ ...actionStyle, marginLeft: 'auto', background: active ? theme.selectionFill : 'transparent' }}
                  >
                    {active
                      ? <svg aria-hidden="true" viewBox="0 0 16 16" width="1em" height="1em" fill="currentColor">
                          <path d="M1 2h14v2l-5.5 6v4l-3 1v-5L1 4z" />
                        </svg>
                      : '▽'}
                  </button>
                )}
                {withSort && (
                  <span
                    role="button"
                    aria-label={`sort column ${h.col}`}
                    title={sortHint || uiText(locale, 'header.sort', { column: h.col + 1 })}
                    tabIndex={tabIndex}
                    onMouseDown={stopControlClick}
                    onKeyDown={activateHeaderButton}
                    data-testid={`lattica-sort-${h.col}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleColumnSort(h.col!, e.shiftKey);
                      force();
                    }}
                    style={{ ...actionStyle, marginLeft: withFilter ? 0 : 'auto' }}
                  >
                    {direction === 'asc' ? '▲' : direction === 'desc' ? '▼' : '⇅'}
                    {multipleSorts && priority && <sup style={{ fontSize: '.72em', fontWeight: 700 }}>{priority}</sup>}
                  </span>
                )}
              </>
            )}
          </div>;
        })}
      </div>

      {/* Row-number gutter (DOM). Ends at the last row. */}
      {showRowNumbers && (
        <div
          style={{
            position: 'absolute',
            top: geom.colHeaderHeight,
            left: 0,
            width: geom.rowHeaderWidth,
            height: gutterHeight,
            overflow: 'hidden',
            background: glass ? 'transparent' : theme.headerBackground,
            borderRight: `1px solid ${theme.headerGridLineColor}`,
          }}
        >
          {orderedRowHeaders.map((h) => (
            <div
              key={h.row}
              role="rowheader"
              style={{
                position: 'absolute',
                top: h.y - geom.colHeaderHeight,
                left: 0,
                width: geom.rowHeaderWidth,
                height: h.height,
                boxSizing: 'border-box',
                background: glass ? tint(theme.headerBackground, '88') : theme.headerBackground,
                clipPath: pinnedHeight && h.row >= geom.frozenRows && h.y < geom.colHeaderHeight + pinnedHeight
                  ? 'inset(' + (geom.colHeaderHeight + pinnedHeight - h.y) + 'px 0 0)' : undefined,
                borderBottom: `1px solid ${theme.headerGridLineColor}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: theme.fontFamily,
                fontSize: theme.fontSize,
                color: theme.headerTextColor,
              }}
            >
              {controller.isRowParent(h.row) && (
                <span
                  role="button"
                  aria-label={`toggle row group ${h.row}`}
                  title={uiText(locale, 'header.toggleGroup', { row: h.row + 1 })}
                  tabIndex={0}
                  onMouseDown={stopControlClick}
                  onKeyDown={activateHeaderButton}
                  data-testid={`lattica-rowgroup-${h.row}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!primaryClick(e)) return;
                    controller.toggleRowGroup(h.row);
                    force();
                  }}
                  style={{
                    marginLeft: 2 + controller.getRowDepth(h.row) * 8,
                    marginRight: 2,
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  {controller.isRowCollapsed(h.row) ? '▸' : '▾'}
                </span>
              )}
              {h.label}
            </div>
          ))}
        </div>
      )}

      {/* Top-left corner. */}
      {showRowNumbers && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: geom.rowHeaderWidth,
            height: geom.colHeaderHeight,
            background: glass ? tint(theme.headerBackground, '93') : theme.headerBackground,
            borderRight: `1px solid ${theme.headerGridLineColor}`,
            borderBottom: `1px solid ${theme.headerGridLineColor}`,
          }}
        />
      )}

      {/* Master/detail panels for expanded, visible rows. */}
      {props.renderDetail !== undefined &&
        scene.visibleRows
          .filter((row) => controller.isDetailExpanded(row))
          .map((row) => {
            // Only the row's y/height matter here, so column 0 is sufficient.
            const rect = cellRect(geom, scroll.left, scroll.top, row, 0);
            const dh = controller.getDetailHeight();
            const top = rect.y + rect.height - dh;
            return (
              <div
                key={`detail-${row}`}
                data-taible-control=""
                data-testid={`lattica-detail-${controller.getPhysicalRow(row)}`}
                style={{
                  position: 'absolute',
                  left: geom.rowHeaderWidth,
                  top,
                  width: width - geom.rowHeaderWidth,
                  height: dh,
                  boxSizing: 'border-box',
                  background: theme.background,
                  borderTop: `1px solid ${theme.headerGridLineColor}`,
                  overflow: 'auto',
                }}
              >
                {props.renderDetail!(controller.getPhysicalRow(row))}
              </div>
            );
          })}

      {/* IME composition surface (opt-in `imeSafeInput`).

          The grid root is a div[tabindex=0]; a div cannot host IME composition, so the
          first character of a Japanese conversion was swallowed (`sakurai` → `あくらい`).
          Parking a focused, transparent textarea over the selected cell keeps composition
          alive before typing starts. The first input opens a normal edit session, so
          validation/commit paths are unchanged. */}
      {imeRect !== null && imeActive !== null && (
        <textarea
          key={dataGeneration}
          ref={imeSurfaceRef}
          data-testid="lattica-ime-surface"
          aria-label={uiText(locale, 'grid.entry')}
          aria-controls={gridId}
          aria-activedescendant={focusedCell?.id}
          onCompositionStart={startImeInput}
          onBlur={ev => {
            composingRef.current = false;
            ev.currentTarget.value = '';
          }}
          onChange={ev => {
            if (!composingRef.current) finishImeInput(ev.currentTarget);
          }}
          onCompositionEnd={ev => {
            composingRef.current = false;
            finishImeInput(ev.currentTarget);
          }}
          style={{
            position: 'absolute',
            left: imeRect.x,
            top: imeRect.y,
            width: imeRect.width,
            height: imeRect.height,
            margin: 0,
            padding: 0,
            border: 'none',
            outline: 'none',
            resize: 'none',
            // Invisible but focusable and IME-capable. `opacity: 0` (not
            // visibility/display) is required — hidden elements cannot host composition.
            opacity: 0,
            background: 'transparent',
            color: 'transparent',
            caretColor: 'transparent',
            zIndex: 5,
          }}
        />
      )}

      {/* Active-cell editor overlay (kind depends on the column's cell type).
          A registered custom editor mounts into a host container instead;
          key events inside it stay with the factory (no grid Enter/Escape). */}
      {edit !== null &&
        editRect !== null &&
        (customEntry !== null ? (
          <div
            ref={customContainerRef}
            data-testid="lattica-editor-custom"
            data-taible-control=""
            onKeyDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: editRect.x,
              top: editRect.y,
              width: editRect.width,
              height: editRect.height,
              boxSizing: 'border-box',
              zIndex: 6,
            }}
          />
        ) : (
          <Fragment key={dataGeneration}>{renderEditor(edit, editRect)}</Fragment>
        ))}

      {/* Controlled cell overlay, anchored to the target cell's bottom-left. */}
      {cellOverlay !== null && cellOverlay !== undefined && renderCellOverlay !== undefined && overlayRect !== null && (
        <CellOverlay anchor={overlayRect} width={width} height={height} onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented || isComposing(event)) return;
          const owner = (event.target as Element).closest('[role="grid"]');
          if (owner && owner !== rootRef.current) return;
          event.preventDefault();
          event.stopPropagation();
          closeOverlay();
        }}>
          {renderCellOverlay({
            rowKey,
            row: cellOverlay.row,
            col: cellOverlay.col,
            rect: {
              left: overlayRect.x,
              top: overlayRect.y,
              width: overlayRect.width,
              height: overlayRect.height,
            },
            close: closeOverlay,
          })}
        </CellOverlay>
      )}

      {/* Fill handle nub at the selection's bottom-right corner. */}
      {fillNubRect !== null && (
        <div
          data-testid="lattica-fill-handle"
          onMouseDown={(e) => {
            e.stopPropagation();
            if (!primaryClick(e)) return;
            e.preventDefault();
            startCellDrag(true);
          }}
          style={{
            position: 'absolute',
            left: fillNubRect.x + fillNubRect.width - 4,
            top: fillNubRect.y + fillNubRect.height - 4,
            width: 7,
            height: 7,
            background: theme.activeBorder,
            border: '1px solid #fff',
            boxSizing: 'border-box',
            cursor: 'crosshair',
            zIndex: 5,
          }}
        />
      )}

      {/* Hover tooltip (cell comment or `cellTooltip` content), below the cell. */}
      {tooltip !== null && tooltipRect !== null && (
        <div
          role="tooltip"
          data-testid="lattica-tooltip"
          style={{
            position: 'absolute',
            left: tooltipRect.x,
            top: tooltipRect.y + tooltipRect.height + 2,
            zIndex: 12,
            maxWidth: 280,
            padding: '4px 8px',
            boxSizing: 'border-box',
            background: theme.background,
            border: `1px solid ${theme.headerGridLineColor}`,
            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
            fontFamily: theme.fontFamily,
            fontSize: theme.fontSize,
            color: theme.textColor,
            whiteSpace: 'pre-wrap',
            pointerEvents: 'none',
          }}
        >
          {tooltip.text}
        </div>
      )}

      {/* Context menu overlay. */}
      {menu !== null && viewportMenu(
        <>
          <div
            data-testid="lattica-menu-backdrop"
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); closeMenu(); }}
            style={{ position: 'fixed', inset: 0, zIndex: 10 }}
          />
          <div
            role="menu"
            lang={locale?.id}
            ref={menuRef}
            data-testid="lattica-menu"
            onWheel={event => event.stopPropagation()}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.key === 'Escape' || event.key === 'Tab') {
                event.preventDefault();
                closeMenu();
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
                const step = event.key === 'ArrowUp' ? -1 : 1;
                nodes[(nodes.indexOf(event.target as HTMLElement) + step + nodes.length) % nodes.length]!.focus({ preventScroll: true });
              }
            }}
            style={{
              position: 'fixed', boxSizing: 'border-box',
              left: 'clamp(8px, ' + menu.x + 'px, 100vw - 224px)',
              top: 'clamp(8px, ' + menu.y + 'px, 100dvh - 368px)',
              zIndex: 11,
              width: 'min(216px, calc(100vw - 16px))', maxHeight: 'min(360px, calc(100dvh - 16px))',
              overflow: 'auto', overflowWrap: 'anywhere', overscrollBehavior: 'contain',
              background: theme.background,
              border: `1px solid ${theme.headerGridLineColor}`,
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
              padding: Math.max(4, inset) + 'px 0', borderRadius: theme.borderRadius,
              fontFamily: theme.fontFamily,
              fontSize: theme.fontSize,
            }}
          >
            {menu.items.map((item) =>
              item.separator === true ? (
                <div
                  key={item.id}
                  style={{ height: 1, background: theme.headerGridLineColor, margin: '4px 0' }}
                />
              ) : (
                <div
                  key={item.id}
                  role="menuitem"
                  tabIndex={-1}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      runMenuItem(item);
                    }
                  }}
                  aria-disabled={item.disabled === true}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (primaryClick(e)) runMenuItem(item);
                  }}
                  style={{
                    padding: '4px 12px',
                    cursor: item.disabled === true ? 'default' : 'pointer',
                    color: item.disabled === true ? theme.headerGridLineColor : theme.textColor,
                  }}
                >
                  {item.label}
                </div>
              ),
            )}
          </div>
        </>
      )}

      {focusedCell && <FocusedRow cell={focusedCell} />}
      {notice && <div role="alert" data-taible-control=""
        style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
        {uiText(locale, notice)}
      </div>}
      {clipboardFailed && <button type="button" data-taible-control="" onClick={() => setClipboardFailed(false)}
        style={{ position: 'absolute', insetInline: 4, bottom: 4, zIndex: 10, padding: 6 }}>
        <span role="alert">{uiText(locale, 'clipboard.failed')}</span> ×
      </button>}
      {props.scrollbars !== 'none' && (
        <GridScrollbars controller={controller} gridId={gridId} locale={locale} metrics={metrics} nonce={props.nonce}
          scroll={scroll} setScroll={setScroll} color={theme.activeBorder} />
      )}
      {filterPanel !== null && (
        <FilterPanel {...filterPanel} controller={controller} theme={theme} locale={locale} close={closeFilterPanel}
          layout={layout} filterable={allowed(filterPanel.col, 'filterable')} sortable={allowed(filterPanel.col, 'sortable')}
          filterColumns={permitted('filterable')} sortColumns={permitted('sortable')}
          allowRawTextFilter={allowRawTextFilter} nonce={props.nonce} />
      )}
    </div>
  );
  if (!framed) return grid;

  // Separate the rounded frame from the rectangular scroll viewport. Its
  // origin remains the hit-test origin; menus, editors and focus never clip.
  const stretch = fill && autoSize !== 'content';
  return (
    <div data-taible-frame="" data-material={material} style={{
      boxSizing: 'border-box', padding: inset, borderRadius: theme.borderRadius,
      ...pane, minWidth: 0,
      width: stretch ? '100%' : width + inset * 2,
      height: stretch && !autoHeight && !props.bodyScroll ? '100%' : height + inset * 2,
    }}>
      {grid}
    </div>
  );
});

export const LatticaGrid = LatticaGridImpl;
