import { useState } from 'react';
import { columnIndexToLabel } from '@ai-path/tb-core';
import {
  jsonToMatrix, matrixToJson, matrixToXlsx, planLocalImport,
  type ImportColumn, type ImportFindingCode, type ImportReviewOptions,
  type InspectedWorkbook, type LocalImportTarget, type XlsxDiagnosticCode,
} from '@ai-path/tb-io';
import { limits } from './jobs';
import { JobNotice, runJob, tooLarge, useJob } from './useJob';

const sales: ImportColumn[] = [
  { header: 'Item', type: 'identifier', required: true, unique: true },
  { header: 'Region', type: 'text', required: true },
  { header: 'Amount', type: 'number', totalUnit: { col: 4, value: 'JPY' }, minimum: -10_000, maximum: 10_000, required: true },
  { header: 'Date', type: 'date' }, { header: 'Unit', type: 'text', unit: 'JPY' },
];
const sample = () => matrixToXlsx([
  sales.map(c => c.header),
  ['001', 'Tokyo', '１,２００', '2024-02-29', 'JPY'],
  ['001', 'Osaka', -880, '2025-02-29', 'JPY'],
  ['003', null, 12000, '2025-03-04', 'USD'],
], 'Sales');

const descriptions: Record<XlsxDiagnosticCode | ImportFindingCode, string> = {
  cachedFormula: '数式の保存値を使用', uncachedFormula: '保存値のない数式は空欄', external: '外部参照は取得しません',
  missingSheet: '未取得のシート', missingAddress: '位置のないセル', missingString: '共有文字列の欠落',
  duplicateAddress: 'セルの重複', merge: '結合は展開しません', unsupported: '未対応の形式・要素',
  precision: '元の数字を文字列で保持', invalidNumber: '不正な数値を文字列で保持', styledNumber: '書式を外した値',
  header: '見出しのずれ', missing: '必須値の欠落', duplicate: '重複候補', leadingZero: '先頭ゼロを保持',
  unit: '単位が JPY と不一致', date: '日付を確認', type: '列の型と不一致',
  outlier: '金額が ±10,000 の範囲外', numeric: '数値への変換候補',
};
const typeLabels = { string: '文字', number: '数値', boolean: '真偽', mixed: '混在', empty: '空欄' };
const key = 'taible:export:approved-sheet:v1';
const target: LocalImportTarget = {
  read() {
    const text = sessionStorage.getItem(key);
    return text === null ? [] : jsonToMatrix(text);
  },
  write(rows) { sessionStorage.setItem(key, matrixToJson(rows)); },
};
const address = (row: number, col: number) => columnIndexToLabel(col) + (row + 1);
const shorten = (text: string) => text.length > 120 ? text.slice(0, 120) + '…' : text;

async function stage(book: InspectedWorkbook, index: number, options: ImportReviewOptions, signal: AbortSignal) {
  const sheet = book.sheets[index];
  if (!sheet) throw new JobNotice('表示できるシートがありません。');
  const review = await runJob({ kind: 'review', rows: sheet.rows, options }, signal);
  let plan: ReturnType<typeof planLocalImport> | undefined;
  try { plan = planLocalImport(review.rows, target); }
  catch { /* Read-only review remains available if tab storage is disabled or malformed. */ }
  return { book, index, sheet, options, review, plan };
}
type Stage = Awaited<ReturnType<typeof stage>>;

function Findings({ state, revise, locked }: {
  state: Stage;
  revise: (options: ImportReviewOptions) => void;
  locked: boolean;
}) {
  const { book, index, sheet, review, options } = state;
  const { excludeRows = [], corrections = [] } = options;
  const exclude = (row: number) => revise({
    ...options, corrections: corrections.filter(item => item.row !== row),
    excludeRows: excludeRows.includes(row) ? excludeRows.filter(n => n !== row) : [...excludeRows, row],
  });
  const totals = review.totals[0];
  const warnings = book.diagnostics.filter(d => d.sheet === index || d.sheet === undefined);
  return <>
    <p className="io-hint">
      日付基準 {book.dateSystem} 年。日付の連番は数値のままです。<br />
      列の型（見出しを除く）　{review.types.map((type, i) => columnIndexToLabel(i) + ' ' + typeLabels[type]).join(' ・ ')}
    </p>
    <label className="io-check"><input type="checkbox" checked={!!options.columns} disabled={locked}
      onChange={e => revise({ columns: e.target.checked ? sales : undefined })} />
      売上の列定義と照合（Item・Region・Amount・Date・Unit）
    </label>
    <p><strong>ブックの注意点 {book.totalDiagnostics} 件 ・ このシートの検査 {review.totalFindings} 件</strong></p>
    {(book.totalDiagnostics > book.diagnostics.length || review.totalFindings > review.findings.length) &&
      <p>位置は各検査の先頭 200 件までです。シートを分けて再確認してください。</p>}
    {book.totalDiagnostics > 0 && <p className="io-hint">
      {Object.entries(book.counts).map(([code, count]) => descriptions[code as XlsxDiagnosticCode] + ' ' + count + '件').join(' ・ ')}
    </p>}
    {(warnings.length > 0 || review.findings.length > 0) && <ul tabIndex={0} className="io-findings" aria-label="確認事項">
      {warnings.map((d, i) => <li key={i}>
        {d.row !== undefined && d.col !== undefined ? address(d.row, d.col) : '全体'}　{descriptions[d.code]}
      </li>)}
      {review.findings.map(({ code, row, col, suggested }, i) => {
        const at = address(row, col);
        const excluded = excludeRows.includes(row);
        const chosen = corrections.some(item => item.row === row && item.col === col);
        const first = review.findings.findIndex(finding => finding.row === row) === i;
        return <li key={'r' + i}>
          <span><b>{at}</b>　{descriptions[code]}　{shorten(String(sheet.rows[row]?.[col] ?? ''))}</span>
          {suggested !== undefined && <label><input type="checkbox" disabled={locked || excluded}
            aria-label={at + ' を数値に補正'} checked={chosen} onChange={() => revise({
              ...options, corrections: chosen ? corrections.filter(item => item.row !== row || item.col !== col) :
                [...corrections, { row, col }],
            })} /> → {suggested} に補正</label>}
          {row > 0 && first && <label><input type="checkbox" disabled={locked} checked={excluded}
            onChange={() => exclude(row)} /> {row + 1} 行目を除外</label>}
        </li>;
      })}
    </ul>}
    <div className="io-report" aria-live="polite">
      <strong>取込前 {sheet.rows.length} 行 → 取込案 {review.rows.length} 行</strong>（見出しを含む）<br />
      補正 {review.corrected} 件 ・ 除外 {review.excluded} 行
      {totals && <div>JPY の数値合計　{totals.before ?? '—'} → {totals.after ?? '—'}（他の単位は集計対象外）</div>}
      {state.plan ? <>前回保存 {state.plan.previousRows} 行 ・ 差分 {state.plan.changedCells} セル</> :
        'このタブの保存先を確認できません。表示と検査だけ利用できます。'}
    </div>
  </>;
}

export function WorkbookPreview() {
  const job = useJob();
  const [state, setState] = useState<Stage>();
  const [notice, setNotice] = useState('');
  const [verified, setVerified] = useState(false);
  const clear = () => {
    job.cancel(true);
    setState(undefined);
    setNotice('');
    setVerified(false);
  };
  const inspect = (file?: File) => {
    clear();
    void job.start(async signal => {
      if (file && file.size > limits.maxInputBytes) throw new JobNotice(tooLarge + '（maxInputBytes）');
      const bytes = file ? new Uint8Array(await file.arrayBuffer()) : sample();
      const book = await runJob({ kind: 'inspect', bytes }, signal);
      return stage(book, 0, file ? {} : { columns: sales }, signal);
    }, setState);
  };
  const revise = (index: number, options: ImportReviewOptions) => {
    setNotice('');
    setVerified(false);
    void job.start(signal => stage(state!.book, index, options, signal), setState);
  };
  const approve = () => {
    if (!state?.plan) return;
    try {
      const result = state.plan.confirm();
      setVerified(result === 'verified');
      setNotice(result === 'verified' ? '保存後に ' + state.review.rows.length + ' 行と全セルの値を照合しました。' :
        result === 'unverified' ? '保存後に値の一致を確認できません。再保存する前に内容を確認してください。' :
          '保存先か取込案が変わりました。もう一度プレビューを確認してください。');
    } catch {
      setNotice('保存を確認できませんでした。タブの保存容量と設定をご確認ください。');
    }
  };

  return <section aria-label="取込の確認">
    <h2>手元の XLSX を確認</h2>
    <p>ファイルをブラウザ内の別スレッドで読み取ります。数式は再計算せず、保存済みの値だけを表示します。外部参照は取得しません。</p>
    <div className="io-actions">
      <label className="io-file">XLSX を選択
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) inspect(file);
          }} />
      </label>
      <button onClick={() => inspect()}>検査用サンプル</button>
      {job.busy && <button onClick={() => job.cancel()}>読み込みを中止</button>}
      {(state || job.busy || job.error) && <button onClick={clear}>クリア</button>}
    </div>
    <p className="io-hint">最大 4 MiB・20 シート・10,000 行 × 200 列の範囲で合計 10 万セル。展開後 16 MiB、文字列合計 2,097,152 文字、各処理 10 秒まで。</p>
    {job.busy && <p aria-live="polite">読み込み中…</p>}
    {job.error && <p role="alert">{job.error}</p>}
    {state && <>
      <div className="io-actions">
        <select aria-label="表示シート" value={state.index} disabled={job.busy}
          onChange={e => revise(Number(e.target.value), {})}>
          {state.book.sheets.map((sheet, i) =>
            <option key={i} value={i}>{shorten(sheet.name) || 'Sheet ' + (i + 1)}</option>)}
        </select>
        <strong role="status">{state.sheet.rows.length} 行 × {state.sheet.rows[0]?.length ?? 0} 列</strong>
      </div>
      {state.sheet.rows.length > 0 ? <>
        <p className="io-hint">先頭 8 行 × 6 列、各セルは 120 文字まで。横にスクロールできます。印刷も同じ範囲です。</p>
        <div className="io-window" hidden={job.busy}><table aria-label="XLSX プレビュー"><tbody>
          {state.review.rows.slice(0, 8).map((line, i) => <tr key={i}>
            {line.slice(0, 6).map((value, j) => <td key={j}>{shorten(String(value ?? ''))}</td>)}
          </tr>)}
        </tbody></table></div>
      </> : <p>空のシートです。</p>}
      <Findings state={state} revise={options => revise(state.index, options)} locked={job.busy} />
      {state.sheet.rows.length > 0 && <>
        <p className="io-hint">承認すると、このシートの取込案でタブ内の前回保存分を置き換えます。タブを閉じると保存内容は消えます。クリアはプレビューだけを閉じます。</p>
        <div className="io-actions">
          <button disabled={job.busy || !state.plan || !!notice || !!job.error} onClick={approve}>承認してタブに保存</button>
          <button disabled={job.busy} onClick={() => window.print()}>確認内容を印刷</button>
          {((notice && !verified) || job.error) && <button onClick={() => revise(state.index, state.options)}>再確認</button>}
        </div>
        {notice && <p aria-live="polite" className={verified ? 'io-success' : undefined}>{notice}</p>}
      </>}
    </>}
  </section>;
}
