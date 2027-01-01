import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  ClipboardLimitError, normalizeRange, parseClipboard, toA1,
  type CellAddress, type ClipboardLimits,
} from '@ai-path/tb-core';
import type {
  GridController, PasteCorrection, PastePlan, PastePreviewCell, PasteStatus,
} from '@ai-path/tb-react';

const limits: Record<keyof ClipboardLimits, string> = {
  maxRows: '行数', maxColumns: '列数', maxCells: 'セル数', maxCellChars: '1セルの文字数',
  maxChars: '合計文字数', maxInputBytes: '受信バイト数', maxBytes: '展開後のバイト数',
};
const labels: Record<PasteStatus, string> = {
  change: '変更', clear: 'クリア', same: '同じ値を保持', ignored: '空欄を無視', warning: '高単価',
  protected: '保護されたセル', outside: '範囲外', choose: '同名の候補', invalid: '入力を修正', failed: '確認に失敗',
};
const hints: Record<number, string> = {
  0: '上質紙・厚紙・透明シート', 1: '0〜1,000 の整数', 2: '0 以上の数値',
};
const example = '上質紙\t３\t6500\n上質紙\t-1\t890';
const batchCells = 8;
interface Batch {
  matrix: string[][];
  start: CellAddress;
  revision: number;
}

export interface ReviewHandle {
  preview: (matrix: string[][]) => void;
  failed: (error?: ClipboardLimitError) => void;
}

export const Review = forwardRef<ReviewHandle, { grid: GridController }>(function Review({ grid }, ref) {
  const [input, setInput] = useState('');
  const [skip, setSkip] = useState(false);
  const [partial, setPartial] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<PastePlan>();
  const [remaining, setRemaining] = useState<Batch>();
  const [split, setSplit] = useState<Batch>();
  const [fixes, setFixes] = useState<Record<string, PasteCorrection>>({});
  const [message, setMessage] = useState('');
  const request = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const bounds = normalizeRange(grid.selection.getSelectionBounds());
  const start = { row: bounds.top, col: bounds.left };

  useEffect(() => () => { request.current++; grid.cancelPastePlan(); }, [grid]);

  function reset(note = '') {
    request.current++;
    grid.cancelPastePlan();
    setBusy(false);
    setPlan(undefined);
    setRemaining(undefined);
    setSplit(undefined);
    setFixes({});
    setMessage(note);
  }

  function failed(error?: unknown) {
    reset(error instanceof ClipboardLimitError
      ? limits[error.limit] + 'の上限は ' + error.maximum + ' です。1セル200文字以内、8列までの行単位に分けて再開してください。'
      : '貼り付け先か入力が変わりました。対象を選び直して再確認してください。');
  }

  async function inspect(task: Promise<PastePlan>, note = '') {
    const run = ++request.current;
    setBusy(true);
    setMessage('入力を確認中…');
    setPlan(undefined);
    setConfirmed(false);
    setFixes({});
    try {
      const result = await task;
      if (request.current !== run) return;
      setBusy(false);
      setPlan(result);
      setMessage(note);
    } catch (error) {
      if (request.current === run) failed(error);
    }
  }

  function previewBatch(batch: Batch, grouped: boolean) {
    const { start, matrix, revision } = batch;
    if (revision !== grid.dataRevision) return failed();
    const width = Math.max(1, ...matrix.map(row => row.length));
    const count = grouped ? Math.floor(batchCells / width) : matrix.length;
    setSplit(undefined);
    setRemaining(count < matrix.length
      ? { matrix: matrix.slice(count), start: { ...start, row: start.row + count }, revision } : undefined);
    void inspect(grid.planPaste(matrix.slice(0, count), { start, blank: skip ? 'skip' : 'clear' }));
  }

  function preview(matrix: string[][], target = start) {
    reset();
    setPartial(false);
    const batch = { matrix, start: target, revision: grid.dataRevision };
    if (matrix.reduce((total, row) => total + row.length, 0) > batchCells) setSplit(batch);
    else previewBatch(batch, false);
  }

  useImperativeHandle(ref, () => ({
    preview(matrix) {
      setInput('');
      preview(matrix);
      panel.current?.scrollIntoView({ block: 'nearest' });
    },
    failed,
  }));

  function reviewInput() {
    try {
      preview(input === '' ? [['']] : parseClipboard({ text: input }, { limits: grid.clipboardLimits }));
    } catch (error) {
      failed(error);
    }
  }

  function apply(current: PastePlan) {
    const result = grid.applyPastePlan(current, { partial, acceptWarnings: confirmed });
    if (result.status !== 'applied') return failed();
    const note = result.applied + '件を反映しました。';
    setPlan(undefined);
    if (remaining) setRemaining({ ...remaining, revision: grid.dataRevision });
    if (result.remaining) void inspect(grid.retryPaste(current), note + '未反映のセルを再確認してください。');
    else setMessage(note);
  }

  function correction(cell: PastePreviewCell) {
    const { row, col } = cell;
    const id = toA1(cell);
    const update = (change: Omit<PasteCorrection, 'row' | 'col'>) =>
      setFixes({ ...fixes, [id]: { row, col, ...change } });
    if (cell.choices) return (
      <select aria-label={id + ' の候補'} value={fixes[id]?.choice ?? ''}
        onChange={e => update({ choice: e.target.value === '' ? undefined : Number(e.target.value) })}>
        <option value="">候補を選択</option>
        {cell.choices.map((label, index) => <option key={index} value={index}>{label}</option>)}
      </select>
    );
    if (cell.status === 'invalid') return (
      <label>{hints[grid.getPhysicalCol(col)]}
        <input aria-label={id + ' の修正'} value={fixes[id]?.text ?? cell.input} onChange={e => update({ text: e.target.value })} />
      </label>
    );
    if (cell.resolvedChoice) return cell.resolvedChoice;
    if (cell.status === 'warning') return '5,000 円超';
    if (cell.status === 'clear') return grid.getPhysicalCol(col) === 1 ? '0 を保存' :
      grid.getPhysicalCol(col) === 4 ? '空文字を保存' : '値を消去';
    return null;
  }

  const changed = Object.keys(fixes).length > 0;
  const occupied = busy || !!(plan || split || remaining);
  return (
    <section aria-labelledby="review-title" ref={panel}>
      <h2 id="review-title">入力と貼り付け</h2>
      <p>表に直接貼り付けるか、下欄に入力してください。反映前に変更内容を確認できます。</p>
      <textarea aria-label="貼り付ける値" value={input} rows={2} placeholder="例　厚紙　　3　　890（区切りはタブ）"
        onChange={e => { reset(); setInput(e.target.value); }} />
      <div className="entry-tools">
        <button type="button" className="entry-action" onClick={reviewInput}>貼り付けを確認</button>
        <span>開始位置 {toA1(start)}</span>
        <button type="button" onClick={() => {
          grid.selection.setActive({ row: 0, col: 0 });
          setInput(example);
          preview(parseClipboard({ text: example }), { row: 0, col: 0 });
        }}>入力例を使う</button>
        <label><input type="checkbox" checked={skip} onChange={e => { reset(); setSkip(e.target.checked); }} />空欄を無視</label>
      </div>
      <p role="status">{message}</p>
      {split && <div className="entry-tools">
        <span>{split.matrix.length}行です。8セル以内のまとまりに分けて、行ごとに確認できます。</span>
        <button onClick={() => previewBatch(split, false)}>全件を確認</button>
        <button onClick={() => previewBatch(split, true)}>分割して確認</button>
      </div>}
      {plan && <>
        <p><b>変更 {plan.changes}件</b>（うち警告 {plan.warnings}件）　維持 {plan.unchanged}件　未解決 {plan.rejected}件</p>
        <ul aria-label="セルごとの確認" className="entry-results">
          {plan.cells.map(cell => (
            <li key={toA1(cell)} data-status={cell.status}>
              <b>{toA1(cell)}</b>
              <span>{cell.input || '（空欄）'}</span>
              <strong>{labels[cell.status]}</strong>
              <span>{correction(cell)}</span>
            </li>
          ))}
        </ul>
        <div className="entry-tools">
          {plan.rejected > 0 && <>
            <button type="button" onClick={() => void inspect(grid.retryPaste(plan, Object.values(fixes)))}>再確認</button>
            <label><input type="checkbox" checked={partial} onChange={e => setPartial(e.target.checked)} />未解決のセルを除いて反映</label>
          </>}
          {plan.warnings > 0 && <label>
            <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />警告を確認しました
          </label>}
          <button type="button" className="entry-action" disabled={changed || (!plan.changes && !!plan.rejected) ||
            (!!plan.rejected && !partial) || (!!plan.warnings && !confirmed)} onClick={() => apply(plan)}>
            {plan.changes ? plan.changes + '件を反映' : '確認を完了'}
          </button>
        </div>
      </>}
      {remaining && <div className="entry-tools">
        <span>続きは {toA1(remaining.start)} から {remaining.matrix.length}行です。</span>
        {!busy && !plan && <button onClick={() => previewBatch(remaining, true)}>次の行を確認</button>}
      </div>}
      {occupied && <button className="entry-stop" type="button" onClick={() => reset('未反映の入力を取り消しました。')}>中止</button>}
    </section>
  );
});
