/** @ai-path/tb-react — canvas-rendered, virtualized React data grid. */

export type { CellPadding, VerticalAlign } from '@ai-path/tb-core';
export type { GridMaterial } from './surface.js';
export type { CellTextLayout } from './cell-layout.js';
export {
  LatticaGrid,
  LatticaGrid as TaibleGrid,
  type LatticaGridProps as TaibleGridProps,
  type LatticaGridHandle as TaibleGridHandle,
  TOOLTIP_DELAY_MS,
  type LatticaGridHandle,
  type LatticaGridProps,
  type ContextMenuPreset,
  type CellActionEvent,
} from './LatticaGrid.js';
export { TaibleDesignPanel, type TaibleDesignPanelProps, type ColumnWidthControls } from './TaibleDesignPanel.js';
export {
  tablePresentation,
  type TablePresentation,
  type TablePresentationSettings,
  type ColumnRole,
} from './table-presentation.js';
export { TaibleAsyncGrid, type TaibleAsyncGridProps } from './TaibleAsyncGrid.js';
export type { TaibleAsyncGridHandle, TaibleAsyncGridState } from './async-window.js';
export { TaibleTable, type TaibleTableProps } from './TaibleTable.js';
export {
  TaibleGroup,
  type TaibleGroupProps,
  type TaibleGroupItem,
  type TaibleGroupLayout,
} from './TaibleGroup.js';
export {
  validateRowControls,
  selectionWidth,
  rowTarget,
  rowSelectionState,
  selectedRowKeys,
  nextRowSelection,
  rowActions,
  requestRowAction,
  type RowKey,
  type RowTarget,
  type RowSelection,
  type RowAction,
  type RowControls,
  type RowControlLabels,
} from './row-controls.js';
export { GridEditSession, SessionSaveError, type SessionChange, type SaveChanges } from './edit-session.js';
export { commitAllEditing, cancelAllEditing, type GridEditingHooks } from './grid-registry.js';
export {
  LatticaStatusBar, type LatticaStatusBarProps,
  LatticaStatusBar as TaibleStatusBar, type LatticaStatusBarProps as TaibleStatusBarProps,
} from './StatusBar.js';
export {
  LatticaFormulaBar, type LatticaFormulaBarProps,
  LatticaFormulaBar as TaibleFormulaBar, type LatticaFormulaBarProps as TaibleFormulaBarProps,
} from './FormulaBar.js';
export {
  LatticaColumnSettings, type LatticaColumnSettingsProps,
  LatticaColumnSettings as TaibleColumnSettings, type LatticaColumnSettingsProps as TaibleColumnSettingsProps,
} from './ColumnSettings.js';
export {
  LatticaChart, type LatticaChartProps,
  LatticaChart as TaibleChart, type LatticaChartProps as TaibleChartProps,
} from './LatticaChart.js';
export {
  renderStaticTable,
  staticTablePrintCss,
  type StaticTableOptions,
} from './static-table.js';
export { paintChart, type ChartPaintOptions } from './chart-painter.js';
export { useLinkedChoices, type LinkedChoicesOptions, type LinkedChoicesState } from './useLinkedChoices.js';
export { useGridController } from './useGridController.js';
export {
  GridController,
  formatValue,
  type GridControllerOptions,
  type ClipboardMode,
  type AutoSizeRowsOptions,
  type EditState,
  type CellChange,
  type ColumnFacet,
  type CellCommitEvent,
  type CellCommitSource,
  type SetCellTextOptions,
  type ColumnInputOptions,
  type DisplayOverride,
  type CellMeta,
  type CellMetaProvider,
  type ColumnTypeOptions,
  type InputRejectEvent,
  type RowsChangeEvent,
} from './controller.js';
export {
  sanitizeTimeDraft,
  normalizeTimeInput,
  sanitizeFlexibleTimeDraft,
  normalizeFlexibleTimeInput,
  excelTimeSerialToHhMm,
  type TimeInputOptions,
} from './time-input.js';
export {
  sanitizeElapsedDraft,
  parseElapsedTime,
  normalizeElapsedInput,
  formatElapsedDisplay,
  type ElapsedTime,
} from './elapsed-time.js';
export { hasFullWidthNumeric, normalizeFullWidth, type FullWidthMode } from './input-normalize.js';
export {
  defaultTheme,
  resolveTheme,
  buildTheme,
  DEFAULT_FONT_FAMILY,
  DEFAULT_HEADER_LINE_HEIGHT,
  DEFAULT_HEADER_PADDING_Y,
  DEFAULT_COMMENT_MARKER_COLOR,
  DEFAULT_PLACEHOLDER_COLOR,
  type GridTheme,
  type HeaderLevelStyle,
  type BuildThemeOptions,
} from './theme.js';
export {
  designTemplates,
  buildDesignTheme,
  useDesignTheme,
  serializeDesign,
  deserializeDesign,
  type GridDesign,
  type DesignTemplate,
} from './design.js';
export {
  palettes,
  getPalette,
  isDarkPalette,
  darkPaletteNames,
  lightPalette,
  darkPalette,
  highContrastPalette,
  midnightPalette,
  sepiaPalette,
  solarizedLightPalette,
  solarizedDarkPalette,
  type ColorPalette,
  type PaletteName,
} from './palette.js';
export {
  densityPresets,
  getDensity,
  scaleDensity,
  densityOptions,
  densityMetrics,
  compactDensity,
  comfortableDensity,
  spaciousDensity,
  type Density,
  type DensityTokens,
  type DensitySizing,
} from './density.js';
export {
  computeColumnSizing,
  columnWidthPresets,
  type ColumnLength,
  type ColumnWidthPreset,
  type ColumnWidthRule,
  type ColumnSizingOptions,
  type GridColumnSizing,
  type ColumnSizingResult,
} from './column-sizing.js';
export {
  hitTest,
  cellRect,
  columnX,
  rowY,
  columnAt,
  rowAt,
  maxScroll,
  spanSize,
  summaryBandHeight,
  rowStripRect,
  visibleRowStrips,
  layoutSignature,
  type GridGeometry,
  type HitResult,
  type Region,
  type Rect,
  type RowStrip,
} from './geometry.js';
export { buildScene, visibleIndices, type Scene, type CellPaint } from './scene.js';
export { paintScene, type Canvas2D, type PaintOptions } from './painter.js';
export {
  drawCellText,
  textRenderer,
  numberRenderer,
  booleanRenderer,
  barRenderer,
  linkRenderer,
  parseBarValue,
  truncateWithEllipsis,
  builtinRenderers,
  CellTypeRegistry,
  defaultCellTypes,
  type BarCellSpec,
  type CellRenderer,
  type CellRenderContext,
  type CellAlign,
} from './cell-types.js';
export {
  interpretKey,
  type KeyInput,
  type KeyAction,
  type EnterMoves,
  type FormNavigation,
  type NavigationTarget,
  type KeyBehaviorOptions,
} from './keyboard.js';
export {
  editorKindForType,
  EditorRegistry,
  type EditorKind,
  type CustomEditorRect,
  type CustomEditorContext,
  type CustomEditorInstance,
  type CustomEditorFactory,
  type RegisterEditorOptions,
  type RegisteredEditor,
} from './editors.js';
export type { BodyScrollOptions } from './body-scroll.js';
export { scrollToCell, clampScroll, type ScrollOffset } from './scroll.js';
export {
  columnHeaderCells,
  computeHeaderRowHeights,
  rowHeaderCells,
  type HeaderHeightOptions,
  type HeaderRowHeights,
  type PositionedHeader,
  type PositionedRowHeader,
} from './headers.js';
export {
  normalizeChord,
  ShortcutRegistry,
  type ShortcutEvent,
  type ShortcutAction,
} from './shortcuts.js';
export {
  buildMenu,
  findItem,
  runItem,
  type MenuItem,
  type MenuItemSpec,
} from './menu.js';
export {
  wrapText,
  autoColumnWidth,
  autoRowHeight,
  wrapLineHeight,
  canvasMeasurer,
  type MeasureText,
} from './measure.js';
export {
  paintsCellText,
  isCellTextClipped,
  headerChromeWidth,
  isHeaderLabelClipped,
  type CellTextFit,
  type HeaderChrome,
  type HeaderLabelFit,
} from './overflow.js';
export { I18n, enUS, jaJP, type Locale } from './i18n.js';
export {
  gridAria,
  rowAria,
  cellAria,
  columnHeaderAria,
  rowHeaderAria,
  type AriaAttrs,
} from './aria.js';
export {
  lightTheme,
  darkTheme,
  highContrastTheme,
  midnightTheme,
  sepiaTheme,
  solarizedLightTheme,
  solarizedDarkTheme,
  themePresets,
  getPreset,
} from './theme-presets.js';
export {
  hitColumnBorder,
  hitRowBorder,
  hitResizeHandle,
  type ResizeTarget,
} from './resize.js';
export {
  PasteReviewError, type PasteStatus, type PastePreviewCell, type PastePlan, type PastePlanOptions,
  type PasteCorrection, type PasteApplyOptions, type PasteResult,
} from './paste-review.js';
export { ClipboardPolicyError } from './output-policy.js';
export type { FormulaAccess } from '@ai-path/tb-formula';
export type { ClipboardOperation } from './clipboard.js';
export {
  ClipboardLimitError,
  defaultClipboardLimits,
  type ClipboardLimits,
  type PasteParser,
  type ColumnCopyPolicy,
  type CellCodec, type CellParseResult, type CodecOption, type InputReview,
} from '@ai-path/tb-core';
export {
  gridPerformancePresets,
  type GridPerformanceOptions,
  type CellPatch,
  type CellPatchLimits,
  type CellPatchOptions,
  type CellPatchProgress,
  type CellPatchResult,
  type CellPatchStatus,
} from './performance.js';
export {
  performanceProfiles, resolvePerformanceProfile,
  type PerformancePreset, type PerformanceValues, type PerformancePolicy, type PerformanceRequest,
  type PerformanceDifference,
} from './performance-profile.js';
export {
  filterDateKey, validateViewQuery, type ViewQuery,
  resolveFieldViewQuery, queryRowIndices, type FieldViewQuery, type ViewFields,
  type AutoFilter, type AutoFilterCondition, type DatePeriod, type TextNormalization, type DateSystem, type FormatFacet, type FormatMatch, type SortConfig,
} from '@ai-path/tb-data';
export {
  tablePreferenceKey, serializeTablePreferences, deserializeTablePreferences,
  resolveTablePreferences, restoreTablePreferences, previewTablePreferences,
  type TablePreferences, type PreferenceField, type PreferenceSource, type PreferenceScope, type PreferencePolicy,
} from './table-preferences.js';
export type { RowGrouping } from './row-grouping.js';
export { TableSync, type TableSyncOptions, type TableSyncBinding, type SyncIssue, type SyncChange } from './table-sync.js';
export type { CellComponent, CellComponents, ComponentCell } from './cell-components.js';
export type { PrintReport, PrintCell } from './print-report.js';
export { constrainRenderBudget, assessGridHeight, type RenderBudget } from './render-budget.js';
