import { useState } from 'react';
import { columnIndexToLabel } from '@ai-path/tb-core';
import type { ImportMatrix } from '@ai-path/tb-io';
import { runJob, useJob } from './useJob';

export function SnapshotTools({ sample }: { sample: ImportMatrix }) {
  const [large, setLarge] = useState(false);
  const [expression, setExpression] = useState('=SUM(C2:C4)');
  const [pattern, setPattern] = useState('Tokyo');
  const [regex, setRegex] = useState(false);
  const [limit, setLimit] = useState(200_000);
  const [timeout, setTimeoutMs] = useState(5000);
  const [calculation, setCalculation] = useState('');
  const [matches, setMatches] = useState('');
  const job = useJob();
  const source = large ? 'generated' : sample;

  const calculate = () => job.start(async signal => {
    const result = await runJob({ kind: 'calculate', expression, source, limit }, signal, timeout);
    if (result.error) return '数式エラー ' + result.error;
    return '計算結果 ' + String(result.value ?? '空欄') + '（参照 ' + result.edges + '・読取 ' + result.visits + ' セル）';
  }, setCalculation);
  const search = () => job.start(async signal => {
    const result = await runJob({ kind: 'search', source, pattern, regex, limit }, signal, timeout);
    const addresses = result.slice(0, 12).map(({ row, col }) => columnIndexToLabel(col) + (row + 1));
    return '検索結果 ' + result.length + ' 件　' + addresses.join('、') + (result.length > 12 ? ' ほか' : '');
  }, setMatches);

  return <section className="io-wide" aria-label="計算と検索">
    <h2>別スレッドで計算・検索</h2>
    <p>対象は見出しを含むサンプルです。取り込んだファイルは使いません。中止や上限超過時は直前の結果を残します。</p>
    <div className="io-actions">
      <label>対象 <select disabled={job.busy} value={large ? 'large' : 'small'} onChange={event => {
        const large = event.target.value === 'large';
        setLarge(large);
        setExpression(large ? '=SUM(C2:C50001)' : '=SUM(C2:C4)');
        setPattern(large ? 'Item-50000' : 'Tokyo');
        setCalculation('');
        setMatches('');
        job.cancel(true);
      }}>
        <option value="small">売上サンプル 3 行</option>
        <option value="large">連番 50,000 行</option>
      </select></label>
      <label>読取上限 <select disabled={job.busy} value={limit} onChange={e => setLimit(Number(e.target.value))}>
        {[10, 10_000, 200_000].map(n => <option key={n} value={n}>{n.toLocaleString('ja-JP')} セル</option>)}
      </select></label>
      <label>制限時間 <select disabled={job.busy} value={timeout} onChange={e => setTimeoutMs(Number(e.target.value))}>
        {[1, 1000, 5000, 15000].map(n => <option key={n} value={n}>{n} ms</option>)}
      </select></label>
      {job.busy && <button onClick={() => job.cancel()}>処理を中止</button>}
    </div>
    <div className="io-jobs">
      <div>
        <div className="io-actions">
          <input aria-label="計算式" disabled={job.busy} value={expression} onChange={e => setExpression(e.target.value)} />
          <button disabled={job.busy || !expression} onClick={calculate}>計算する</button>
        </div>
        <p className="io-hint">数値・四則演算・SUM・AVERAGE・SEQUENCE など。範囲や配列は先頭値を表示します。</p>
        <strong aria-live="polite">{calculation}</strong>
      </div>
      <div>
        <div className="io-actions">
          <input aria-label="検索語" disabled={job.busy} value={pattern} onChange={e => setPattern(e.target.value)} />
          <button disabled={job.busy || !pattern} onClick={search}>検索する</button>
        </div>
        <label><input type="checkbox" disabled={job.busy} checked={regex} onChange={e => setRegex(e.target.checked)} /> 正規表現を使う</label>
        <p className="io-hint">最大 1,000 件。先頭 12 件のセル位置を表示します。</p>
        <strong aria-live="polite">{matches}</strong>
      </div>
    </div>
    {job.busy && <p aria-live="polite">実行中…</p>}
    {job.error && <p role="alert">{job.error}</p>}
  </section>;
}
