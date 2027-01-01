'use client';

import { useEffect, useRef, useState } from 'react';
import { toClipboardText, type ColumnNode } from '@ai-path/tb-core';
import { AsyncRowModel, RowReadError, SharedGridBudget, type RowBlock } from '@ai-path/tb-data';
import { jaJP, TaibleAsyncGrid, type TaibleAsyncGridHandle, type TaibleAsyncGridState } from '@ai-path/tb-react';
import { localHost, PRODUCTS, reportScope, SITES, VERSION, type Movement } from './movements';

const number = new Intl.NumberFormat('ja-JP');
const columns: ColumnNode[] = [
  { field: 'code', headerName: '伝票番号', width: 110 },
  { field: 'quantity', headerName: '数量（個）', width: 100, align: 'right', format: '#,##0' },
  { field: 'product', headerName: '品目', width: 132 },
  { field: 'location', headerName: '倉庫', width: 110 },
  { field: 'direction', headerName: '区分', width: 78 },
  { field: 'value', headerName: '金額（円）', width: 120, align: 'right', format: '#,##0' },
];

interface Query {
  site: number;
  product: number;
  version: string;
  mode: 'rows' | 'report';
}

function isLocal() {
  return location.protocol === 'http:' && localHost(location.host);
}

function waitBeforeRetry(header: string | null): number {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  return Math.max(0, Date.parse(header) - Date.now());
}

function source({ site, product, version, mode }: Query) {
  const budget = new SharedGridBudget({
    maxConcurrent: 1, maxQueued: 2, maxPaintsPerFrame: 1, timeoutMs: 5000, attempts: 3, retryDelayMs: 250,
    frame: run => requestAnimationFrame(run),
  });
  return new AsyncRowModel<Movement>({
    blockSize: 50, maxCachedBlocks: 2, maxConcurrent: 1, maxQueuedBlocks: 0, sharedBudget: budget,
    reportScope: { scope: reportScope(site, product), version },
    fetcher: async (offset, limit, signal) => {
      if (!isLocal()) throw new Error('Local sample only');
      const url = new URL('/api/async-report', location.origin);
      url.search = new URLSearchParams({
        site: String(site), product: String(product), version, mode, offset: String(offset), limit: String(limit),
      }).toString();
      const response = await fetch(url, {
        signal, credentials: 'omit', mode: 'same-origin', cache: 'no-store', redirect: 'error',
      });
      if (!response.ok) throw new RowReadError(response.status, waitBeforeRetry(response.headers.get('Retry-After')));
      const page: RowBlock<Movement> = await response.json();
      if (!page.report || (page.report.matched === null) !== (mode === 'rows')) throw new TypeError('Invalid aggregate mode');
      return page;
    },
  });
}

function partial(rows: readonly Movement[]) {
  return { count: rows.length, sum: rows.reduce((sum, row) => sum + row.quantity, 0) };
}

function Totals({ heading, totals, id }: {
  heading: string;
  totals: { count: number; sum: number } | null;
  id: string;
}) {
  return (
    <div data-testid={id}>
      <dt>{heading}</dt>
      <dd>{totals ? number.format(totals.count) + ' 件' : '不明'}</dd>
      <dd>{totals ? number.format(totals.sum) + ' 個' : '集計を保留'}</dd>
    </div>
  );
}

function Results({ query, filter }: { query: Query; filter: (index: number) => void }) {
  const [model] = useState(() => source(query));
  const grid = useRef<TaibleAsyncGridHandle<Movement>>(null);
  const [state, setState] = useState<TaibleAsyncGridState>();
  const [notice, setNotice] = useState('');
  const ready = state?.status === 'ready';
  const loaded = model.getCachedRows();
  const visible = ready ? Array.from({ length: state.loadedRows }, (_, i) => grid.current!.getRow(state.start + i)!) : [];
  const matched = ready ? model.getMatchedSummary() : null;
  const label = query.version !== VERSION ? '旧版の確認' : 'データ版 ' + query.version;
  const copy = async () => {
    if (!matched || model.getMatchedSummary() !== matched || grid.current?.getSnapshot() !== state) return;
    const text = toClipboardText([
      ['データ版', '倉庫', '品目', '件数', '数量（個）'],
      [query.version, SITES[query.site] ?? 'すべて', PRODUCTS[query.product] ?? 'すべて',
        number.format(matched.count), number.format(matched.sum)],
    ]);
    try {
      await navigator.clipboard.writeText(text);
      if (grid.current?.getSnapshot() === state) setNotice('全件の集計をコピーしました。');
    } catch {
      if (grid.current?.getSnapshot() === state) setNotice('コピーできません。ブラウザーの権限を確認してください。');
    }
  };
  return (
    <div data-testid="async-report">
      <div role="status" className="async-proof" data-complete={!!matched}>
        <strong>{label}</strong>
        <span>{matched ? '全件照合済み' : state?.status === 'error'
          ? '照合失敗。全件の処理を保留しました。最新版で再取得してください。'
          : state?.status === 'cancelled' ? '取得中止。全件の処理を保留しました。'
          : ready ? '部分集計。全件の合計と候補は取得していません。' : '照合中…'}</span>
      </div>
      <dl className="async-totals">
        <Totals id="scope-visible" heading="表示中" totals={ready ? partial(visible) : null} />
        <Totals id="scope-cached" heading="取得済み（保持中）" totals={loaded.length ? partial(loaded) : null} />
        <Totals id="scope-matched" heading="条件一致の全件" totals={matched} />
      </dl>
      <div className="async-toolbar" aria-label="全件の品目候補" role="group">
        {matched?.facets.map(({ value, count }) => <button type="button" key={value}
          onClick={() => filter(PRODUCTS.indexOf(value))} disabled={query.product >= 0}>
          {value}　{number.format(count)}件
        </button>)}
      </div>
      <div className="async-report-grid">
        <TaibleAsyncGrid ref={grid} model={model} columns={columns} locale={jaJP}
          height={264} theme={{ defaultRowHeight: 29, colHeaderHeight: 32, headerBackground: '#e8f1f6' }}
          labels={{ region: '照合した入出庫明細' }}
          onStateChange={next => { setState(next); setNotice(''); }} />
      </div>
      <div className="async-toolbar">
        <button type="button" disabled={!ready || state.start === 0} onClick={() => grid.current!.scrollToRow(0)}>最初の明細</button>
        <button type="button" disabled={!ready || state.end === state.total}
          onClick={() => grid.current!.scrollToRow(state!.start + model.getBlockSize())}>次の50件</button>
        <button type="button" disabled={!ready || state.end === state.total}
          onClick={() => grid.current!.scrollToRow(model.getTotal() - 1)}>最後の明細</button>
        <button type="button" className="async-primary" disabled={!matched} onClick={copy}>全件の集計をコピー</button>
        <output>{notice}</output>
      </div>
      <p>数量は入庫から出庫を引いた個数です。取得済みには、直近の最大100件だけを含めます。</p>
    </div>
  );
}

export function ReportView() {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [generation, refresh] = useState(0);
  const [query, setQuery] = useState<Query>({ site: -1, product: -1, version: VERSION, mode: 'report' });
  useEffect(() => { setLocal(isLocal()); }, []);
  function update(patch: Partial<Query>) {
    setQuery({ ...query, version: VERSION, ...patch });
    refresh(n => n + 1);
  }
  return (
    <section className="async-stock" aria-labelledby="report-title">
      <h2 id="report-title">100万件の集計を照合</h2>
      <p>同じ架空の入出庫を、表示中の明細・取得済みの明細・条件に合う全件に分けて確認します。</p>
      {!local ? <p>この照合はローカルサーバーで利用できます。ファイルを直接開いた場合は通信しません。</p> :
        <div className="async-toolbar">
          <button type="button" className="async-primary" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? '照合を閉じる' : '全件をサーバー照合'}
          </button>
        </div>}
      {local && open && <>
        <div className="async-toolbar">
          <label>照合する倉庫<select value={query.site} onChange={event => update({ site: Number(event.target.value) })}>
            <option value={-1}>すべての倉庫</option>
            {SITES.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select></label>
          <label>照合する品目<select value={query.product} onChange={event => update({ product: Number(event.target.value) })}>
            <option value={-1}>すべての品目</option>
            {PRODUCTS.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select></label>
          <label><input type="checkbox" checked={query.mode === 'rows'}
            onChange={event => update({ mode: event.target.checked ? 'rows' : 'report' })} />明細だけ取得</label>
          <button type="button" onClick={() => update({ version: '1' })}>旧版で照合を試す</button>
          <button type="button" onClick={() => update({ mode: 'report' })}>最新版で再取得</button>
        </div>
        <Results key={generation} query={query} filter={product => update({ product })} />
      </>}
    </section>
  );
}
