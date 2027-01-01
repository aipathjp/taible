import { useEffect, useRef, useState } from 'react';
import {
  previewTableProposal, proposeTable, validateTableProposal,
  type AIClient, type TableChange, type TablePreview, type TableSettings,
} from '@ai-path/tb-ai';
import { analyze, axes, examples, label, metric, parseProposal, sales, scope } from './model';

export type Editor = 'settings' | 'examples' | 'json' | 'client';
const editors: Record<Editor, string> = {
  settings: '項目を選ぶ', examples: '設定例', json: '提案JSON', client: 'AIに依頼',
};
const { choices, analysis } = scope;
const edges = ['top', 'right', 'bottom', 'left'] as const;
const edgeLabels = { top: '上', right: '右', bottom: '下', left: '左' };

function Choice<T extends string | number>({ title, options, value, change }: {
  title: string; options: readonly T[]; value: T | undefined; change: (v: T) => void;
}) {
  return <label>{title}
    <select value={value ?? ''} onChange={event => {
      const next = options.find(option => String(option) === event.currentTarget.value);
      if (next !== undefined) change(next);
    }}>
      {value === undefined && <option value="" disabled>既定</option>}
      {options.map(option => <option key={option} value={option}>{label(option, title === 'デザイン' ? 'template' : 'role')}</option>)}
    </select>
  </label>;
}

function Settings({ draft, set }: { draft: TableSettings; set: (value: TableSettings) => void }) {
  const plan = draft.analysis!;
  const patch = (change: TableSettings) => set({ ...draft, ...change });
  const axesInput = (key: 'rows' | 'columns', title: string) => {
    const other = key === 'rows' ? 'columns' : 'rows';
    const selected = plan[key];
    // Keep complex imported axes intact until the user explicitly replaces them.
    const options = [[], ...analysis.dimensions.map(d => [d]), ...(selected.length > 1 ? [selected] : [])];
    return <label>{title}
      <select value={selected.join(',')} onChange={event => {
        const dims = options[event.currentTarget.selectedIndex]!;
        const rest = plan[other].filter(id => !dims.includes(id));
        patch({ analysis: { ...plan, [key]: dims, [other]: rest } });
      }}>
        {options.map(option => <option key={option.join(',')} value={option.join(',')}>{axes(option)}</option>)}
      </select>
    </label>;
  };

  return <>
    <fieldset><legend>集計条件</legend>
      <div className="ti-fields">
        {axesInput('rows', '行の項目')}{axesInput('columns', '列の項目')}
        <Choice title="指標" options={analysis.measures} value={plan.value} change={value => patch({ analysis: { ...plan, value } })} />
        <Choice title="集計方法" options={analysis.aggregates} value={plan.agg} change={agg => patch({ analysis: { ...plan, agg } })} />
      </div>
      <p>同じ項目は一方の軸にだけ使えます。件数は取引ごとに1件です。</p>
      <div className="ti-view-choice">
        <Choice title="表示条件" options={choices.viewPreset} value={draft.viewPreset}
          change={viewPreset => patch({ viewPreset })} />
        <p>地域・販路・茶種を絞ってから、売上の順位や平均を計算します。上位・平均超の明細は売上順に並びます。</p>
      </div>
    </fieldset>
    <fieldset><legend>表の表示</legend>
      <div className="ti-fields">
        <Choice title="デザイン" options={choices.template} value={draft.template!} change={template => patch({ template })} />
        <Choice title="明暗" options={choices.mode} value={draft.mode!} change={mode => patch({ mode })} />
        <Choice title="アクセント" options={choices.accent} value={draft.accent!} change={accent => patch({ accent })} />
        <Choice title="表の配置" options={choices.layout} value={draft.layout!} change={layout => patch({ layout })} />
        <Choice title="書体" options={choices.font} value={draft.font!} change={font => patch({ font })} />
        <Choice title="文字サイズ (px)" options={choices.fontSize} value={draft.fontSize!} change={fontSize => patch({ fontSize })} />
        <Choice title="行の密度" options={choices.density} value={draft.density!} change={density => patch({ density })} />
        <Choice title="明細の表示行数" options={choices.maxVisibleRows} value={draft.maxVisibleRows}
          change={maxVisibleRows => patch({ fixedHeaders: true, maxVisibleRows })} />
      </div>
      <div className="ti-tools">
        <label><input type="checkbox" checked={draft.fixedHeaders}
          onChange={event => patch({ fixedHeaders: event.currentTarget.checked })} /> 見出しを固定して行数を指定</label>
        <label><input type="checkbox" checked={draft.showRowNumbers}
          onChange={event => patch({ showRowNumbers: event.currentTarget.checked })} /> 行番号を表示</label>
        <label><input type="checkbox" checked={draft.includeHeaders}
          onChange={event => patch({ includeHeaders: event.currentTarget.checked })} /> 一括コピーに見出しを含める</label>
      </div>
      <p>行数を選ぶと見出しを固定します。指定を外すと標準の高さに戻ります。</p>
    </fieldset>
    <details><summary>セルの余白・縦揃え・枠を選ぶ</summary>
      <div className="ti-fields">
        {edges.map(side => <Choice key={side} title={edgeLabels[side] + '余白 (px)'} options={choices.cellPadding}
          value={draft.cellPadding?.[side]} change={px => patch({ cellPadding: { ...draft.cellPadding, [side]: px } })} />)}
        <Choice title="縦方向の揃え" options={choices.verticalAlign} value={draft.verticalAlign}
          change={verticalAlign => patch({ verticalAlign })} />
        <Choice title="罫線" options={choices.lines} value={draft.lines} change={lines => patch({ lines })} />
        <Choice title="角丸 (px)" options={choices.borderRadius} value={draft.borderRadius}
          change={borderRadius => patch({ borderRadius })} />
        <Choice title="質感" options={choices.material} value={draft.material} change={material => patch({ material })} />
      </div>
    </details>
    <details><summary>列ごとに幅の役割を選ぶ</summary>
      <div className="ti-fields">
        {draft.columnRoles!.map(item =>
          <Choice key={item.column} title={label(item.column) + 'の列幅'} options={choices.role} value={item.role}
            change={role => patch({ columnRoles: draft.columnRoles!.map(r => r === item ? { ...r, role } : r) })} />
        )}
      </div>
    </details>
  </>;
}

function describe({ field, before, after }: TableChange, side: 'before' | 'after') {
  const value = side === 'before' ? before : after;
  if (field === 'cellPadding') {
    type Padding = TableSettings['cellPadding'];
    const from = before as Padding;
    const to = after as Padding;
    const sides = side === 'before' ? from : to;
    return edges.filter(edge => from?.[edge] !== to?.[edge]).map(edge =>
      edgeLabels[edge] + ' ' + (sides?.[edge] === undefined ? '既定' : sides[edge] + ' px')
    ).join('、');
  }
  if (value === undefined) return '既定';
  if (field === 'analysis') {
    const plan = value as NonNullable<TableSettings['analysis']>;
    return axes(plan.rows) + ' × ' + axes(plan.columns) + '　' + metric(plan)
      + (plan.agg === 'count' ? '（' + label(plan.value) + '）' : '');
  }
  if (field === 'columnRoles') {
    type Roles = NonNullable<TableSettings['columnRoles']>;
    const other = (side === 'before' ? after : before) as Roles;
    return (value as Roles).filter(item => !other.some(r => r.column === item.column && r.role === item.role))
      .map(r => label(r.column) + '［' + label(r.role, 'role') + '］').join('、');
  }
  if (field === 'maxVisibleRows') return value + ' 行';
  if (field === 'fixedHeaders') return value ? '行数を指定' : '標準の高さ';
  if (typeof value === 'boolean') return value ? 'あり' : 'なし';
  return label(String(value), field) + (field === 'fontSize' || field === 'borderRadius' ? ' px' : '');
}

interface Props {
  current: TableSettings;
  editor: Editor;
  viewCaption: (name: string) => string;
  client?: AIClient;
  apply: (settings: TableSettings) => void;
  close: () => void;
}

export function ProposalDialog({ current, editor, client, viewCaption, apply, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [mode, setMode] = useState(editor);
  const [draft, setDraft] = useState(current);
  const [json, setJson] = useState('');
  const [request, setRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<TablePreview>();
  const nextView = preview?.changes.find(change => change.field === 'viewPreset')?.after;
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => { heading.current?.focus(); }, [preview]);

  function clear() {
    setError('');
    setNotice('');
    setPreview(undefined);
  }
  function review(raw: unknown) {
    clear();
    try {
      const candidate = validateTableProposal(raw, scope);
      if (candidate.kind === 'question') {
        setNotice('確認が必要です。' + candidate.question);
        return;
      }
      // A narrowed filter must not allow an oversized plan to fail when cleared.
      if (candidate.changes.analysis) analyze(sales, candidate.changes.analysis);
      const diff = previewTableProposal(current, candidate, scope);
      if (!diff.changes.length) setNotice('現在の設定と同じです。変更する項目を選んでください。');
      else setPreview(diff);
    } catch (e) {
      setError(e instanceof RangeError
        ? '集計表の上限は24行、12列、72交点です。項目を減らしてください。'
        : '許可されていない項目または値です。設定を見直してください。');
    }
  }

  async function submit() {
    clear();
    if (mode === 'settings') {
      const changes = { ...draft };
      if (!changes.fixedHeaders) delete changes.maxVisibleRows;
      review({ kind: 'proposal', changes });
    }
    if (mode === 'json') {
      try { review(parseProposal(json)); }
      catch {
        setError('提案JSONが不正です。8,192文字以内で、許可された項目と値を重複なく指定してください。');
      }
    }
    if (mode === 'client' && client) {
      setBusy(true);
      try {
        const candidate = await proposeTable(client, request, scope);
        if (dialog.current?.open) review(candidate);
      } catch {
        setError('提案を取得または検証できませんでした。依頼内容と接続設定を確認してください。');
      } finally {
        setBusy(false);
      }
    }
  }

  function confirm() {
    try {
      const approved = preview!.confirm(true, scope, current);
      if (approved) apply(approved);
    } catch {
      clear();
      setError('設定が変わりました。変更内容をもう一度確認してください。');
    }
  }

  return (
    <dialog ref={dialog} className="ti-modal" aria-labelledby="ti-editor-title" onCancel={close}>
      <header>
        <h2 tabIndex={-1} ref={heading} id="ti-editor-title">{preview ? '変更内容の確認' : '分析設定'}</h2>
        <button type="button" className="ti-quiet" onClick={close}>閉じる</button>
      </header>
      {preview ? <div className="ti-review">
        {typeof nextView === 'string'
          ? <p>{viewCaption(nextView)} 明細の選択と並び順をリセットします。元の取引は変わりません。</p>
          : <p>{preview.changes.some(change => change.field === 'analysis')
            ? '集計条件の変更により、明細の選択を解除します。'
            : '選択中の明細を保ちます。'}絞り込み条件と元のデータは変わりません。</p>}
        <table><thead><tr><th>項目</th><th>現在</th><th>変更後</th></tr></thead>
          <tbody>{preview.changes.map(change =>
            <tr key={change.field}><th scope="row">{label(change.field)}</th>
              <td>{describe(change, 'before')}</td><td>{describe(change, 'after')}</td>
            </tr>
          )}</tbody>
        </table>
      </div> : <>
        <div className="ti-tabs" role="group" aria-label="設定方法">
          {(Object.keys(editors) as Editor[]).filter(id => id !== 'client' || client).map(id =>
            <button key={id} type="button" disabled={busy} aria-pressed={id === mode}
              onClick={() => { clear(); setMode(id); }}>{editors[id]}</button>
          )}
        </div>
        <div className="ti-form">
          {mode === 'settings' && <Settings draft={draft} set={value => { clear(); setDraft(value); }} />}
          {mode === 'examples' && <>
            <p>見たい切り口を選んで変更点を確認します。設定例はあらかじめ用意したものです。</p>
            {examples.map(({ name, changes }) => (
              <button type="button" key={name} className="ti-example" onClick={() => review({ kind: 'proposal', changes })}>
                <span><strong>{name}</strong><small>{changes.analysis
                  ? axes(changes.analysis.rows) + ' × ' + axes(changes.analysis.columns)
                  : changes.viewPreset ? '絞り込み後の取引に適用' : '表示のみ'}{changes.template && '　' + label(changes.template, 'template')}</small></span>
                <span aria-hidden="true">›</span>
              </button>
            ))}
          </>}
          {mode === 'json' && <>
            <p>外部で作成した設定提案を貼り付けて検証します。行データや認証情報は入力しないでください。</p>
            <textarea aria-label="提案JSONの入力" rows={9} value={json} spellCheck={false}
              onChange={event => { clear(); setJson(event.currentTarget.value); }} />
            <button type="button" className="ti-quiet" onClick={() => {
              clear(); setJson(JSON.stringify({ kind: 'proposal', changes: examples[1]!.changes }, null, 2));
            }}>JSONの例を挿入</button>
            <details><summary>利用できるIDと選択肢</summary>
              <pre>{JSON.stringify(scope, null, 2)}</pre>
            </details>
          </>}
          {mode === 'client' && <>
            <label>集計や表示の希望
              <textarea rows={4} disabled={busy} value={request} maxLength={2048} onChange={event => {
                clear(); setRequest(event.currentTarget.value);
              }} />
            </label>
            <p>接続先に送るのは依頼文と利用可能な項目のID・選択肢だけです。実際の値や機密情報は入力しないでください。</p>
          </>}
        </div>
      </>}
      <footer>
        {error && <div role="alert">{error}</div>}
        {notice && <div role="status">{notice}</div>}
        {preview ? <>
          <button type="button" onClick={clear}>編集に戻る</button>
          <button type="button" className="ti-primary" onClick={confirm}>変更を適用</button>
        </> : mode !== 'examples' &&
          <button type="button" className="ti-primary" disabled={busy || (mode === 'client' && !request.trim())}
            onClick={() => void submit()}>{busy ? '提案を取得中…' : mode === 'client' ? '提案を取得' : '変更を確認'}</button>}
      </footer>
    </dialog>
  );
}
