/** @ai-path/tb-data — index mapping (physical↔visual) and data-source binding. */

export { IndexMapper } from './index-mapper.js';
export { DataSource, type ColumnDef } from './data-source.js';
export {
  SortModel,
  sortPhysicalOrder,
  toggleSortConfig,
  defaultComparator,
  type SortDirection,
  type SortConfig,
  type CellComparator,
} from './sort.js';
export {
  FilterModel,
  matchesCondition,
  filteredHiddenRows,
  type FilterCondition,
  type ColumnFilter,
} from './filter.js';
export { NestedRowModel, type NestedRowNode } from './nested-rows.js';
export { DataView, type PhysicalCell } from './data-view.js';
export {
  AsyncRowModel,
  type RowBlock,
  type RowFetcher,
  type AsyncRowModelOptions,
  type AsyncRowModelStats,
} from './async-rows.js';
export { resolveFieldViewQuery, queryRowIndices, type FieldViewQuery, type ViewFields } from './field-view-query.js';
export { validateViewQuery, type ViewQuery } from './view-query.js';
export { validateSortConfigs } from './sort-keys.js';
export { validateAutoFilter } from './filter-settings.js';
export { compileAutoFilter } from './auto-filter.js';
export type { AutoFilterSource, AutoFilter, AutoFilterCondition, DatePeriod, FormatFacet, FormatMatch, ColumnPresentation } from './auto-filter.js';
export { textKey, type TextNormalization } from './filter-text.js';
export { filterDateKey, type DateSystem } from './filter-date.js';
export {
  commitRecord, checkRecordReceipt, readRecordAudit, readRecords,
  type RecordAccess, type RecordAudit, type RecordChange, type RecordLedger, type RecordReply,
  type RecordResult, type RecordValue, type RecordValues, type StoredRecord,
} from './record-ledger.js';
export { parseRecordValue, type ParsedRecordValue, type RecordField } from './record-value.js';
export { RecordSync, type RecordDraft, type RecordState, type RecordTransport } from './record-sync.js';
export {
  recordReport, type RecordReportScope, type RecordPageRequest, type RecordPage, type RecordSlice,
  type RecordSummary, type RecordSelection, type RecordTargets,
} from './record-report.js';
export {
  recordConnection, requestRecords, TemporaryRecordError, RecordWindow, type RecordRequestPolicy,
} from './record-network.js';
export { GridMetrics, RowReadError, SharedGridBudget, type SharedGridOptions, type GridMeasurement } from './async-budget.js';
export type { AsyncMatchSummary, AsyncPageReport, AsyncReportScope } from './async-report.js';
