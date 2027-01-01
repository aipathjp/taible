'use client';

import { useEffect, useRef, useState } from 'react';
import type { ColumnNode } from '@ai-path/tb-core';
import { jaJP, TaibleGroup, useGridController } from '@ai-path/tb-react';
import { defaults, report, revision, type Query } from './data';
import { parseDelimited, serializeTsv } from '@ai-path/tb-io';
import { useAppearance } from './Appearance';
import { styles } from './styles';

const columns: readonly ColumnNode[] = [
  { field: 'code', headerName: '伝票番号', preserveText: true },
  { headerName: '取引先', children: [
    { field: 'name', headerName: '名称' }, { field: 'reading', headerName: 'ふりがな' },
  ] },
  { headerName: '取引日', children: [
    { field: 'rawDate', headerName: '原文', preserveText: true }, { field: 'day', headerName: '暦日' },
  ] },
  { field: 'state', headerName: '状態' },
  { field: 'amount', headerName: '金額（円）', format: '#,##0', type: 'number', align: 'right' },
];
const breakdown: readonly ColumnNode[] = [
  { field: 'state', headerName: '状態' }, { field: 'count', headerName: '件数', align: 'right' },
  { field: 'amount', headerName: '金額（円）', format: '#,##0', type: 'number', align: 'right' },
];
const readonly = { selectionDisabled: true, sortable: false, filterable: false };
const yen = (amount: number) => amount.toLocaleString('ja-JP') + ' 円';
const file = (text: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }));
  a.download = 'receipts.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

export default function SettingsPage() {
  const [user, setUser] = useState('editor');
  return <Workspace key={user} user={user} switchUser={setUser} />;
}

function Workspace({ user, switchUser }: { user: string; switchUser: (value: string) => void }) {
  const [query, setQuery] = useState(defaults);
  const [result, setResult] = useState(() => report(defaults));
  const [remote, setRemote] = useState(false);
  const active = useRef<AbortController | null>(null);
  const [status, setStatus] = useState('端末で集計しました。');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setRemote(location.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname));
    return () => active.current?.abort();
  }, []);
  function cancel() {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setStatus('前回の結果を表示中です。条件を反映してください。');
  }
  function edit(patch: Partial<Query>) {
    cancel();
    setQuery({ ...query, ...patch });
  }
  async function run(check: boolean) {
    cancel();
    const work = new AbortController();
    active.current = work;
    try {
      const local = report(query);
      if (check) {
        setBusy(true);
        setStatus('サーバーで同じ条件を集計しています。前回の結果を表示中です。');
        const response = await fetch('/api/settings-query', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: work.signal,
          body: JSON.stringify({ revision, query }),
        });
        if (!response.ok || JSON.stringify(await response.json()) !== JSON.stringify(local)) throw Error();
      }
      if (work.signal.aborted) return;
      setResult(local);
      setStatus(check ? 'サーバーと明細の順序・内訳・合計・CSV が一致しました。' : '端末で集計しました。');
    } catch {
      if (!work.signal.aborted) setStatus('条件または接続を確認してください。前回の結果を保持しました。');
    } finally {
      if (active.current === work) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  const detail = useGridController({ rowCount: 0, colCount: 7 });
  const summary = useGridController({ rowCount: 0, colCount: 3 });
  const { editor, presentation } = useAppearance(user, switchUser);
  async function copy() {
    const lines = parseDelimited(result.csv);
    try {
      await navigator.clipboard.writeText(serializeTsv(presentation.includeHeaders ? lines : lines.slice(1)));
      setStatus('表示中の明細をコピーしました。');
    } catch {
      setStatus('クリップボードを使えません。CSV に書き出せます。');
    }
  }
  const { design, layout, bodyScroll, showRowNumbers, columnSizing } = presentation;
  return <main className="st-page" lang="ja">
    <style>{styles}</style>
    <header><small>入金管理　／　見本データ</small>
      <h1>表示設定と検索の引き継ぎ</h1>
      <p>同じ名前でも読みが異なる取引先を、伝票の表記を保ったまま比較できます。</p>
    </header>
    {editor}
    <section className="st-controls" aria-label="検索条件">
      <h2>検索と読み順</h2>
      <div className="st-fields">
        <label>検索する列<select value={query.target} onChange={e => edit({ target: e.target.value as Query['target'] })}>
          <option value="name">取引先</option><option value="reading">ふりがな</option><option value="code">伝票番号</option>
        </select></label>
        <label className="st-keyword">検索語<input type="search" maxLength={64} value={query.text} placeholder="例　あおい工房"
          onChange={e => edit({ text: e.target.value })} /></label>
        <label>並べ替え<select value={query.order} onChange={e => edit({ order: e.target.value as Query['order'] })}>
          <option value="reading">ふりがな順</option><option value="name">名称順</option>
          <option value="code">伝票番号順</option><option value="date">取引日順</option>
        </select></label>
        <label>空白<select value={query.spaces} onChange={e => edit({ spaces: e.target.value as Query['spaces'] })}>
          <option value="preserve">維持</option><option value="trim">前後を除く</option>
          <option value="collapse">連続を一つに</option><option value="ignore">すべて除く</option>
        </select></label>
      </div>
      <div className="st-actions">
        <label><input type="checkbox" checked={query.width} onChange={e => edit({ width: e.target.checked })} /> 全角・半角を同一視</label>
        <label><input type="checkbox" checked={query.kana} onChange={e => edit({ kana: e.target.checked })} /> ひらがな・カタカナを同一視</label>
        <label><input type="checkbox" checked={query.sensitive} onChange={e => edit({ sensitive: e.target.checked })} /> 英字の大小を区別</label>
      </div>
      <div className="st-fields">
        <label>期間<select value={query.period} onChange={e => edit({ period: e.target.value as Query['period'] })}>
          <option value="all">全期間</option><option value="thisYear">当年度</option><option value="thisQuarter">当四半期</option>
        </select></label>
        <label>年度開始<select value={query.fiscalStart} onChange={e => edit({ fiscalStart: +e.target.value })}>
          {Array.from({ length: 12 }, (_, i) => <option key={i} value={i+1}>{i+1} 月</option>)}
        </select></label>
        <label>日付体系<select value={query.calendar} onChange={e => edit({ calendar: e.target.value as Query['calendar'] })}>
          <option value="excel1900">Excel 1900</option><option value="excel1904">Excel 1904</option>
          <option value="gregorian">西暦文字列のみ</option>
        </select></label>
      </div>
      <p>基準日は 2024 年 3 月 31 日。日付は時差でずらしません。数値 60 は Excel 1900 では架空の日付なので対象外、1904 では 1904 年 3 月 1 日です。</p>
      <div className="st-actions">
        <button className="st-primary" onClick={() => void run(false)}>条件を反映</button>
        {remote && <button onClick={() => void run(true)}>サーバーと照合</button>}
        {busy && <button onClick={cancel}>照合を中止</button>}
        <button onClick={() => edit(defaults)}>条件を戻す</button>
      </div>
      <p>{remote ? '照合時に条件をこの端末のサーバーに送ります。' : 'この画面は端末内で計算します。サーバー照合はローカル開発環境で使えます。'}検索語や伝票は設定に保存しません。</p>
    </section>
    <section className="st-result" aria-label="入金の集計">
      <div className="st-actions">
        <strong data-testid="settings-count">{result.rows.length} 件</strong>
        <strong data-testid="settings-total">{yen(result.total)}</strong>
        <button disabled={!result.rows.length} onClick={() => file(result.csv)}>全件 CSV</button>
        <button disabled={!result.rows.length} onClick={() => void copy()}>
          {presentation.includeHeaders ? '見出し付きで明細をコピー' : '明細をコピー'}
        </button>
      </div>
      <p role="status">{status}</p>
      <p>{result.rows.length ? result.states.map(item => item.state + ' ' + item.count + ' 件').join('　') : '該当する伝票はありません。'}</p>
      <p>先頭ゼロは CSV のまま保持しています。表計算ソフトで開く際は伝票番号を文字列に指定してください。</p>
      <TaibleGroup title="入金一覧" locale={jaJP} layout={layout} bodyScroll={bodyScroll} design={design}
        tables={[
          { ...readonly, id: 'receipts', title: '明細', controller: detail, columns, rows: result.rows, width: 950, height: 320, showRowNumbers, columnSizing },
          { ...readonly, id: 'states', title: '状態別内訳', controller: summary, columns: breakdown, rows: result.states, width: 390, height: 160, showRowNumbers, columnSizing },
        ]} />
    </section>
  </main>;
}
