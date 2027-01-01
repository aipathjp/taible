'use client';

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { ColumnNode } from '@ai-path/tb-core';
import { AsyncRowModel, SharedGridBudget, type GridMetrics } from '@ai-path/tb-data';
import { jaJP, TaibleAsyncGrid, type TaibleAsyncGridHandle, type TaibleAsyncGridState } from '@ai-path/tb-react';

const names = ['資材', '部品', '部材', '仕掛品', '完成品', '梱包材'];
const columns: ColumnNode[] = [
  { field: 'key', headerName: '照合番号', width: 148 },
  { field: 'quantity', headerName: '数量（個）', align: 'right', format: '#,##0', width: 98 },
];
const total = 1_000_000_000;
const number = new Intl.NumberFormat('ja-JP');
interface Stock { key: string; quantity: number }

interface PanelProps {
  budget: SharedGridBudget;
  priority: MutableRefObject<number>;
  table: number;
  visible: boolean;
  rowHeight: number;
  zoom: number;
  query: number;
}

function Warehouse({ budget, priority, table, visible, rowHeight, zoom, query }: PanelProps) {
  const ref = useRef<TaibleAsyncGridHandle<Stock>>(null);
  const [windowState, setWindowState] = useState<TaibleAsyncGridState>();
  const [key, setKey] = useState('');
  const model = useMemo(() => new AsyncRowModel<Stock>({
    sharedBudget: budget, weight: () => priority.current === table ? 8 : 0,
    maxConcurrent: 1, maxQueuedBlocks: 0, blockSize: 50, maxCachedBlocks: 2,
    fetcher: async (offset, limit, signal) => {
      // Yield before deriving a block, so navigation can retire unnecessary work.
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          signal?.removeEventListener('abort', stop);
          resolve();
        }, 90);
        const stop = () => { window.clearTimeout(timer); reject(signal?.reason); };
        signal?.addEventListener('abort', stop, { once: true });
      });
      const rows = Array.from({ length: Math.min(limit, total - offset) }, (_, i) => ({
        key: (table + 1) + '-' + (offset + i + 1), quantity: ((offset + i) * 31 + table * 47) % 9000,
      }));
      return { total, rows };
    },
  }), [budget, priority, table]);
  // Keep this table's selection and bounded cache. Only the active viewport owns requests.
  if (!visible) return null;
  const touch = () => { priority.current = table; };
  const start = windowState?.start ?? 0;
  return (
    <article className="async-warehouse" onPointerDownCapture={touch} onFocusCapture={touch} aria-label={names[table]}>
      <h3>{names[table]} <small>表 {table + 1}</small></h3>
      <div className="async-toolbar">
        <button type="button" onClick={() => ref.current!.scrollToRow(0)}>先頭</button>
        <button type="button" onClick={() => ref.current!.scrollToRow(7_999_999)}>800万行目</button>
        <button type="button" onClick={() => ref.current!.scrollToRow(total - 1)}>末尾</button>
      </div>
      <div style={{ zoom }}>
        <TaibleAsyncGrid ref={ref} queryKey={query} model={model} columns={columns} locale={jaJP}
          labels={{ region: names[table] + 'の在庫' }} height={184}
          theme={{ defaultRowHeight: rowHeight, colHeaderHeight: 32, headerBackground: '#e8f1f6' }}
          onCellClick={stock => setKey(stock.key)} onStateChange={setWindowState} />
      </div>
      <p>{windowState?.status === 'ready' ? number.format(start + 1) + '〜' + number.format(windowState.end) + ' 行' : '—'}</p>
      <strong>選択　{key || '明細をクリック'}</strong>
    </article>
  );
}

const labels = {
  firstMs: '初回の表示待ち', paintMs: '移動後の表示待ち', queueMs: '取得待ち', fetchMs: '取得時間',
  active: '同時取得', cached: '保持ブロック', retry: '再試行', cancelled: '中止', error: '失敗',
  applied: '適用セル', rejected: '拒否セル', remaining: '未処理セル', conflict: '競合',
};

function Readings({ budget }: { budget: SharedGridBudget }) {
  const metrics = budget.metrics!;
  const [enabled, setEnabled] = useState(false);
  const [, update] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => update(n => n + 1), 250);
    return () => { window.clearInterval(timer); metrics.setEnabled(false); };
  }, [metrics]);
  const stats = budget.getStats();
  return <>
    <div className="async-detail" data-testid="shared-limits">
      <strong>同時取得 {stats.active} ／ 最大 {stats.peak}</strong>
      <span>取得待ち {stats.waiting} 表</span>
      <span>描画待ち {stats.paints} 表</span>
      <span>1フレームの表示更新 最大 {stats.peakPaints} 表</span>
    </div>
    <div className="async-toolbar">
      <label><input type="checkbox" checked={enabled} onChange={event => {
        metrics.setEnabled(event.target.checked);
        setEnabled(event.target.checked);
      }} />匿名計測</label>
      <button type="button" disabled={!enabled} onClick={() => metrics.clear()}>計測値を消去</button>
      <small>この端末のメモリに60秒間、最大1,024件。行番号や入力値は記録しません。</small>
    </div>
    {enabled && <div className="async-readings" data-testid="shared-metrics">
      {metrics.snapshot().map(({ name, count, total, p95, maximum }) => (
        <div key={name}>
          <span>{labels[name]}</span>
          <strong>{name.endsWith('Ms') ? '95%点 ' + p95.toFixed(1) + ' ms' : name === 'active' || name === 'cached'
            ? '最大 ' + maximum : number.format(total)}</strong>
          <small>{count} 回{ name.endsWith('Ms') && '・最大 ' + maximum.toFixed(1) + ' ms'}</small>
        </div>
      ))}
    </div>}
  </>;
}

function Board({ metrics }: { metrics: GridMetrics }) {
  const [budget] = useState(() => new SharedGridBudget({
    maxConcurrent: 2, maxQueued: 12, maxPaintsPerFrame: 2, timeoutMs: 4000, attempts: 3, retryDelayMs: 200,
    frame: callback => requestAnimationFrame(callback), metrics,
  }));
  const [query, refresh] = useState(1);
  const [show, select] = useState(-1);
  const [zoom, setZoom] = useState(100);
  const [height, setHeight] = useState(30);
  const [foreground, setForeground] = useState(true);
  const priority = useRef(0);
  useEffect(() => {
    const visibility = () => setForeground(!document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  return (
    <div data-testid="shared-views">
      <div className="async-toolbar">
        <label>表示する表<select value={show} onChange={event => select(Number(event.target.value))}>
          <option value={-1}>すべて</option>
          {names.map((name, i) => <option key={name} value={i}>{name}</option>)}
        </select></label>
        <label>表示倍率<select value={zoom} onChange={event => setZoom(Number(event.target.value))}>
          {[80, 100, 125, 200].map(n => <option key={n} value={n}>{n}%</option>)}
        </select></label>
        <label>明細行の高さ<select value={height} onChange={event => setHeight(Number(event.target.value))}>
          {[26, 30, 40, 50].map(n => <option key={n} value={n}>{n} px</option>)}
        </select></label>
        <button type="button" onClick={() => refresh(n => n + 1)}>表示中の表を再取得</button>
      </div>
      <Readings budget={budget} />
      <div className="async-warehouses">
        {names.map((name, i) => <Warehouse key={name} table={i} budget={budget}
          visible={foreground && (show === -1 || show === i)} query={query} priority={priority}
          zoom={zoom / 100} rowHeight={height} />)}
      </div>
    </div>
  );
}

export function SharedViews({ metrics }: { metrics: GridMetrics }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="async-stock" aria-labelledby="shared-title">
      <h2 id="shared-title">6表を並べて負荷を確認</h2>
      <p>各表に10億行の架空の在庫を用意し、表示する部分だけ端末内で生成します。同時取得は2表、表示更新は1フレーム2表までです。</p>
      <div className="async-toolbar"><button type="button" aria-expanded={open} className="async-primary"
        onClick={() => setOpen(!open)}>{open ? '6表を閉じる' : '6表を開く'}</button></div>
      {open && <Board metrics={metrics} />}
    </section>
  );
}
