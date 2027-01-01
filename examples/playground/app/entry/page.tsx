'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { toClipboardText, type CellAddress, type ClipboardMode } from '@ai-path/tb-core';
import { jaJP, TaibleGrid, useDesignTheme, type ClipboardOperation, type TaibleGridHandle } from '@ai-path/tb-react';
import { columns, items, makeQuote, sizing } from './quote';
import { Review, type ReviewHandle } from './Review';
import { Teams } from './Teams';
import './entry.css';

const design = { template: 'ledger', mode: 'system', density: 'comfortable' } as const;

export default function Entry() {
  const [grid] = useState(makeQuote);
  const [, refresh] = useReducer(value => value + 1, 0);
  // A native select can accept a change before React handles it.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const unsubscribe = grid.on('change', refresh);
    setReady(true);
    return unsubscribe;
  }, [grid]);
  const [mode, setMode] = useState<ClipboardMode>('display');
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const theme = useDesignTheme(design);

  const review = useRef<ReviewHandle>(null);
  const viewport = useRef<TaibleGridHandle>(null);
  const [anchor, setAnchor] = useState<CellAddress | null>(null);
  const [assigned, assign] = useState<Record<string, string[]>>({ 'Q-301': ['印刷班'] });
  const current = grid.getActiveCell();
  const row = grid.getRowCount() ? grid.getPhysicalRow(current.row) : -1;
  const ticket = row >= 0 ? String(grid.engine.getContent({ row, col: 5 })) : '';
  const item = row >= 0 ? grid.engine.getContent({ row, col: 0 }) : null;
  const product = items.find(entry => entry.key === item);
  const teams = assigned[ticket] ?? [];
  const preview = useCallback((matrix: string[][]) => review.current?.preview(matrix), []);

  function denied(operation?: ClipboardOperation) {
    if (operation === 'paste') return review.current?.failed();
    setText('');
    setMessage('転記できません。列の制限、クリップボードの権限、範囲を確認してください。');
  }

  function checkOutput() {
    try {
      setText(toClipboardText(grid.copySelection(mode, undefined, 'copy'), { mode }));
      setMessage('転記する内容を確認できます。');
    } catch {
      denied();
    }
  }

  return (
    <main className="entry" lang="ja" aria-busy={!ready} style={{ background: theme.background, color: theme.textColor }}>
      <article inert={!ready}>
        <h1>見積明細の入力</h1>
        <p>架空の明細です。変更はこの画面だけに反映されます。</p>
        <div className="entry-tools">
          <button type="button" disabled={!grid.undo.canUndo()} onClick={() => grid.undoLast()}>元に戻す</button>
          <button type="button" disabled={!grid.undo.canRedo()} onClick={() => grid.redoLast()}>やり直す</button>
          <span>選択位置　{grid.getActiveRef()}</span>
          <strong>見積合計　{grid.getSummaryDisplay(0, 3)} 円</strong>
        </div>
        <TaibleGrid ref={viewport} controller={grid} columns={columns} columnSizing={sizing} theme={theme} locale={jaJP}
          fill autoHeight overflowTooltip clipboardMode={mode}
          onClipboardError={denied} onPastePreview={preview} onPasteLimit={error => review.current?.failed(error)}
          cellOverlay={anchor} onCellOverlayClose={() => setAnchor(null)}
          renderCellOverlay={({ close }) => (
            <Teams key={ticket + ':' + item} ticket={ticket} item={item} assigned={teams} close={close}
              commit={next => assign(previous => ({ ...previous, [ticket]: next }))} />
          )} />
        <div className="entry-tools">
          <button type="button" disabled={!ticket} onClick={() => {
            viewport.current?.scrollCellIntoView(current.row, current.col);
            setAnchor(current);
          }}>担当を選ぶ</button>
          {ticket && <span>{current.row + 1} 行目　{product?.label} {product?.detail}　主担当 {teams[0] ?? '未設定'}
            {teams.length > 1 && ' ／ ' + teams.slice(1).join('・')}</span>}
        </div>
        <p>小計だけで数式を使えます。参照できる範囲は数量と単価（B1:C4）です。備考の「=」は文字として残ります。</p>
        <Review ref={review} grid={grid} />
        <section>
          <h2>選択範囲の転記</h2>
          <div className="entry-tools">
            <label>コピー形式
              <select disabled={!ready} value={mode} onChange={e => { setMode(e.target.value as ClipboardMode); setText(''); }}>
                <option value="display">表示値</option>
                <option value="edit">許可された元の値・数式</option>
              </select>
            </label>
            <button type="button" disabled={!ready} onClick={checkOutput}>転記内容を確認</button>
          </div>
          <p>品目は表示名、単価は数値まで出力できます。処理番号は閲覧のみ、確認欄は伏せ字、制限欄は表示もコピーもできません。</p>
          <p role="status">{message}</p>
          {text && <textarea readOnly value={text} aria-label="転記内容" rows={3} />}
        </section>
        <small>この画面の制限は表示と操作に適用されます。実際の連携ではサーバーで閲覧を許可したデータだけを渡してください。</small>
      </article>
    </main>
  );
}
