'use client';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ColumnDef } from '@ai-path/tb-core';
import { jaJP, TaibleTable, useDesignTheme, useGridController } from '@ai-path/tb-react';
import { samples, titles, type Item, type ReviewState, type Style, type Target } from './model';
import './review.css';

const columns: ColumnDef[] = [
  { field: 'name', headerName: '品名', editable: false },
  { field: 'quantity', headerName: '現在庫', type: 'number', editable: false },
  { field: 'minimum', headerName: '補充目安', type: 'number', editable: false },
  { field: 'status', headerName: '判定', editable: false },
];
const audience = { personal: '自分用', shared: '共有用' };
const outcomes: Record<string, string> = {
  ready: '現在の設定を表示しています。', offered: '保存する前に対象と変更内容を確認してください。',
  same: '現在の表示が提案と一致しています。', applied: '確認した設定に変更しました。', rejected: '提案を却下しました。',
  restored: '前の設定に戻しました。', stale: '権限・対象の版・期限を確認できないため、変更を中止しました。',
  failed: '変更できませんでした。最新の状態を確認してください。', denied: '権限または利用上限により操作を拒否しました。',
  delivered: '保留した1件を再確認し、在庫に反映しました。', queued: '送信を一時停止し、在庫の変更を1件保留しています。',
  removed: '参加権限を取り消し、保留した変更と接続表示を破棄しました。', read: '保存された設定を読み取りました。',
  limits: '利用条件を更新しました。累計の利用量は維持しています。', withdrawn: '共有設定の変更権限を取り消しました。',
  announced: '参加者の選択位置を受信しました。', saved: '確認した在庫を保存しました。',
  conflict: '同じ行が変更されました。差分を確認し、採用する値を選んでください。', kept: '現在の確定値を維持しました。',
};
const results = { applied: '適用', rejected: '却下', restored: '復元', stale: '失効', failed: '失敗' };

function Inventory({ rows, template }: { rows: Item[]; template: Style }) {
  const controller = useGridController({ rowCount: 0, colCount: 4, formulaPolicy: 'literal' });
  const theme = useDesignTheme({ template });
  const records = useMemo(() => rows.map(row => ({ ...row, status: row.quantity < row.minimum ? '補充' : '充足' })), [rows]);
  return <TaibleTable controller={controller} rows={records} columns={columns} theme={theme} locale={jaJP}
    rowControls={{ keys: records.map(record => record.name) }}
    summaryRows={[{ label: '合計', cells: { quantity: 'sum', minimum: 'sum' } }]}
    bodyScroll={{ maxVisibleRows: 6 }} fill columnSizing={{ rules: {
      name: { preset: 'name', min: '6em' }, quantity: { preset: 'amount', min: '4em' },
      minimum: { preset: 'amount', min: '5em' }, status: { preset: 'status', min: '3em' },
    } }}
    showRowNumbers={false} filterable={false} sortable={false} contextMenu="clipboard-only" overflowTooltip />;
}

class Closed extends Error {}
class Capacity extends Error {}
async function post(method: string, body: object = {}): Promise<ReviewState> {
  const response = await fetch('/api/review', {
    method: 'POST', cache: 'no-store', redirect: 'error', mode: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, ...body }),
  });
  if (method === 'open' && response.status === 429) throw new Capacity();
  if (response.status === 401 || response.status === 403) throw new Closed();
  if (!response.ok) throw new Error('Request denied');
  return response.json();
}

function Deadline({ until }: { until: number }) {
  const [seconds, update] = useState(() => Math.ceil((until - Date.now()) / 1000));
  useEffect(() => {
    const tick = () => update(Math.ceil((until - Date.now()) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return <span>{seconds > 0 ? '有効期限まで ' + seconds + ' 秒' : '期限切れ'}</span>;
}

type Send = (method: string, body?: object) => void;
function Limits({ state, send }: { state: ReviewState; send: Send }) {
  const { decisions } = state.budget;
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    send('limits', {
      maxRows: Number(values.get('maxRows')), maxOutputTokens: Number(values.get('maxOutputTokens')),
      profile: values.get('profile'),
    });
  };
  return <form className="review-controls" onSubmit={apply} key={JSON.stringify([state.profile, decisions])}>
    <h3>送信量の上限</h3>
    <label>利用環境<select name="profile" defaultValue={state.profile}>
      <option value="standard">標準</option><option value="compact">低速回線・小型端末</option>
    </select></label>
    {decisions.map(({ key, requested, effective, reason }) => <div key={key}>
      <label>{key === 'maxRows' ? '行数' : '出力トークン数'}
        <input type="number" name={key} min="1" required step="1" max={state.organization[key]} defaultValue={requested} /></label>
      <p>組織上限 {state.organization[key]} ／ 要求 {requested} → 実効 {effective}
        （{reason === 'profile' ? '利用環境' : reason === 'requested' ? '指定値' : '既定値'}）</p>
    </div>)}
    <div className="review-actions">
      <button>上限を反映</button>
      <button type="button" onClick={e => { e.currentTarget.form?.reset(); send('reset'); }}>既定値に戻す</button>
    </div>
  </form>;
}

function Stock({ state, send, busy }: { state: ReviewState; send: Send; busy: boolean }) {
  const revision = state.stockRevision;
  const quantity = state.rows[0]!.quantity;
  const [draft, edit] = useState<{ revision: number; value: string; before: number }>();
  const conflict = draft && draft.revision !== revision;
  const remote = state.peer.conflict;
  useEffect(() => {
    if (state.result === 'saved' && draft && Number(draft.value) === quantity) edit(undefined);
  }, [state, quantity, draft]);
  return <fieldset className="review-stock" disabled={busy}>
    <h3>青い封筒の在庫</h3>
    <p>確定値 {quantity} 点 ／ 版 {revision}　入力中に別の端末から変更が届いても下書きは残ります。</p>
    <div className="review-actions">
      <label>自分の下書き<input type="number" min={0} max={999_999} value={draft?.value ?? quantity}
        onChange={e => edit({ revision: draft?.revision ?? revision, before: draft?.before ?? quantity, value: e.target.value })} /></label>
      {!conflict && <button disabled={!draft?.value || Number(draft.value) === quantity}
        onClick={() => send('stock', { revision, quantity: Number(draft!.value) })}>在庫を確定</button>}
    </div>
    {conflict && <div className="review-diff" aria-label="自分の下書きとの差分">
      <strong>入力時 {draft.before} 点 ／ 現在 {quantity} 点 ／ 下書き {draft.value || '未入力'} 点</strong>
      <div className="review-actions">
        <button onClick={() => edit(undefined)}>確定値を採用</button>
        <button disabled={!draft.value} onClick={() => send('stock', { revision, quantity: Number(draft.value) })}>下書きで確定</button>
      </div>
    </div>}
    {remote && <div className="review-diff" aria-label="参加者の保留分との差分">
      <strong>現在 {quantity} 点 ／ 保留分 {remote.quantity} 点（版 {remote.revision} で入力）</strong>
      <div className="review-actions">
        <button onClick={() => send('resolvePending', { revision, choice: 'saved' })}>確定値を維持</button>
        <button onClick={() => send('resolvePending', { revision, choice: 'pending' })}>保留分で確定</button>
      </div>
    </div>}
  </fieldset>;
}

function Workspace({ state, send, busy }: { state: ReviewState; send: Send; busy: boolean }) {
  const [target, choose] = useState<Target>('personal');
  const [purpose, select] = useState('stock');
  const { tools, peer, usage, organization, history } = state;
  const [lastPresence, withdraw] = useState(0);
  useEffect(() => {
    if (!peer.visibleUntil) return;
    const timer = window.setTimeout(() => withdraw(peer.visibleUntil), Math.max(0, peer.visibleUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [peer.visibleUntil]);
  const [expired, hide] = useState('');
  const review = state.review && state.review.ticket !== expired && state.review.expiresAt > Date.now() ? state.review : undefined;
  useEffect(() => {
    const offer = state.review;
    if (!offer) return;
    const timer = window.setTimeout(() => hide(offer.ticket), Math.max(0, offer.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [state.review]);
  const version = state.versions[target];
  const disabled = target === 'shared' && !state.canShare;
  const rows = state.rows;
  const observed = (tools.output as { rows?: Style[][] } | undefined)?.rows?.[0];
  const canSend = usage.credits + 2 <= organization.maxCredits && usage.calls < organization.maxCalls;
  return <>
    <div className="review-board">
      <section aria-label="在庫の表示">
        <div className="review-line">
          <h2>資材の在庫</h2>
          <div className="review-switch" role="group" aria-label="設定の対象">
            {(['personal', 'shared'] as const).map(key =>
              <button key={key} disabled={busy} aria-pressed={key === target} onClick={() => choose(key)}>{audience[key]}</button>)}
          </div>
        </div>
        <p className="review-context" data-testid="review-current">{audience[target]} ／ 版 {version}　{titles[state.settings[target]]}</p>
        <Inventory rows={rows} template={state.settings[target]} />
        <p>補充が必要な品目は {rows.filter(r => r.quantity < r.minimum).length} 件です。</p>
        <p>{target === 'personal' ? '自分用を変更しても、共有用の表示は変わりません。' :
          '共有用の変更には、承認時にも共有設定の権限が必要です。'}</p>
        <Stock state={state} send={send} busy={busy} />
      </section>
      <fieldset className="review-offer" disabled={busy}>
        <h2>表示設定の提案</h2>
        <p>このサーバーの判定規則で、現在庫と補充目安だけを比較します。外部通信や生成 AI の利用はありません。</p>
        <label>目的<select value={purpose} onChange={event => select(event.target.value)}>
          <option value="stock">補充の確認</option><option value="paper">印刷と読みやすさ</option>
        </select></label>
        <div className="review-actions">
          <button className="primary" disabled={disabled || !canSend} onClick={() => send('propose', {
            target, version, destination: 'local', purpose, columns: ['quantity', 'minimum'],
          })}>提案を作る</button>
          <button disabled={disabled || !state.canRestore[target]} onClick={() => send('restore', { target, version })}>復元を確認</button>
        </div>
        {!canSend && <p>この接続の利用枠を使い切りました。確認済みの履歴から復元できます。</p>}
        {disabled && <p>現在は共有設定を変更できません。</p>}
        {state.review && !review && <p>有効期限を過ぎました。提案を作り直してください。</p>}
        {state.budget.effective.maxRows < rows.length && <p>全件を比較するには行数の上限を {rows.length} 以上にしてください。</p>}
        {review && review.target !== target && <p>確認中の提案は{audience[review.target]}に切り替えると表示されます。</p>}
        {review?.target === target && <section className="review-diff" aria-label="確認する差分">
          <strong>{review.operation === 'apply' ? '表示の変更' : '前の設定に復元'} ／ {audience[review.target]} 版 {review.version}</strong>
          <div>{titles[review.before]} → {titles[review.after]}</div>
          <Deadline until={review.expiresAt} />
          <div className="review-actions">
            <button className="primary" onClick={() => send('decide', { ticket: review.ticket, approved: true, target })}>承認して反映</button>
            <button onClick={() => send('decide', { ticket: review.ticket, approved: false, target })}>却下</button>
          </div>
        </section>}
        <div className="review-meter">
          <span>利用枠　{usage.credits} / {organization.maxCredits}　・　送信 {usage.calls} / {organization.maxCalls} 回</span>
          <progress max={organization.maxCredits} value={usage.credits} aria-label="利用枠の消費" />
          <p>提案1回につき2単位を消費する例です。実際の課金はありません。</p>
        </div>
      </fieldset>
    </div>
    <fieldset className="review-details" disabled={busy}>
      <Limits state={state} send={send} />
      <section>
        <h3>閲覧者の MCP ツール</h3>
        <p>接続中のブックで利用できる操作</p>
        <div className="review-line"><code>{tools.available.join(' ・ ')}</code></div>
        <p>呼び出し {tools.calls} / {tools.maxCalls} 回。拒否した操作も回数に含みます。</p>
        <div className="review-actions">
          <button onClick={() => send('tool', { name: 'get_range', input: { startRow: 0, startCol: 0, endRow: 0, endCol: 1 } })}>設定を読む</button>
          <button onClick={() => send('tool', { name: 'set_cell', input: { row: 0, col: 0, content: 'print' } })}>書込拒否を確認</button>
        </div>
        {observed && <p className="review-output">自分用　{titles[observed[0]!]} ／ 共有用　{titles[observed[1]!]}</p>}
        <button disabled={!state.canShare} onClick={() => send('withdraw')}>共有の変更権限を取り消す</button>
      </section>
      <section>
        <h3>共同編集の再接続</h3>
        <p>同じ文書を開いた別の端末から、青い封筒の在庫を1点追加する例です。</p>
        <p className="review-output">{peer.status === 'online' ? '接続中' : peer.status === 'paused' ? '切断中' : '権限なし'}
         　／ 保留 {peer.pending} 件 ／ 選択位置 {peer.visibleUntil > Date.now() && peer.visibleUntil !== lastPresence ? '表示中' : 'なし'}</p>
        <div className="review-actions">
          <button disabled={peer.status !== 'online'} onClick={() => send('announce')}>選択位置を共有</button>
          <button disabled={peer.status !== 'online'} onClick={() => send('pause')}>切断して変更を保留</button>
          <button disabled={!peer.canResume} onClick={() => send('resume')}>再接続して再確認</button>
          <button disabled={peer.status === 'removed'} onClick={() => send('remove')}>参加権限を取り消す</button>
          <button onClick={() => send('viewerWrite')}>閲覧者の編集を試す</button>
        </div>
      </section>
    </fieldset>
    <section className="review-history">
      <h2>承認の履歴</h2>
      {history.length ? <ol>{history.map((entry, i) => <li key={i}>
        <time>{new Date(entry.at).toLocaleTimeString('ja-JP')}</time>　{audience[entry.target]} 版 {entry.version}　
        {entry.operation === 'restore' ? '復元の申請' : '表示の変更'}　<strong>{results[entry.result]}</strong>
      </li>)}</ol> : <p>記録はまだありません。承認・却下・復元の結果を直近10件まで表示します。</p>}
    </section>
  </>;
}

function LocalReview() {
  const [state, setState] = useState<ReviewState>();
  const [busy, setBusy] = useState(true);
  const [message, show] = useState('表示設定を確認しています。');
  const opening = useRef<Promise<ReviewState> | null>(null);
  const turn = useRef(0);
  const notifications = useRef<BroadcastChannel | null>(null);
  function disconnect() {
    turn.current++;
    setState(undefined); setBusy(false);
    show('接続が終了しました。再開するには再読み込みしてください。');
  }

  useEffect(() => {
    const id = ++turn.current;
    opening.current ??= post('open');
    opening.current.then(first => {
      if (id !== turn.current) return;
      if (first.expiresAt <= Date.now()) { disconnect(); return; }
      setState(first); setBusy(false); show(outcomes.ready!);
    }).catch(error => {
      if (id !== turn.current) return;
      setBusy(false);
      show(error instanceof Capacity
        ? '検証用の接続数が上限に達しました。ほかの検証画面で「接続を終了」を選ぶか、有効期限が切れるまでお待ちください。'
        : '手元の開発サーバーを 127.0.0.1 または localhost で開いてください。');
    });
    return () => { turn.current++; };
  }, []);
  useEffect(() => {
    if (!state) return;
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('review-' + state.scope) : null;
    notifications.current = channel;
    if (channel) channel.onmessage = event => {
      if (event.data === 'closed') { disconnect(); return; }
      if (event.data !== 'changed') return;
      const id = ++turn.current;
      setBusy(true);
      post('refresh', { scope: state.scope }).then(next => {
        if (id !== turn.current) return;
        if (next.scope !== state.scope || next.expiresAt <= Date.now()) { disconnect(); return; }
        setState(next); show('別のタブでの変更を反映しました。'); setBusy(false);
      }).catch(() => { if (id === turn.current) disconnect(); });
    };
    const timer = window.setTimeout(disconnect, Math.max(0, state.expiresAt - Date.now()));
    return () => { channel?.close(); window.clearTimeout(timer); };
  }, [state]);

  async function send(method: string, body: object = {}) {
    if (!state || (busy && method !== 'close')) return;
    const id = ++turn.current;
    setBusy(true);
    show('権限と版を確認しています。');
    try {
      const next = await post(method, { scope: state.scope, ...body });
      if (id !== turn.current) return;
      if (method === 'close') { notifications.current?.postMessage('closed'); disconnect(); return; }
      if (next.scope !== state.scope || next.expiresAt <= Date.now()) { disconnect(); return; }
      if (method !== 'refresh') notifications.current?.postMessage('changed');
      setState(next);
      show(outcomes[next.result]!);
    } catch (error) {
      if (id !== turn.current) return;
      if (error instanceof Closed) disconnect();
      else show('対象の版・使用量・接続を確認できませんでした。再読込して最新の状態を確認してください。');
    } finally { if (id === turn.current) setBusy(false); }
  }

  return <>
    <div className="review-line review-notice">
      <p role="status">{message}</p>
      {state && <div className="review-actions">
        <button disabled={busy} onClick={() => void send('refresh')}>再読込</button>
        <button onClick={() => void send('close')}>接続を終了</button>
      </div>}
    </div>
    {state && <Workspace state={state} send={send} busy={busy} />}
  </>;
}

export default function ReviewPage() {
  return <main lang="ja" className="review-page">
    <span className="review-label">資材管理　／　設定の操作例</span>
    <h1>表示設定の承認</h1>
    {process.env.NODE_ENV === 'development' ? <LocalReview /> : <>
      <p>合成した明細の閲覧専用画面です。承認・復元・権限の変更は手元の開発サーバーで試せます。</p>
      <Inventory rows={samples} template="minimal" />
    </>}
  </main>;
}
