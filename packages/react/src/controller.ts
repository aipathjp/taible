/**
 * GridController — the headless model that the React component drives. It owns
 * the formula {@link SheetEngine}, row/column {@link SizeManager}s, the
 * {@link SelectionModel}, and an {@link UndoManager}, and exposes intent-level
 * methods (edit, move, delete, paste, resize). It is fully DOM-free and
 * therefore unit-testable on its own; the component is a thin view over it.
 */

import { groupedRows, type RowGrouping } from './row-grouping.js';
import {
  SizeManager,
  ClipboardBudget,
  parseNumberInput,
  protectClipboardText,
  resolveClipboardLimits,
  type ClipboardLimits,
  type ClipboardMode,
  type ColumnCopyPolicy,
  SelectionModel,
  UndoManager,
  Emitter,
  ConditionalFormatModel,
  SearchState,
  searchGrid,
  MergeModel,
  ValidationModel,
  DetailModel,
  CommentModel,
  aggregate,
  formatNumber,
  computeCellVisual,
  computeSparkline,
  type CfVisualRule,
  type CellVisual,
  type IconSet,
  type SparklineKind,
  type SparklineShape,
  type AggregateFn,
  type Validator,
  type MergeArea,
  type Command,
  cellHistoryCost,
  type PasteParser,
  type CellAddress,
  type CfStyle,
  type SearchOptions,
  type CellValue,
  type FillDirection,
  type GridStateSnapshot,
  forEachCell,
  normalizeRange,
  fillRegion,
  toA1,
  parseA1,
  type ColumnDef,
  type CellCodec,
  type SummaryRowSpec,
} from '@ai-path/tb-core';
import {
  DataView,
  SortModel,
  FilterModel,
  NestedRowModel,
  filteredHiddenRows,
  validateViewQuery,
  resolveFieldViewQuery,
  type FieldViewQuery,
  type ViewFields,
  type ViewQuery,
  type ColumnFilter,
  validateSortConfigs,
  toggleSortConfig,
  type SortConfig,
  type AutoFilter,
  type FormatFacet,
  type SortDirection,
  type FilterCondition,
  type NestedRowNode,
} from '@ai-path/tb-data';
import { SheetEngine, FormulaError, type CellContent, type FormulaAccess, type FormulaPolicy } from '@ai-path/tb-formula';
import {
  checkCellLayout, resolveCellLayout, type CellLayoutOptions, type CellLayoutTheme, type CellTextLayout,
} from './cell-layout.js';
import {
  PasteReview, type Draft, type Proposal, type PastePlan, type PastePlanOptions,
  type PasteApplyOptions, type PasteCorrection, type PasteResult,
} from './paste-review.js';
import { ClipboardPolicyError, copyRules, outputMask } from './output-policy.js';
import { ColumnStatistics } from './column-statistics.js';
import { columnAccess, editorFilter } from './view-columns.js';
import { defaultTheme } from './theme.js';
import { spanSize, type GridGeometry } from './geometry.js';
import { parseBarValue, type CellAlign } from './cell-types.js';
import { editorKindForType, type EditorKind } from './editors.js';
import {
  normalizeFlexibleTimeInput,
  normalizeTimeInput,
  sanitizeFlexibleTimeDraft,
  sanitizeTimeDraft,
  type TimeInputOptions,
} from './time-input.js';
import { formatElapsedDisplay, normalizeElapsedInput, sanitizeElapsedDraft } from './elapsed-time.js';
import { autoRowHeight, type MeasureText } from './measure.js';
import { hasFullWidthNumeric, normalizeFullWidth, type FullWidthMode } from './input-normalize.js';
import {
  resolveOverscan,
  resolvePatchLimits,
  yieldToBrowser,
  type CellPatch,
  type CellPatchLimits,
  type CellPatchOptions,
  type CellPatchResult,
  type CellPatchStatus,
  type GridPerformanceOptions,
} from './performance.js';
import { PatchBuffer } from './patch-buffer.js';
import type { EnterMoves } from './keyboard.js';
import type { DensitySizing } from './density.js';

type RowMetrics = Pick<DensitySizing, 'defaultRowHeight' | 'rowHeaderWidth'>;

export { parseNumberInput, type ClipboardMode } from '@ai-path/tb-core';

type ColumnFitter = (
  visible: number[],
  manual: ReadonlyMap<number, number>,
) => readonly number[] | undefined;

export interface GridControllerOptions extends GridPerformanceOptions {
  /** Treat leading '=' in all cell writes as literal text. Defaults to 'allow'. */
  formulaPolicy?: FormulaPolicy;
  /** Physical columns and reference rectangles for a restricted business sheet. */
  formulaAccess?: FormulaAccess;
  rowCount: number;
  colCount: number;
  defaultRowHeight?: number;
  defaultColWidth?: number;
  rowHeaderWidth?: number;
  colHeaderHeight?: number;
  frozenRows?: number;
  frozenCols?: number;
  /**
   * Direction Enter moves the active cell (navigation and post-commit).
   * Shift+Enter moves the opposite way. Default `{ row: 1, col: 0 }` (down);
   * `{ row: 0, col: 1 }` gives Excel-style rightward entry.
   */
  enterMoves?: EnterMoves;
  /**
   * When true, a plain Enter on a cell begins editing instead of moving.
   * Default false (Enter only moves — the historical behavior).
   */
  enterBeginsEditing?: boolean;
  /**
   * When false, Tab is not handled by the grid, so the browser's default
   * focus navigation applies. Default true (Tab moves within the grid).
   */
  tabNavigation?: boolean;
  /**
   * When true (default), clicking outside the grid hides the selection
   * visuals until the grid is interacted with again. Set false to keep the
   * selection highlighted while other UI (e.g. a toolbar) is used.
   */
  outsideClickDeselects?: boolean;
  /**
   * View-only mode: selection is neither drawn nor mutable through the UI,
   * and UI-initiated editing is blocked. Programmatic APIs (selection,
   * copySelection, setCellText, …) keep working. Default false.
   */
  selectionDisabled?: boolean;
  /** Default mode for clipboard operations, including the React grid. */
  clipboardMode?: ClipboardMode;
  /** Upper bounds for clipboard operations, including programmatic copy and paste. */
  clipboardLimits?: ClipboardLimits;
}

export interface EditState {
  row: number;
  col: number;
  draft: string;
}

/** Options for {@link GridController.autoSizeRows} (wrap-aware row heights). */
export interface AutoSizeRowsOptions {
  /** Text measurer, e.g. `canvasMeasurer(ctx)` or a deterministic mock. */
  measure: MeasureText;
  /** CSS font the cells are painted with, e.g. `13px system-ui`. */
  font: string;
  /** Line height in px — use `wrapLineHeight(theme.fontSize)` to match paint. */
  lineHeight: number;
  /** Match the active grid's text placement when sizing wrapped and padded cells. */
  theme?: CellLayoutTheme;
  /** Horizontal cell padding per side (default 6, the theme default). */
  paddingX?: number;
  /** Vertical padding added to the wrapped block height (default 6). */
  paddingY?: number;
  /** Minimum row height; defaults to the controller's default row height. */
  minHeight?: number;
  /** Visual rows to size; every visible row when omitted. */
  rows?: readonly number[];
}

/** A typed filter choice with its display label and count after other filters. */
export interface ColumnFacet {
  value: CellValue;
  label: string;
  count: number;
  selected: boolean;
}

export interface CellChange {
  row: number;
  col: number;
  physicalRow: number;
  physicalCol: number;
  prev: string;
  next: string;
  /** Submitted text when a conversion changed it before the write. */
  input?: string;
}

/**
 * Source of a {@link CellCommitEvent}. Built-in interactions emit the literal
 * kinds; programmatic writes ({@link GridController.setCellText} with a
 * `source` option) may carry any app-defined string (e.g. `'revert'`,
 * `'time-link'`) so a `cellcommit` handler can recognize — and ignore — its
 * own writes. The `(string & {})` member keeps literal autocompletion while
 * accepting arbitrary strings.
 */
export type CellCommitSource =
  | 'edit'
  | 'paste'
  | 'patch'
  | 'fill'
  | 'replace'
  | 'delete'
  | 'undo'
  | 'redo'
  | (string & {});

export interface CellCommitEvent {
  source: CellCommitSource;
  changes: CellChange[];
}

/** Options for {@link GridController.setCellText} (programmatic writes). */
export interface SetCellTextOptions {
  /**
   * Custom `cellcommit` source, propagated verbatim. When set, the write
   * emits a `cellcommit` event (only if the stored text actually changed) so
   * apps can distinguish their own programmatic writes from user edits —
   * e.g. a validation handler reverting to the previous value tags the
   * revert write and ignores it when it comes back, avoiding revert loops.
   * When omitted, no `cellcommit` is emitted (legacy behavior).
   */
  source?: string;
  /**
   * Write even when the target cell/column is read-only
   * ({@link GridController.isCellEditable} returns false). Default false —
   * a write to a read-only cell is a silent no-op. Use true for app-driven
   * transcription into protected cells (e.g. time-linked cells).
   */
  bypassReadOnly?: boolean;
  /**
   * Record the write in undo history (default true, the historical
   * behavior). `false` applies the content without touching the undo/redo
   * stacks — Ctrl+Z will not resurface the overwritten value.
   */
  undoable?: boolean;
}

export interface ColumnInputOptions {
  sanitizeDraft?: (draft: string, prev: string) => string;
  maxLength?: number;
  commitTransform?: (raw: string) => string | null;
}

export interface SetDataOptions {
  resize?: boolean;
}

/**
 * Display-only override hook. Called with the **physical** (data) cell
 * coordinates and the base display text (formatted value). Return a string to
 * replace the painted text for that cell, or null to keep the base display.
 * The displayed string is also the default clipboard value. Stored values,
 * edit text and the explicit edit clipboard mode are unchanged.
 */
export type DisplayOverride = (
  physicalRow: number,
  physicalCol: number,
  baseDisplay: string,
) => string | null;

/**
 * Per-cell metadata returned by a {@link CellMetaProvider} (Handsontable
 * `cells()` 相当). Presentation fields (`background` / `color` / `fontWeight`)
 * are merged into the paint pipeline **above** conditional-format, search, and
 * validation styles but **below** the selection tint and the active-cell
 * border. `readOnly: true` is OR-composed with
 * {@link GridController.setCellReadOnly} and
 * {@link GridController.setColumnEditable} inside
 * {@link GridController.isCellEditable} — any of the three can lock a cell.
 */
export interface CellMeta extends CellLayoutOptions {
  /** Cell background color (wins over conditional-format backgrounds). */
  background?: string;
  /** Cell text color (wins over conditional-format text colors). */
  color?: string;
  /** Font weight for the painted cell text. Default `'normal'`. */
  fontWeight?: 'bold' | 'normal';
  /** When true the cell is read-only regardless of column/cell editability. */
  readOnly?: boolean;
  /** Per-cell choices. Omit to inherit the column, pass [] to allow only clearing. */
  options?: readonly string[];
}

/**
 * Cell-meta provider. Called with **physical** (data) coordinates on every
 * scene build, so meta derived from external state (a pending-save Map, an
 * audit diff…) is re-read each frame — call
 * {@link GridController.refreshCellMeta} after mutating that state to force a
 * repaint. Return null for "no meta on this cell".
 */
export type CellMetaProvider = (physicalRow: number, physicalCol: number) => CellMeta | null;

/**
 * Per-column behavior options attached alongside the cell type via
 * {@link GridController.setColumnType}. Currently these tune the `time`
 * input pipeline; see {@link TimeInputOptions}.
 */
export type ColumnTypeOptions = TimeInputOptions;

/**
 * Emitted when an edit commit is refused: full-width input on a
 * `fullWidthMode: 'reject'` column, a `commitTransform` returning null for
 * non-empty input, a value outside the effective option list, or a
 * column/cell validator failing after commit.
 */
export interface InputRejectEvent {
  /** Visual row of the edited cell. */
  row: number;
  /** Visual column of the edited cell. */
  col: number;
  /** The raw text whose commit was refused. */
  raw: string;
  /** Converted candidate when a label was resolved but not allowed. */
  converted?: string;
  reason: 'fullwidth' | 'transform' | 'validator' | 'option';
}

/**
 * Emitted after {@link GridController.insertRow} / {@link GridController.removeRow}
 * (and their undo/redo) mutate the physical row set. `index` is the physical
 * row index of the insertion/removal point.
 */
export interface RowsChangeEvent {
  kind: 'insert' | 'remove';
  index: number;
  count: number;
}

interface ControllerEvents {
  change: void;
  /** A complete data load, including an empty one with unchanged dimensions. */
  datareplace: void;
  /** Direct selection changes, excluding re-clamping after a view refresh. */
  selectionchange: CellAddress;
  edit: EditState | null;
  cellcommit: CellCommitEvent;
  viewstate: GridStateSnapshot;
  inputreject: InputRejectEvent;
  rowschange: RowsChangeEvent;
}

/**
 * Everything a physical row carries besides engine content, captured so a
 * removed row can be restored by a single undo step.
 */
interface RowSnapshot {
  /** Engine content (editable text / literal) per physical column. */
  cells: CellContent[];
  /** Row-height override, or null when the row uses the default height. */
  height: number | null;
  /** Physical columns whose cells were marked read-only on this row. */
  readOnlyCols: number[];
  /** In-cell sparklines attached to this row. */
  sparklines: { col: number; values: number[]; kind: SparklineKind }[];
  /** Comments attached to this row. */
  comments: { col: number; text: string }[];
  /** Whether the row's master/detail panel was expanded. */
  detailExpanded: boolean;
  /**
   * Exact merge list to restore (captured by remove so undo is lossless), or
   * null to shift existing merges positionally (fresh inserts).
   */
  merges: MergeArea[] | null;
}

/** Format an engine value for display in a cell. */
export function formatValue(value: ReturnType<SheetEngine['getValue']>): string {
  if (FormulaError.is(value)) {
    return value.type;
  }
  if (value === null) {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return String(value);
}

/** Escape a string for use as a literal inside a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mapToRecord(map: ReadonlyMap<number, number>): Record<number, number> | undefined {
  if (map.size === 0) {
    return undefined;
  }
  const record: Record<number, number> = {};
  for (const [key, value] of map) {
    record[key] = value;
  }
  return record;
}

function nonEmptyArray<T>(items: T[]): T[] | undefined {
  return items.length === 0 ? undefined : items;
}

function isIdentityOrder(order: readonly number[]): boolean {
  return order.every((physical, visual) => physical === visual);
}

function validIndex(index: number, count: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < count;
}

/** Physical row of a `"row,col"` metadata key. */
function rowOfCellKey(key: string): number {
  return Number(key.slice(0, key.indexOf(',')));
}

function sparseOrder(order: readonly number[], count: number): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const index of order) {
    if (validIndex(index, count) && !seen.has(index)) {
      seen.add(index);
      out.push(index);
    }
  }
  for (let index = 0; index < count; index++) {
    if (!seen.has(index)) {
      out.push(index);
    }
  }
  return out;
}

/**
 * Replace occurrences of `query` in `text` honoring the search options used to
 * find it. `wholeCell` replaces the entire text when it matches; `regex` treats
 * `query` as a pattern; otherwise a literal global replace is performed. An
 * invalid regex leaves the text unchanged.
 */
export function replaceInText(
  text: string,
  query: string,
  replacement: string,
  options?: SearchOptions,
): string {
  const caseSensitive = options?.caseSensitive ?? false;
  const wholeCell = options?.wholeCell ?? false;
  const useRegex = options?.regex ?? false;
  const flags = caseSensitive ? 'g' : 'gi';
  try {
    const body = useRegex ? query : escapeRegExp(query);
    const re = new RegExp(wholeCell ? `^(?:${body})$` : body, flags);
    return text.replace(re, replacement);
  } catch {
    return text;
  }
}

interface ColumnCache {
  current?: ColumnStatistics;
  writing: boolean;
}

/** Observe actual writes, including direct calls and user-defined history commands. */
class GridEngine extends SheetEngine {
  constructor(
    private readonly cache: ColumnCache,
    private readonly beforeWrite: (address: CellAddress) => void,
    formulaPolicy?: FormulaPolicy,
    formulaAccess?: FormulaAccess,
  ) {
    super({ formulaPolicy, formulaAccess });
  }

  resetStorage(): void {
    this.cache.current = undefined;
    this.resetCells();
  }

  override setContent(address: CellAddress, value: CellContent): Set<string> {
    const cache = this.cache;
    const nested = cache.writing;
    cache.writing = true;
    try {
      this.beforeWrite(address);
      if (nested) cache.current = undefined;
      if (cache.current && this.formulaPolicy === 'allow') {
        // Overwriting an anchor can remove cells from the *previous* spill
        // outside the new result. The old extent is not available here.
        // Column-scoped formula access only allows scalar results.
        const previous = super.getContent(address);
        if (typeof previous === 'string' && previous.length > 1 && previous[0] === '=') {
          cache.current = undefined;
        }
      }
      const changed = super.setContent(address, value);
      if (cache.current && !cache.current.invalidate(changed)) cache.current = undefined;
      return changed;
    } catch (error) {
      // A failed evaluation may have changed more than the requested cell.
      cache.current = undefined;
      throw error;
    } finally {
      cache.writing = nested;
    }
  }
}

interface HistoryCell extends CellAddress {
  prev: string;
}

type PatchOutcome = 'applied' | 'unchanged' | 'rejected';

export class GridController {
  private readonly patchLimits: Required<CellPatchLimits>;
  private readonly metrics: GridPerformanceOptions['metrics'];
  // Every physical write and every index mapping mutation invalidates other
  // in-flight patch requests, even if the new view happens to have the same size.
  private revision = 0;
  private readonly columnCache: ColumnCache = { writing: false };
  private hasValueRules?: boolean;
  private recording: Map<string, HistoryCell> | null = null;
  private readonly storage: GridEngine;
  readonly engine: SheetEngine;
  private replacement = 0;
  /** Physical-indexed sizes (resize edits these by physical row/col). */
  readonly rowSizes: SizeManager;
  readonly colSizes: SizeManager;
  readonly selection: SelectionModel;
  readonly undo: UndoManager;
  readonly overscan: number;
  /** Conditional-format rules applied across the grid (value-based). */
  readonly conditionalFormat = new ConditionalFormatModel();
  /** Current search matches/navigation state. */
  readonly search = new SearchState();
  /** Merged cell areas (visual coordinates). */
  readonly merges = new MergeModel();
  /** Per-cell validation; invalid cells are tinted red. Keyed by physical coords. */
  readonly validation = new ValidationModel((row, col) => {
    const choices = this.physicalOptions(row, col);
    return choices === undefined ? undefined : (value) => this.allowedChoice(choices, value, col);
  });
  /** Cell comments (keyed by physical coords, like sparklines/validation). */
  readonly comments = new CommentModel();
  /** Master/detail expansion state (physical row keys). */
  readonly details = new DetailModel();
  /** Extra height reserved below an expanded master row for its detail panel. */
  private detailHeight = 120;
  /** Allowed option lists for dropdown/autocomplete columns (physical col). */
  private readonly columnOptions = new Map<number, readonly string[]>();
  private readonly definitionOptions = new Map<number, readonly string[]>();
  /** Excel-style number format patterns per physical column. */
  private readonly columnFormats = new Map<number, string>();
  /** Visual conditional-format rules (color scale / data bar / icon set) per physical column. */
  private readonly columnVisualRules = new Map<number, CfVisualRule>();
  /** In-cell sparkline series per physical cell ("row,col"). */
  private readonly cellSparklines = new Map<string, { values: number[]; kind: SparklineKind }>();
  /** View transform (sort/filter) mapping visual↔physical indices. */
  readonly view: DataView;
  private readonly sortModel = new SortModel();
  private readonly filterModel = new FilterModel();
  private readonly nestedRows = new NestedRowModel([]);
  private readonly textColumns = new Set<number>();
  private readonly columnTypes = new Map<number, string>();
  /** Custom editor kind per physical column (consumed by the React view). */
  private readonly columnEditors = new Map<number, string>();
  private readonly columnTypeOptions = new Map<number, ColumnTypeOptions>();
  private readonly columnLayouts = new Map<number, CellLayoutOptions>();
  private readonly columnAligns = new Map<number, CellAlign>();
  /** Text-wrap flags per physical column (default off). */
  private readonly columnWraps = new Map<number, boolean>();
  /** Empty-cell placeholder hints per physical column (default none). */
  private readonly columnPlaceholders = new Map<number, string>();
  private readonly columnEditable = new Map<number, boolean>();
  private readonly cellReadOnly = new Set<string>();
  private readonly columnInputs = new Map<number, ColumnInputOptions>();
  private policies = new Map<number, ColumnCopyPolicy>();
  private reviewDefs = new Map<number, ColumnDef>();
  private reviewVersion = 0;
  private readonly pasteParsers = new Map<number, PasteParser>();
  private readonly pasteParsersFromDefs = new Map<number, PasteParser>();
  private readonly columnInputsFromDefs = new Set<number>();
  /** Current unique field → physical column. A null entry marks an ambiguous name. */
  private readonly columnFields = new Map<string, number | null>();
  /** Preserve duplicate and unnamed slots so a preset cannot silently bind to the last matching field. */
  private viewFields: (string | null)[] = [];
  /** Pinned summary (footer) row specs, rendered below the body. */
  private summarySpecs: readonly SummaryRowSpec[] = [];
  /** Explicit full-width input policy overrides (physical col). */
  private readonly columnFullWidthModes = new Map<number, FullWidthMode>();
  private readonly searchKeys = new Set<string>();
  /** Display-only text override (audit snapshots, per-column formatting…). */
  private displayOverride: DisplayOverride | null = null;
  /** Per-cell meta provider (style + readOnly), keyed by physical coords. */
  private cellMetaProvider: CellMetaProvider | null = null;
  private readonly emitter = new Emitter<ControllerEvents>();
  private suppressChangeEvents = false;

  private rowCount: number;
  private colCount: number;
  private readonly defaultRowHeight: number;
  private readonly defaultColWidth: number;
  /** Visible-indexed sizes derived from the view; consumed by geometry(). */
  private viewRowSizes: SizeManager;
  private viewColSizes: SizeManager;
  /** Defaults written by legacy column definitions are not manual resizes. */
  private readonly definitionWidths = new Set<number>();
  private fitColumns: ColumnFitter | null = null;
  private minRowHeight = 0;
  private rowMetrics?: RowMetrics;
  readonly rowHeaderWidth: number;
  /** Base header height from options, before multi-line auto-expansion. */
  private readonly baseColHeaderHeight: number;
  /** Effective header height consumed by {@link geometry}. */
  private colHeaderHeightPx: number;
  frozenRows: number;
  frozenCols: number;
  /** Enter-key movement delta (see {@link GridControllerOptions.enterMoves}). */
  readonly enterMoves: EnterMoves;
  /** Whether a plain Enter begins editing instead of moving. */
  readonly enterBeginsEditing: boolean;
  /** Whether Tab navigates within the grid. */
  readonly tabNavigation: boolean;
  /** Whether clicking outside the grid hides the selection visuals. */
  readonly outsideClickDeselects: boolean;
  /** View-only mode: no selection visuals and no UI selection/edit operations. */
  readonly selectionDisabled: boolean;
  readonly clipboardMode: ClipboardMode;
  readonly clipboardLimits: Readonly<Required<ClipboardLimits>>;

  /** Changes on a data write or a remapping of the visible coordinates. */
  get dataRevision(): number {
    return this.revision;
  }

  /** Effective column-header band height (px). See {@link getHeaderHeight}. */
  get colHeaderHeight(): number {
    return this.colHeaderHeightPx;
  }

  private editState: EditState | null = null;

  constructor(options: GridControllerOptions) {
    this.storage = new GridEngine(this.columnCache, ({ row, col }) => {
      this.revision++;
      this.validation.cancelPending(row, col);
      if (this.recording === null) return;
      const key = row + ',' + col;
      if (!this.recording.has(key)) {
        this.recording.set(key, { row, col, prev: this.getPhysicalEditText(row, col) });
      }
    }, options.formulaPolicy, options.formulaAccess);
    this.engine = this.storage;
    this.undo = new UndoManager({ limit: options.undoLimit, budget: options.undoBudget });
    this.overscan = resolveOverscan(options.overscan);
    this.patchLimits = resolvePatchLimits(options);
    this.metrics = options.metrics;
    this.rowCount = options.rowCount;
    this.colCount = options.colCount;
    this.defaultRowHeight = options.defaultRowHeight ?? 24;
    this.defaultColWidth = options.defaultColWidth ?? 100;
    this.rowSizes = new SizeManager({ count: options.rowCount, defaultSize: this.defaultRowHeight });
    this.colSizes = new SizeManager({ count: options.colCount, defaultSize: this.defaultColWidth });
    this.view = new DataView(options.rowCount, options.colCount);
    const remapped = () => {
      this.revision++;
      this.columnCache.current = undefined;
    };
    this.view.rows.subscribe(remapped);
    this.view.cols.subscribe(remapped);
    this.conditionalFormat.subscribe(() => { this.hasValueRules = undefined; });
    this.viewRowSizes = this.rowSizes;
    this.viewColSizes = this.colSizes;
    this.selection = new SelectionModel({
      rowCount: options.rowCount,
      colCount: options.colCount,
    });
    this.rowHeaderWidth = options.rowHeaderWidth ?? 48;
    this.baseColHeaderHeight = options.colHeaderHeight ?? 24;
    this.colHeaderHeightPx = this.baseColHeaderHeight;
    this.frozenRows = options.frozenRows ?? 0;
    this.frozenCols = options.frozenCols ?? 0;
    this.enterMoves = options.enterMoves ?? { row: 1, col: 0 };
    this.enterBeginsEditing = options.enterBeginsEditing ?? false;
    this.tabNavigation = options.tabNavigation ?? true;
    this.outsideClickDeselects = options.outsideClickDeselects ?? true;
    this.selectionDisabled = options.selectionDisabled ?? false;
    this.clipboardMode = options.clipboardMode ?? 'display';
    this.clipboardLimits = Object.freeze(resolveClipboardLimits(options.clipboardLimits));
    this.selection.subscribe(() => {
      if (!this.suppressChangeEvents) {
        this.emitter.emit('selectionchange', this.getActiveCell());
        this.emitter.emit('change', undefined);
      }
    });
    // A full load clears several models but publishes one complete view.
    const repaint = () => {
      if (!this.suppressChangeEvents) this.emitter.emit('change', undefined);
    };
    this.validation.subscribe(repaint);
    this.comments.subscribe(repaint);
    this.details.subscribe(() => {
      if (!this.suppressChangeEvents) this.rebuildRowSizes();
      repaint();
    });
  }

  private setSelectionDimensions(rowCount: number, colCount: number): void {
    this.suppressChangeEvents = true;
    try {
      this.selection.setDimensions(rowCount, colCount);
    } finally {
      this.suppressChangeEvents = false;
    }
  }

  getRowCount(): number {
    return this.view.getRowCount();
  }
  getColCount(): number {
    return this.view.getColCount();
  }

  /** Rebuild both directions from the same physical slots. A field may become
   * unique again when the other slot is removed. Never guess among duplicates. */
  private bindColumnFields(fields: (string | null)[]): void {
    this.viewFields = fields;
    this.columnFields.clear();
    fields.forEach((field, col) => {
      if (field !== null) this.columnFields.set(field, this.columnFields.has(field) ? null : col);
    });
  }

  private setPhysicalDimensions(rowCount: number, colCount: number, emit: boolean): void {
    if (rowCount < 0) {
      throw new RangeError(`rowCount must be >= 0, got ${rowCount}`);
    }
    if (colCount < 0) {
      throw new RangeError(`colCount must be >= 0, got ${colCount}`);
    }
    const prevRows = this.rowCount;
    const prevCols = this.colCount;
    if (rowCount === prevRows && colCount === prevCols) {
      return;
    }

    const filters = this.filterModel.getFilters();
    const sort = this.sortModel.getConfigs();
    if (rowCount > prevRows) {
      this.view.rows.insert(prevRows, rowCount - prevRows);
    } else if (rowCount < prevRows) {
      const removed = Array.from({ length: prevRows - rowCount }, (_, i) => rowCount + i);
      this.view.rows.remove(removed);
    }
    if (colCount > prevCols) {
      this.view.cols.insert(prevCols, colCount - prevCols);
    } else if (colCount < prevCols) {
      const removed = Array.from({ length: prevCols - colCount }, (_, i) => colCount + i);
      this.bindColumnFields(this.viewFields.slice(0, colCount));
      this.view.cols.remove(removed);
      for (const filter of filters) {
        if (filter.col >= colCount) this.filterModel.remove(filter.col);
      }
      this.sortModel.setConfigs(sort.filter(key => key.col < colCount));
    }

    this.rowCount = rowCount;
    this.colCount = colCount;
    this.rowSizes.setCount(rowCount);
    this.colSizes.setCount(colCount);
    if (emit && (filters.length || sort.length)) {
      this.rebuildColumnSizes();
      this.refreshView();
      return;
    }
    this.rebuildViewSizes();
    this.setSelectionDimensions(this.view.getRowCount(), this.view.getColCount());
    if (emit) {
      this.emitter.emit('change', undefined);
    }
  }

  /** Set the physical row count. Engine content outside the view is retained. */
  setRowCount(rowCount: number): void {
    this.setPhysicalDimensions(rowCount, this.colCount, true);
  }

  /** Set the physical column count. Engine content outside the view is retained. */
  setColCount(colCount: number): void {
    this.setPhysicalDimensions(this.rowCount, colCount, true);
  }

  /** Map a visual cell to its physical address in the engine. */
  private toPhysical(row: number, col: number): { row: number; col: number } {
    return this.view.toPhysical(row, col);
  }

  /**
   * Rebuild the visible-indexed size managers from the view + physical sizes.
   * When the view is the identity (no sort/filter), this mirrors the physical
   * managers exactly, so behavior is unchanged.
   */
  private rebuildViewSizes(): void {
    this.rebuildRowSizes();
    this.rebuildColumnSizes();
  }

  private get effectiveRowHeight(): number {
    return Math.max(this.rowMetrics?.defaultRowHeight ?? this.defaultRowHeight, this.minRowHeight);
  }

  private rebuildRowSizes(): void {
    const rows = this.view.getRowCount();
    const defaultSize = this.effectiveRowHeight;
    const vr = new SizeManager({ count: rows, defaultSize });
    // Uniform rows need no work, even after changing the font on large grids.
    const overrides = this.rowSizes.getOverrides();
    const changed = new Set([...overrides.keys(), ...this.details.expandedRows()]);
    for (const physical of changed) {
      const v = this.view.rows.getVisualIndex(physical);
      if (v < 0) continue;
      let size = Math.max(overrides.get(physical) ?? defaultSize, this.minRowHeight);
      // Expanded master rows reserve extra height for their detail panel.
      if (this.details.isExpanded(physical)) {
        size += this.detailHeight;
      }
      if (size !== defaultSize) {
        vr.setSize(v, size);
      }
    }
    this.viewRowSizes = vr;
  }

  private rebuildColumnSizes(): void {
    const cols = this.view.getColCount();
    const widths = this.fitColumns?.(this.view.cols.getVisibleIndexes(), this.colSizes.getOverrides());
    const vc = new SizeManager({ count: cols, defaultSize: this.defaultColWidth });
    for (let v = 0; v < cols; v++) {
      const size = widths?.[v] ?? this.colSizes.getSize(this.view.cols.getPhysicalIndex(v));
      if (size !== this.defaultColWidth) {
        vc.setSize(v, size);
      }
    }
    this.viewColSizes = vc;
  }

  /**
   * @internal Install a viewport-dependent fit without recording the rendered
   * dimensions as user overrides. Only invalidate geometry when it changes.
   */
  setColumnLayout(fit: ColumnFitter | null, minRowHeight = 0, metrics?: RowMetrics): void {
    const previous = this.viewColSizes;
    const heightChanged = minRowHeight !== this.minRowHeight ||
      metrics?.defaultRowHeight !== this.rowMetrics?.defaultRowHeight;
    const gutterChanged = metrics?.rowHeaderWidth !== this.rowMetrics?.rowHeaderWidth;
    this.fitColumns = fit;
    this.minRowHeight = minRowHeight;
    this.rowMetrics = metrics;
    if (heightChanged) this.rebuildRowSizes();
    this.rebuildColumnSizes();
    if (heightChanged || gutterChanged || this.getColumnWidths().some((width, i) => width !== previous.getSize(i))) {
      this.emitter.emit('change', undefined);
    }
  }

  /** A read-only accessor over the engine in physical coordinates. */
  private engineGet = (row: number, col: number): CellValue => {
    const v = this.engine.getValue({ row, col });
    return FormulaError.is(v) ? v.type : v;
  };

  /**
   * Re-apply sort + (filter ∪ nested-collapse) hidden rows wholesale, refresh
   * sizes/selection, and emit. Managing hidden directly lets multiple sources
   * (column filters and nested-row collapse) combine cleanly.
   */
  private refreshView(
    emit = true, filters = this.filterModel.getFilters(), update?: () => void, sort = this.sortModel.getConfigs(),
  ): void {
    // A column used by both passes (or more than one format priority) is
    // evaluated only once for this refresh. Never cache values across edits.
    const used = new Set(filters.map(filter => filter.col));
    const shared = new Set<number>();
    for (const key of sort) {
      if (used.has(key.col)) shared.add(key.col);
      used.add(key.col);
    }
    const access = this.viewAccess(shared);
    const filterHidden = filteredHiddenRows(this.view.rows.length, access.read, filters, access);
    const editing = this.editState && this.getPhysicalRow(this.editState.row);
    this.view.applySort(access.read, sort, access);
    update?.();
    const hide = new Set<number>([...filterHidden, ...this.nestedRows.hiddenRows()]);
    this.view.rows.setHidden(this.view.rows.getHidden(), false);
    this.view.rows.setHidden([...hide], true);
    this.rebuildRowSizes();
    this.setSelectionDimensions(this.view.getRowCount(), this.view.getColCount());
    // A pending draft must never be committed to a different record.
    if (this.editState && this.getPhysicalRow(this.editState.row) !== editing) this.cancelEdit();
    if (emit) {
      this.emitter.emit('change', undefined);
    }
  }

  private viewAccess(shared = new Set<number>()) {
    return columnAccess({
      rowCount: this.view.rows.length,
      getValue: this.engineGet,
      display: (row, col, value) => this.displayLabel(col, this.physicalDisplay({ row, col }, value)),
      meta: this.cellMetaProvider,
      style: value => this.conditionalFormat.styleFor(value),
      rules: this.columnVisualRules,
    }, shared);
  }

  private filterColumn(visualCol: number): number {
    if (!validIndex(visualCol, this.getColCount())) throw new RangeError('Invalid view column');
    return this.getPhysicalCol(visualCol);
  }

  /** Read the complete typed selection, condition group and format. Legacy
   * conditions outside the editor's vocabulary remain active until replaced. */
  getColumnAutoFilter(visualCol: number): AutoFilter | null {
    const col = this.filterColumn(visualCol);
    const filter = this.filterModel.get(col);
    return filter ? editorFilter(filter) : null;
  }

  /** Apply stable field names in the current view. The optional host list is
   * in physical order, never visual order. Use null to exclude a column.
   * Unknown, hidden or ambiguous fields fail before any view changes. */
  applyFieldViewQuery(input: FieldViewQuery, physicalFields?: ViewFields): void {
    const fields = physicalFields === undefined
      ? Array.from({ length: this.colCount }, (_, col) => this.viewFields[col] ?? null)
      : physicalFields;
    const query = resolveFieldViewQuery(input, fields);
    if (fields.length !== this.colCount || fields.some((field, col) =>
      field !== null && this.viewFields[col] && field !== this.viewFields[col])) {
      throw new TypeError('View fields do not match the current columns');
    }
    const visual = (physical: number) => this.view.cols.getVisualIndex(physical);
    this.applyViewQuery({
      replaceFilters: query.replaceFilters,
      filters: query.filters?.map(({ col, filter }) => ({ col: visual(col), filter })),
      sort: query.sort?.map(key => ({ ...key, col: visual(key.col) })),
    });
  }

  /** Apply column replacements and a complete sort in a single refresh.
   * The entire query is checked before evaluating any filter or sort key.
   * Results are committed together, with no intermediate change events.
   * Pass sortColumns to limit replacement to specific visual columns. Keys
   * outside that scope, including hidden columns, keep their relative order.
   * Hidden rows are a presentation feature, never an authorization boundary.
   */
  applyViewQuery(input: ViewQuery, options?: { sortColumns: readonly number[] }): void {
    const { filters = [], replaceFilters, sort } = validateViewQuery(input, this.getColCount());
    if (!replaceFilters && !filters.length && !sort) return;

    const next = new Map<number, ColumnFilter>();
    if (!replaceFilters) {
      for (const item of this.filterModel.getFilters()) next.set(item.col, item);
    }
    for (const { col: visualCol, filter } of filters) {
      const col = this.getPhysicalCol(visualCol);
      if (filter && Object.keys(filter).length) next.set(col, { col, conditions: [], auto: filter });
      else next.delete(col);
    }
    let keys = sort?.map(key => ({ ...key, col: this.getPhysicalCol(key.col) }));
    if (keys && options) {
      const editable = new Set(options.sortColumns.map(col => this.filterColumn(col)));
      if (keys.some(key => !editable.has(key.col))) throw new RangeError('Column outside sort scope');
      const replacements = keys;
      let cursor = 0;
      const ordered: SortConfig[] = [];
      for (const previous of this.sortModel.getConfigs()) {
        if (!editable.has(previous.col)) ordered.push(previous);
        else if (cursor < replacements.length) ordered.push(replacements[cursor++]!);
      }
      ordered.push(...replacements.slice(cursor));
      keys = validateSortConfigs(ordered, this.view.cols.length);
    }
    this.replaceView(keys, [...next.values()]);
  }

  /** Replace one filter atomically. Pass null or {} to remove it. */
  setColumnAutoFilter(visualCol: number, input: AutoFilter | null): void {
    this.filterColumn(visualCol);
    this.applyViewQuery({ filters: [{ col: visualCol, filter: input }] });
  }

  /** Clear every filter, retaining the current sort and any collapsed rows. */
  clearFilters(): void {
    this.replaceView(undefined, []);
  }

  /** Re-evaluate the current filters and order after an edit or date rollover. */
  reapplyView(): void {
    this.refreshView();
  }

  private replaceView(sort?: SortConfig[], filters?: ColumnFilter[]): void {
    this.refreshView(true, filters, () => {
      if (filters) {
        this.filterModel.clear();
        for (const filter of filters) this.filterModel.set(filter);
      }
      if (sort) this.sortModel.setConfigs(sort);
    }, sort);
    if (sort) this.emitViewState();
  }

  /** Total priority slots in use, including keys on hidden columns. */
  get sortLevelCount(): number {
    return this.sortModel.getConfigs().length;
  }

  /** Return visible keys in priority order, addressed by current visual columns. */
  getSortConfigs(): SortConfig[] {
    return this.sortModel.getConfigs()
      .map(config => ({ ...config, col: this.view.cols.getVisualIndex(config.col) }))
      .filter(config => config.col >= 0);
  }

  /** Replace the complete order using visual columns, without changing filters. */
  setSortConfigs(configs: readonly SortConfig[]): void {
    const sort = validateSortConfigs(configs, this.getColCount())
      .map(config => ({ ...config, col: this.getPhysicalCol(config.col) }));
    this.replaceView(sort);
  }

  /** First visible priority for the column, starting at one. */
  getSortPriority(visualCol: number): number | null {
    const index = this.getSortConfigs().findIndex(config => config.col === visualCol);
    return index < 0 ? null : index + 1;
  }

  /** Restore physical order while retaining all current filter conditions. */
  clearSort(): void {
    this.replaceView([]);
  }

  /** Toggle the sort on a (visual) column: none→asc→desc→none. */
  toggleSort(visualCol: number, additive = false): void {
    const col = this.filterColumn(visualCol);
    this.replaceView(toggleSortConfig(this.sortModel.getConfigs(), col, additive));
  }

  /** Replace the filter on a (visual) column. Empty conditions clear it. */
  setColumnFilter(visualCol: number, conditions: FilterCondition[], conjunction?: 'and' | 'or'): void {
    const col = this.filterColumn(visualCol);
    const filters = this.filterModel.getFilters().filter(item => item.col !== col);
    if (conditions.length) filters.push({ col, conditions, ...(conjunction ? { conjunction } : {}) });
    this.replaceView(undefined, filters);
  }

  /** Clear all sort and filter, returning to the identity view. */
  clearView(): void {
    this.replaceView([], []);
  }

  /** Current sort direction for a (visual) column, or null. */
  getSortDirection(visualCol: number): SortDirection | null {
    const col = this.view.cols.getPhysicalIndex(visualCol);
    const config = this.sortModel.getConfigs().find((c) => c.col === col);
    return config ? config.direction : null;
  }

  // ── Column hide / move (visual ops over the column mapper) ──────────────────
  /** Rebuild sizes + selection dims after a column-mapper change, then emit. */
  private refreshColumns(): void {
    this.rebuildColumnSizes();
    this.setSelectionDimensions(this.view.getRowCount(), this.view.getColCount());
    this.emitter.emit('change', undefined);
  }

  /** Hide a (visual) column. */
  hideColumn(visualCol: number): void {
    this.view.cols.setHidden([this.view.cols.getPhysicalIndex(visualCol)], true);
    this.refreshColumns();
    this.emitViewState();
  }

  /** Show a previously-hidden (physical) column. */
  showColumn(physicalCol: number): void {
    this.view.cols.setHidden([physicalCol], false);
    this.refreshColumns();
    this.emitViewState();
  }

  /** Is the given physical column currently hidden? */
  isColumnHidden(physicalCol: number): boolean {
    return this.view.cols.isHidden(physicalCol);
  }

  /** Reveal every hidden column. */
  showAllColumns(): void {
    this.view.cols.setHidden(this.view.cols.getHidden(), false);
    this.refreshColumns();
    this.emitViewState();
  }

  /** Set visibility for a physical column. Out-of-range columns are ignored. */
  setColumnVisible(physicalCol: number, visible: boolean): void {
    if (!validIndex(physicalCol, this.colCount)) {
      return;
    }
    this.view.cols.setHidden([physicalCol], !visible);
    this.refreshColumns();
    this.emitViewState();
  }

  // ── Master / detail ────────────────────────────────────────────────────────
  /** Extra height reserved below an expanded master row (default 120). */
  setDetailHeight(height: number): void {
    this.detailHeight = Math.max(0, height);
    this.rebuildRowSizes();
    this.emitter.emit('change', undefined);
  }

  getDetailHeight(): number {
    return this.detailHeight;
  }

  /** Toggle the detail panel of a (visual) row. */
  toggleDetail(visualRow: number): void {
    this.details.toggle(this.view.rows.getPhysicalIndex(visualRow));
  }

  /** Is the (visual) row's detail panel expanded? */
  isDetailExpanded(visualRow: number): boolean {
    return this.details.isExpanded(this.view.rows.getPhysicalIndex(visualRow));
  }

  /** Physical (data) row index for a visual row. */
  getPhysicalRow(visualRow: number): number {
    return this.view.rows.getPhysicalIndex(visualRow);
  }

  /** Physical (data) column index for a visual column. */
  getPhysicalCol(visualCol: number): number {
    return this.view.cols.getPhysicalIndex(visualCol);
  }

  /** Current width of a visible column. */
  getColumnWidth(visualCol: number): number {
    return this.viewColSizes.getSize(visualCol);
  }

  /** Widths (px) of every visible column, in visual order — indexable by visual column. */
  getColumnWidths(): number[] {
    const widths: number[] = [];
    for (let col = 0; col < this.viewColSizes.getCount(); col++) {
      widths.push(this.viewColSizes.getSize(col));
    }
    return widths;
  }

  /** Current height of a visible row. */
  getRowHeight(visualRow: number): number {
    return this.viewRowSizes.getSize(visualRow);
  }

  // ── Formula bar support ────────────────────────────────────────────────────
  /** The active (visual) cell. */
  getActiveCell(): { row: number; col: number } {
    const { active } = this.selection.getState();
    return { row: active.row, col: active.col };
  }

  /** A1 reference of the active cell (physical coords, matching formulas). */
  getActiveRef(): string {
    const { active } = this.selection.getState();
    return toA1(this.toPhysical(active.row, active.col));
  }

  /** Editable text (`=formula` or literal) of the active cell. */
  getActiveEditText(): string {
    const { active } = this.selection.getState();
    return this.getEditText(active.row, active.col);
  }

  /** Set the active cell's content (undoable) — used by the formula bar. */
  setActiveCellText(raw: string): void {
    const { active } = this.selection.getState();
    this.setCellText(active.row, active.col, raw);
  }

  /**
   * Select the cell named by an A1 reference (physical), e.g. from the name box.
   * Returns false for an invalid or out-of-range / hidden reference.
   */
  goToRef(ref: string): boolean {
    let addr: { row: number; col: number };
    try {
      addr = parseA1(ref);
    } catch {
      return false;
    }
    if (addr.row >= this.rowCount || addr.col >= this.colCount) {
      return false;
    }
    const visualRow = this.view.rows.getVisualIndex(addr.row);
    const visualCol = this.view.cols.getVisualIndex(addr.col);
    if (visualRow < 0 || visualCol < 0) {
      return false; // hidden by filter / collapse
    }
    this.selection.setActive({ row: visualRow, col: visualCol });
    return true;
  }

  /** Move `count` columns from one visual position to another. */
  moveColumn(fromVisual: number, toVisual: number, count = 1): void {
    this.view.cols.move(fromVisual, count, toVisual);
    this.refreshColumns();
    this.emitViewState();
  }

  /** Snapshot the current user-customizable view state. */
  captureViewState(): GridStateSnapshot {
    const columnOrder = this.view.cols.getOrder();
    const sort = this.sortModel.getConfigs();
    const snapshot: GridStateSnapshot = { version: 1 };
    const columnWidths = mapToRecord(this.colSizes.getOverrides());
    const rowHeights = mapToRecord(this.rowSizes.getOverrides());
    if (columnWidths !== undefined) snapshot.columnWidths = columnWidths;
    if (rowHeights !== undefined) snapshot.rowHeights = rowHeights;
    const hiddenColumns = nonEmptyArray(this.view.cols.getHidden());
    const hiddenRows = nonEmptyArray(this.view.rows.getHidden());
    if (hiddenColumns !== undefined) snapshot.hiddenColumns = hiddenColumns;
    if (hiddenRows !== undefined) snapshot.hiddenRows = hiddenRows;
    if (!isIdentityOrder(columnOrder)) snapshot.columnOrder = columnOrder;
    // Version 1 stores simple keys only. Never persist custom labels, colors
    // or a partial order that would silently change meaning on restoration.
    if (sort.length > 0) snapshot.sort = sort.every(key => Object.keys(key).length === 2) ? sort : [];
    if (this.frozenRows !== 0) snapshot.frozenRows = this.frozenRows;
    if (this.frozenCols !== 0) snapshot.frozenCols = this.frozenCols;
    return snapshot;
  }

  /** Apply a captured view state. Out-of-range entries are ignored. */
  applyViewState(snapshot: GridStateSnapshot): void {
    if (snapshot.columnWidths !== undefined) {
      this.definitionWidths.clear();
      for (const col of this.colSizes.getOverrides().keys()) {
        this.colSizes.resetSize(col);
      }
      for (const [key, size] of Object.entries(snapshot.columnWidths)) {
        const col = Number(key);
        if (validIndex(col, this.colCount)) {
          this.colSizes.setSize(col, size);
        }
      }
    }
    if (snapshot.rowHeights !== undefined) {
      for (const row of this.rowSizes.getOverrides().keys()) {
        this.rowSizes.resetSize(row);
      }
      for (const [key, size] of Object.entries(snapshot.rowHeights)) {
        const row = Number(key);
        if (validIndex(row, this.rowCount)) {
          this.rowSizes.setSize(row, size);
        }
      }
    }

    if (snapshot.hiddenColumns !== undefined) {
      this.view.cols.setHidden(this.view.cols.getHidden(), false);
      this.view.cols.setHidden(snapshot.hiddenColumns.filter((col) => validIndex(col, this.colCount)), true);
    }
    if (snapshot.hiddenRows !== undefined) {
      this.view.rows.setHidden(this.view.rows.getHidden(), false);
      this.view.rows.setHidden(snapshot.hiddenRows.filter((row) => validIndex(row, this.rowCount)), true);
    }

    if (snapshot.columnOrder !== undefined) {
      this.view.cols.setOrder(sparseOrder(snapshot.columnOrder, this.colCount));
    }

    if (snapshot.sort !== undefined) {
      const sort = snapshot.sort.filter((config) => validIndex(config.col, this.colCount));
      this.sortModel.setConfigs(sort);
      this.view.applySort(this.engineGet, sort);
    }

    if (snapshot.frozenRows !== undefined) {
      this.frozenRows = Math.max(0, Math.min(snapshot.frozenRows, this.rowCount));
    }
    if (snapshot.frozenCols !== undefined) {
      this.frozenCols = Math.max(0, Math.min(snapshot.frozenCols, this.colCount));
    }

    this.rebuildViewSizes();
    this.setSelectionDimensions(this.view.getRowCount(), this.view.getColCount());
    this.emitter.emit('change', undefined);
  }

  private emitViewState(): void {
    this.emitter.emit('viewstate', this.captureViewState());
  }

  // ── Faceted (set) filter & aggregation ─────────────────────────────────────
  /** Count choices after all other filters and collapsed rows. Excluding the
   * target column lets users restore its currently unchecked choices. */
  private facetSource(visualCol: number) {
    const col = this.filterColumn(visualCol);
    const filters = this.filterModel.getFilters();
    const access = this.viewAccess();
    const hidden = new Set(filteredHiddenRows(
      this.view.rows.length, access.read, filters.filter(filter => filter.col !== col), access,
    ));
    for (const row of this.nestedRows.hiddenRows()) hidden.add(row);
    return { col, access, hidden, own: filters.find(filter => filter.col === col) };
  }

  /** Output suppression is a presentation rule. The host still owns the
   * authorized records, including the underlying physical sheet. */
  isOutputMasked(visualCol: number): boolean {
    return this.policies.size > 0 && outputMask(this.policies.get(this.getPhysicalCol(visualCol))) !== undefined;
  }

  /** Reports only use matching, visible column definitions. A print
   * allowlist cannot override either the bound or supplied output policy. */
  canPrintColumn(visualCol: number, definition: ColumnDef): boolean {
    const col = this.getPhysicalCol(visualCol);
    const field = this.viewFields[col];
    if (field && definition.field !== field) return false;
    return ![this.policies.get(col), definition.copyPolicy].some(policy =>
      policy === 'noCopy' || outputMask(policy) !== undefined);
  }

  /** Native editor text and cuts could bypass the formatted grid transfer. */
  restrictsClipboard(visualCol: number): boolean {
    const policy = this.policies.get(this.getPhysicalCol(visualCol));
    return policy !== undefined && policy !== 'formula';
  }

  /** Choices are keyed by the typed value. Identical labels may represent
   * different values. A typed filter's checkboxes are independent of its
   * conditions and format. Legacy filters retain their original checks. */
  columnFacets(visualCol: number): ColumnFacet[] {
    if (this.isOutputMasked(visualCol)) return [];
    const { col, access, hidden, own } = this.facetSource(visualCol);
    const selected = own?.auto?.values && new Set(own.auto.values);
    const unchecked = own && !own.auto
      ? new Set(filteredHiddenRows(this.view.rows.length, access.read, [own])) : undefined;
    const choices = new Map<CellValue, ColumnFacet>();
    for (let row = 0; row < this.view.rows.length; row++) {
      if (hidden.has(row)) continue;
      const value = access.read(row, col);
      const choice = choices.get(value);
      if (choice !== undefined) {
        choice.count++;
      } else {
        const label = access.display(row, col, value);
        choices.set(value, { value, label, count: 1, selected: selected ? selected.has(value) : !unchecked?.has(row) });
      }
    }
    return [...choices.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  /** Available explicit fills, text colors and icon levels in this column. */
  columnFormatFacets(visualCol: number): FormatFacet[] {
    if (this.isOutputMasked(visualCol)) return [];
    const { col, access, hidden } = this.facetSource(visualCol);
    const choices = new Map<string, FormatFacet>();
    for (let row = 0; row < this.view.rows.length; row++) {
      if (hidden.has(row)) continue;
      const format = access.format(row, col, access.read(row, col));
      for (const kind of ['background', 'color', 'icon'] as const) {
        const value = format[kind];
        if (!value) continue;
        const key = kind + ':' + value;
        const previous = choices.get(key);
        if (previous) previous.count++;
        else choices.set(key, { kind, value, count: 1 });
      }
    }
    return [...choices.values()];
  }

  /** Whether the visual column currently has a condition, including a match-none set. */
  hasColumnFilter(visualCol: number): boolean {
    return this.filterModel.has(this.getPhysicalCol(visualCol));
  }

  /** Select typed facet values. An empty array matches no rows. Pass null to clear. */
  setColumnFacetSelection(visualCol: number, values: readonly CellValue[] | null): void {
    this.setColumnAutoFilter(visualCol, values === null ? null : { values });
  }

  /** Legacy set filter: an empty list clears the condition. */
  setColumnSetFilter(visualCol: number, values: readonly CellValue[]): void {
    this.setColumnFacetSelection(visualCol, values.length === 0 ? null : values);
  }

  private columnStatistics(): ColumnStatistics {
    // A reentrant read during evaluation must not reuse or retain a snapshot
    // of an intermediate state, even if no statistics were cached before it.
    if (this.columnCache.writing) return new ColumnStatistics(this.engine, this.view.rows);
    return this.columnCache.current ??= new ColumnStatistics(this.engine, this.view.rows);
  }

  /** A fresh, private array for each custom footer callback. */
  private visibleColumnValues(visualCol: number): CellValue[] {
    const rows = this.getRowCount();
    const values: CellValue[] = [];
    for (let r = 0; r < rows; r++) {
      const p = this.toPhysical(r, visualCol);
      values.push(this.engine.getValue(p) as CellValue);
    }
    return values;
  }

  /** Aggregate a (visual) column over the currently visible rows. */
  aggregateColumn(visualCol: number, fn: AggregateFn): number | null {
    if (this.isOutputMasked(visualCol)) return aggregate([], fn);
    return this.columnStatistics().result(this.getPhysicalCol(visualCol), fn);
  }

  // ── Pinned summary (footer) rows ───────────────────────────────────────────
  /** Replace the pinned summary rows. `null` (or an empty list) removes them. */
  setSummaryRows(rows: readonly SummaryRowSpec[] | null): void {
    this.summarySpecs = rows ?? [];
    this.emitter.emit('change', undefined);
  }

  /** Current pinned summary row specs. */
  getSummaryRows(): readonly SummaryRowSpec[] {
    return this.summarySpecs;
  }

  /** Number of pinned summary rows. */
  getSummaryRowCount(): number {
    return this.summarySpecs.length;
  }

  /**
   * Resolve a summary-cell key — a physical column index (number or numeric
   * string) or a leaf column `field` name — to a physical column, or null.
   */
  private resolveSummaryKey(key: string | number): number | null {
    if (typeof key === 'number') {
      return validIndex(key, this.colCount) ? key : null;
    }
    if (/^\d+$/.test(key)) {
      const col = Number(key);
      return validIndex(col, this.colCount) ? col : null;
    }
    return this.columnFields.get(key) ?? null;
  }

  /**
   * Display text of a pinned summary cell. Aggregates run over the visible
   * (filter-applied) rows of the (visual) column, so they track edits, sort,
   * and filter changes automatically; built-in aggregates apply the column's
   * number format. The row label renders in its label column (default: the
   * first visible column) when that column carries no aggregation rule.
   */
  getSummaryDisplay(summaryRow: number, visualCol: number): string {
    if (this.isOutputMasked(visualCol)) return '';
    const fields = this.viewFields;
    const physicalCol = this.getPhysicalCol(visualCol);
    const spec = this.summarySpecs[summaryRow];
    if (spec === undefined) {
      return '';
    }
    const cells = Object.entries(spec.cells);
    // A caller-supplied accessor may have rebound or hidden the requested column.
    if (fields !== this.viewFields || physicalCol !== this.getPhysicalCol(visualCol)) return '';
    for (const [key, rule] of cells) {
      if (this.resolveSummaryKey(key) !== physicalCol) {
        continue;
      }
      if (typeof rule === 'function') return rule(this.visibleColumnValues(visualCol));
      const result = this.columnStatistics().result(physicalCol, rule);
      if (result === null) return '';
      const format = this.columnFormats.get(physicalCol);
      return format === undefined ? String(result) : formatNumber(result, format);
    }
    if (spec.label !== undefined) {
      const labelCol = spec.labelCol === undefined ? null : this.resolveSummaryKey(spec.labelCol);
      if (labelCol === null ? visualCol === 0 : labelCol === physicalCol) {
        return spec.label;
      }
    }
    return '';
  }

  /** Collect the raw values inside the current selection bounding box. */
  private selectionValues(): CellValue[] {
    const b = normalizeRange(this.selection.getSelectionBounds());
    const values: CellValue[] = [];
    for (let r = b.top; r <= b.bottom; r++) {
      for (let c = b.left; c <= b.right; c++) {
        if (!this.isOutputMasked(c)) values.push(this.engine.getValue(this.toPhysical(r, c)) as CellValue);
      }
    }
    return values;
  }

  /** Aggregate over the current selection bounding box. */
  aggregateSelection(fn: AggregateFn): number | null {
    return aggregate(this.selectionValues(), fn);
  }

  /** Summary of the current selection for a status bar (count/sum/avg/min/max). */
  selectionSummary(): { count: number; sum: number | null; avg: number | null; min: number | null; max: number | null } {
    const values = this.selectionValues();
    return {
      // `count` never returns null (it tallies non-empty cells, always a number).
      count: aggregate(values, 'count')!,
      sum: aggregate(values, 'sum'),
      avg: aggregate(values, 'avg'),
      min: aggregate(values, 'min'),
      max: aggregate(values, 'max'),
    };
  }

  // ── Find & replace ─────────────────────────────────────────────────────────
  /**
   * Replace `query` with `replacement` in every matching cell's editable text
   * (undoable, single transaction). Honors the same options as search. Returns
   * the number of cells changed.
   */
  replaceAll(query: string, replacement: string, options?: SearchOptions): number {
    if (query === '') {
      return 0;
    }
    const matches = searchGrid(
      this.getRowCount(),
      this.getColCount(),
      (r, c) => this.getDisplay(r, c),
      query,
      options,
    );
    const changes: CellChange[] = [];
    this.undo.transaction(() => {
      for (const { row, col } of matches) {
        const before = this.getEditText(row, col);
        const after = replaceInText(before, query, replacement, options);
        if (after !== before) this.writeBatchCell(row, col, this.parseEditorInput(row, col, after), changes);
      }
    }, 'replace');
    this.finishBatch('replace', changes);
    return changes.length;
  }

  // ── Merged cells (visual coordinates) ──────────────────────────────────────
  private grouping?: ReturnType<typeof groupedRows>;

  setRowGrouping(config: RowGrouping | null): void {
    this.grouping?.dispose();
    this.grouping = config ? groupedRows(this, config) : undefined;
    this.emitter.emit('change', undefined);
  }

  /** The merge covering a (visual) cell, or null. */
  getMerge(row: number, col: number): MergeArea | null {
    return this.merges.getMergeAt(row, col) ?? this.grouping?.at(row, col) ?? null;
  }

  /** Merge the current selection bounding box into one cell. */
  mergeSelection(): void {
    const b = normalizeRange(this.selection.getSelectionBounds());
    const area: MergeArea = {
      row: b.top,
      col: b.left,
      rowspan: b.bottom - b.top + 1,
      colspan: b.right - b.left + 1,
    };
    if (area.rowspan === 1 && area.colspan === 1) {
      return; // nothing to merge
    }
    this.merges.add(area);
    this.emitter.emit('change', undefined);
  }

  /** Remove the merge anchored at (or covering) a (visual) cell. */
  unmerge(row: number, col: number): void {
    const area = this.merges.getMergeAt(row, col);
    if (area !== null) {
      this.merges.remove(area.row, area.col);
      this.emitter.emit('change', undefined);
    }
  }

  // ── Cell comments (visual coordinates in, stored by physical cell) ─────────
  /**
   * Attach a comment to a (visual) cell. Empty or whitespace-only text removes
   * any existing comment. Triggers a repaint via the comment subscription.
   */
  setComment(visualRow: number, visualCol: number, text: string): void {
    const p = this.toPhysical(visualRow, visualCol);
    this.comments.set(p.row, p.col, text);
  }

  /** The comment text of a (visual) cell, or null when none. */
  getComment(visualRow: number, visualCol: number): string | null {
    const p = this.toPhysical(visualRow, visualCol);
    return this.comments.get(p.row, p.col);
  }

  /** Remove the comment of a (visual) cell. Returns whether one was removed. */
  deleteComment(visualRow: number, visualCol: number): boolean {
    const p = this.toPhysical(visualRow, visualCol);
    return this.comments.remove(p.row, p.col);
  }

  /** Whether the (visual) cell has a comment attached. */
  hasComment(visualRow: number, visualCol: number): boolean {
    const p = this.toPhysical(visualRow, visualCol);
    return this.comments.has(p.row, p.col);
  }

  // ── Nested rows (tree on physical rows; queries take visual rows) ──────────
  /** Define the row hierarchy (physical row indices) and refresh the view. */
  setRowTree(roots: readonly NestedRowNode[]): void {
    this.nestedRows.setTree(roots);
    this.refreshView();
  }
  /** Whether the (visual) row is a collapsible parent in the tree. */
  isRowParent(visualRow: number): boolean {
    return this.nestedRows.isParent(this.view.rows.getPhysicalIndex(visualRow));
  }
  /** Nesting depth of the (visual) row (0 = root, -1 = not in the tree). */
  getRowDepth(visualRow: number): number {
    return this.nestedRows.getDepth(this.view.rows.getPhysicalIndex(visualRow));
  }
  /** Whether the (visual) parent row is collapsed. */
  isRowCollapsed(visualRow: number): boolean {
    return this.nestedRows.isCollapsed(this.view.rows.getPhysicalIndex(visualRow));
  }
  /** Toggle collapse on the (visual) parent row, hiding/showing descendants. */
  toggleRowGroup(visualRow: number): void {
    this.nestedRows.toggle(this.view.rows.getPhysicalIndex(visualRow));
    this.refreshView();
  }

  /**
   * Effective total header height in px. When `<LatticaGrid>` renders columns
   * with multi-line labels it auto-expands the header band and syncs the value
   * here, so external strip UIs can align against the grid body's top edge.
   */
  getHeaderHeight(): number {
    return this.colHeaderHeightPx;
  }

  /** The `colHeaderHeight` option value, before multi-line auto-expansion. */
  getBaseHeaderHeight(): number {
    return this.baseColHeaderHeight;
  }

  /** Set the effective total header height (px). Emits `change` when it moves. */
  setHeaderHeight(px: number): void {
    if (px === this.colHeaderHeightPx) {
      return;
    }
    this.colHeaderHeightPx = px;
    this.emitter.emit('change', undefined);
  }

  /** Geometry snapshot for the renderer (visible-indexed). */
  geometry(): GridGeometry {
    return {
      rowSizes: this.viewRowSizes,
      colSizes: this.viewColSizes,
      frozenRows: this.frozenRows,
      frozenCols: this.frozenCols,
      rowHeaderWidth: this.rowMetrics?.rowHeaderWidth ?? this.rowHeaderWidth,
      colHeaderHeight: this.colHeaderHeight,
      summaryRows: this.summarySpecs.length,
      summaryRowHeight: this.effectiveRowHeight,
    };
  }

  /**
   * Display text of a cell (computed value, formatted). When a display
   * override is set and returns a non-null string for the cell, that string
   * replaces the painted text and the default clipboard value. Stored values
   * and the original text returned by copySelection('edit') stay unchanged.
   */
  getDisplay(row: number, col: number): string {
    const p = this.toPhysical(row, col);
    return this.physicalDisplay(p, this.engine.getValue(p));
  }

  private physicalDisplay(p: CellAddress, value: ReturnType<SheetEngine['getValue']>): string {
    const mask = outputMask(this.policies.get(p.col));
    if (mask !== undefined) return mask;
    const codec = this.reviewDefs.get(p.col)?.codec;
    if (codec) return codec.format(FormulaError.is(value) ? value.type : value, p);
    const fmt = this.columnFormats.get(p.col);
    // Elapsed durations render as "HH:MM" / "d:HH:MM" while storing "H:MM".
    const base =
      fmt !== undefined && typeof value === 'number'
        ? formatNumber(value, fmt)
        : this.columnTypes.get(p.col) === 'elapsed' && typeof value === 'string'
          ? formatElapsedDisplay(value)
          : formatValue(value);
    if (this.displayOverride !== null) {
      const overridden = this.displayOverride(p.row, p.col, base);
      if (overridden !== null) {
        return overridden;
      }
    }
    return base;
  }

  /**
   * Set (or clear with `null`) the display-only text override. The override
   * receives **physical** (data) coordinates plus the base display text and
   * returns a replacement string, or null to keep the base display.
   * Affects the painted text and default copy output. Emits a change so
   * the grid repaints immediately.
   */
  setDisplayOverride(fn: DisplayOverride | null): void {
    this.reviewVersion++;
    this.displayOverride = fn;
    this.emitter.emit('change', undefined);
  }

  /** The current display override, or null when none is set. */
  getDisplayOverride(): DisplayOverride | null {
    return this.displayOverride;
  }

  /**
   * Set (or clear with `null`) the per-cell meta provider (Handsontable
   * `cells()` 相当). The provider receives **physical** (data) coordinates and
   * is consulted on every scene build, so external state it reads is
   * re-applied each frame. Its `background`/`color`/`fontWeight` paint above
   * conditional formats and below the selection visuals; `readOnly` feeds
   * {@link isCellEditable}. Emits a change so the grid repaints immediately.
   */
  setCellMetaProvider(fn: CellMetaProvider | null): void {
    this.reviewVersion++;
    this.cellMetaProvider = fn;
    this.emitter.emit('change', undefined);
  }

  /** The current cell-meta provider, or null when none is set. */
  getCellMetaProvider(): CellMetaProvider | null {
    return this.cellMetaProvider;
  }

  /**
   * Meta for a (visual) cell from the current provider, or null when no
   * provider is set or the provider has no meta for the cell. Maps visual →
   * physical coordinates before calling the provider.
   */
  getCellMeta(visualRow: number, visualCol: number): CellMeta | null {
    if (this.cellMetaProvider === null) {
      return null;
    }
    const p = this.toPhysical(visualRow, visualCol);
    return this.cellMetaProvider(p.row, p.col);
  }

  /**
   * Force a repaint after external state consulted by the cell-meta provider
   * (e.g. a pending-save Map) changes. The provider itself is unchanged — the
   * next scene build simply re-reads it for every visible cell.
   */
  refreshCellMeta(): void {
    this.reviewVersion++;
    this.emitter.emit('change', undefined);
  }

  /** Raw computed value of a cell (for value-based renderers / formatting). */
  getValue(row: number, col: number): unknown {
    if (this.isOutputMasked(col)) return null;
    const v = this.engine.getValue(this.toPhysical(row, col));
    return FormulaError.is(v) ? v.type : v;
  }

  /** Raw editable text of a cell (`=formula` or literal). */
  getEditText(row: number, col: number): string {
    const p = this.toPhysical(row, col);
    const mask = outputMask(this.policies.get(p.col));
    if (mask !== undefined) return mask;
    const content = this.engine.getContent(p);
    return content === null ? '' : String(content);
  }

  private getPhysicalEditText(row: number, col: number): string {
    const content = this.engine.getContent({ row, col });
    return content === null ? '' : String(content);
  }

  private cellChange(row: number, col: number, prev: string, next: string): CellChange | null {
    if (prev === next) {
      return null;
    }
    const p = this.toPhysical(row, col);
    return { row, col, physicalRow: p.row, physicalCol: p.col, prev, next };
  }

  private emitCellCommit(source: CellCommitEvent['source'], changes: CellChange[]): void {
    if (changes.length > 0) {
      this.emitter.emit('cellcommit', { source, changes });
    }
  }

  /** Diff only cells actually touched during replay, in stable physical order. */
  private historyChanges(cells: Map<string, HistoryCell>): CellChange[] {
    const changes: CellChange[] = [];
    for (const { row, col, prev } of cells.values()) {
      if (!validIndex(row, this.rowCount) || !validIndex(col, this.colCount)) continue;
      const next = this.getPhysicalEditText(row, col);
      if (prev !== next) {
        changes.push({
          row: this.view.rows.getVisualIndex(row),
          col: this.view.cols.getVisualIndex(col),
          physicalRow: row, physicalCol: col, prev, next,
        });
      }
    }
    return changes.sort((a, b) => a.physicalRow - b.physicalRow || a.physicalCol - b.physicalCol);
  }

  // ── Column type & alignment (keyed by physical column) ─────────────────────
  /**
   * Set a column's cell type. `options` tunes type-specific behavior (e.g.
   * `{ timeOrDecimalHours: true }` or `{ excelTimeSerial: true }` for `time`
   * columns); omitting it clears any previously-set options.
   */
  setColumnType(col: number, type: string, options?: ColumnTypeOptions): void {
    this.reviewVersion++;
    this.columnTypes.set(col, type);
    if (options === undefined) {
      this.columnTypeOptions.delete(col);
    } else {
      this.columnTypeOptions.set(col, options);
    }
    this.emitter.emit('change', undefined);
  }
  getColumnType(visualCol: number): string | undefined {
    return this.columnTypes.get(this.view.cols.getPhysicalIndex(visualCol));
  }
  /** Type options for a (visual) column, or undefined when none set. */
  getColumnTypeOptions(visualCol: number): ColumnTypeOptions | undefined {
    return this.columnTypeOptions.get(this.view.cols.getPhysicalIndex(visualCol));
  }
  setColumnAlign(col: number, align: CellAlign): void {
    this.columnAligns.set(col, align);
    this.emitter.emit('change', undefined);
  }
  getColumnAlign(visualCol: number): CellAlign | undefined {
    return this.columnAligns.get(this.view.cols.getPhysicalIndex(visualCol));
  }
  /** Enable/disable text wrapping for a physical column. */
  /** @internal Avoid per-cell placement lookups for unstyled grids. */
  hasColumnTextLayout(): boolean {
    return this.columnLayouts.size > 0;
  }

  /** Text placement for a visual column, following move and hide operations. */
  getColumnTextLayout(visualCol: number, theme: CellLayoutTheme = defaultTheme): CellTextLayout | undefined {
    return resolveCellLayout(theme, this.columnLayouts.get(this.view.cols.getPhysicalIndex(visualCol)));
  }

  /** Opt-in text placement for a visual cell. Omitted when the legacy defaults apply. */
  getCellTextLayout(
    row: number, col: number, theme: CellLayoutTheme = defaultTheme, meta = this.getCellMeta(row, col),
  ): CellTextLayout | undefined {
    return resolveCellLayout(theme, this.columnLayouts.get(this.view.cols.getPhysicalIndex(col)), meta);
  }

  setColumnWrap(col: number, wrap: boolean): void {
    this.columnWraps.set(col, wrap);
    this.emitter.emit('change', undefined);
  }
  /** Whether a (visual) column wraps its cell text. Default false. */
  getColumnWrap(visualCol: number): boolean {
    return this.columnWraps.get(this.view.cols.getPhysicalIndex(visualCol)) ?? false;
  }
  /** True when at least one column has wrapping enabled (cheap early-out). */
  hasWrapColumns(): boolean {
    for (const wrap of this.columnWraps.values()) {
      if (wrap) {
        return true;
      }
    }
    return false;
  }

  /**
   * Set (or clear with `null`) the placeholder hint painted inside empty
   * cells of a physical column (e.g. `"0.00"` / `"00:00"` / `"YYYY-MM-DD"`).
   * Placeholder hints are excluded from clipboard data in both modes.
   */
  setColumnPlaceholder(col: number, hint: string | null): void {
    if (hint === null) {
      this.columnPlaceholders.delete(col);
    } else {
      this.columnPlaceholders.set(col, hint);
    }
    this.emitter.emit('change', undefined);
  }
  /** Placeholder hint of a (visual) column, or undefined when none is set. */
  getColumnPlaceholder(visualCol: number): string | undefined {
    return this.columnPlaceholders.get(this.view.cols.getPhysicalIndex(visualCol));
  }
  /** True when at least one column has a placeholder hint (cheap early-out). */
  hasPlaceholderColumns(): boolean {
    return this.columnPlaceholders.size > 0;
  }

  setColumnEditable(visualCol: number, editable: boolean): void {
    this.reviewVersion++;
    this.columnEditable.set(this.view.cols.getPhysicalIndex(visualCol), editable);
    this.emitter.emit('change', undefined);
  }

  /** Apply rich physical column definitions as one non-viewstate update. */
  applyColumnDefs(defs: readonly ColumnDef[], fitWidths = false): void {
    defs.forEach(checkCellLayout);
    const policies = copyRules(defs);
    const names = defs.slice(0, this.colCount).map(def => def.field || null);
    this.policies = policies;
    this.bindColumnFields(names);
    this.columnCache.current = undefined;
    this.reviewVersion++;
    this.reviewDefs.clear();
    defs.forEach((def, col) => {
      if (def.codec || def.review || def.emptyValue !== undefined) this.reviewDefs.set(col, def);
    });
    if (this.editState && (this.isOutputMasked(this.editState.col) ||
        this.reviewDefs.has(this.getPhysicalCol(this.editState.col)))) this.cancelEdit();
    this.textColumns.clear();
    this.columnLayouts.clear();
    this.pasteParsersFromDefs.clear();
    this.definitionOptions.clear();
    if (fitWidths) {
      for (const col of this.definitionWidths) this.colSizes.resetSize(col);
      this.definitionWidths.clear();
    }
    defs.forEach((def, physicalCol) => {
      if (def.preserveText === true) this.textColumns.add(physicalCol);
      if (!validIndex(physicalCol, this.colCount)) {
        return;
      }
      if (!fitWidths && def.width !== undefined) {
        this.colSizes.setSize(physicalCol, def.width);
        this.definitionWidths.add(physicalCol);
      }
      if (def.type !== undefined) {
        this.columnTypes.set(physicalCol, def.type);
      }
      if (def.editor !== undefined) {
        this.columnEditors.set(physicalCol, def.editor);
      }
      if (def.cellPadding !== undefined || def.verticalAlign !== undefined) {
        this.columnLayouts.set(physicalCol, { cellPadding: def.cellPadding, verticalAlign: def.verticalAlign });
      }
      if (def.align !== undefined) {
        this.columnAligns.set(physicalCol, def.align);
      }
      if (def.wrap !== undefined) {
        this.columnWraps.set(physicalCol, def.wrap);
      }
      if (def.placeholder !== undefined) {
        this.columnPlaceholders.set(physicalCol, def.placeholder);
      }
      if (def.format !== undefined) {
        this.columnFormats.set(physicalCol, def.format);
      }
      if (def.options !== undefined) {
        this.definitionOptions.set(physicalCol, def.options);
      }
      if (def.editable !== undefined) {
        this.columnEditable.set(physicalCol, def.editable);
      }
      if (def.parsePaste !== undefined) {
        this.pasteParsersFromDefs.set(physicalCol, def.parsePaste);
      }
      if (def.fullWidthMode !== undefined) {
        this.columnFullWidthModes.set(physicalCol, def.fullWidthMode);
      }
      if (
        def.maxLength !== undefined &&
        (!this.columnInputs.has(physicalCol) || this.columnInputsFromDefs.has(physicalCol))
      ) {
        this.columnInputs.set(physicalCol, { maxLength: def.maxLength });
        this.columnInputsFromDefs.add(physicalCol);
      }
    });
    this.rebuildColumnSizes();
    this.emitter.emit('change', undefined);
  }

  setCellReadOnly(visualRow: number, visualCol: number, readOnly: boolean): void {
    this.reviewVersion++;
    const p = this.toPhysical(visualRow, visualCol);
    const key = `${p.row},${p.col}`;
    if (readOnly) {
      this.cellReadOnly.add(key);
    } else {
      this.cellReadOnly.delete(key);
    }
    this.emitter.emit('change', undefined);
  }

  isCellEditable(visualRow: number, visualCol: number): boolean {
    // Reviewed columns have a dedicated asynchronous write path.
    if (this.reviewDefs.has(this.getPhysicalCol(visualCol))) return false;
    if (!validIndex(visualRow, this.getRowCount()) || !validIndex(visualCol, this.getColCount())) return false;
    return this.isPhysicalCellEditable(this.toPhysical(visualRow, visualCol));
  }

  /** History addresses remain physical even if their visual rows or columns are hidden. */
  private isPhysicalCellEditable(p: CellAddress): boolean {
    if (outputMask(this.policies.get(p.col)) !== undefined) return false;
    if (!validIndex(p.row, this.rowCount) || !validIndex(p.col, this.colCount)) return false;
    if (this.cellReadOnly.has(`${p.row},${p.col}`)) {
      return false;
    }
    // Cell-meta readOnly OR-composes with setCellReadOnly / setColumnEditable:
    // any of the three locks the cell.
    if (this.cellMetaProvider !== null && this.cellMetaProvider(p.row, p.col)?.readOnly === true) {
      return false;
    }
    return this.columnEditable.get(p.col) ?? true;
  }

  /** Override the column definition's paste parser. Pass null to restore it. */
  setColumnPasteParser(visualCol: number, parser: PasteParser | null): void {
    this.reviewVersion++;
    const col = this.view.cols.getPhysicalIndex(visualCol);
    if (parser === null) this.pasteParsers.delete(col);
    else this.pasteParsers.set(col, parser);
  }

  setColumnInput(visualCol: number, options: ColumnInputOptions | null): void {
    this.reviewVersion++;
    const physicalCol = this.view.cols.getPhysicalIndex(visualCol);
    this.columnInputsFromDefs.delete(physicalCol);
    if (options === null) {
      this.columnInputs.delete(physicalCol);
    } else {
      this.columnInputs.set(physicalCol, options);
    }
  }

  /**
   * Set (or clear with null) the full-width input policy of a (visual) column.
   * Only `number`/`time` columns consult the policy; their default is
   * `'normalize'`.
   */
  setColumnFullWidthMode(visualCol: number, mode: FullWidthMode | null): void {
    this.reviewVersion++;
    const physicalCol = this.view.cols.getPhysicalIndex(visualCol);
    if (mode === null) {
      this.columnFullWidthModes.delete(physicalCol);
    } else {
      this.columnFullWidthModes.set(physicalCol, mode);
    }
  }

  /**
   * Effective full-width policy applied on the commit path of a (visual)
   * column: `'off'` unless the column type is `number`/`time`, otherwise the
   * explicit override or the `'normalize'` default.
   */
  getColumnFullWidthMode(visualCol: number): FullWidthMode {
    const physicalCol = this.view.cols.getPhysicalIndex(visualCol);
    const type = this.columnTypes.get(physicalCol);
    if (type !== 'number' && type !== 'time') {
      return 'off';
    }
    return this.columnFullWidthModes.get(physicalCol) ?? 'normalize';
  }

  private inputOptionsFor(visualCol: number): ColumnInputOptions | undefined {
    const physicalCol = this.view.cols.getPhysicalIndex(visualCol);
    const explicit = this.columnInputs.get(physicalCol);
    if (explicit !== undefined) {
      return explicit;
    }
    const type = this.columnTypes.get(physicalCol);
    if (type === 'time') {
      const typeOptions = this.columnTypeOptions.get(physicalCol);
      if (typeOptions?.timeOrDecimalHours === true || typeOptions?.excelTimeSerial === true) {
        return {
          sanitizeDraft: sanitizeFlexibleTimeDraft,
          commitTransform: (raw) => normalizeFlexibleTimeInput(raw, typeOptions),
        };
      }
      return {
        sanitizeDraft: sanitizeTimeDraft,
        maxLength: 5,
        commitTransform: normalizeTimeInput,
      };
    }
    if (type === 'elapsed') {
      return {
        sanitizeDraft: sanitizeElapsedDraft,
        commitTransform: normalizeElapsedInput,
      };
    }
    return undefined;
  }

  // ── Editors, options & validation ──────────────────────────────────────────
  /** Set a physical column's allowed values. A cell-specific list takes priority. */
  setColumnOptions(col: number, options: readonly string[]): void {
    this.reviewVersion++;
    this.columnOptions.set(col, options);
    this.emitter.emit('change', undefined);
  }

  /** Options for a column (by visual index), or undefined when none set. */
  getColumnOptions(visualCol: number): readonly string[] | undefined {
    const col = this.getPhysicalCol(visualCol);
    return this.columnOptions.get(col) ?? this.definitionOptions.get(col);
  }

  private physicalOptions(row: number, col: number): readonly string[] | undefined {
    return this.cellMetaProvider?.(row, col)?.options ?? this.columnOptions.get(col) ?? this.definitionOptions.get(col);
  }

  /** Resolve a visual cell's live choices using the underlying physical coordinates. */
  getCellOptions(visualRow: number, visualCol: number): readonly string[] | undefined {
    const p = this.toPhysical(visualRow, visualCol);
    return this.physicalOptions(p.row, p.col);
  }

  private parseEditorInput(row: number, col: number, text: string): CellContent {
    // An allowed identifier such as "001" must not become a number.
    return text !== '' && this.getCellOptions(row, col) !== undefined ? text : this.parseInput(text, this.getPhysicalCol(col));
  }

  private allowedChoice(choices: readonly string[], value: CellValue, col: number): boolean {
    return value === null || ((!this.engine.allowsFormula(col) || !String(value).startsWith('=')) &&
      choices.includes(String(value)));
  }

  private acceptsChoice(row: number, col: number, p: CellAddress, value: CellContent, input?: string): boolean {
    const choices = this.physicalOptions(p.row, p.col);
    if (choices === undefined) return true;
    if (!this.allowedChoice(choices, value, p.col)) {
      this.validation.recordResult(p.row, p.col, false);
      const converted = String(value);
      const raw = input ?? converted;
      this.emitter.emit('inputreject', {
        row, col, raw, reason: 'option', ...(raw === converted ? {} : { converted }),
      });
      return false;
    }
    if (this.validation.isInvalid(p.row, p.col)) {
      this.validation.recordResult(p.row, p.col, true);
      return this.isCellEditable(row, col);
    }
    return true;
  }

  /** Set a custom validator on a (physical) column. */
  setColumnValidator(col: number, validator: Validator): void {
    this.validation.setColumnValidator(col, validator);
  }

  /** Which DOM editor a column should use, derived from its cell type. */
  getEditorKind(visualCol: number): EditorKind {
    return editorKindForType(this.getColumnType(visualCol));
  }

  /**
   * Point a (physical) column at a custom editor kind registered in an
   * `EditorRegistry` (passed to `<LatticaGrid editors>`). Pass null to clear.
   * An unregistered kind silently falls back to the built-in text editor.
   */
  setColumnEditor(col: number, kind: string | null): void {
    if (kind === null) {
      this.columnEditors.delete(col);
    } else {
      this.columnEditors.set(col, kind);
    }
    this.emitter.emit('change', undefined);
  }

  /** Custom editor kind for a (visual) column, or undefined when none set. */
  getColumnEditor(visualCol: number): string | undefined {
    return this.columnEditors.get(this.view.cols.getPhysicalIndex(visualCol));
  }

  /** Set an Excel-style number format pattern for a (physical) column. */
  setColumnFormat(col: number, pattern: string): void {
    this.columnFormats.set(col, pattern);
    this.emitter.emit('change', undefined);
  }

  /** Number format pattern for a (visual) column, or undefined. */
  getColumnFormat(visualCol: number): string | undefined {
    return this.columnFormats.get(this.view.cols.getPhysicalIndex(visualCol));
  }

  // ── Visual conditional formatting (color scale / data bar / icon set) ───────
  /** Apply a 2/3-color color scale to a (physical) column. */
  setColorScale(col: number, colors: string[]): void {
    this.columnVisualRules.set(col, { kind: 'colorScale', colors });
    this.emitter.emit('change', undefined);
  }

  /** Apply in-cell data bars to a (physical) column. */
  setDataBar(col: number, color: string): void {
    this.columnVisualRules.set(col, { kind: 'dataBar', color });
    this.emitter.emit('change', undefined);
  }

  /** Apply a named Excel-style icon set (low→high) to a (physical) column. */
  setIconSet(col: number, set: IconSet): void {
    this.columnVisualRules.set(col, { kind: 'iconSet', set });
    this.emitter.emit('change', undefined);
  }

  /** Remove any visual conditional format from a (physical) column. */
  clearColumnVisual(col: number): void {
    if (this.columnVisualRules.delete(col)) {
      this.emitter.emit('change', undefined);
    }
  }

  /** Attach an in-cell sparkline series to a (physical) cell. */
  setCellSparkline(row: number, col: number, values: number[], kind: SparklineKind = 'line'): void {
    this.cellSparklines.set(`${row},${col}`, { values, kind });
    this.emitter.emit('change', undefined);
  }

  /** Compute the drawable sparkline for a (visual) cell at the given size, or null. */
  getCellSparkline(visualRow: number, visualCol: number, width: number, height: number): SparklineShape | null {
    if (!this.cellSparklines.size || this.isOutputMasked(visualCol)) return null;
    const p = this.toPhysical(visualRow, visualCol);
    const spec = this.cellSparklines.get(`${p.row},${p.col}`);
    if (spec === undefined) {
      return null;
    }
    return computeSparkline(spec.values, width, height, spec.kind);
  }

  /**
   * Compute the drawable visual (background / bar / icon) for a (visual) cell,
   * or null when the column has no visual rule or the value is non-numeric. The
   * domain is the numeric min/max of the column over all physical rows.
   */
  getCellVisual(visualRow: number, visualCol: number): CellVisual | null {
    if (!this.columnVisualRules.size || this.isOutputMasked(visualCol)) return null;
    const col = this.getPhysicalCol(visualCol);
    const rule = this.columnVisualRules.get(col);
    if (rule === undefined) return null;
    const value = this.engine.getValue({ row: this.getPhysicalRow(visualRow), col });
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    const { min, max } = this.columnStatistics().domain(col);
    return computeCellVisual(value, min, max, rule);
  }

  /** Is the cell (visual coords) currently flagged invalid by validation? */
  isInvalid(visualRow: number, visualCol: number): boolean {
    const p = this.toPhysical(visualRow, visualCol);
    return this.validation.isInvalid(p.row, p.col);
  }

  // ── Conditional formatting & search styling ────────────────────────────────
  /** Combined per-cell style: conditional-format rule, overlaid by a search-hit tint. */
  getCellStyle(row: number, col: number): CfStyle | null {
    if (this.isOutputMasked(col)) return null;
    const p = this.toPhysical(row, col);
    const hasRules = this.hasValueRules ??= this.conditionalFormat.getRules().length > 0;
    let style = hasRules ? this.conditionalFormat.styleFor(this.engine.getValue(p) as CellValue) : null;
    if (this.searchKeys.size && this.searchKeys.has(`${row},${col}`)) {
      style = { ...(style ?? {}), background: '#fff3a3' };
    }
    // Invalid cells win visually (red tint), overlaying cf/search.
    if (this.validation.isInvalid(p.row, p.col)) {
      style = { ...(style ?? {}), background: '#ffd6d6', color: '#b00020' };
    }
    return style;
  }

  /** Run a search over displayed cell text, updating match state. Returns hit count. */
  runSearch(query: string, options?: SearchOptions): number {
    const matches = searchGrid(
      this.getRowCount(),
      this.getColCount(),
      (r, c) => this.getDisplay(r, c),
      query,
      options,
    );
    this.search.setMatches(matches);
    this.searchKeys.clear();
    for (const m of matches) {
      this.searchKeys.add(`${m.row},${m.col}`);
    }
    this.emitter.emit('change', undefined);
    return matches.length;
  }

  on<K extends keyof ControllerEvents>(event: K, handler: (p: ControllerEvents[K]) => void): () => void {
    return this.emitter.on(event, handler);
  }

  // ── Editing via undoable commands ─────────────────────────────────────────
  private parseInput(value: unknown, physicalCol: number): CellContent {
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
    const raw = value === null || value === undefined ? '' : String(value);
    if (raw === '') {
      return value === '' ? this.reviewDefs.get(physicalCol)?.emptyValue ?? null : null;
    }
    if (this.textColumns.has(physicalCol) || raw.startsWith('=')) {
      return raw;
    }
    if (raw === 'TRUE' || raw === 'FALSE') {
      return raw === 'TRUE';
    }
    // Numbers — including human-formatted input ("1,234", "$1,000", "50%") —
    // are stored as numbers so column formats apply and aggregates work.
    const num = parseNumberInput(raw);
    if (num !== null) {
      return num;
    }
    return raw;
  }

  private setContentCommand(address: CellAddress, raw: string): Command {
    return this.setValueCommand(address, this.parseInput(raw, address.col));
  }

  private setValueCommand(address: CellAddress, next: CellContent): Command {
    const previous = this.engine.getContent(address);
    const engine = this.engine;
    const make = (value: CellContent, prior: CellContent): Command => ({
      label: `set ${address.row},${address.col}`,
      get historyCost() { return cellHistoryCost(prior, value); },
      canApply: () => this.isPhysicalCellEditable(address),
      apply() {
        engine.setContent(address, value);
      },
      invert() {
        return make(prior, value);
      },
    });
    return make(next, previous);
  }

  /**
   * Replace the whole sheet, including cells outside its current dimensions.
   * resize:false preserves the dimensions and clips the input to them. A load
   * ends the previous edit session without committing it or creating history.
   */
  setData(
    matrix: ReadonlyArray<ReadonlyArray<string | number | boolean | null>>,
    opts: SetDataOptions = {},
  ): void {
    this.replaceData(matrix, opts);
  }

  private replaceData(
    matrix: readonly (readonly CellContent[])[],
    opts: SetDataOptions,
    fields?: (string | null)[],
  ): void {
    // A zero-row matrix alone cannot convey the width needed by insertRow.
    const width = opts.resize === false ? null : matrix.reduce((max, row) => Math.max(max, row.length), fields?.length ?? 0);
    const editing = this.editState !== null;
    this.editState = null;
    // Invalidate work even if there are no cells to write or remap.
    this.replacement++;
    this.revision++;
    this.pasteReview.discard();
    this.undo.clear();
    this.cellSparklines.clear();
    this.searchKeys.clear();
    this.suppressChangeEvents = true;
    try {
      this.validation.clearInvalid();
      this.comments.clear();
      this.details.clear();
      if (this.search.count) this.search.clear();
    } finally {
      this.suppressChangeEvents = false;
    }

    this.storage.resetStorage();
    // Even direct subscribers to the cleared models must never see old values
    // under the incoming record field names.
    if (fields) this.bindColumnFields(fields);
    if (width !== null) this.setPhysicalDimensions(matrix.length, width, false);
    // The storage is empty. Missing rows, short rows and empty cells require
    // no writes and must not disturb a new array that spills into those slots.
    const rows = Math.min(this.rowCount, matrix.length);
    for (let row = 0; row < rows; row++) {
      const source = matrix[row];
      if (!source) continue;
      const cols = Math.min(this.colCount, source.length);
      for (let col = 0; col < cols; col++) {
        const value = this.parseInput(source[col], col);
        if (value !== null) this.engine.setContent({ row, col }, value);
      }
    }
    this.refreshView(false);
    this.emitter.emit('datareplace', undefined);
    if (editing) this.emitter.emit('edit', null);
    this.emitter.emit('change', undefined);
  }

  /**
   * Replace grid data in field order. String keys use the current column policies.
   * Field descriptors also set preserveText before the first record is read.
   */
  setRecords(
    records: ReadonlyArray<object>,
    fields: readonly (string | Pick<ColumnDef, 'field' | 'preserveText'>)[],
    opts: SetDataOptions = {},
  ): void {
    const bound = opts.resize === false ? fields.slice(0, this.colCount) : fields;
    const names = bound.map(descriptor =>
      (typeof descriptor === 'string' ? descriptor : descriptor.field) || null);
    // Resolve record accessors before replacing the current bindings. A failed
    // conversion must not expose old data under a new field name.
    const matrix = records.map(record =>
      names.map(field => {
        if (field === null) return null;
        const value = (record as Record<string, unknown>)[field];
        if (
          typeof value === 'string' ||
          typeof value === 'number' ||
          typeof value === 'boolean' ||
          value === null ||
          value === undefined
        ) {
          return value ?? null;
        }
        return String(value);
      }),
    );
    bound.forEach((descriptor, physicalCol) => {
      if (typeof descriptor !== 'string') {
        if (descriptor.preserveText === true) this.textColumns.add(physicalCol);
        else this.textColumns.delete(physicalCol);
      }
    });
    this.replaceData(matrix, opts, names);
  }

  /**
   * Set a single cell's content and emit a change. Undoable by default.
   * Writes to read-only cells/columns are silent no-ops unless
   * `bypassReadOnly` is set. With a `source` option the write also emits a
   * `cellcommit` carrying that source (see {@link SetCellTextOptions}).
   */
  setCellText(row: number, col: number, raw: string, options?: SetCellTextOptions): void {
    if (options?.bypassReadOnly !== true && !this.isCellEditable(row, col)) {
      return;
    }
    const p = this.toPhysical(row, col);
    const prev = options?.source === undefined ? '' : this.getPhysicalEditText(p.row, p.col);
    const command = this.setContentCommand(p, raw);
    if (options?.undoable === false) {
      command.apply();
    } else {
      this.undo.execute(command);
    }
    this.emitter.emit('change', undefined);
    if (options?.source !== undefined) {
      const change = this.cellChange(row, col, prev, this.getPhysicalEditText(p.row, p.col));
      this.emitCellCommit(options.source, change === null ? [] : [change]);
    }
  }

  // ── Imperative row insert / remove (physical indices, undoable) ────────────
  /**
   * Insert one row at **physical** index `index` (0…rowCount inclusive; the
   * upper bound appends). Existing rows at/after `index` shift down, together
   * with their row-keyed metadata (heights, read-only cells, comments,
   * sparklines, detail expansion, merges). `values` seeds the new row: an
   * array maps positionally onto physical columns; a record resolves keys via
   * the `field` mapping learned from {@link applyColumnDefs} / {@link setRecords}
   * (unknown and ambiguous fields are ignored). Omitted → an empty row.
   *
   * Undoable as one command. Emits `change` + `rowschange` (never
   * `cellcommit`); sort/filter are re-applied so the view is rebuilt.
   */
  insertRow(index: number, values?: readonly unknown[] | Record<string, unknown>): void {
    if (!Number.isInteger(index) || index < 0 || index > this.rowCount) {
      throw new RangeError(`insertRow index ${index} out of bounds [0, ${this.rowCount}]`);
    }
    const snapshot: RowSnapshot = {
      cells: this.rowValuesToCells(values),
      height: null,
      readOnlyCols: [],
      sparklines: [],
      comments: [],
      detailExpanded: false,
      merges: null,
    };
    this.undo.execute(this.makeInsertRowCommand(index, snapshot));
  }

  /**
   * Remove the row at **physical** index `index` (0…rowCount-1). Later rows
   * shift up together with their row-keyed metadata; a selection on or below
   * the removed row is clamped back into range. Undoable as one command — undo
   * restores the row's content and metadata (including the exact merge list).
   * Emits `change` + `rowschange` (never `cellcommit`).
   */
  removeRow(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.rowCount) {
      throw new RangeError(`removeRow index ${index} out of bounds [0, ${this.rowCount})`);
    }
    this.undo.execute(this.makeRemoveRowCommand(index));
  }

  /** Build the new row's engine contents from positional or field-keyed values. */
  private rowValuesToCells(values?: readonly unknown[] | Record<string, unknown>): CellContent[] {
    const cells: CellContent[] = new Array<CellContent>(this.colCount).fill(null);
    if (values === undefined) {
      return cells;
    }
    if (Array.isArray(values)) {
      const limit = Math.min(values.length, this.colCount);
      for (let col = 0; col < limit; col++) {
        cells[col] = this.parseInput(values[col], col);
      }
      return cells;
    }
    for (const [field, value] of Object.entries(values)) {
      const col = this.columnFields.get(field);
      if (typeof col === 'number' && validIndex(col, this.colCount)) {
        cells[col] = this.parseInput(value, col);
      }
    }
    return cells;
  }

  private rowHistoryCost(snapshot: RowSnapshot) {
    return { cells: snapshot.cells.length, bytes: 64 + 2 * JSON.stringify(snapshot).length };
  }

  private makeInsertRowCommand(index: number, snapshot: RowSnapshot): Command {
    const grid = this;
    return {
      label: `insert row ${index}`,
      get historyCost() { return grid.rowHistoryCost(snapshot); },
      apply: () => this.performRowInsert(index, snapshot),
      invert: () => this.makeRemoveRowCommand(index),
    };
  }

  private makeRemoveRowCommand(index: number): Command {
    let captured: RowSnapshot | null = null;
    const grid = this;
    return {
      label: `remove row ${index}`,
      get historyCost() { return grid.rowHistoryCost(captured!); },
      apply: () => {
        captured = this.performRowRemove(index);
      },
      invert: () =>
        // Commands are inverted only after apply() ran (see UndoManager), so
        // the snapshot is always captured by the time invert() is called.
        this.makeInsertRowCommand(index, captured!),
    };
  }

  /** Mutate the grid for a row insertion at physical `index`. */
  private performRowInsert(index: number, snapshot: RowSnapshot): void {
    // Grow the mapper (shifts sort order / filter hides) and the size axis.
    this.view.rows.insert(index, 1);
    this.rowCount += 1;
    this.rowSizes.setCount(this.rowCount);
    // Shift engine content down from the bottom so nothing is overwritten.
    for (let row = this.rowCount - 2; row >= index; row--) {
      for (let col = 0; col < this.colCount; col++) {
        this.engine.setContent({ row: row + 1, col }, this.engine.getContent({ row, col }));
      }
    }
    // Row-keyed metadata follows its rows, then the freed slot is populated.
    this.shiftRowMetadata(index, 1);
    if (snapshot.merges === null) {
      this.shiftMergesForInsert(index);
    } else {
      this.merges.clear();
      for (const area of snapshot.merges) {
        this.merges.add(area);
      }
    }
    for (let col = 0; col < this.colCount; col++) {
      this.engine.setContent({ row: index, col }, snapshot.cells[col] ?? null);
    }
    this.restoreRowMetadata(index, snapshot);
    this.refreshView(false);
    this.emitter.emit('change', undefined);
    this.emitter.emit('rowschange', { kind: 'insert', index, count: 1 });
  }

  /** Mutate the grid for a row removal at physical `index`; returns the snapshot. */
  private performRowRemove(index: number): RowSnapshot {
    const snapshot = this.captureRowSnapshot(index);
    this.clearRowMetadata(index);
    // Shift engine content up over the removed row, then clear the last row.
    for (let row = index + 1; row < this.rowCount; row++) {
      for (let col = 0; col < this.colCount; col++) {
        this.engine.setContent({ row: row - 1, col }, this.engine.getContent({ row, col }));
      }
    }
    for (let col = 0; col < this.colCount; col++) {
      this.engine.setContent({ row: this.rowCount - 1, col }, null);
    }
    this.shiftRowMetadata(index + 1, -1);
    this.shiftMergesForRemove(index);
    this.view.rows.remove([index]);
    this.rowCount -= 1;
    this.rowSizes.setCount(this.rowCount);
    if (this.frozenRows > this.rowCount) {
      this.frozenRows = this.rowCount;
    }
    this.refreshView(false);
    this.emitter.emit('change', undefined);
    this.emitter.emit('rowschange', { kind: 'remove', index, count: 1 });
    return snapshot;
  }

  /** Capture everything the physical row carries (for lossless undo). */
  private captureRowSnapshot(index: number): RowSnapshot {
    const cells: CellContent[] = [];
    for (let col = 0; col < this.colCount; col++) {
      cells.push(this.engine.getContent({ row: index, col }));
    }
    const readOnlyCols: number[] = [];
    for (const key of this.cellReadOnly) {
      if (rowOfCellKey(key) === index) {
        readOnlyCols.push(Number(key.slice(key.indexOf(',') + 1)));
      }
    }
    const sparklines: RowSnapshot['sparklines'] = [];
    for (const [key, spec] of this.cellSparklines) {
      if (rowOfCellKey(key) === index) {
        sparklines.push({ col: Number(key.slice(key.indexOf(',') + 1)), values: spec.values, kind: spec.kind });
      }
    }
    return {
      cells,
      height: this.rowSizes.getOverrides().get(index) ?? null,
      readOnlyCols,
      sparklines,
      comments: this.comments
        .list()
        .filter((c) => c.row === index)
        .map((c) => ({ col: c.col, text: c.text })),
      detailExpanded: this.details.isExpanded(index),
      merges: this.merges.list(),
    };
  }

  /** Drop all row-keyed metadata of the physical row being removed. */
  private clearRowMetadata(index: number): void {
    this.rowSizes.resetSize(index);
    for (const key of [...this.cellReadOnly]) {
      if (rowOfCellKey(key) === index) {
        this.cellReadOnly.delete(key);
      }
    }
    for (const key of [...this.cellSparklines.keys()]) {
      if (rowOfCellKey(key) === index) {
        this.cellSparklines.delete(key);
      }
    }
    for (const comment of this.comments.list()) {
      if (comment.row === index) {
        this.comments.remove(comment.row, comment.col);
      }
    }
    this.details.collapse(index);
  }

  /** Re-attach a snapshot's metadata to the (re-)inserted physical row. */
  private restoreRowMetadata(index: number, snapshot: RowSnapshot): void {
    if (snapshot.height !== null) {
      this.rowSizes.setSize(index, snapshot.height);
    }
    for (const col of snapshot.readOnlyCols) {
      this.cellReadOnly.add(`${index},${col}`);
    }
    for (const spark of snapshot.sparklines) {
      this.cellSparklines.set(`${index},${spark.col}`, { values: spark.values, kind: spark.kind });
    }
    for (const comment of snapshot.comments) {
      this.comments.set(index, comment.col, comment.text);
    }
    if (snapshot.detailExpanded) {
      this.details.expand(index);
    }
  }

  /**
   * Move row-keyed metadata (heights, read-only cells, sparklines, comments,
   * detail expansion) of every physical row >= `from` by `delta` rows. Entries
   * are removed first and re-added, so moves never collide.
   */
  private shiftRowMetadata(from: number, delta: number): void {
    const movedHeights: [number, number][] = [];
    for (const [row, size] of this.rowSizes.getOverrides()) {
      if (row >= from) {
        this.rowSizes.resetSize(row);
        movedHeights.push([row + delta, size]);
      }
    }
    for (const [row, size] of movedHeights) {
      this.rowSizes.setSize(row, size);
    }

    const movedReadOnly: string[] = [];
    for (const key of [...this.cellReadOnly]) {
      const row = rowOfCellKey(key);
      if (row >= from) {
        this.cellReadOnly.delete(key);
        movedReadOnly.push(`${row + delta}${key.slice(key.indexOf(','))}`);
      }
    }
    for (const key of movedReadOnly) {
      this.cellReadOnly.add(key);
    }

    const movedSparklines: [string, { values: number[]; kind: SparklineKind }][] = [];
    for (const [key, spec] of [...this.cellSparklines]) {
      const row = rowOfCellKey(key);
      if (row >= from) {
        this.cellSparklines.delete(key);
        movedSparklines.push([`${row + delta}${key.slice(key.indexOf(','))}`, spec]);
      }
    }
    for (const [key, spec] of movedSparklines) {
      this.cellSparklines.set(key, spec);
    }

    const movedComments = this.comments.list().filter((c) => c.row >= from);
    for (const comment of movedComments) {
      this.comments.remove(comment.row, comment.col);
    }
    for (const comment of movedComments) {
      this.comments.set(comment.row + delta, comment.col, comment.text);
    }

    const movedDetails = this.details.expandedRows().filter((row) => row >= from);
    for (const row of movedDetails) {
      this.details.collapse(row);
    }
    for (const row of movedDetails) {
      this.details.expand(row + delta);
    }
  }

  /**
   * Positionally shift merges for an insertion at row `index`: merges at/after
   * the row move down; merges spanning across it grow by one row. (Merges are
   * stored in visual coordinates, so this tracks rows only while the view is
   * the identity — see the row-ops docs.)
   */
  private shiftMergesForInsert(index: number): void {
    const areas = this.merges.list();
    if (areas.length === 0) {
      return;
    }
    this.merges.clear();
    for (const area of areas) {
      if (area.row >= index) {
        this.merges.add({ ...area, row: area.row + 1 });
      } else if (area.row + area.rowspan > index) {
        this.merges.add({ ...area, rowspan: area.rowspan + 1 });
      } else {
        this.merges.add(area);
      }
    }
  }

  /**
   * Positionally shift merges for a removal at row `index`: merges below move
   * up; merges spanning the row shrink by one; a single-row merge anchored on
   * the removed row is dropped.
   */
  private shiftMergesForRemove(index: number): void {
    const areas = this.merges.list();
    if (areas.length === 0) {
      return;
    }
    this.merges.clear();
    for (const area of areas) {
      if (area.row > index) {
        this.merges.add({ ...area, row: area.row - 1 });
      } else if (area.row + area.rowspan > index) {
        if (area.rowspan > 1) {
          this.merges.add({ ...area, rowspan: area.rowspan - 1 });
        }
      } else {
        this.merges.add(area);
      }
    }
  }

  /** Every user-initiated batch checks permissions immediately before each write. */
  private writeBatchCell(
    row: number, col: number, value: CellContent, changes: CellChange[], input?: string,
    current?: () => boolean,
  ): PatchOutcome | undefined {
    if (!this.isCellEditable(row, col)) return 'rejected';
    const p = this.toPhysical(row, col);
    if (current !== undefined) {
      // Bulk requests aggregate rejections instead of emitting validation
      // and repaint events for every individual rejected cell.
      const choices = this.physicalOptions(p.row, p.col);
      if (!current()) return undefined;
      if (choices !== undefined && !this.allowedChoice(choices, value, p.col)) return 'rejected';
    } else if (!this.acceptsChoice(row, col, p, value, input)) return 'rejected';
    const prev = this.getPhysicalEditText(p.row, p.col);
    const next = value === null ? '' : String(value);
    if (prev === next) return 'unchanged';
    this.undo.execute(this.setValueCommand(p, value));
    changes.push({
      row, col, physicalRow: p.row, physicalCol: p.col, prev, next,
      ...(input !== undefined && input !== next ? { input } : {}),
    });
    return 'applied';
  }

  private finishBatch(source: CellCommitSource, changes: CellChange[]): void {
    if (changes.length === 0) return;
    this.emitter.emit('change', undefined);
    this.emitCellCommit(source, changes);
  }

  /** Covered cells keep their own data, but only the merge anchor is painted. */
  private coveredByMerge(row: number, col: number): boolean {
    const merge = this.getMerge(row, col);
    return merge !== null && (merge.row !== row || merge.col !== col);
  }

  private clipboardDisplay(row: number, col: number): string {
    const p = this.toPhysical(row, col);
    const display = this.displayLabel(p.col, this.getDisplay(row, col));
    const convert = this.reviewDefs.get(p.col)?.codec?.toClipboard;
    return convert && !this.isOutputMasked(col) ? convert(display, p) : display;
  }

  private displayLabel(physicalCol: number, display: string): string {
    if (this.columnTypes.get(physicalCol) !== 'bar') return display;
    const bar = parseBarValue(display);
    return bar === null ? display : bar.label ?? '';
  }

  /** Clear the currently selected visible editable cells (undoable batch). */
  deleteSelection(): void {
    const changes: CellChange[] = [];
    this.undo.transaction(() => {
      for (const range of this.selection.getState().ranges) {
        forEachCell(range, ({ row, col }) => {
          if (!this.coveredByMerge(row, col)) this.writeBatchCell(row, col, null, changes);
        });
      }
    }, 'delete');
    this.finishBatch('delete', changes);
  }

  private readonly pasteReview = new PasteReview({
    revision: () => this.revision + this.reviewVersion + this.validation.rulesRevision,
    inspect: (draft, signal) => this.inspectPaste(draft, signal),
    writable: ({ row, col, input, choice }, value) => {
      const p = this.toPhysical(row, col);
      const def = this.reviewDefs.get(p.col);
      // A lookup can change independently of the sheet while a dialog is open.
      if (def?.codec && input) {
        const text = this.getColumnFullWidthMode(col) === 'normalize' ? normalizeFullWidth(input) : input;
        try {
          const fresh = this.decodePaste(def.codec, text, p, choice);
          if (fresh.status === 'clear' ? value !== (def.emptyValue ?? null) : fresh.value !== value) return false;
        } catch {
          return false;
        }
      }
      const choices = this.physicalOptions(p.row, p.col);
      return this.editState === null && this.isPhysicalCellEditable(p) && !this.coveredByMerge(row, col) &&
        (choices === undefined || this.allowedChoice(choices, value, p.col));
    },
    commit: rows => {
      const changes: CellChange[] = [];
      this.undo.transaction(() => {
        for (const { draft: { row, col, input }, value } of rows) {
          const p = this.toPhysical(row, col);
          const prev = this.getPhysicalEditText(p.row, p.col);
          this.undo.execute(this.setValueCommand(p, value!));
          changes.push({ row, col, physicalRow: p.row, physicalCol: p.col, prev, next: String(value ?? ''), input });
        }
      }, 'paste');
      const revision = this.revision + this.reviewVersion + this.validation.rulesRevision;
      this.finishBatch('paste', changes);
      return revision;
    },
  });

  /** Resolve displayed labels and validate all changes without mutating the sheet. */
  planPaste(matrix: readonly (readonly string[])[], options: PastePlanOptions = {}): Promise<PastePlan> {
    const bounds = normalizeRange(this.selection.getSelectionBounds());
    const start = options.start ?? { row: bounds.top, col: bounds.left };
    return this.pasteReview.plan(matrix, start, resolveClipboardLimits(options.limits, this.clipboardLimits), options);
  }

  retryPaste(plan: PastePlan, corrections: readonly PasteCorrection[] = [], signal?: AbortSignal) {
    return this.pasteReview.retry(plan, corrections, signal);
  }

  cancelPastePlan(): void {
    this.pasteReview.cancel();
  }

  /** One local undo command. External persistence must enforce its own transaction and access checks. */
  applyPastePlan(plan: PastePlan, options: PasteApplyOptions = {}): PasteResult {
    return this.pasteReview.apply(plan, options);
  }

  private decodePaste(codec: CellCodec, text: string, p: CellAddress, choice: Draft['choice']): Proposal {
    const parsed = codec.parse(text, p);
    if (parsed.kind === 'choose') {
      const choices = parsed.choices.map(({ value, label }) => ({ value, label }));
      const labels = new Set(choices.map(item => item.label));
      const keys = new Set(choices.map(item => item.value));
      if (!choices.length || labels.size !== choices.length || keys.size !== choices.length) return { status: 'failed' };
      const selected = choices.find(item => item.value === choice?.value && item.label === choice.label);
      return selected ? { status: 'change', value: selected.value } : { status: 'choose', choices };
    }
    if (choice) return { status: 'failed' };
    return parsed.kind === 'value' ? { status: 'change', value: parsed.value } : { status: parsed.kind };
  }

  private async inspectPaste({ row, col, input, choice }: Draft, signal: AbortSignal): Promise<Proposal> {
    if (!validIndex(row, this.getRowCount()) || !validIndex(col, this.getColCount())) return { status: 'outside' };
    const p = this.toPhysical(row, col);
    if (!this.isPhysicalCellEditable(p) || this.coveredByMerge(row, col)) return { status: 'protected' };
    const def = this.reviewDefs.get(p.col);
    const before = this.engine.getContent(p);
    const explicitBlank = input === '' && before === null && def?.emptyValue !== undefined;
    if (!explicitBlank && this.matchesDisplay(row, col, input) && !choice) return { status: 'same' };
    if (this.engine.allowsFormula(p.col) && typeof before === 'string' && before.startsWith('=')) {
      return { status: 'protected' };
    }
    const mode = this.getColumnFullWidthMode(col);
    if (mode === 'reject' && hasFullWidthNumeric(input)) return { status: 'invalid' };
    const text = mode === 'normalize' ? normalizeFullWidth(input) : input;
    const options = this.inputOptionsFor(col);
    if (options?.maxLength !== undefined && text.length > options.maxLength) return { status: 'invalid' };
    let value: CellValue | undefined;
    let clear = text === '';
    if (!clear && def?.codec) {
      const parsed = this.decodePaste(def.codec, text, p, choice);
      if (parsed.status === 'clear') clear = true;
      else if (parsed.status === 'change') value = parsed.value;
      else return parsed;
    } else if (!clear) value = this.parseDisplayedPaste(row, col, input, false);
    if (clear) value = def?.emptyValue ?? null;
    if (value === undefined || (this.engine.allowsFormula(p.col) && typeof value === 'string' && value.startsWith('=')) ||
        (typeof value === 'number' && !Number.isFinite(value)) ||
        (this.getColumnType(col) === 'number' && !clear && typeof value !== 'number')) return { status: 'invalid' };
    if (value === before || def?.codec?.equals?.(before, value)) return { status: 'same' };
    const choices = this.physicalOptions(p.row, p.col);
    if (choices && !this.allowedChoice(choices, value, p.col)) return { status: 'invalid' };
    const rule = this.validation.getValidator(p.row, p.col);
    if (rule && !await rule(value)) return { status: 'invalid' };
    if (def?.review && !await def.review.validate(value, p, signal)) {
      return def.review.mode === 'warn' ? { status: 'warning', value } : { status: 'invalid' };
    }
    return { status: clear ? 'clear' : 'change', value };
  }

  /** A rejected input is distinct from a deliberate clear (null). */
  private parseDisplayedPaste(row: number, col: number, raw: string, notify = true): CellContent | undefined {
    const p = this.toPhysical(row, col);
    const parser = this.pasteParsers.get(p.col) ?? this.pasteParsersFromDefs.get(p.col);
    const fullWidth = this.getColumnFullWidthMode(col);
    if (fullWidth === 'reject' && hasFullWidthNumeric(raw)) {
      if (notify) this.emitter.emit('inputreject', { row, col, raw, reason: 'fullwidth' });
      return undefined;
    }
    const text = fullWidth === 'normalize' ? normalizeFullWidth(raw) : raw;
    const options = this.inputOptionsFor(col);
    let value: CellContent = text;
    if (parser !== undefined) {
      value = parser(text, { row, col, physicalRow: p.row, physicalCol: p.col });
    } else if (text !== '') {
      if (options?.maxLength !== undefined && text.length > options.maxLength) {
        value = null;
      } else if (options?.commitTransform !== undefined) {
        value = options.commitTransform(text);
      }
    }
    // Never evaluate a formula obtained from untrusted displayed text.
    if (value === null || (this.engine.allowsFormula(p.col) && typeof value === 'string' && value.startsWith('='))) {
      if (notify) this.emitter.emit('inputreject', { row, col, raw, reason: 'transform' });
      return undefined;
    }
    if (value === '') return null;
    if (parser !== undefined || this.columnTypes.get(p.col) === 'text') return value;
    return this.parseEditorInput(row, col, String(value));
  }

  /**
   * Paste at the selection's top left (active cell for legacy edit mode).
   * Compare against the original view first: an earlier write can change a
   * later formula result. Matching displays preserve both formulas and precision.
   */
  paste(
    matrix: ReadonlyArray<readonly string[]>,
    mode: ClipboardMode = this.clipboardMode,
    limits?: ClipboardLimits,
  ): void {
    const resolved = resolveClipboardLimits(limits, this.clipboardLimits);
    new ClipboardBudget(resolved).checkMatrix(matrix);
    const converted = new ClipboardBudget(resolved);
    const { active, ranges } = this.selection.getState();
    const bounds = normalizeRange(this.selection.getSelectionBounds());
    const start = mode === 'edit' ? active : { row: bounds.top, col: bounds.left };
    const pending: { row: number; col: number; value: CellContent; text: string }[] = [];
    matrix.forEach((line, r) => {
      line.forEach((text, c) => {
        const row = start.row + r;
        const col = start.col + c;
        if (!this.isCellEditable(row, col)) return;
        if (mode === 'display') {
          if (this.coveredByMerge(row, col) || (ranges.length > 1 && !this.selection.isSelected({ row, col }))) return;
          if (this.matchesDisplay(row, col, text)) return;
        }
        const value = mode === 'edit' ? this.parseEditorInput(row, col, text) : this.parseDisplayedPaste(row, col, text);
        if (value !== undefined) {
          converted.add(r, c, value === null ? '' : String(value));
          pending.push({ row, col, value, text });
        }
      });
    });
    const changes: CellChange[] = [];
    this.undo.transaction(() => {
      for (const { row, col, value, text } of pending) this.writeBatchCell(row, col, value, changes, text);
    }, 'paste');
    this.finishBatch('paste', changes);
  }

  private matchesDisplay(row: number, col: number, text: string): boolean {
    const display = this.clipboardDisplay(row, col);
    return text === display || text === protectClipboardText(display);
  }

  private applyPatch(
    { row, col, text }: CellPatch, mode: ClipboardMode, changes: CellChange[], current: () => boolean,
  ): PatchOutcome | undefined {
    if (!this.isCellEditable(row, col) || this.coveredByMerge(row, col)) return 'rejected';
    const value = mode === 'edit' ? this.parseEditorInput(row, col, text) : this.parseDisplayedPaste(row, col, text, false);
    if (!current()) return undefined;
    if (value === undefined) return 'rejected';
    return this.writeBatchCell(row, col, value, changes, text, current);
  }

  /**
   * Apply sparse changes in time- and size-bounded chunks. The first patch at
   * a coordinate wins. Each changed chunk emits one cellcommit (source patch)
   * and forms one undo entry when history is enabled. The caller owns persistence.
   *
   * A changed view or an intervening write stops the request with status stale.
   * Cancellation or failure leaves earlier writes in place. Check the result's
   * applied and remaining counts before deciding how to resume. If a converter
   * itself replaces the sheet, the superseded chunk is not sent to persistence.
   */
  async applyCellPatches(patches: readonly CellPatch[], options: CellPatchOptions = {}): Promise<CellPatchResult> {
    const total = patches.length;
    const counts = { total, applied: 0, rejected: 0, unchanged: 0, remaining: total, chunks: 0 };
    const finish = (status: CellPatchStatus, error?: unknown): CellPatchResult => {
      if (this.metrics) {
        this.metrics.record('applied', counts.applied);
        this.metrics.record('rejected', counts.rejected);
        this.metrics.record('remaining', counts.remaining);
        if (status === 'stale') this.metrics.record('conflict');
      }
      return {
        ...counts, status, partial: counts.applied > 0 && counts.remaining > 0,
        ...(status === 'failed' ? { error } : {}),
      };
    };
    const { mode = this.clipboardMode, signal, yieldToHost = yieldToBrowser, onProgress } = options;
    let expected = this.revision;
    const stopped = () => signal?.aborted ? 'aborted' : this.revision !== expected ? 'stale' : null;
    const current = () => stopped() === null;
    try {
      const { maxCells, chunkSize, timeBudgetMs } = resolvePatchLimits(options, this.patchLimits);
      if (total > Math.min(maxCells, this.patchLimits.maxCells)) return finish('limit');
      if (signal?.aborted) return finish('aborted');

      // Copy inputs before yielding. A revision check freezes the visual mapping
      // without allocating a copy of every row or column in a sparse sheet.
      const work = new PatchBuffer(patches, total, this.getRowCount(), this.getColCount());
      let deadline = performance.now() + timeBudgetMs;
      // Compare every display before the first write, because an earlier
      // chunk may change a formula whose original display is being pasted.
      for (let i = 0; i < total; i++) {
        const stop = stopped();
        if (stop) return finish(stop);
        const patch = work.read(i);
        const { row, col, text } = patch;
        if (work.duplicate(i, patch) || !this.isCellEditable(row, col) || this.coveredByMerge(row, col)) {
          work.skip(i, 'rejected');
        } else if (mode === 'display' && this.matchesDisplay(row, col, text)) {
          work.skip(i, 'unchanged');
        }
        if (performance.now() >= deadline) {
          await yieldToHost();
          deadline = performance.now() + timeBudgetMs;
        }
      }

      work.finishInspection();
      let index = 0;
      while (index < total) {
        const start = index;
        const changes: CellChange[] = [];
        deadline = performance.now() + timeBudgetMs;
        try {
          this.undo.transaction(() => {
            while (index < total && index - start < chunkSize && current()) {
              const outcome = work.skipped(index) ?? this.applyPatch(work.read(index), mode, changes, current);
              if (outcome === undefined) break;
              if (outcome === 'applied') expected++; // exactly one engine write
              counts[outcome]++;
              counts.remaining--;
              index++;
              if (performance.now() >= deadline) break;
            }
          }, 'patch');
        } finally {
          if (index > start) {
            counts.chunks++;
            // A callback may replace the sheet or its mappings during conversion.
            // Do not publish obsolete physical addresses against the new data.
            if (this.revision === expected) this.finishBatch('patch', changes);
            onProgress?.({ ...counts });
          }
        }
        if (index < total) {
          const stop = stopped();
          if (stop) return finish(stop);
          await yieldToHost();
        }
      }
      return finish('completed');
    } catch (error) {
      return finish('failed', error);
    }
  }

  /**
   * Fill-handle: extend the current selection's values to the cell at
   * `(targetRow, targetCol)` using series detection. The dominant axis (the
   * larger drag extent) wins; the produced values are written as one undoable
   * batch and the selection grows to cover them. A target inside the selection
   * is a no-op.
   */
  fillTo(targetRow: number, targetCol: number): void {
    const b = normalizeRange(this.selection.getSelectionBounds());
    const down = targetRow - b.bottom;
    const up = b.top - targetRow;
    const right = targetCol - b.right;
    const left = b.left - targetCol;
    const vertical = Math.max(down, up);
    const horizontal = Math.max(right, left);

    if (vertical <= 0 && horizontal <= 0) {
      return; // target within (or above-left of nothing) the selection
    }

    if (vertical >= horizontal) {
      const direction: FillDirection = down >= up ? 'down' : 'up';
      const count = direction === 'down' ? down : up;
      const seed = this.readBlock(b.top, b.left, b.bottom, b.right);
      const produced = fillRegion(seed, direction, count);
      const baseRow = direction === 'down' ? b.bottom + 1 : b.top - count;
      const changes = this.writeBlock(produced, baseRow, b.left);
      if (changes.length === 0) return;
      if (direction === 'down') {
        this.selection.setActive({ row: b.top, col: b.left });
        this.selection.extendTo({ row: b.bottom + count, col: b.right });
      } else {
        this.selection.setActive({ row: b.bottom, col: b.right });
        this.selection.extendTo({ row: b.top - count, col: b.left });
      }
      this.emitCellCommit('fill', changes);
    } else {
      const direction: FillDirection = right >= left ? 'right' : 'left';
      const count = direction === 'right' ? right : left;
      const seed = this.readBlock(b.top, b.left, b.bottom, b.right);
      const produced = fillRegion(seed, direction, count);
      const baseCol = direction === 'right' ? b.right + 1 : b.left - count;
      const changes = this.writeBlock(produced, b.top, baseCol);
      if (changes.length === 0) return;
      if (direction === 'right') {
        this.selection.setActive({ row: b.top, col: b.left });
        this.selection.extendTo({ row: b.bottom, col: b.right + count });
      } else {
        this.selection.setActive({ row: b.bottom, col: b.right });
        this.selection.extendTo({ row: b.top, col: b.left - count });
      }
      this.emitCellCommit('fill', changes);
    }
    this.emitter.emit('change', undefined);
  }

  private readBlock(top: number, left: number, bottom: number, right: number): CellValue[][] {
    const out: CellValue[][] = [];
    for (let row = top; row <= bottom; row++) {
      const line: CellValue[] = [];
      for (let col = left; col <= right; col++) {
        line.push(this.getValue(row, col) as CellValue);
      }
      out.push(line);
    }
    return out;
  }

  private writeBlock(block: readonly (readonly CellValue[])[], baseRow: number, baseCol: number): CellChange[] {
    const changes: CellChange[] = [];
    this.undo.transaction(() => {
      block.forEach((line, r) => {
        line.forEach((value, c) => this.writeBatchCell(baseRow + r, baseCol + c, value, changes));
      });
    }, 'fill');
    return changes;
  }

  /**
   * Copy visible formatted text, including display overrides, by default.
   * This returns unescaped cells. The React grid protects formula-like labels
   * when writing TSV. Use edit for trusted original text and formulas.
   */
  copySelection(
    mode: ClipboardMode = this.clipboardMode, limits?: ClipboardLimits, operation?: 'copy' | 'cut',
  ): string[][] {
    if (this.getRowCount() === 0 || this.getColCount() === 0) return [];
    const budget = new ClipboardBudget(resolveClipboardLimits(limits, this.clipboardLimits));
    const bounds = normalizeRange(this.selection.getSelectionBounds());
    budget.checkRange(bounds.bottom - bounds.top + 1, bounds.right - bounds.left + 1);
    const out: string[][] = [];
    for (let row = bounds.top; row <= bounds.bottom; row++) {
      const line: string[] = [];
      for (let col = bounds.left; col <= bounds.right; col++) {
        const skip = !this.selection.isSelected({ row, col }) || (mode === 'display' && this.coveredByMerge(row, col));
        const value = skip ? '' : this.copyCell(row, col, mode, operation);
        line.push(budget.add(row - bounds.top, col - bounds.left, value));
      }
      out.push(line);
    }
    return out;
  }

  private copyCell(row: number, col: number, mode: ClipboardMode, operation?: 'copy' | 'cut'): string {
    const policy = this.policies.get(this.getPhysicalCol(col));
    if (policy === 'deny' || policy === 'noCopy' ||
        (operation === 'cut' && this.restrictsClipboard(col))) {
      throw new ClipboardPolicyError();
    }
    if (mode === 'display') return this.clipboardDisplay(row, col);
    if (policy === undefined || policy === 'formula') return this.getEditText(row, col);
    const value = policy === 'plainValue' ? String(this.getValue(row, col) ?? '') : this.clipboardDisplay(row, col);
    // An edit-mode serialization normally trusts formulas. Keep protection
    // on columns explicitly restricted to labels or computed scalars.
    return operation ? protectClipboardText(value) : value;
  }

  private replayHistory(source: 'undo' | 'redo'): void {
    const previous = this.recording;
    const cells = this.emitter.listenerCount('cellcommit') > 0 ? new Map<string, HistoryCell>() : null;
    this.recording = cells;
    try {
      if (!this.undo[source]()) return;
    } finally {
      this.recording = previous;
    }
    const changes = cells === null ? [] : this.historyChanges(cells);
    this.emitter.emit('change', undefined);
    this.emitCellCommit(source, changes);
  }

  undoLast(): void {
    this.replayHistory('undo');
  }

  redoLast(): void {
    this.replayHistory('redo');
  }

  // ── Edit lifecycle ────────────────────────────────────────────────────────
  getEdit(): EditState | null {
    return this.editState;
  }

  beginEdit(row: number, col: number, initial?: string): void {
    if (!this.isCellEditable(row, col)) {
      return;
    }
    this.editState = {
      row,
      col,
      draft: initial ?? this.getEditText(row, col),
    };
    this.emitter.emit('edit', this.editState);
  }

  updateDraft(draft: string): void {
    const edit = this.editState;
    if (edit !== null) {
      // Normalize full-width digits before column sanitizers run so a time
      // column's draft filter sees `9:30`, not `９：３０` (which it would strip).
      const normalized =
        this.getColumnFullWidthMode(edit.col) === 'normalize' ? normalizeFullWidth(draft) : draft;
      const options = this.inputOptionsFor(edit.col);
      let next = options?.sanitizeDraft?.(normalized, edit.draft) ?? normalized;
      if (options?.maxLength !== undefined && next.length > options.maxLength) {
        next = next.slice(0, options.maxLength);
      }
      if (this.editState === edit) this.editState = { ...edit, draft: next };
    }
  }

  commitEdit(): void {
    const edit = this.editState;
    if (edit === null) return;
    const replacement = this.replacement;
    const { row, col } = edit;
    if (!this.isCellEditable(row, col)) {
      this.cancelEdit();
      return;
    }
    if (this.editState !== edit) return;
    let draft = edit.draft;
    const fullWidthMode = this.getColumnFullWidthMode(col);
    if (fullWidthMode !== 'off' && hasFullWidthNumeric(draft)) {
      if (fullWidthMode === 'reject') {
        this.editState = null;
        this.emitter.emit('inputreject', { row, col, raw: draft, reason: 'fullwidth' });
        this.emitter.emit('edit', null);
        return;
      }
      draft = normalizeFullWidth(draft);
    }
    const options = this.inputOptionsFor(col);
    const transformed = options?.commitTransform === undefined ? draft : options.commitTransform(draft);
    // User hooks can synchronously replace the records, even at the same address.
    if (this.editState !== edit) return;
    this.editState = null;
    if (!this.isCellEditable(row, col) || this.replacement !== replacement) {
      this.emitter.emit('edit', null);
      return;
    }
    if (transformed !== null) {
      const p = this.toPhysical(row, col);
      const value = this.parseEditorInput(row, col, transformed);
      if (!this.acceptsChoice(row, col, p, value, draft) || this.replacement !== replacement) {
        this.emitter.emit('edit', null);
        return;
      }
      const prev = this.getPhysicalEditText(p.row, p.col);
      this.undo.execute(this.setValueCommand(p, value));
      const next = this.getPhysicalEditText(p.row, p.col);
      this.emitter.emit('change', undefined);
      if (this.replacement === replacement) {
        const change = this.cellChange(row, col, prev, next);
        if (change !== null && draft !== next) change.input = draft;
        this.emitCellCommit('edit', change === null ? [] : [change]);
      }
      // A commit listener may have loaded another sheet before validation starts.
      if (this.replacement === replacement) {
        void this.validation.validate(p.row, p.col, value, () => {
          this.emitter.emit('inputreject', { row, col, raw: transformed, reason: 'validator' });
        });
      }
    } else if (draft !== '') {
      // A transform refusing non-empty input is a rejection; an empty draft
      // through a null transform is an intentional no-op (e.g. blank time).
      this.emitter.emit('inputreject', { row, col, raw: draft, reason: 'transform' });
    }
    this.emitter.emit('edit', null);
  }

  cancelEdit(): void {
    if (this.editState === null) {
      return;
    }
    this.editState = null;
    this.emitter.emit('edit', null);
  }

  // ── Sizing (visual index → physical, then refresh visible sizes) ───────────
  resizeRow(row: number, height: number): void {
    this.rowSizes.setSize(this.view.rows.getPhysicalIndex(row), height);
    this.rebuildRowSizes();
    this.emitter.emit('change', undefined);
    this.emitViewState();
  }
  resizeCol(col: number, width: number): void {
    const physicalCol = this.view.cols.getPhysicalIndex(col);
    this.colSizes.setSize(physicalCol, width);
    this.definitionWidths.delete(physicalCol);
    this.rebuildColumnSizes();
    this.emitter.emit('change', undefined);
    this.emitViewState();
  }

  /** Set width for a physical column. Out-of-range columns are ignored. */
  setColumnWidth(physicalCol: number, width: number): void {
    if (!validIndex(physicalCol, this.colCount)) {
      return;
    }
    this.colSizes.setSize(physicalCol, width);
    this.definitionWidths.delete(physicalCol);
    this.rebuildColumnSizes();
    this.emitter.emit('change', undefined);
    this.emitViewState();
  }

  /** Return a physical column, or all columns when omitted, to automatic sizing. */
  resetColumnWidths(physicalCol?: number): void {
    if (physicalCol !== undefined) {
      if (!validIndex(physicalCol, this.colCount)) return;
      this.definitionWidths.delete(physicalCol);
      this.colSizes.resetSize(physicalCol);
    } else {
      this.definitionWidths.clear();
      for (const col of this.colSizes.getOverrides().keys()) {
        this.colSizes.resetSize(col);
      }
    }
    this.rebuildColumnSizes();
    this.emitter.emit('change', undefined);
    this.emitViewState();
  }

  /**
   * Opt-in, wrap-aware row auto-sizing: for each targeted row, wrap the display
   * text of every wrap-enabled column to its current width and set the row
   * height to fit the tallest wrapped or padded block (clamped to `minHeight`).
   * Supply the active theme to inherit insets. One change event for the batch.
   */
  autoSizeRows(options: AutoSizeRowsOptions): void {
    const theme = options.theme ?? defaultTheme;
    checkCellLayout(theme);
    const candidates: number[] = [];
    for (let col = 0; col < this.getColCount(); col++) {
      if (this.getColumnWrap(col) || this.getColumnTextLayout(col, theme) || this.cellMetaProvider) {
        candidates.push(col);
      }
    }
    if (candidates.length === 0) return;
    const paddingX = options.paddingX ?? theme.cellPaddingX;
    const paddingY = options.paddingY ?? 6;
    const minHeight = options.minHeight ?? this.effectiveRowHeight;
    const rows = options.rows ?? Array.from({ length: this.getRowCount() }, (_, i) => i);
    for (const row of rows) {
      let height = minHeight;
      let sized = false;
      for (const col of candidates) {
        const merge = this.getMerge(row, col);
        if (merge && (merge.row !== row || merge.col !== col)) continue;
        const meta = this.getCellMeta(row, col);
        const layout = this.getCellTextLayout(row, col, theme, meta);
        const wrap = this.getColumnWrap(col);
        if (!wrap && !layout) continue;
        sized = true;
        const text = this.getDisplay(row, col);
        if (!text && !layout) continue;
        const width = merge ? spanSize(this.viewColSizes, col, merge.colspan) : this.getColumnWidth(col);
        const remaining = merge ? spanSize(this.viewRowSizes, row, merge.rowspan) - this.getRowHeight(row) : 0;
        const wrapWidth = Math.max(1, width - (layout ? layout.left + layout.right : paddingX * 2));
        const padding = layout ? layout.top + layout.bottom : paddingY;
        const font = meta?.fontWeight === 'bold' ? 'bold ' + options.font : options.font;
        const block = wrap
          ? autoRowHeight(text, wrapWidth, font, options.lineHeight, options.measure, { padding })
          : options.lineHeight + padding;
        height = Math.max(height, Math.ceil(block - remaining));
      }
      if (sized) this.rowSizes.setSize(this.view.rows.getPhysicalIndex(row), height);
    }
    this.rebuildRowSizes();
    this.emitter.emit('change', undefined);
    this.emitViewState();
  }
}
