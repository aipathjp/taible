'use client';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type MutableRefObject } from 'react';
import { normalizeRange, parseClipboard, type ColumnDef } from '@ai-path/tb-core';
import { parseRecordValue, type RecordDraft, type RecordSync, type StoredRecord } from '@ai-path/tb-data';
import type { GridController, PastePlan, PasteStatus } from '@ai-path/tb-react';
import type { useRecords } from './client';
import { code, fields, type RecordBatch, type Screen } from './model';

export const limits = { maxRows: 100, maxColumns: 8, maxCells: 400, maxCellChars: 128, maxChars: 32_000, maxInputBytes: 128_000 };

type Props = Pick<ReturnType<typeof useRecords>, 'refresh' | 'call'> & {
  grid: GridController;
  screen: Screen;
  sync: RecordSync;
  columns: readonly ColumnDef[];
  shown: RecordDraft[];
  busy: boolean;
  busyRef: MutableRefObject<boolean>;
  markBusy: (value: boolean) => void;
};

export type PasteHandle = { preview: (matrix: string[][]) => void; limit: () => void };
const labels: Record<PasteStatus, string> = {
  same: '変更なし', ignored: '空欄を無視', clear: '空欄', protected: '保護', change: '変更',
  choose: '再選択', warning: '要確認', invalid: '入力不正', outside: '範囲外', failed: '検証失敗',
};
const limitMessage = '貼り付けの上限は100行、8列、400セル、1セル128文字です。範囲を小さくしてください。';
const stale = '対象の版・権限・並び順を確認できません。再読込してから貼り付け直してください。';
const changed = (status: PasteStatus) => status === 'change' || status === 'clear';
const draftMatches = (item: RecordDraft, expected: StoredRecord) =>
  (item.state === 'dirty' || item.state === 'unknown' || item.state === 'failed') && item.action === 'update' &&
  item.row.key === expected.key && item.row.revision === expected.revision &&
  JSON.stringify(item.row.values) === JSON.stringify(expected.values);

export const PasteRecords = forwardRef<PasteHandle, Props>(function PasteRecords(
  { grid, sync, screen, columns, shown, call, refresh, busy, busyRef, markBusy }, ref,
) {
  const panel = useRef<HTMLDetailsElement>(null);
  const turn = useRef(0);
  const stop = useRef(false);
  const [input, setInput] = useState('');
  const [skip, setSkip] = useState(false);
  const [atomic, setAtomic] = useState(true);
  const [receipt, setReceipt] = useState<RecordBatch>();
  const [partial, setPartial] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [remaining, setRemaining] = useState<StoredRecord[]>([]);
  const pending = remaining.filter(row => shown.some(item => draftMatches(item, row)));
  const [corrections, correct] = useState<Record<number, string>>({});

  function describe(plan: PastePlan) {
    return plan.cells.map(({ row, col, input, status }) => {
      const inside = row < grid.getRowCount() && col < grid.getColCount();
      const item = inside ? shown[grid.getPhysicalRow(row)] : undefined;
      const column = inside ? columns[grid.getPhysicalCol(col)] : undefined;
      const field = column?.field as keyof typeof fields;
      const before = item ? grid.getDisplay(row, col) : '';
      const parsed = Object.hasOwn(fields, field) ? parseRecordValue(input, fields[field]) : null;
      if (changed(status) && parsed && parsed.state !== 'invalid' && item?.row.values[field] === parsed.value) status = 'same';
      const value = changed(status) && parsed && parsed.state !== 'invalid' ? parsed.value : undefined;
      return {
        row, col, status, input, before, value, title: column?.headerName, field,
        key: item?.row.key, revision: item?.row.revision,
      };
    });
  }
  type Preview = { plan: PastePlan; entries: ReturnType<typeof describe> };
  const [preview, setPreview] = useState<Preview>();
  const changes = preview?.entries.filter(entry => changed(entry.status)).length ?? 0;

  useEffect(() => () => { turn.current++; stop.current = true; grid.cancelPastePlan(); }, [grid]);

  function cancel(message = '') {
    turn.current++;
    grid.cancelPastePlan();
    setChecking(false);
    setPreview(undefined);
    setNotice(message);
    setPartial(false);
    correct({});
  }

  function open() {
    panel.current!.open = true;
    panel.current!.scrollIntoView({ block: 'nearest' });
  }

  async function verify({ plan, entries }: Preview) {
    const latest = await call<Screen>(screen.scope, 'refresh');
    const local = sync.snapshots();
    return latest.scope === screen.scope && latest.revision === screen.revision &&
      latest.expiresAt > Date.now() && !local.some(item => item.state !== 'clean') &&
      JSON.stringify(entries) === JSON.stringify(describe(plan)) &&
      entries.every(entry => !changed(entry.status) || (entry.value !== undefined &&
        latest.rows.some(item => item.key === entry.key && item.revision === entry.revision &&
          item.deletedAt === null && !item.values.confirmed) &&
        local.some(({ row }) => row.key === entry.key && row.revision === entry.revision)));
  }

  async function inspect(matrix?: string[][], retry?: Preview) {
    if (busyRef.current || receipt) return;
    open();
    const id = ++turn.current;
    setChecking(true); setNotice('対象と保存先を確認しています。');
    setPreview(undefined); setPartial(false);
    try {
      if (sync.snapshots().some(item => item.state !== 'clean') || grid.getEdit()) {
        cancel('先に入力と保存待ちの明細を確定するか、取り消してください。');
        return;
      }
      const { top: row, left } = normalizeRange(grid.selection.getSelectionBounds());
      const col = !matrix && columns[grid.getPhysicalCol(left)]?.field === 'code'
        ? grid.view.cols.getVisualIndex(1) : left;
      if (col < 0 || !grid.getRowCount()) { cancel('貼り付け先のセルを選択してください。'); return; }
      const plan = retry ? await grid.retryPaste(retry.plan, Object.entries(corrections).map(([index, text]) => {
        const { row, col } = retry.entries[Number(index)]!;
        return { row, col, text };
      })) : await grid.planPaste(matrix ?? parseClipboard({ text: input }, { limits }),
        { start: { row, col }, blank: skip ? 'skip' : 'clear', limits });
      if (turn.current !== id) return;
      const next = { plan, entries: describe(plan) };
      const allowed = await verify(next);
      if (turn.current !== id) return;
      if (!allowed) { cancel(stale); return; }
      setPreview(next); correct({}); setChecking(false); setNotice('');
    } catch (error) {
      if (id === turn.current) cancel(error instanceof RangeError ? limitMessage : stale);
    }
  }

  useImperativeHandle(ref, () => ({
    preview(matrix) { setInput(''); void inspect(matrix); },
    limit() { if (!busyRef.current) { open(); cancel(limitMessage); } },
  }));

  async function transact(request: RecordBatch, checkOnly: boolean): Promise<void> {
    setNotice(checkOnly ? '一括保存の受領状況を確認しています。' : '全件を確認して一括保存しています。');
    markBusy(true);
    setReceipt(request);
    let result: { count: number };
    try {
      result = await call(screen.scope, checkOnly ? 'pasteReceipt' : 'paste', request);
    } catch {
      if (checkOnly) {
        setNotice('受領状況を確認できません。接続を確かめて再照合してください。');
        return;
      }
      return transact(request, true);
    }
    const checked = await refresh();
    if (!checked) {
      setNotice('保存先を読み直せません。受領状況を再照合してください。');
      return;
    }
    setReceipt(undefined);
    if (result.count === request.batch.length) {
      setInput('');
      setNotice('一括保存 ' + result.count + ' 件。保存先と照合しました。');
    } else {
      setNotice('一括保存の受領記録がありません。最新の明細を確認し、貼り付け直してください。');
    }
  }

  async function save(first?: Preview) {
    if (busyRef.current || checking) return;
    busyRef.current = true;
    stop.current = false;
    const id = ++turn.current;
    let batch = pending;
    try {
      if (receipt) { await transact(receipt, true); return; }
      if (first) {
        setChecking(true);
        const allowed = await verify(first);
        if (id !== turn.current) return;
        if (!allowed) { cancel(stale); return; }
        if (atomic) {
          // Repeat the controller's revision and per-cell permission checks.
          // Leave the visible grid untouched until the entire transaction commits.
          const next = await grid.retryPaste(first.plan);
          if (turn.current !== id) return;
          if (next.rejected || !next.changes || JSON.stringify(describe(next)) !== JSON.stringify(first.entries)) {
            cancel(stale); return;
          }
          const rows = new Map<string, RecordBatch['batch'][number]>();
          for (const { key, revision, field, value } of first.entries) {
            if (value === undefined || !key || !revision) continue;
            const changes = { ...rows.get(key)?.changes, [field]: value };
            rows.set(key, { key, baseRevision: revision, changes });
          }
          const request = { operationId: crypto.randomUUID(), revision: screen.revision, batch: [...rows.values()] };
          if (new TextEncoder().encode(JSON.stringify({ method: 'pasteReceipt', scope: screen.scope, ...request })).length > 16_384) {
            cancel('一括保存の通信量が上限を超えます。行単位で保存するか、貼り付ける範囲を小さくしてください。');
            return;
          }
          cancel();
          await transact(request, false);
          return;
        }
        if (grid.applyPastePlan(first.plan, { partial }).status !== 'applied') {
          cancel(stale);
          return;
        }
        // The controller emits one synchronous commit. Only these reviewed
        // row keys and normalized values may enter the remote write queue.
        const targets = first.entries.filter(entry => changed(entry.status));
        const drafts = sync.snapshots().filter(item => item.state === 'dirty');
        if (!targets.every(entry => drafts.some(({ row }) => row.key === entry.key &&
          row.revision === entry.revision && row.values[entry.field] === entry.value))) {
          cancel('下書きと確認内容が一致しません。保存せずに明細を見直してください。');
          return;
        }
        batch = drafts.filter(item => targets.some(entry => entry.key === item.row.key)).map(item => item.row);
        setPreview(undefined); setInput(''); setChecking(false);
      }
      markBusy(true); setSaving(true);
      const queue = [...batch];
      while (queue.length && !stop.current) {
        const row = queue[0]!;
        setNotice('保存中　' + (batch.length - queue.length) + ' / ' + batch.length + ' 件');
        if (!sync.snapshots().some(item => draftMatches(item, row)) || !await sync.flush([row.key])) break;
        queue.shift();
      }
      if (turn.current !== id) return;
      setRemaining(queue);
      const ok = await refresh();
      setNotice(!ok ? '再照合できません。保存先を再読込してください。' :
        '保存済み ' + (batch.length - queue.length) + ' 件 ・ 未確認 ' + queue.length + ' 件。' +
        (queue.length ? '保存待ちの明細を確認してください。' : '保存先と照合しました。'));
    } catch {
      if (turn.current === id) cancel(stale);
    } finally {
      markBusy(false); busyRef.current = false; setSaving(false); setChecking(false);
    }
  }

  return <details ref={panel} className="record-panel rec-paste">
    <summary>貼り付けを確認して保存</summary>
    <p>表で開始セルを選び、Excel の表示値を貼り付けてください。下の欄では、番号列を選択中の場合は品名から始めます。
      空欄は品名なら空文字、数量なら 0、時刻なら未設定になります。</p>
    <textarea aria-label="貼り付ける表示値" value={input} disabled={busy || checking}
      rows={3} placeholder="品名、数量、時刻をタブで区切って貼り付け" onChange={e => { cancel(); setInput(e.target.value); }} />
    <div className="rec-actions">
      <button disabled={busy || checking || !!receipt || !input} onClick={() => void inspect()}>貼り付けを確認</button>
      <label><input type="checkbox" checked={skip} disabled={busy || checking}
        onChange={e => { cancel(); setSkip(e.target.checked); }} />空欄は変更しない</label>
    </div>
    {preview && <>
      <strong>変更 {changes} セル ・ 保持 {preview.entries.length - changes - preview.plan.rejected} ・ 対象外 {preview.plan.rejected}</strong>
      <div className="rec-matrix">
        <table aria-label="貼り付けの差分">
          <thead><tr><th>番号・版</th><th>対象</th><th>現在</th><th>貼り付け</th><th>保存値</th><th>判定</th></tr></thead>
          <tbody>{preview.entries.map((entry, i) => <tr key={i}>
            <td>{entry.key ? code(entry.key) + ' ・ ' + entry.revision : '—'}</td>
            <td>{entry.title ?? '—'}</td><td>{entry.before || '空欄'}</td>
            <td>{entry.status === 'invalid'
              ? <input aria-label={'修正 ' + (i + 1)} disabled={checking || busy} value={corrections[i] ?? entry.input}
                onChange={event => correct({ ...corrections, [i]: event.target.value })} />
              : entry.input || '空欄'}</td>
            <td>{entry.value === undefined ? '—' : entry.value === null ? '未設定' : String(entry.value) || '空文字'}</td>
            <td>{labels[entry.status]}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="rec-actions">
        <label><input type="radio" name="save-mode" checked={atomic} disabled={busy || checking}
          onChange={() => { setAtomic(true); setPartial(false); }} />全件を一括保存</label>
        <label><input type="radio" name="save-mode" checked={!atomic} disabled={busy || checking}
          onChange={() => setAtomic(false)} />行ごとに保存</label>
        {!atomic && preview.plan.rejected > 0 && <label><input type="checkbox" checked={partial} disabled={busy || checking}
          onChange={e => setPartial(e.target.checked)} />反映できるセルだけを保存</label>}
      </div>
      <p>{atomic ? '対象外や競合が1件でもあれば、全件を保存せずに戻します。' :
        '行単位で保存します。途中で中断した場合、完了した行は保存済みです。'}</p>
      <div className="rec-actions">
        {Object.keys(corrections).length > 0 ?
          <button disabled={busy || checking} onClick={() => void inspect(undefined, preview)}>修正内容を再確認</button> :
          <button className="primary" disabled={busy || checking || !changes || (!!preview.plan.rejected && !partial)}
            onClick={() => void save(preview)}>承認して保存</button>}
        <button disabled={busy} onClick={() => cancel('貼り付けを取り消しました。')}>貼り付けを取り消す</button>
      </div>
    </>}
    <div className="rec-actions">
      {notice && <p role="status">{notice}</p>}
      {receipt && <button disabled={busy} onClick={() => void save()}>一括保存の受領状況を再照合</button>}
      {saving ? <button onClick={() => { stop.current = true; setNotice('今の行を確認後、中断します。'); }}>保存を中断</button>
        : pending.length > 0 && <button disabled={busy || checking} onClick={() => void save()}>未確認分を再照合して保存</button>}
    </div>
  </details>;
});
