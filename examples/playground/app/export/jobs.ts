import type { SnapshotCalculation } from '@ai-path/tb-formula';
import type { ImportMatrix, ImportReview, ImportReviewOptions, InspectedWorkbook } from '@ai-path/tb-io';

const MiB = 1024 * 1024;
export const limits = {
  maxInputBytes: 4 * MiB, maxEntryBytes: 8 * MiB, maxTotalBytes: 16 * MiB, maxSheets: 20,
  maxRows: 10_000, maxColumns: 200, maxCells: 100_000, maxCellChars: 32_768, maxDecodedChars: 2 * MiB,
};

interface JobInputs {
  inspect: { bytes: Uint8Array };
  review: { rows: ImportMatrix; options: ImportReviewOptions };
  calculate: { source: ImportMatrix | 'generated'; expression: string; limit: number };
  search: { source: ImportMatrix | 'generated'; pattern: string; regex: boolean; limit: number };
}
export interface JobOutputs {
  inspect: InspectedWorkbook;
  review: ImportReview;
  calculate: SnapshotCalculation;
  search: { row: number; col: number }[];
}
export type Job = { [K in keyof JobInputs]: { kind: K } & JobInputs[K] }[keyof JobInputs];
export type JobResponse<K extends keyof JobInputs> =
  | { ok: true; value: JobOutputs[K] }
  | { ok: false; code: 'limit' | 'format' | 'pattern'; limit?: string };
