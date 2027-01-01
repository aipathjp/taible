'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ColumnDef } from '@ai-path/tb-core';
import { parseRecordValue, type RecordDraft, type RecordValues } from '@ai-path/tb-data';
import {
  TaibleTable, useGridController, useDesignTheme, jaJP, type CellCommitEvent,
  type LatticaGridHandle, type RowTarget,
} from '@ai-path/tb-react';
import { areas, code, initialRecords, fields, formFields, labels, parseFields, sections } from './model';
import { useRecords } from './client';
import { PasteRecords, limits, type PasteHandle } from './PasteRecords';
import { ReportPanel } from './ReportPanel';
import './records.css';

type Field = keyof typeof fields;
const titles = { name: '品名', quantity: '数量', time: '時刻' };
const reasons = {
  saved: '保存', unchanged: '変更なし', invalid: '入力不正', scope: '範囲変更', expired: '期限切れ',
  conflict: '版の競合', inactive: '無効', reused: '操作の重複', capacity: '上限', forbidden: '権限なし',
};
const inputs = Object.keys(fields) as Field[];
const parse = (name: Field, text: string) => {
  const result = parseRecordValue(text, fields[name]);
  return result.state === 'invalid' ? null : result.value ?? '';
};
const columns: ColumnDef[] = [
  { field: 'code', headerName: '番号', editable: false, width: 106 },
  { field: 'name', headerName: '品名', type: 'text', preserveText: true, parsePaste: text => parse('name', text) },
  { field: 'quantity', headerName: '数量', type: 'number', format: '#,##0', parsePaste: text => parse('quantity', text) },
  { field: 'time', headerName: '時刻', type: 'text', preserveText: true, parsePaste: text => parse('time', text) },
  { field: 'area', headerName: '地区', editable: false, width: 92 },
  { field: 'section', headerName: '工程', editable: false, width: 100 },
  { field: 'revision', headerName: '版', editable: false, width: 74 },
  { field: 'status', headerName: '保存状態', editable: false, width: 116 },
];
const integer = new Intl.NumberFormat('ja-JP');
const status = (item: RecordDraft) => item.action === 'delete' ? '削除・' + labels[item.state]
  : item.row.values.confirmed ? '確定・保護' : labels[item.state];
const blank = () => ({ period: '2027-01', name: '', quantity: 0, time: null, area: areas[0]!, section: sections[0]! });
const detail = (values: RecordValues) => inputs.map(f => String(values[f] ?? '未設定') || '空欄').join(' ｜ ');
type Dialog = { item: RecordDraft; mode: 'edit' | 'delete' };

export default function Records() {
  return process.env.NODE_ENV === 'development' ? <EditableRecords /> : <ReadOnlyRecords />;
}

function ReadOnlyRecords() {
  const controller = useGridController({ rowCount: 0, colCount: columns.length, formulaPolicy: 'literal' });
  const samples = useMemo(initialRecords, []);
  const rows = useMemo(() => samples.map(r => ({ ...r.values, code: r.key, revision: 1, status: '閲覧のみ' })), [samples]);
  return <main lang="ja" className="record-view">
    <h1>作業明細</h1>
    <p>この画面では閲覧のみ可能です。保存と復元は手元の開発サーバーで確認できます。</p>
    <TaibleTable controller={controller} locale={jaJP} columns={columns} rows={rows}
      rowControls={{ keys: samples.map(r => r.key) }} fill columnSizing={{}}
      cellMeta={() => ({ readOnly: true })} bodyScroll={{ maxVisibleRows: 8 }}
      summaryRows={[{ label: '表示合計', cells: { quantity: 'sum' } }]} />
  </main>;
}

function EditableRecords() {
  const { screen, sync, drafts, pending, message, notify, refresh, close, call } = useRecords();
  const [immediate, setImmediate] = useState(false);
  const [dialog, setDialog] = useState<Dialog>();
  const [dialogError, setError] = useState('');
  const [busy, markBusy] = useState(false);
  const busyRef = useRef(false);
  const composing = useRef(false);
  const rejected = useRef(false);
  const modal = useRef<HTMLDialogElement>(null);
  const paste = useRef<PasteHandle>(null);
  const grid = useRef<LatticaGridHandle>(null);
  const controller = useGridController({ rowCount: 0, colCount: columns.length, formulaPolicy: 'literal' });
  const theme = useDesignTheme({ template: 'inventory', mode: 'light', density: 'comfortable', fontSize: 14 });
  useEffect(() => {
    controller.undo.setEnabled(false);
    inputs.forEach((name, i) => controller.setColumnInput(i + 1, {
      commitTransform: text => {
        const value = parse(name, text);
        return value === null ? null : String(value);
      },
    }));
  }, [controller]);
  useEffect(() => {
    if (dialog && sync) modal.current?.showModal();
    else modal.current?.close();
  }, [dialog, sync]);
  const shown = useMemo(() => drafts.filter(d => d.row.deletedAt === null), [drafts]);
  const rows = useMemo(() => shown.map(d => ({
    ...d.row.values, code: code(d.row.key), revision: d.row.revision, status: status(d),
  })), [shown]);
  const keys = useMemo(() => shown.map(d => d.row.key), [shown]);
  const locked = (i: number) => !!shown[i]?.row.values.confirmed || shown[i]?.action === 'delete' ||
    shown[i]?.state === 'conflict' || shown[i]?.state === 'unknown';
  const conflict = pending.filter(d => d.state === 'conflict');
  const applied = screen?.rows.filter(r => r.deletedAt === null) ?? [];

  function focusCell(key: string, field = 'name') {
    const row = controller.view.rows.getVisualIndex(keys.indexOf(key));
    const col = controller.view.cols.getVisualIndex(columns.findIndex(column => column.field === field));
    if (row < 0 || col < 0) return;
    controller.selection.setActive({ row, col });
    grid.current?.scrollCellIntoView(row, col);
  }

  function finishEdit() {
    if (composing.current) { notify('文字の変換を確定してから操作してください。'); return false; }
    grid.current?.commitEditing();
    if (!rejected.current) return true;
    rejected.current = false;
    notify('入力できない値がありました。元の値を保っています。修正してからもう一度お試しください。');
    return false;
  }

  async function save(openKey?: string) {
    if (!sync || busyRef.current || !finishEdit()) return;
    busyRef.current = true;
    markBusy(true);
    try {
      const ok = await sync.flush() && await sync.waitForSave();
      const checked = await refresh();
      if (!checked) return;
      const failed = sync.snapshots().find(d => d.state !== 'clean');
      if (!ok || failed) {
        if (failed) focusCell(failed.row.key);
        notify(failed?.state === 'unknown' ? '保存応答が届きません。再試行で受領状況を先に照会します。'
          : '保存できない明細があります。変更内容と保存先の版を確認してください。');
        return;
      }
      notify('保存先を読み直しました。下書きはすべて保存済みです。');
      const item = sync.snapshots().find(d => d.row.key === openKey && d.row.deletedAt === null);
      if (item) { setDialog({ item, mode: 'edit' }); setError(''); }
    } finally {
      markBusy(false);
      busyRef.current = false;
    }
  }

  function record(e: CellCommitEvent) {
    if (!sync) return;
    const changed = new Map<string, Record<string, string | number | boolean | null>>();
    for (const change of e.changes) {
      const key = keys[change.physicalRow];
      const name = columns[change.physicalCol]?.field as Field;
      if (!key || !Object.hasOwn(fields, name) || locked(change.physicalRow)) continue;
      const value = parseRecordValue(change.next, fields[name]);
      if (value.state === 'invalid') continue;
      changed.set(key, { ...changed.get(key), [name]: value.value });
    }
    for (const [key, changes] of changed) sync.edit(key, changes);
    if (changed.size) {
      rejected.current = false;
      notify('下書きに反映しました。');
      if (immediate) void save();
    }
  }

  async function history(redo: boolean) {
    if (!sync || busyRef.current || !finishEdit()) return;
    if (pending.length) { notify('先に下書きを保存するか、変更を取り消してください。'); return; }
    busyRef.current = true;
    markBusy(true);
    try {
      const ok = await (redo ? sync.redo() : sync.undo());
      if (await refresh()) notify(ok ? '保存先にも変更を反映しました。' : '戻せる履歴がないか、保存先の版が変わっています。');
    } finally { markBusy(false); busyRef.current = false; }
  }

  function add(source?: RecordDraft) {
    if (!sync || busyRef.current || !finishEdit()) return;
    const key = 'new-' + crypto.randomUUID();
    const values = source ? { ...blank(), ...formFields(source.row.values), area: source.row.values.area!, section: source.row.values.section! } : blank();
    const from = source && { key: source.row.key, revision: source.row.revision };
    if (!sync.create(key, values, from)) return;
    controller.clearView();
    notify('新しい明細を末尾に追加しました。保存前の削除で追加を取り消せます。');
    requestAnimationFrame(() => grid.current?.scrollCellIntoView(controller.getRowCount() - 1, 1));
    if (immediate) void save();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sync || !dialog || composing.current) return;
    const { item, mode } = dialog;
    const key = item.row.key;
    if (mode === 'delete') {
      if (!sync.remove(key)) { setError('下書きの状態が変わりました。再確認してください。'); return; }
    } else {
      const data = new FormData(event.currentTarget);
      const values = parseFields(Object.fromEntries(inputs.map(k => [k, String(data.get(k))])));
      if (!values) { setError('数量は 0〜999,999 の整数、時刻は 09:30 の形式で入力してください。'); return; }
      if (!sync.edit(key, values)) return;
    }
    setDialog(undefined);
    if (item.row.revision === 0 && mode === 'delete') notify('保存前の追加を取り消しました。');
    else void save();
  }

  const saved = pending.filter(d => d.state === 'saving').length;
  return <main lang="ja" className="record-view"
    onCompositionStartCapture={() => { composing.current = true; }}
    onCompositionEndCapture={() => { composing.current = false; }}
    onKeyDownCapture={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !controller.getEdit() && !dialog) {
        event.preventDefault(); event.stopPropagation(); void history(event.shiftKey);
      }
    }}>
    <header className="record-title">
      <div><span className="rec-kicker">入出庫管理 / ローカルの操作例</span>
        <h1>作業明細</h1>
        <p>品名、数量、時刻を編集できます。確定した行は保護されています。</p></div>
      {screen && <span className="rec-badge">保存先の版 {screen.revision}</span>}
    </header>
    <p className="rec-message" role="status">{message}</p>
    {sync && screen && <>
      <dl className="rec-metrics">
        <div><dt>明細全体</dt><dd>{shown.length} <small>件</small></dd></div>
        <div><dt>保存先の数量</dt><dd>{integer.format(applied.reduce((n, row) => n + Number(row.values.quantity), 0))} <small>点</small></dd></div>
        <div><dt>反映待ち</dt><dd>{pending.length} <small>件</small></dd></div>
        <div><dt>送信中 / 競合</dt><dd>{saved} / {conflict.length} <small>件</small></dd></div>
      </dl>
      <section className="record-panel">
        <div className="rec-actions">
          <button className="primary" disabled={busy} onClick={() => void save()}>{busy ? '照合中…' : '保存して照合'}</button>
          <button disabled={busy} onClick={() => { if (finishEdit()) void refresh().then(ok => { if (ok) notify('保存先から再読込しました。下書きは保留したままです。'); }); }}>再読込</button>
          <button disabled={busy} onClick={() => void history(false)}>元に戻す</button>
          <button disabled={busy} onClick={() => void history(true)}>やり直す</button>
          <button disabled={busy} onClick={() => add()}>＋ 明細を追加</button>
          <label><input type="checkbox" checked={immediate} onChange={e => setImmediate(e.target.checked)} />入力後に自動保存</label>
        </div>
        <TaibleTable controller={controller} ref={grid} locale={jaJP} columns={columns} rows={rows}
          rowControls={{
            keys, actionWidth: 174, labels: { actions: t => code(String(t.key)) + ' の操作' },
            actions: [
              { id: 'detail', label: '詳細', onRequest: t => void save(String(t.key)) },
              { id: 'copy', label: '複製', visible: t => !locked(t.physicalRow) && shown[t.physicalRow]?.state === 'clean',
                onRequest: t => add(shown[t.physicalRow]) },
              { id: 'remove', label: '削除', visible: t => !locked(t.physicalRow),
                onRequest: (t: RowTarget) => {
                  if (!busyRef.current && finishEdit()) {
                    setError(''); setDialog({ item: shown[t.physicalRow]!, mode: 'delete' });
                  }
                } },
            ],
          }}
          theme={theme} bodyScroll={{ maxVisibleRows: 8 }} fill showRowNumbers={false}
          summaryRows={[{ label: '表示合計', cells: { quantity: 'sum' } }]}
          columnSizing={{ rules: { name: 'name', quantity: 'amount', time: 'status' } }}
          cellMeta={index => locked(index) ? { readOnly: true } : null}
          clipboardLimits={limits} onPastePreview={matrix => paste.current?.preview(matrix)}
          onPasteLimit={() => paste.current?.limit()} selectionDisabled={busy}
          onCellCommit={record} onInputReject={() => { rejected.current = true; notify('入力を見直してください。変更前の値を保ちました。'); }}
          imeSafeInput overflowTooltip contextMenu="clipboard-only" />
        <p>詳細を開く前に、この表の下書きを保存します。数量の空欄は 0、時刻の空欄は未設定として扱います。</p>
      </section>
      <PasteRecords ref={paste} key={'paste-' + screen.scope} grid={controller} sync={sync} call={call} refresh={refresh}
        screen={screen} columns={columns} shown={shown} busy={busy} busyRef={busyRef} markBusy={markBusy} />
      {pending.length > 0 && <section className="record-panel">
        <h2>保存待ちの明細</h2>
        {pending.map(d => <article key={d.row.key} className="rec-pending">
          <strong>{code(d.row.key)} ・ {status(d)} ・ 版 {d.row.revision}{d.reason ? ' ・ ' + reasons[d.reason] : ''}</strong>
          <span>自分の入力　{detail(d.row.values)}</span>
          {d.server && <span>保存先（版 {d.server.revision}）　{d.server.deletedAt !== null ? '削除済み' : detail(d.server.values)}</span>}
          <div className="rec-actions">
            {d.state !== 'unknown' && <button disabled={busy} onClick={() => sync.cancel(d.row.key)}>
              {d.server ? '保存先を採用' : '下書きを取り消す'}</button>}
            {d.state === 'conflict' && d.action === 'update' && d.server?.deletedAt === null &&
              <button disabled={busy} onClick={() => { if (sync.keepLocal(d.row.key)) void save(); }}>自分の変更分で保存</button>}
            {d.state === 'unknown' && <button disabled={busy} onClick={() => void save()}>受領状況を照会して再試行</button>}
          </div>
        </article>)}
      </section>}
      <ReportPanel key={screen.scope} screen={screen} disabled={busy || !!pending.length} call={call} refresh={refresh} />
      <details className="record-panel"><summary>保存履歴（直近 30 件）</summary>
        <ol className="rec-history">{screen.audit.map((a, i) => <li key={i}>
          {new Date(a.at).toLocaleTimeString('ja-JP')}　{code(a.key)}　版 {a.revision}　{reasons[a.result]}　変更 {a.count} 項目
        </li>)}</ol>
      </details>
      <div className="rec-actions"><p>架空の明細を手元の開発サーバーに保存します。接続の有効期限は開始から 30 分です。</p>
        <button disabled={busy || !!pending.length} onClick={() => void close()}>接続を終了</button></div>
    </>}
    <dialog ref={modal} aria-labelledby="rec-dialog-title" onCancel={() => setDialog(undefined)}>
      {dialog && sync && <form onSubmit={submit}>
        <h2 id="rec-dialog-title">{code(dialog.item.row.key)} の{dialog.mode === 'edit' ? '明細' : '削除'}</h2>
        {dialog.mode === 'delete' ? <p>{dialog.item.row.revision ? 'この行を削除して保存します。保存後は「元に戻す」で復元できます。' : 'この追加を取り消します。保存先には送信しません。'}</p>
          : inputs.map(k => <label key={k}>{titles[k]}<input name={k} defaultValue={String(dialog.item.row.values[k] ?? '')}
            readOnly={!!dialog.item.row.values.confirmed} /></label>)}
        {dialogError && <p role="alert">{dialogError}</p>}
        <div className="rec-actions">
          <button type="button" onClick={() => setDialog(undefined)}>閉じる</button>
          {!dialog.item.row.values.confirmed && <button className="primary">{dialog.mode === 'delete' ? '削除する' : '明細を保存'}</button>}
        </div>
      </form>}
    </dialog>
  </main>;
}
