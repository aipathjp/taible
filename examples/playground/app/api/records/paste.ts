import { checkRecordReceipt, commitRecord, type RecordAccess, type RecordLedger } from '@ai-path/tb-data';
import type { RecordBatch } from '../../records/model';

/** The caller owns this detached file snapshot. Only a fully successful
 * write may replace the stored ledger. A receipt check never mutates it. */
export function savePaste(
  input: RecordBatch, book: RecordLedger, access: RecordAccess, now: number, checkOnly: boolean,
) {
  const { revision, batch, operationId } = input;
  if (!Number.isSafeInteger(revision) || revision < 1 || typeof operationId !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(operationId) || !Array.isArray(batch) || !batch.length || batch.length > 100 ||
    new Set(batch.map(row => row.key)).size !== batch.length ||
    batch.some(row => Object.keys(row).some(key => !['key', 'baseRevision', 'changes'].includes(key)))) {
    throw new Error('Invalid transaction');
  }
  const id = access.fingerprint(JSON.stringify([access.scope, revision, operationId, batch]));
  if (checkOnly) {
    const complete = batch.every(({ key }, index) => {
      const receipt = checkRecordReceipt(book, access, now, id + '-' + index);
      return receipt?.row?.key === key && receipt.result === 'saved';
    });
    return { count: complete ? batch.length : 0 };
  }
  if (book.revision !== revision) throw new Error('Stale report');
  batch.forEach(({ key, baseRevision, changes }, index) => {
    const reply = commitRecord(book, access, now, {
      scope: access.scope, operationId: id + '-' + index, key, baseRevision, action: 'update', changes,
    });
    if (reply.result !== 'saved') throw new Error('Invalid change');
  });
  return { count: batch.length };
}
