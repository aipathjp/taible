'use client';

import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  GridEditSession, TableSync, TaibleGroup, jaJP, renderStaticTable, useDesignTheme,
  type CellComponents, type ComponentCell, type SyncIssue,
  type RowKey, type TaibleGridHandle, type TaibleGroupItem,
} from '@ai-path/tb-react';
import {
  applyPeriod, checkpoint, columns, createReport, current, currentPrint, fieldNames, grouping, keys,
  noteColumn, periods, previous, printReport, referenceColumns, totals,
} from './report';
import './report.css';

const design = { template: 'blueprint', mode: 'system', density: 'comfortable' } as const;

const settings = {
  widths: '列幅', horizontal: '横スクロール', selection: '選択セル', filters: '製造班・品目の絞り込み', periods: '期間',
};
const skipMessage: Record<SyncIssue['reason'], string> = {
  row: '対象の行が表示されていません。', column: '対応する列がありません。',
  filter: '同じ条件を適用できません。', period: '対応する期間がありません。', editing: '編集を終えてから操作してください。',
};

function Note({ job, initial, save, close }: {
  job: string; initial: string; save: (note: string) => void; close: () => void;
}) {
  const [text, setText] = useState(initial);
  return (
    <form role="dialog" aria-label="引継ぎの編集" className="report-note"
      onSubmit={event => { event.preventDefault(); save(text); close(); }}>
      <label>{job} の引継ぎ
        <textarea autoFocus rows={3} maxLength={160} value={text} onChange={e => setText(e.target.value)} />
      </label>
      <div className="report-tools">
        <button type="button" aria-label="キャンセル" onClick={close}>取消</button>
        <button className="main-action" type="submit">反映</button>
      </div>
    </form>
  );
}

export default function Reports() {
  const [grid] = useState(() => createReport(current));
  const [reference] = useState(() => createReport(previous, true));
  const surface = useRef<TaibleGridHandle>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const comparison = useRef<HTMLDialogElement>(null);
  // A native select can change before React has attached its event handlers.
  // Wait for the mounted grid's first layout before accepting form input.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const [zoom, setZoom] = useState(100);
  const [inertia, setInertia] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [links, setLinks] = useState<string[]>([]);
  const [range, setRange] = useState(['all', 'all']);
  const [skip, setSkip] = useState('');
  // Each activation is distinct, even when reopening the same row.
  const [comparisonRequest, setComparisonRequest] = useState<{ physicalRow: number }>();
  const compare = comparisonRequest?.physicalRow;
  const selectedRecord = compare === undefined ? -1 : grid.view.rows.getVisualIndex(compare);
  const actual = grid.view.cols.getVisualIndex(fieldNames.indexOf('actual'));
  useLayoutEffect(() => {
    if (comparisonRequest) comparison.current?.showModal();
  }, [comparisonRequest]);
  const [note, setNote] = useState<{ rowKey: RowKey; physicalCol: number }>();
  const [, refresh] = useReducer(n => n + 1, 0);
  useEffect(() => grid.on('change', refresh), [grid]);
  useEffect(() => reference.on('change', refresh), [reference]);
  const saved = useRef(current);
  const [form] = useState(() => new GridEditSession(async (changes, signal) => {
    const next = checkpoint(saved.current, changes);
    if (!signal.aborted) saved.current = next;
  }));
  const theme = useDesignTheme(design);
  const active = grid.getActiveCell();
  const job = keys[grid.getPhysicalRow(active.row)];

  function openNote(row: number, col: number) {
    const rowKey = keys[grid.getPhysicalRow(row)]!;
    grid.selection.setActive({ row, col });
    surface.current?.scrollCellIntoView(row, col);
    setNote({ rowKey, physicalCol: grid.getPhysicalCol(col) });
  }

  async function confirm() {
    if (busy) return;
    if (note) {
      setNotice('引継ぎの編集を終了してください。');
      return;
    }
    setBusy(true);
    const done = await form.flush() && await form.waitForSave();
    setBusy(false);
    if (!done) {
      setNotice('確定できません。文字の変換を終え、実績を 0〜9,999 の整数で入力してください。');
      return;
    }
    setNotice('今週の記録をこの画面で確定しました。');
    dialog.current?.showModal();
  }

  const group = useMemo(() => new TableSync({
    horizontal: links.includes('horizontal'),
    selection: links.includes('selection'),
    widths: links.includes('widths') ? fieldNames : [],
    periods: links.includes('periods') ? Object.keys(periods) : [],
    filters: links.includes('filters') ? ['team', 'name'] : [],
    onSkip: event => setSkip((event.target === 'current' ? '今週' : '前週') + 'には連動していません。' + skipMessage[event.reason]),
  }), [links]);
  const sync = (week: number) => ({
    id: week ? 'previous' : 'current', group,
    onPeriodChange: (period: string) => {
      if (applyPeriod(week ? reference : grid, week, period)) {
        setRange(old => old.map((value, index) => week === index ? period : value));
        return true;
      }
      setSkip('日付列を表示し、編集中の入力を終えてください。');
      return false;
    },
  });
  function setPeriod(week: number, key: string) {
    setSkip('');
    const source = sync(week);
    if (source.onPeriodChange(key) && links.includes('periods')) group.period(source.id, key);
  }
  const controls = useMemo<CellComponents>(() => {
    const show = ({ physicalRow }: ComponentCell) => setComparisonRequest({ physicalRow });
    return {
      columns: { job: 'detail', variance: 'difference' },
      registry: [
        { name: 'detail', kind: 'link', destinations: ['#weekly-detail'], href: () => '#weekly-detail',
          hint: cell => cell.display + ' の今週と前週を照合', onNavigate: (_, cell) => show(cell) },
        { name: 'difference', kind: 'badge', hint: cell => cell.rowKey + ' の生産数を比較', onRequest: show },
      ],
    };
  }, []);
  const shared = { columns, rowGrouping: grouping, rowKeys: keys, fill: true, touchInertia: inertia, summaryRows: totals, overflowTooltip: true };
  const tables: TaibleGroupItem[] = [{
    ...shared, sync: sync(0), printReport: currentPrint, id: 'current', title: '今週　入力用', controller: grid, gridRef: surface, editSession: form,
    imeSafeInput: true, outsideClickDeselects: false, enterMoves: { row: 0, col: 1 }, tabMoves: { row: 0, col: 1 },
    canNavigate: cell => cell.editable, wrapNavigation: wrap, linkActivation: 'click',
    onCellAction: ({ row, col }) => openNote(row, col),
    onCellCommit: () => setNotice('未確定の変更があります。'),
    cellOverlay: note, onCellOverlayClose: () => setNote(undefined),
    renderCellOverlay: ({ rowKey, row, close }) => {
      const col = grid.view.cols.getVisualIndex(noteColumn);
      return <Note key={rowKey} job={String(rowKey)} close={close} initial={grid.getDisplay(row, col)}
        save={text => {
          if (keys[grid.getPhysicalRow(row)] === rowKey && col >= 0) {
            grid.setCellText(row, col, text, { source: 'note' });
          }
        }} />;
    },
  }, {
    ...shared, sync: sync(1), printReport, columns: referenceColumns, id: 'previous', title: '前週　参照用',
    controller: reference, bodyScroll: { maxVisibleRows: 4 },
    // Publish keyboard targets in the same commit that makes the report interactive.
    // A button inside an inert server-rendered subtree cannot receive focus or Enter.
    cellComponents: ready ? controls : undefined,
  }];

  return (
    <main lang="ja" className="reports" aria-busy={!ready} style={{ color: theme.textColor, background: theme.background }}>
      <article inert={!ready}>
        <header>
          <div>
            <h1>生産実績の照合</h1>
            <p>架空の記録です。確定した内容はこの画面だけに残ります。</p>
          </div>
          <div className="report-tools">
            <label>倍率
              <select disabled={!ready} value={zoom} onChange={e => setZoom(Number(e.target.value))}>
                {[100, 125, 200].map(n => <option key={n} value={n}>{n}%</option>)}
              </select>
            </label>
            <label><input type="checkbox" checked={inertia} onChange={e => setInertia(e.target.checked)} />慣性スクロール</label>
            <label><input type="checkbox" checked={wrap} onChange={e => setWrap(e.target.checked)} />次の行へ移動</label>
          </div>
        </header>
        <div className="report-tools">
          <span>選択中　<b>{job ?? 'なし'}</b></span>
          <button type="button" disabled={!job} onClick={() => openNote(active.row, active.col)}>引継ぎを編集</button>
          <button type="button" disabled={busy} onMouseDown={event => event.preventDefault()}
            onClick={() => { form.cancel(); setNote(undefined); surface.current?.focus(); }}>編集中の入力を取消</button>
          <button type="button" disabled={busy || !grid.undo.canUndo()} onClick={() => grid.undoLast()}>元に戻す</button>
          <button type="button" className="main-action" disabled={busy}
            onMouseDown={e => e.preventDefault()} onClick={() => void confirm()}>
            {busy ? '確認中…' : '記録を確定'}
          </button>
        </div>
        <p role="status">{notice || '実績と引継ぎを編集できます。Tab で次の入力欄へ、Shift ＋ Tab で前の入力欄へ移動します。'}</p>
        <div className="report-extras">
          <details>
            <summary>比較の設定・期間{links.length > 0 && '　連動 ' + links.length + ' 項目'}</summary>
            <fieldset>
              <legend>今週と前週で連動する項目</legend>
              <div className="report-tools">
                {Object.entries(settings).map(([id, label]) => (
                  <label key={id}><input type="checkbox" checked={links.includes(id)} onChange={e => {
                    setSkip('');
                    setLinks(e.target.checked ? [...links, id] : links.filter(link => link !== id));
                  }} />{label}</label>
                ))}
              </div>
              <div className="report-tools">
                {['今週', '前週'].map((label, index) => <label key={label}>{label}の期間
                  <select value={range[index]} onChange={e => setPeriod(index, e.target.value)}>
                    {Object.entries(periods).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                  </select>
                </label>)}
              </div>
              <p>連動は次の操作から有効です。列の境界をドラッグすると幅を調整できます。</p>
            </fieldset>
          </details>
          <div className="report-tools">
            <button type="button" aria-expanded={preview} onClick={() => setPreview(!preview)}>
              {preview ? 'プレビューを閉じる' : '印刷プレビュー'}
            </button>
            <button type="button" onClick={() => window.print()}>印刷</button>
          </div>
        </div>
        {skip && <p role="alert">{skip}</p>}
        {preview && <section className="report-preview" aria-label="印刷プレビュー">
          <p>引継ぎは出力対象外です。表示中の行を 12 件ずつに分け、最終ページに合計を載せます。</p>
          <div>
            {renderStaticTable(grid, columns, { report: currentPrint, theme, caption: '今週', includeRowNumbers: true, maxRows: 500 })}
            {renderStaticTable(reference, referenceColumns, { report: printReport, theme, caption: '前週', includeRowNumbers: true, maxRows: 500 })}
          </div>
        </section>}
        <p className="report-context">今週 {grid.getRowCount()} 件　前週 {reference.getRowCount()} 件　前週の指図番号・差異から同じ指図の実績を比較できます。</p>
        <div style={{ zoom: zoom / 100 }} className="report-display">
          <TaibleGroup locale={jaJP} title="週別の製造記録" tables={tables} design={design}
            layout="stack" bodyScroll={{ maxVisibleRows: 8 }} />
        </div>
        <dialog id="weekly-detail" ref={comparison} aria-label="生産数の比較" onClose={event => {
          // close is queued. It can arrive after another comparison has opened.
          if (!event.currentTarget.open) {
            setComparisonRequest(active => active === comparisonRequest ? undefined : active);
          }
        }}>
          {compare !== undefined && <>
            <h2>{keys[compare]}　{current[compare]!.name}</h2>
            <p>今週 {selectedRecord < 0 || actual < 0 ? '表示対象外' : grid.getDisplay(selectedRecord, actual) + ' 個'}
              {'　'}前週 {previous[compare]!.actual} 個</p>
            <div className="report-tools"><button type="button" onClick={() => comparison.current?.close()}>比較を閉じる</button></div>
          </>}
        </dialog>
        <dialog aria-label="確定した記録" ref={dialog} onClose={() => surface.current?.focus()}>
          <h2>今週の生産実績</h2>
          <p>確定した全 {saved.current.length} 件の実績</p>
          <strong>{saved.current.reduce((sum, record) => sum + record.actual, 0).toLocaleString('ja-JP')} 個</strong>
          <div className="report-tools"><button type="button" onClick={() => dialog.current?.close()}>表に戻る</button></div>
        </dialog>
      </article>
    </main>
  );
}
