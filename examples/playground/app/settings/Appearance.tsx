import { useEffect, useMemo, useRef, useState } from 'react';
import {
  previewTablePreferences, resolveTablePreferences, restoreTablePreferences, serializeTablePreferences,
  tablePreferenceKey, type PreferenceField, type PreferencePolicy, type TablePreferences,
} from '@ai-path/tb-react';

const fields = ['code', 'name', 'reading', 'rawDate', 'day', 'state', 'amount', 'count'];
const names: Record<PreferenceField, string> = {
  template: 'デザイン', mode: '明暗', density: '密度', fontSize: '文字サイズ', font: '書体',
  lines: '罫線', material: '質感', borderRadius: '角の半径', accent: 'アクセント',
  cellPadding: 'セル内の余白', verticalAlign: '縦位置', reduceTransparency: '透明度を下げる',
  headerLevels: '見出しの書式', fixedHeaders: '見出し固定', maxVisibleRows: '明細の表示行数',
  showRowNumbers: '行番号', columnRoles: '列幅プリセット', layout: '表の配置', includeHeaders: 'コピーに見出しを含める',
};
const sources = { product: '製品', organization: '組織', screen: '画面', table: '表', personal: '本人' };
const display = (value: unknown) => {
  if (value === undefined) return '自動';
  if (typeof value === 'boolean') return value ? '有効' : '無効';
  return typeof value === 'string' ? value : JSON.stringify(value);
};

function policyFor(user: string): PreferencePolicy {
  return {
    scope: { tenant: 'sample', screen: 'receipts', table: 'daily', user, schemaVersion: '1', permissionVersion: '1' },
    columns: fields,
    organization: { density: 'comfortable', fontSize: 14, headerLevels: [{ fontWeight: 600 }] },
    screen: { template: 'ledger', mode: 'light' },
    table: {
      layout: 'stack', maxVisibleRows: 6, columnRoles: [
        { column: 'name', role: 'name' }, { column: 'code', role: 'code' }, { column: 'amount', role: 'amount' },
      ],
    },
    locked: user === 'viewer' ? ['headerLevels', 'fontSize'] : ['headerLevels'],
    maxVisibleRows: 54, maxFontSize: 18,
  };
}

type Draft = ReturnType<typeof previewTablePreferences>;

export function useAppearance(user: string, switchUser: (id: string) => void) {
  const policy = useMemo(() => policyFor(user), [user]);
  const [personal, setPersonal] = useState<TablePreferences>({});
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const generation = useRef(0);
  const stored = useRef<string | null>(null);
  const browser = useRef(true);
  const key = tablePreferenceKey(policy.scope);
  const { settings, presentation, sources: origin } =
    useMemo(() => resolveTablePreferences(policy, personal), [policy, personal]);

  useEffect(() => {
    try {
      stored.current = localStorage.getItem(key);
      const restored = restoreTablePreferences(policy, stored.current);
      setPersonal(restored.personal);
      if (restored.discarded) setNotice('古い設定または破損を検出し、組織・画面・表の標準に戻しました。');
    } catch {
      browser.current = false;
      setNotice('このブラウザには保存できません。変更はこの画面だけに反映します。');
    }
    setReady(true);
  }, [key, policy]);

  function edit(value: string) {
    generation.current++;
    setText(value);
    setError('');
    setNotice('');
    setDraft(undefined);
  }
  function compare(json: string) {
    edit(json);
    try {
      const next = previewTablePreferences(json, policy, personal);
      setDraft(next);
      if (!next.changes.length) setNotice('現在と同じ表示です。設定は変更していません。');
    } catch {
      setError('設定を読み込めません。版、許可された列ID、固定項目、上限、重複するキーを確認してください。現在の表示は保持しました。');
    }
  }
  async function load(file: File) {
    edit('');
    const current = generation.current;
    try {
      if (file.size > 16_384) throw Error();
      const json = await file.text();
      if (current === generation.current) compare(json);
    } catch {
      if (current === generation.current) setError('16 KiB 以下の JSON ファイルを選択してください。');
    }
  }
  function approve() {
    try {
      const next = draft!.confirm(true, policy, personal);
      if (!next) return;
      if (browser.current) {
        if (localStorage.getItem(key) !== stored.current) throw Error();
        const saved = serializeTablePreferences(next, fields, policy.scope);
        localStorage.setItem(key, saved);
        stored.current = saved;
      }
      setPersonal(next);
      edit('');
      setNotice(browser.current ? 'この利用者の表示設定を保存しました。' : 'この画面だけに反映しました。');
    } catch {
      setDraft(undefined);
      setError('保存先または設定が変わりました。再読み込みして確認してください。');
    }
  }
  function reset() {
    try {
      if (browser.current) {
        if (localStorage.getItem(key) !== stored.current) throw Error();
        localStorage.removeItem(key);
      }
      stored.current = null;
      edit('');
      setPersonal({});
      setNotice('個人設定を解除し、組織・画面・表の標準に戻しました。');
    } catch {
      setError('設定が変わっているため解除できません。再読み込みしてください。');
    }
  }
  function saveFile() {
    const payload = serializeTablePreferences(personal, fields);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    a.download = 'taible-settings.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const editor = <section className="st-controls" aria-label="表示設定の移植">
    <h2>表示設定の移植</h2>
    <div className="st-fields">
      <label>利用者<select disabled={!ready} value={user} onChange={e => switchUser(e.target.value)}>
        <option value="editor">担当者 A</option><option value="viewer">担当者 B</option>
      </select></label>
      <label>個人の明暗<select disabled={!ready} value={settings.mode}
        onChange={e => compare(serializeTablePreferences({ ...personal, mode: e.target.value as TablePreferences['mode'] }, fields))}>
        <option value="light">ライト</option><option value="dark">ダーク</option><option value="system">端末に合わせる</option>
      </select></label>
      <label>取引先の列幅<select disabled={!ready} value={presentation.columnSizing.rules.name}
        onChange={e => compare(serializeTablePreferences({
          ...personal, columnRoles: [...(personal.columnRoles ?? []).filter(item => item.column !== 'name'),
            { column: 'name', role: e.target.value as 'name' | 'code' | 'note' }],
        }, fields))}>
        <option value="name">名称</option><option value="note">長い説明</option><option value="code">短いコード</option>
      </select></label>
    </div>
    <p>このブラウザの見本です。組織が固定する項目は{policy.locked!.map(k => names[k]).join('と')}。上限は文字 18 px、明細 54 行です。利用者を切り替えると検索条件は初期化します。</p>
    <details className="st-options">
      <summary>Studio の版付き JSON を読み込む</summary>
      <p>Studio の「製品設定 v2」または製品のデザイン v1 を使います。読み込みは個人設定全体の置き換えです。省略した項目は標準に戻ります。</p>
      <p>表の配置、余白、明暗、見出し、行番号と列幅を引き継げます。データ、検索語、権限、接続先は受け取りません。使用できる列IDは {fields.join('、')} です。</p>
      <label>設定ファイル <input type="file" accept=".json,application/json" disabled={!ready}
        onChange={event => {
          const f = event.target.files?.[0];
          if (f) void load(f);
          event.target.value = '';
        }} /></label>
      <textarea aria-label="読込用 JSON" placeholder="ここに JSON を貼り付けて比較することもできます" value={text}
        onChange={e => edit(e.target.value)} rows={4} spellCheck={false} />
      <div className="st-actions">
        <button disabled={!ready || !text.trim()} onClick={() => compare(text)}>差分を確認</button>
        <button onClick={() => edit(serializeTablePreferences(personal, fields))}>個人設定の JSON を表示</button>
      </div>
    </details>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {draft && draft.changes.length > 0 && <div className="st-preview" role="region" aria-label="適用前の差分">
      <strong>{draft.version === 1 ? 'デザイン v1 から移行' : '製品設定 v2'}　変更する項目 {draft.changes.length} 件</strong>
      <table><thead><tr><th>項目</th><th>現在</th><th>適用後</th></tr></thead><tbody>
        {draft.changes.map(item => <tr key={item.field}>
          <th>{names[item.field]}</th><td>{display(item.before)}</td><td>{display(item.after)}</td>
        </tr>)}
      </tbody></table>
      <div className="st-actions">
        <button className="st-primary" onClick={approve}>確認して適用</button>
        <button onClick={() => edit('')}>取り消す</button>
      </div>
    </div>}
    <details className="st-options">
      <summary>設定値と設定元を確認する</summary>
      <table><thead><tr><th>項目</th><th>設定値</th><th>最終設定元</th></tr></thead><tbody>
        {(Object.keys(origin) as PreferenceField[]).map(k => <tr key={k} data-field={k}>
          <th>{names[k]}</th><td>{display(settings[k])}</td><td>{sources[origin[k]!]}{policy.locked!.includes(k) && '（固定）'}</td>
        </tr>)}
      </tbody></table>
    </details>
    <div className="st-actions">
      <button onClick={saveFile} disabled={!ready}>個人設定を書き出す</button>
      <button onClick={reset} disabled={!ready}>個人設定を解除</button>
    </div>
    <p>書き出すのは本人が適用した表示設定だけです。組織の制限や利用者の識別情報は含みません。</p>
  </section>;
  return { editor, presentation };
}
