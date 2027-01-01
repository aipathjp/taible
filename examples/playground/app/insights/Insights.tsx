'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { AIClient, TableSettings } from '@ai-path/tb-ai';
import { toClipboardText } from '@ai-path/tb-core';
import { tablePresentation, useDesignTheme } from '@ai-path/tb-react';
import { amount, Breakdown, selectionLabel, type Selection } from './Breakdown';
import { Evidence, type DetailOrder } from './Evidence';
import { ProposalDialog, type Editor } from './ProposalDialog';
import { analyze, areas, channels, darkAccents, initial, metric, number, sales, saleView, scope, unit } from './model';
import { MetricLab } from './MetricLab';
import './insights.css';

const empty = { area: '', channel: '', tea: '' };

/** Inject an application-owned client to opt in. The standalone example never makes model calls. */
export function Insights({ client }: { client?: AIClient }) {
  const [settings, setSettings] = useState(initial);
  const [lab, setLab] = useState(false);
  const order = useRef<DetailOrder>([]);
  const [history, setHistory] = useState<{ settings: TableSettings; order: DetailOrder }[]>([]);
  const [editor, setEditor] = useState<Editor>();
  const [filter, setFilter] = useState(empty);
  const [selected, setSelected] = useState<Selection>({});
  const [message, setMessage] = useState('');
  const plan = settings.analysis!;
  const base = useMemo(() => tablePresentation(settings, scope.columns, scope.choices.viewPreset), [settings]);
  const theme = useDesignTheme(base.design);
  const presentation = useMemo(() => theme.activeBorder === '#ffffff'
    ? { ...base, design: { ...base.design, accent: darkAccents[settings.accent!] } } : base, [base, theme, settings]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);
  const population = useMemo(() => sales.filter(record =>
    (!filter.area || record.area === filter.area) && (!filter.channel || record.channel === filter.channel)
    && record.tea.includes(filter.tea.trim())
  ), [filter]);
  const { rows: filtered, caption } = useMemo(() =>
    saleView(population, presentation.viewPreset), [population, presentation.viewPreset]);
  const report = useMemo(() => analyze(filtered, plan), [filtered, plan]);
  const evidence = useMemo(() => report.details(selected.row, selected.col)
    .map(index => filtered[index]!), [filtered, selected, report]);

  function select(next: Selection) {
    setMessage('');
    setSelected(next);
  }
  function narrow(next: typeof filter) {
    setFilter(next);
    select({});
  }
  function show(next: TableSettings, previousOrder: DetailOrder = []) {
    if (next.viewPreset !== settings.viewPreset) order.current = previousOrder;
    // Keep the current drill-down, visible rows and sort order for layout changes.
    if (next.viewPreset === settings.viewPreset && JSON.stringify(next.analysis) === JSON.stringify(plan)) {
      setSettings({ ...next, analysis: plan });
    } else {
      setSettings(next);
      select({});
    }
  }
  function apply(next: TableSettings) {
    setHistory([...history.slice(-9), { settings, order: order.current }]);
    show(next);
    setEditor(undefined);
    setMessage('変更を適用しました。');
  }
  function undo() {
    const previous = history[history.length - 1]!;
    show(previous.settings, previous.order);
    setHistory(history.slice(0, -1));
    setMessage('ひとつ前の設定に戻しました。');
  }

  async function copy(matrix: string[][]) {
    const rows = presentation.includeHeaders ? matrix : matrix.slice(1);
    // Use the same visible strings and order as the grids and matrix.
    const text = toClipboardText(rows);
    try {
      await navigator.clipboard.writeText(text);
      setMessage('表示値を' + (presentation.includeHeaders ? '見出し付きで' : '') + 'コピーしました。');
    } catch {
      setMessage('コピーできませんでした。ブラウザのクリップボード権限を確認してください。');
    }
  }

  return <main lang="ja" className="ti-report" style={{
    '--ti-ink': theme.textColor, '--ti-accent': presentation.design.accent, '--ti-paper': theme.background,
    '--ti-subtle': theme.headerBackground, '--ti-rule': theme.gridLineColor,
    '--ti-font': theme.fontFamily, '--ti-size': theme.fontSize + 'px',
    '--ti-height': Math.max(38, theme.defaultRowHeight + 9) + 'px',
  } as CSSProperties}>
    <div className="ti-inner">
      <header className="ti-header">
        <div className="ti-name">
          <svg width="44" height="44" viewBox="0 0 48 48" fill="none" aria-hidden="true">
            <path d="M8 31C5 15 18 8 41 5c-1 21-10 34-27 33 11-5 17-14 20-21C23 28 15 29 8 31Z" fill="currentColor"/>
            <path d="M5 42c3-6 7-9 17-15" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>
          </svg>
          <div>{lab ? <><h1>集計の定義と根拠</h1><p>日本茶の販売記録　検証用の合成データ</p></> :
            <><h1>日本茶の販売分析</h1><p>2026年4月〜6月　サンプル取引 {sales.length}件</p></>}</div>
        </div>
        <div className="ti-tools">
          {lab ? <button className="ti-secondary" onClick={() => setLab(false)}>販売分析に戻る</button> : <>
          <button className="ti-secondary" onClick={() => { setLab(true); setMessage(''); }}>指標と根拠</button>
          {history.length > 0 && <button className="ti-quiet" onClick={undo}>元に戻す</button>}
          <button className="ti-secondary" disabled={!population.length} onClick={() => setEditor('examples')}>設定例</button>
          <button className="ti-secondary" disabled={!population.length} onClick={() => setEditor('json')}>提案JSON</button>
          <button className="ti-primary" disabled={!population.length} onClick={() => setEditor('settings')}>
            <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M2 6h4m5 0h7M2 14h8m5 0h3"/><circle cx="8.5" cy="6" r="2.5"/><circle cx="12.5" cy="14" r="2.5"/>
            </svg>分析設定
          </button>
          </>}
        </div>
      </header>
      {lab ? <MetricLab client={client} /> : <>
      <div className="ti-filter" role="group" aria-label="取引の絞り込み">
        <label>地域
          <select value={filter.area} onChange={event => narrow({ ...filter, area: event.target.value })}>
            <option value="">すべて</option>{areas.map(area => <option key={area}>{area}</option>)}
          </select>
        </label>
        <label>販路
          <select value={filter.channel} onChange={event => narrow({ ...filter, channel: event.target.value })}>
            <option value="">すべて</option>{channels.map(channel => <option key={channel}>{channel}</option>)}
          </select>
        </label>
        <label>茶種
          <input type="search" value={filter.tea} placeholder="茶種を検索"
            onChange={event => narrow({ ...filter, tea: event.target.value })} />
        </label>
        {filtered.length > 0 && (filter.area || filter.channel || filter.tea) &&
          <button className="ti-quiet" onClick={() => narrow(empty)}>絞り込みを解除</button>}
      </div>
      <section aria-label="集計対象" className="ti-subset">
        <strong>{presentation.viewPreset}</strong>
        <span>{caption}</span>
        <button className="ti-quiet" disabled={!population.length} onClick={() => setEditor('settings')}>表示条件を変更</button>
      </section>
      {!filtered.length ? <section className="ti-empty">
        <h2>条件に合う取引がありません</h2>
        <p>{population.length ? '表示条件を「全件」に変えると、絞り込んだ取引をすべて確認できます。'
          : '絞り込みを解除すると集計と設定を再開できます。'}</p>
        <button className="ti-primary" onClick={() => narrow(empty)}>絞り込みを解除</button>
      </section> : <>
        <div className="ti-summary">
          <div>
            <span>{metric(plan)}{plan.agg !== 'count' && '　' + filtered.length + '件'}</span>
            <strong>{number(report.pivot.grandTotal)}<small>{unit(plan)}</small></strong>
          </div>
          <p>表の数値や棒グラフを選ぶと、下の明細で内訳を確認できます。</p>
        </div>
        <Breakdown report={report} selected={selected} plan={plan} select={select} copy={copy} />
        <Evidence key={presentation.viewPreset} order={order} presentation={presentation} plan={plan} rows={evidence} selected={selectionLabel(report, selected)}
          total={amount(report, selected)} copy={copy} clear={() => select({})} />
      </>}
      </>}
      {editor && <ProposalDialog current={settings} editor={editor} client={client}
        viewCaption={name => saleView(population, name).caption}
        close={() => setEditor(undefined)} apply={apply} />}
      {message && <div className="ti-notice" role="status">{message}
        <button aria-label="通知を閉じる" onClick={() => setMessage('')}>×</button>
      </div>}
    </div>
  </main>;
}
