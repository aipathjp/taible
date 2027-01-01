import { calculateSnapshot, searchSnapshot, SnapshotLimitError } from '@ai-path/tb-formula';
import { ImportLimitError, inspectXlsx, reviewImportRows, type ImportMatrix } from '@ai-path/tb-io';
import { limits, type Job, type JobOutputs, type JobResponse } from './jobs';

function example(source: ImportMatrix | 'generated'): ImportMatrix {
  if (source !== 'generated') return source;
  const items = Array.from({ length: 50_000 }, (_, i) => ['Item-' + (i + 1), 'Area-' + (i % 5), i + 1]);
  return [['Item', 'Region', 'Amount'], ...items];
}

function execute(job: Job): JobOutputs[keyof JobOutputs] {
  switch (job.kind) {
    case 'inspect': return inspectXlsx(job.bytes, limits);
    case 'review': return reviewImportRows(job.rows, { ...job.options, limits });
    case 'calculate': return calculateSnapshot(example(job.source), job.expression, { maxVisits: job.limit });
    case 'search': return searchSnapshot(example(job.source), job.pattern, {
      regex: job.regex, maxSearchCells: job.limit, maxMatches: 1000,
    });
  }
}

self.addEventListener('message', ({ data }: MessageEvent<Job>) => {
  let reply: JobResponse<keyof JobOutputs>;
  try {
    reply = { ok: true, value: execute(data) };
  } catch (error) {
    reply = error instanceof ImportLimitError || error instanceof SnapshotLimitError
      ? { ok: false, code: 'limit', limit: error.limit }
      : { ok: false, code: data.kind === 'search' ? 'pattern' : 'format' };
  }
  self.postMessage(reply);
});
