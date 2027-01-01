/** @ai-path/tb-io — import/export and clipboard interop for Taible. */

export {
  parseDelimited,
  serializeDelimited,
  parseTsv,
  serializeTsv,
  prepareSpreadsheetText, spreadsheetTextRisks,
  type SpreadsheetTextOptions, type SpreadsheetTextRisks, type DelimitedOptions,
} from './delimited.js';
export {
  ClipboardLimitError,
  defaultClipboardLimits,
  type ClipboardLimits,
  type ClipboardMode,
  type ClipboardReadOptions,
  type ClipboardWriteOptions,
  toClipboardText,
  toClipboardHtml,
  parseClipboard,
  parseHtmlTable,
} from './clipboard.js';
export { crc32, buildZip, type ZipEntry } from './zip.js';
export {
  writeXlsx,
  matrixToXlsx,
  type XlsxCell,
  type XlsxSheet,
  type XlsxWorkbook,
} from './xlsx.js';
export {
  writeStyledXlsx,
  type CellStyle,
  type StyledCell,
  type StyledSheet,
  type StyledWorkbook,
  type XlsxMerge,
} from './xlsx-style.js';
export { tableToPdf, type PdfTableOptions } from './pdf.js';
export {
  defaultInflateLimits, defaultXlsxReadLimits, ImportLimitError,
  type InflateLimits, type XlsxReadLimits,
} from './import-limits.js';
export { inflateRaw } from './inflate.js';
export {
  readXlsx, inspectXlsx, type ReadSheet, type ReadWorkbook,
  type InspectedWorkbook, type XlsxDiagnostic, type XlsxDiagnosticCode,
} from './xlsx-read.js';
export {
  matrixToJson,
  jsonToMatrix,
  recordsToMatrix,
  matrixToRecords,
  type RecordsResult,
} from './json.js';
export { runWorkerTask, WorkerTaskError, type TaskWorker, type WorkerTaskOptions } from './worker-task.js';
export {
  reviewImportRows, planLocalImport, type ImportColumn, type ImportReviewOptions,
  type ImportFinding, type ImportFindingCode, type ImportMatrix, type ImportReview, type LocalImportTarget,
} from './import-review.js';
