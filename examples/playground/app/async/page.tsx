'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cellHistoryCost, type ColumnDef, type ColumnNode } from '@ai-path/tb-core';
import { SharedViews } from './SharedViews';
import { ProfileExample } from './ProfileExample';
import { ReportView } from './ReportView';
import { movement, SITES, TOTAL, type Movement } from './movements';
import { AsyncRowModel, GridMetrics } from '@ai-path/tb-data';
import {
  assessGridHeight, constrainRenderBudget, buildTheme, GridController, jaJP, LatticaGrid, TaibleAsyncGrid, type CellPatchProgress,
  type CellPatchStatus, type LatticaGridHandle, type TaibleAsyncGridHandle, type TaibleAsyncGridState,
} from '@ai-path/tb-react';
import './async.css';

const readOptions = [
  { blockSize: 50, maxCachedBlocks: 4 }, { blockSize: 100, maxCachedBlocks: 8 }, { blockSize: 200, maxCachedBlocks: 12 },
];
const MAX_PENDING = 1;
const numbers = new Intl.NumberFormat('ja-JP');
const theme = buildTheme({
  palette: 'light', fontFamily: '"Hiragino Sans", "Yu Gothic UI", sans-serif',
  overrides: {
    defaultRowHeight: 28, colHeaderHeight: 30, headerBackground: '#e8f1f6',
    headerTextColor: '#20415b', gridLineColor: '#e1e9ef', headerGridLineColor: '#c5d5df',
    textColor: '#183a50', cellPaddingX: 8, activeBorder: '#006962',
  },
});

function createModel(descending: boolean, settings: typeof readOptions[number]) {
  return new AsyncRowModel<Movement>({
    ...settings, maxConcurrent: MAX_PENDING, maxQueuedBlocks: 0,
    fetcher: async (offset, limit, signal) => {
      // Make cancellation observable while keeping the demonstration entirely local.
      await new Promise<void>((resolve, reject) => {
        const done = () => {
          signal?.removeEventListener('abort', cancel);
          resolve();
        };
        const timer = setTimeout(done, 320);
        const cancel = () => {
          clearTimeout(timer);
          reject(signal?.reason);
        };
        signal?.addEventListener('abort', cancel, { once: true });
      });
      const length = Math.min(limit, TOTAL - offset);
      const rows = Array.from({ length }, (_, index) => {
        const row = offset + index;
        return movement(descending ? TOTAL - row : row + 1);
      });
      return { rows, total: TOTAL };
    },
  });
}

// All sizes have the same two header tiers. A narrow viewport keeps the
// document identifier, product and quantity visible without horizontal panning.
function movementColumns(width: number): ColumnNode[] {
  const wide = width >= 620;
  const medium = width >= 440;
  const details: ColumnDef[] = [
    { field: 'code', headerName: '伝票番号', width: medium ? 116 : 96 },
    { field: 'product', headerName: '品目', width: 100 },
  ];
  if (medium) details.push({ field: 'location', headerName: '倉庫', width: 82 });
  const amounts: ColumnDef[] = [];
  if (wide) amounts.push({ field: 'direction', headerName: '区分', width: 70, align: 'center' });
  amounts.push({ field: 'quantity', headerName: '数量（個）', width: medium ? 100 : 82, format: '#,##0', align: 'right' });
  if (wide) amounts.push({ field: 'value', headerName: '金額（円）', width: 118, format: '#,##0', align: 'right' });
  const extra = width - [...details, ...amounts].reduce((sum, col) => sum + col.width!, 0);
  details[1] = { ...details[1]!, width: Math.max(90, 100 + extra) };
  return [{ headerName: '伝票', children: details }, { headerName: '入出庫', children: amounts }];
}

const labels = {
  region: '入出庫明細', loading: '明細を取得しています', empty: '該当する明細がありません',
  cancelled: '取得を中止しました', error: '明細を取得できませんでした', cancel: '取得を中止', retry: '再試行',
};
const statusText = { loading: '取得中', ready: '表示中', error: '取得失敗', cancelled: '中止', empty: '該当なし' };

function MovementSheet() {
  const [descending, setDescending] = useState(false);
  const [setting, setSetting] = useState(0);
  const [copying, setCopying] = useState(false);
  const [notice, setNotice] = useState('');
  const { blockSize, maxCachedBlocks } = readOptions[setting]!;
  const [selected, setSelected] = useState<Movement>();
  const [state, setState] = useState<TaibleAsyncGridState | null>(null);
  const ref = useRef<TaibleAsyncGridHandle<Movement>>(null);
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(680);
  const model = useMemo(() => createModel(descending, readOptions[setting]!), [descending, setting]);
  const columns = useMemo(() => movementColumns(width), [width]);
  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      const size = entries[0]?.contentRect.width;
      if (size) setWidth(Math.floor(size));
    });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  const stats = state?.stats;
  const cached = stats?.cachedBlocks ?? 0;
  const loaded = state?.status === 'ready';
  const jump = (index: number) => ref.current?.scrollToRow(index);
  const loading = !state || state.status === 'loading';
  const copy = async () => {
    const grid = ref.current!;
    const before = grid.getSnapshot();
    setCopying(true);
    setNotice('');
    try {
      const text = grid.copyVisibleRows();
      if (!text) return;
      await navigator.clipboard.writeText(text);
      if (ref.current?.getSnapshot() === before) setNotice(before.loadedRows + ' 行をコピーしました。');
    } catch {
      if (ref.current?.getSnapshot() === before) setNotice('コピーできません。ブラウザーの権限を確認してください。');
    } finally {
      setCopying(false);
    }
  };
  return (
    <section aria-labelledby="movements-title">
      <h1 id="movements-title">100万行の入出庫明細</h1>
      <p>表をスクロールすると、必要な明細を{blockSize}行ずつ取得します。データはすべてブラウザー内で生成するサンプルです。</p>
      <div className="async-toolbar">
        <div className="async-steps" aria-label="表示位置" role="group">
          <button type="button" onClick={() => jump(0)}>先頭</button>
          <button type="button" onClick={() => jump(TOTAL / 2)}>中央</button>
          <button type="button" onClick={() => jump(TOTAL - 1)}>末尾</button>
        </div>
        <input
          className="async-ruler" type="range" aria-label="移動先の行" min={1} max={TOTAL}
          value={state?.end === TOTAL ? TOTAL : (state?.start ?? 0) + 1}
          onChange={event => jump(event.currentTarget.valueAsNumber - 1)}
        />
        <select aria-label="伝票の並び順" disabled={loading} value={descending ? 'desc' : 'asc'} onChange={event => {
          setState(null);
          setSelected(undefined);
          setDescending(event.currentTarget.value === 'desc');
        }}>
          <option value="asc">伝票番号の昇順</option>
          <option value="desc">伝票番号の降順</option>
        </select>
        <button type="button" disabled={loading} onClick={() => ref.current?.refresh()}>再取得</button>
      </div>
      <div className="async-sheet">
        <div data-testid="async-table" ref={host} className="async-table">
          <TaibleAsyncGrid
            locale={jaJP} columnSizing={fitColumns} ref={ref} model={model} columns={columns} height={340} theme={theme} labels={labels}
            queryKey={descending ? 'desc' : 'asc'}
            onStateChange={next => {
              setState(next);
              setNotice('');
              setSelected(ref.current?.getRow(next.start));
            }}
            onCellClick={record => setSelected(record)}
          />
        </div>
        <aside className="async-meter" aria-label="明細の取得状況">
          <div className="async-meter-top">
            <h2>取得状況</h2>
            <span data-testid="async-status">{statusText[state?.status ?? 'loading']}</span>
          </div>
          <div className="async-range" data-testid="async-range" aria-live="polite">
            {loaded ? numbers.format(state.start + 1) + '〜' + numbers.format(state.end) + ' 行' : '—'}
          </div>
          <div>全 <span data-testid="async-total">{state?.total === null || !state ? '—' : numbers.format(state.total)}</span> 行</div>
          <dl>
            <div><dt>累計取得行数</dt><dd data-testid="async-fetched">{numbers.format(stats?.fetchedRows ?? 0)} 行</dd></div>
            <div><dt>取得回数</dt><dd data-testid="async-requests">{numbers.format(stats?.requests ?? 0)} 回</dd></div>
            <div><dt>同時取得</dt><dd>{stats?.activeBlocks ?? 0} / {MAX_PENDING}</dd></div>
            <div><dt>キャッシュ</dt><dd data-testid="async-cache">{cached} / {maxCachedBlocks} ブロック</dd></div>
          </dl>
          <div className="async-blocks" aria-hidden="true">
            {Array.from({ length: maxCachedBlocks }, (_, index) => <span key={index} data-filled={index < cached} />)}
          </div>
          <small>最大{numbers.format(blockSize * maxCachedBlocks)}行を保持。上限を超えると、最後に使った時点が最も古いブロックを入れ替えます。</small>
        </aside>
      </div>
      <div className="async-toolbar async-settings">
        <label>取得と保持の設定
          <select aria-label="取得と保持の設定" value={setting} disabled={loading} onChange={event => {
            setState(null);
            setSelected(undefined);
            setSetting(Number(event.currentTarget.value));
          }}>
            {readOptions.map((option, index) => (
              <option key={option.blockSize} value={index}>{option.blockSize}行 × {option.maxCachedBlocks}ブロック</option>
            ))}
          </select>
        </label>
        <output role="status" data-testid="async-copy-status">{notice}</output>
        <button type="button" onClick={copy} disabled={!loaded || copying}>
          表示中の{state?.loadedRows || ''}行をコピー
        </button>
      </div>
      <div className="async-detail" data-testid="async-detail">
        <strong>伝票の詳細</strong>
        {selected ? (
          <><span>{selected.code}</span><span>{selected.product}</span><span>{selected.location}</span>
            <span>{selected.direction} {numbers.format(Math.abs(selected.quantity))} 個</span>
            <span>{numbers.format(selected.value)} 円</span></>
        ) : <span>明細の取得後に表示します。</span>}
      </div>
    </section>
  );
}

const TOTAL_CELLS = 10_000;
const batchSizes = [100, 250, 500];
const STOCK_ROWS = TOTAL_CELLS / SITES.length;
const inventoryColumns = SITES.map(headerName => ({ headerName, type: 'number', align: 'right', format: '#,##0' } as const));
const fitColumns = {};
const patchStatus = {
  idle: '待機中', running: '更新中', completed: '更新完了', aborted: '更新を中止しました',
  stale: '表の変更を検知して停止しました', limit: '上限を超えました', failed: '更新に失敗しました',
};
const initialProgress: CellPatchProgress = {
  total: TOTAL_CELLS, applied: 0, rejected: 0, remaining: TOTAL_CELLS, unchanged: 0, chunks: 0,
};

const stockBudget = { maxRows: 16, maxHeight: 500, maxBytes: 8_000_000 };
const costPerStep = cellHistoryCost(0, 1).bytes;

function StockSheet({ metrics }: { metrics: GridMetrics }) {
  const [discarded, setDiscarded] = useState(0);
  const [all, setAll] = useState(false);
  const [rows, setRows] = useState(6);
  const [locked, setLocked] = useState(false);
  const latest = useRef<{ row: number; col: number } | null>(null);
  const [width, setWidth] = useState(640);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(entries => setWidth(Math.round(entries[0]!.contentRect.width)));
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  const [batch, setBatch] = useState(batchSizes[0]!);
  const [grid] = useState(() => {
    const controller = new GridController({
      metrics, rowCount: STOCK_ROWS, colCount: SITES.length, defaultRowHeight: 28, colHeaderHeight: 30,
      undoBudget: { maxCells: 5500, maxBytes: 400000, beforeDiscard: event => setDiscarded(n => n + event.discarded) },
      undoLimit: 150, maxCells: TOTAL_CELLS, chunkSize: batchSizes[0],
    });
    controller.setData(Array.from({ length: STOCK_ROWS }, (_, row) =>
      SITES.map((_, col) => 25 + ((row * 11 + col * 43) % 800))));
    return controller;
  });
  const sheet = useRef<LatticaGridHandle>(null);
  const current = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState(initialProgress);
  const [status, setStatus] = useState<CellPatchStatus | 'idle' | 'running'>('idle');
  const [last, setLast] = useState('');
  const running = status === 'running';
  const finished = TOTAL_CELLS - progress.remaining;
  const limits = constrainRenderBudget(stockBudget, { maxRows: rows });
  const layout = assessGridHeight(grid.geometry(), width, limits);
  const history = grid.undo.usage;
  const steps = TOTAL_CELLS / batch;
  const estimate = grid.undo.preview(Array(steps).fill({ cells: batch, bytes: batch * costPerStep }));
  function undo() {
    const before = grid.undo.undoDepth;
    grid.undoLast();
    if (before === grid.undo.undoDepth) setLast('編集権限の変更により、この回の取消を保留しました。');
  }
  useEffect(() => {
    const unsubscribe = grid.on('cellcommit', event => {
      const cell = event.changes.at(-1)!;
      latest.current = cell;
      sheet.current?.scrollCellIntoView(cell.row, cell.col);
      const verb = event.source === 'undo' ? '元に戻した' : event.source === 'redo' ? 'やり直した' : '更新した';
      setLast(verb + ' ' + event.changes.length + ' セルのうち、' + (cell.row + 1) + ' 行目の' +
        SITES[cell.col] + 'は ' + cell.prev + ' 個から ' + cell.next + ' 個になりました。');
    });
    return () => {
      unsubscribe();
      current.current?.abort();
      current.current = null;
    };
  }, [grid]);

  const update = async () => {
    if (current.current) return;
    const request = new AbortController();
    current.current = request;
    setProgress(initialProgress);
    setStatus('running');
    const patches = Array.from({ length: TOTAL_CELLS }, (_, index) => {
      const row = Math.floor(index / SITES.length);
      const col = index % SITES.length;
      return { row, col, text: String(Number(grid.getValue(row, col)) + 1) };
    });
    const result = await grid.applyCellPatches(patches, {
      signal: request.signal, chunkSize: batch,
      // Let the browser draw each transaction and respond to the stop button.
      yieldToHost: () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())),
      onProgress: setProgress,
    });
    if (current.current === request) {
      current.current = null;
      setStatus(result.status);
      setProgress(result);
    }
  };

  return (
    <section aria-labelledby="stock-title" className="async-stock">
      <h2 id="stock-title">4倉庫の在庫を一括更新</h2>
      <p>別の表で2,500品目の在庫を各1個増やします。1回に最大{batch}セルずつ反映し、中止した時点までの変更は残ります。</p>
      <div className="async-toolbar">
        <label>分割サイズ
          <select aria-label="分割サイズ" disabled={running} value={batch} onChange={event => setBatch(Number(event.currentTarget.value))}>
            {batchSizes.map(size => <option key={size} value={size}>{size}セル</option>)}
          </select>
        </label>
        <button type="button" className="async-primary" onClick={update} disabled={running || locked}>10,000セルを更新</button>
        <button type="button" onClick={() => current.current?.abort()} disabled={!running}>更新を中止</button>
        <div className="async-steps" role="group" aria-label="在庫の変更履歴">
          <button type="button" onClick={undo} disabled={running || !grid.undo.canUndo()}>1回戻す</button>
          <button type="button" onClick={() => grid.redoLast()} disabled={running || locked || !grid.undo.canRedo()}>やり直す</button>
        </div>
      </div>
      <p data-testid="history-plan">
        数値の変更 1 セルあたり推定 {costPerStep} バイト。{steps} 回に分けた場合、直近 {estimate.recorded} 回を保持します。
        1 回の取消は最大 {batch} セルです。処理時間により細かく分ける場合があります。
      </p>
      <div className="async-toolbar">
        <label><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} />全行表示を試す</label>
        <label>表示上限
          <select value={rows} onChange={event => setRows(Number(event.target.value))}>
            {[6, 10, 16].map(n => <option key={n} value={n}>{n} 行</option>)}
          </select>
        </label>
        <button type="button" onClick={() => { setRows(6); setAll(false); }}>表示設定を戻す</button>
        <label><input type="checkbox" disabled={running || !latest.current} checked={locked} onChange={event => {
          const cell = latest.current!;
          grid.setCellReadOnly(cell.row, cell.col, event.target.checked);
          setLocked(event.target.checked);
        }} />直近の変更を保護</label>
      </div>
      {all && <p data-testid="layout-plan">全 {numbers.format(layout.rows)} 行は {numbers.format(layout.height)} px、
        等倍で推定 {numbers.format(layout.bytes)} バイト。上限を超えるため {rows} 行以内のスクロール表示に切り替えました。</p>}
      <div className="async-sheet">
        <div ref={frame} className="async-table" data-testid="patch-grid" style={all ? { height: 'auto' } : undefined}>
          <LatticaGrid
            controller={grid} ref={sheet} theme={theme} columns={inventoryColumns} columnSizing={fitColumns} locale={jaJP}
            fill autoHeight={all} renderBudget={limits} selectionDisabled sortable={false} filterable={false} contextMenu="none"
          />
        </div>
        <div className="async-progress">
          <div className="async-meter-top">
            <strong role="status" data-testid="patch-status">{patchStatus[status]}</strong>
            <span data-testid="patch-count">{numbers.format(finished)} / 10,000</span>
          </div>
          <progress max={TOTAL_CELLS} value={finished} aria-label="更新の進捗" />
          <dl>
            <div><dt>反映</dt><dd data-testid="patch-applied">{numbers.format(progress.applied)} セル</dd></div>
            <div><dt>未処理</dt><dd data-testid="patch-remaining">{numbers.format(progress.remaining)} セル</dd></div>
            <div><dt>分割回数</dt><dd data-testid="patch-chunks">{numbers.format(progress.chunks)} 回</dd></div>
          </dl>
        </div>
      </div>
      <p data-testid="history-usage">履歴　{numbers.format(history.cells)} セル・推定 {numbers.format(history.bytes)} バイト
        ／ 次回の取消 {history.nextCells} セル ／ 上限で破棄した履歴 {discarded} 回</p>
      <p data-testid="patch-last">{last || '各行は1品目の在庫数です。更新後、最後に反映した分から1回ずつ元に戻せます。'}</p>
    </section>
  );
}

export default function AsyncPage() {
  const [metrics] = useState(() => new GridMetrics(60_000, 1024, false));
  return (
    <main lang="ja" className="async-page">
      <MovementSheet />
      <StockSheet metrics={metrics} />
      <SharedViews metrics={metrics} />
      <ReportView />
      <ProfileExample />
    </main>
  );
}
