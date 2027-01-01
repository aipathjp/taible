import { useEffect, useRef, useState } from 'react';
import {
  lookupMetricTerms, type AIClient, type MetricExecution, type MetricSelection, type MetricTerm,
} from '@ai-path/tb-ai';
import type { ImportFindingCode } from '@ai-path/tb-io';
import {
  choices, controls, dates, defaults, executionFor, metrics, qualityReview, type Criteria, type MetricResponse,
} from './metric-job';
import { sendMetricJob, supportsLocalApi } from './metric-runner';
import { formatMetric, MetricView, type CheckedDetail } from './MetricView';
import './metric-lab.css';

type Site = MetricExecution | 'auto';
const sites = { auto: '規模に合わせる', local: '手元', worker: '別スレッド', server: 'ローカル API' };
const captions: Record<string, string> = {
  ...Object.fromEntries([...metrics, ...dates].map(item => [item.id, item.label])),
  summary: '茶種 × 販路', detail: '明細番号 × 請求番号', top: '各軸の上位 5 組とその他',
  exclude: '除いて集計', zero: '0 として集計', reject: '集計を保留', year: '前年同月', month: '前月',
  halfAway: '四捨五入', halfEven: '偶数丸め', original: '原文を維持', correct: '2 行目を 1,200 円に補正',
  omit: '3 行目の重複候補を除く',
};
const rules: Record<string, string> = {
  sales: '円単位の整数を合計します。他通貨は換算せず集計から外します。',
  average: '明細金額の合計を対象件数で割り、最後に小数第 2 位まで丸めます。',
  lines: '明細を 1 行ずつ数えます。金額の空欄を含みます。',
  orders: '同じ受注番号を 1 件と数えます。合計は全明細から一意件数を求め直します。',
  priced: '空欄以外の円金額を数えます。金額 0 は入力済みです。',
  returns: '返品数の合計を販売数の合計で割り、百分率にします。販売数 0 のときは算出しません。',
};
const problems: Record<ImportFindingCode, string> = {
  header: '見出し不一致', missing: '金額が空欄', date: '無効な日付', duplicate: '受注番号の重複候補',
  leadingZero: '先頭ゼロを維持', numeric: '数値への変換候補', outlier: '上限 10,000 超', unit: 'JPY 以外', type: '型不一致',
};
type Result = Extract<MetricResponse, { kind: 'report' }> & { criteria: Criteria; site: MetricExecution };

function Quality({ criteria }: { criteria: Criteria }) {
  const review = qualityReview(criteria.quality);
  return <div className="ml-quality">
    <p>検査用の 5 行を含めて集計します。選択中の補正は集計を実行したときだけ反映し、元データは保持します。</p>
    <ul>{review.findings.map(({ row, col, code, suggested }, i) =>
      <li key={i}>{row + 1} 行目　{problems[code]}　{controls[row]![col] ?? '空欄'}
        {suggested !== undefined && ' → ' + suggested}</li>)}</ul>
    <p>補正 {review.corrected} 件 ・ 除外 {review.excluded} 行。未補正の文字金額は欠測扱い。無効日付は該当する日付軸で除外します。</p>
  </div>;
}

function Measurements({ results }: { results: Result[] }) {
  const active = results[0]!;
  return <details className="ml-panel">
    <summary>実行先別の計測結果　{sites[active.site]} {active.ms.toFixed(1)} ms</summary>
    <div className="ti-scroll" tabIndex={0}>
      <table className="ml-measures"><thead><tr>
        <th>実行先</th><th>対象月の値</th><th>処理時間</th><th>ヒープ差</th><th>元データの推定量</th>
      </tr></thead><tbody>
        {results.map(item => <tr key={item.site}>
          <th>{sites[item.site]}</th><td>{item.report.total.value ?? '—'}</td><td>{item.ms.toFixed(1)} ms</td>
          <td>{item.heapDelta === null ? '計測非対応' : (item.heapDelta / 1024).toFixed(1) + ' KiB'}</td>
          <td>{(item.estimatedBytes / 1024).toFixed(1)} KiB</td>
        </tr>)}
      </tbody></table>
    </div>
    <p>同一条件で最後に実行した値を比較します。時間は実行先でのデータ生成と集計の実測です。
      ヒープ差は実行前後の実測で、メモリ回収や同時処理によって変動します。元データ量は先頭 128 行の JSON のバイト数から推定しています。</p>
  </details>;
}

export function MetricLab({ client }: { client?: AIClient }) {
  const [draft, setDraft] = useState(defaults);
  const [text, setText] = useState('');
  const [preferred, setPreferred] = useState<Site>('auto');
  const [api, setApi] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [detail, setDetail] = useState<CheckedDetail>();
  const [blocked, setBlocked] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  const current = results[0];
  const site = executionFor(draft, preferred);
  const unavailable = !api && site === 'server';
  const matches = text.trim() ? lookupMetricTerms<MetricTerm>([...metrics, ...dates], text) : [];

  const stop = () => {
    pending.current?.abort();
    setBusy(false);
    setNotice('処理を中止しました。前回の集計結果は保持しています。');
  };
  const run = async (criteria: Criteria, where: MetricExecution, selection?: MetricSelection) => {
    pending.current?.abort();
    const task = new AbortController();
    pending.current = task;
    setBusy(true);
    setNotice('');
    setBlocked(undefined);
    setDetail(undefined);
    const timeout = window.setTimeout(() => {
      task.abort();
      setBusy(false);
      setNotice('処理時間の上限です。対象を減らして再実行してください。');
    }, 15_000);
    try {
      const item = selection && current ? {
        revision: current.report.revision, accessVersion: current.report.accessVersion, selection, revoked,
      } : undefined;
      const response = await sendMetricJob({ criteria, detail: item }, where, task.signal);
      if (task.signal.aborted) return;
      if (response.kind === 'denied') setNotice('閲覧権限またはデータ版を確認できません。取引明細は表示しません。');
      else if (response.kind === 'detail') setDetail({ ...response.detail, selection: selection! });
      else {
        const next = { ...response, criteria, site: where };
        if (response.report.plan.exceeded.length) setBlocked(next);
        else setResults(previous => [next, ...previous.filter(old =>
          old.site !== where && old.report.revision === response.report.revision)]);
      }
    } catch {
      if (!task.signal.aborted) setNotice('集計を完了できませんでした。直前の結果を保ち、明細を閉じました。');
    } finally {
      window.clearTimeout(timeout);
      if (!task.signal.aborted) setBusy(false);
    }
  };
  useEffect(() => {
    setApi(supportsLocalApi());
    void run(defaults, 'local');
    return () => pending.current?.abort();
  }, []);

  const choose = (key: keyof Criteria, label: string, suffix = '') => <label>{label}
    <select value={draft[key]} onChange={event => {
      const value = choices[key].find(option => String(option) === event.target.value);
      setDraft({ ...draft, [key]: value });
      setBlocked(undefined);
    }}>
      {choices[key].map(value => <option key={value} value={value}>
        {captions[value] ?? value.toLocaleString('ja-JP')}{suffix}
      </option>)}
    </select>
  </label>;
  const reduce = (shape: 'summary' | 'top') => {
    const next = { ...draft, shape };
    setDraft(next);
    void run(next, site);
  };
  const active = current?.report;
  const term = metrics.find(m => m.id === draft.metric)!;
  const count = ['rows', 'distinct', 'nonEmpty'].includes(term.aggregation);

  return <section className="ml" aria-label="指標の検証">
    <fieldset className="ml-form" disabled={busy}>
      <div className="ml-fields">
        {choose('metric', '指標')}{choose('date', '日付の基準')}{choose('month', '対象月')}
        {choose('area', '対象地域')}{choose('shape', '集計軸')}{choose('size', '元データ', ' 行')}
      </div>
      <p className="ml-rule">{rules[draft.metric]} 小計行と閲覧範囲外の取引は最初に除外します。</p>
      <div className="ml-extras">
        <details>
          <summary>指標辞書と計算条件</summary>
          <label>用語を検索　<input value={text} placeholder="件数、日付、金額" onChange={e => setText(e.target.value)} /></label>
          {text.trim() && <div className="ml-candidates">
            <span>{matches.length > 1 ? '候補から選択してください' : matches.length ? '登録済みの用語' : '該当なし'}</span>
            {matches.map(match => <button key={match.id} className="ti-secondary" onClick={() => {
              setDraft({ ...draft, [dates.some(date => date.id === match.id) ? 'date' : 'metric']: match.id });
              setText('');
            }}>{match.label}</button>)}
          </div>}
          <div className="ml-fields">
            {choose('base', '比較先')}{choose('window', '移動平均', ' か月')}{choose('fiscal', '年度の開始', ' 月')}
            {!count && choose('missing', '欠測の扱い')}{choose('rounding', '端数処理')}
          </div>
          <p>{term.label}　単位は{term.unit}。{term.type === 'minorUnits' ? '金額は最小通貨単位の整数です。' :
            term.type === 'code' ? '同じ見た目の数値と文字列を区別します。' : '数量は整数です。'}
            移動平均は確定済みの月別値の平均、年度累計は期間内の明細から再計算した値です。増減率は基準との差を基準値で割り、基準値が 0 の場合は算出しません。</p>
        </details>
        <details>
          <summary>データ品質と補正案</summary>
          {choose('quality', '検査行の扱い')}
          <Quality criteria={draft} />
        </details>
      </div>
    </fieldset>
    <div className="ml-actions">
      <label>実行先 <select disabled={busy} value={preferred} onChange={e => setPreferred(e.target.value as Site)}>
        {Object.entries(sites).map(([key, name]) => <option key={key} value={key} disabled={!api && key === 'server'}>{name}</option>)}
      </select></label>
      <button disabled={busy || unavailable} className="ti-primary" onClick={() => void run(draft, site)}>
        {busy ? '処理中…' : sites[site] + 'で集計'}
      </button>
      {busy && <button className="ti-secondary" onClick={stop}>処理を中止</button>}
      <span>自動選択は 5,000 行まで手元、10 万行まで別スレッド、それ以上は API で集計します。</span>
    </div>
    {!api && <p>この環境では手元と別スレッドを利用できます。API はローカルの Next.js 画面専用です。</p>}
    {unavailable && <p role="alert">この規模には API が必要です。元データの行数を減らしてください。</p>}
    {notice && <p className="ml-warning" role="alert">{notice}</p>}
    {blocked && <div role="alert" className="ml-warning">
      <strong>{blocked.report.plan.rowGroups.toLocaleString('ja-JP')} 行軸 × {blocked.report.plan.columnGroups.toLocaleString('ja-JP')} 列軸
        で {blocked.report.plan.intersections.toLocaleString('ja-JP')} 交点になるため作成を止めました。</strong>
      <p>各軸 10 組・64 交点が上限です。前回の集計結果を残しています。</p>
      <button className="ti-secondary" onClick={() => reduce('top')}>上位 5 組とその他で再集計</button>
      <button className="ti-secondary" onClick={() => reduce('summary')}>茶種と販路に戻して再集計</button>
    </div>}
    {current && active && <section aria-label="確定した集計結果">
      <div className="ti-heading ml-result">
        <h2>{active.query.metric.label}　{active.query.period.month}</h2>
        <span>{sites[current.site]} ・ {active.query.period.axis.label} ・ {current.criteria.area} ・ {captions[current.criteria.quality]}</span>
      </div>
      <p>実行した条件　{captions[current.criteria.shape]} ・ 欠測は{captions[active.query.metric.missing]} ・
        {captions[current.criteria.rounding]} ・ {active.query.period.closedThrough} まで締め済み</p>
      {JSON.stringify(current.criteria) !== JSON.stringify(draft) &&
        <p className="ml-unapplied">設定の変更は未反映です。以下は前回の集計結果です。</p>}
      {current.before && <p className="ml-change">
        原文での集計 {current.before.records} 行・{formatMetric(current.before, active.query.metric.unit)} →
        今回 {active.total.records} 行・{formatMetric(active.total, active.query.metric.unit)}
      </p>}
      <MetricView key={active.revision} report={active} detail={detail} disabled={busy}
        inspect={position => void run(current.criteria, current.site, position)} client={client} />
      <label className="ml-revoke"><input type="checkbox" checked={revoked} onChange={event => {
        if (busy) stop();
        setRevoked(event.target.checked);
        setDetail(undefined);
        setNotice('');
      }} /> 明細の閲覧権限を停止して試す</label>
      <Measurements results={results} />
    </section>}
  </section>;
}
