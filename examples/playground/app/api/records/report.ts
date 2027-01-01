import { randomUUID } from 'node:crypto';
import {
  commitRecord, readRecords, recordReport, type RecordAccess, type RecordLedger,
  type RecordPageRequest, type RecordSelection, type RecordSlice,
} from '@ai-path/tb-data';
import { reportScope } from '../../records/model';
import type { Tickets } from './session';

type Request = {
  method: 'report' | 'evidence' | 'preview' | 'apply';
  request: RecordPageRequest;
  period: string;
  stamp: string;
  slice?: RecordSlice;
  selection: RecordSelection;
  ticket?: string;
};

export function serveReport(
  input: Request, book: RecordLedger, access: RecordAccess, tickets: Tickets, now: number,
) {
  if (!['2027-01', '2026-12'].includes(input.period)) throw new Error('Invalid period');
  const scope = reportScope(access.scope, book.revision, input.period, access.fingerprint);
  const authorized = readRecords(book, access, now).filter(row => row.values.period === input.period);
  const report = recordReport(authorized, scope, input.request);
  if (input.method === 'report') return { value: report.page };
  if (input.method === 'evidence') return { value: report.details(input.stamp, input.slice) };

  const targets = report.targets(input.selection, row => !row.values.confirmed);
  const { rows, locked, excluded, duplicates } = targets;
  const target = access.fingerprint(JSON.stringify([
    report.page.stamp, input.selection, rows.map(r => [r.key, r.revision]), '14:00',
  ]));
  for (const [key, ticket] of tickets) if (now >= ticket.until) tickets.delete(key);
  if (input.method === 'preview') {
    if (tickets.size >= 32) throw new Error('Too many pending reviews');
    const ticket = randomUUID();
    tickets.set(ticket, { target, until: now + 60_000 });
    return { value: { ticket, locked, excluded, duplicates, count: rows.length } };
  }
  if (!input.ticket || tickets.get(input.ticket)?.target !== target || !rows.length) throw new Error('Stale review');
  tickets.delete(input.ticket);
  // One local transaction. A failed check discards the entire private snapshot.
  for (const row of rows) {
    const reply = commitRecord(book, access, now, {
      action: 'update', key: row.key, baseRevision: row.revision, scope: access.scope,
      operationId: randomUUID(), changes: { time: '14:00' },
    });
    if (reply.result !== 'saved' && reply.result !== 'unchanged') throw new Error('Stale selection');
  }
  return { value: { count: rows.length }, write: true };
}
