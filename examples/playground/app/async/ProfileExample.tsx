'use client';

import { useEffect, useRef, useState } from 'react';
import type { ColumnNode } from '@ai-path/tb-core';
import { AsyncRowModel } from '@ai-path/tb-data';
import {
  GridController, jaJP, performanceProfiles, resolvePerformanceProfile, TaibleAsyncGrid, TaibleGrid,
  type PerformancePolicy, type PerformancePreset, type PerformanceValues,
} from '@ai-path/tb-react';
import { movement, TOTAL, type Movement } from './movements';

const names = {
  blockSize: '1回の取得行数', maxCachedBlocks: '保持ブロック数', maxConcurrent: '同時取得数',
  undoLimit: '履歴の回数', undoCells: '履歴のセル数', undoBytes: '履歴のバイト数',
  maxCells: '更新セル上限', chunkSize: '1回の更新セル数', timeBudgetMs: '処理時間（ms）', overscan: '先行描画の行・列数',
} satisfies Record<keyof PerformanceValues, string>;
const reasons = { organization: '組織', device: '端末', network: '回線' };
const presets = { small: '小規模', standard: '標準', large: '大規模' };
const fields = Object.keys(names) as (keyof PerformanceValues)[];
const format = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 8 });
const organization = {
  ...performanceProfiles.large, undoLimit: 100, overscan: 4, timeBudgetMs: 12,
  maxCachedBlocks: 10, maxCells: 250_000, undoBytes: 2_097_152,
};
const portable = { maxCachedBlocks: 3, undoLimit: 25, undoCells: 1000, undoBytes: 131_072, chunkSize: 125, overscan: 1 };
const metered = { blockSize: 25, maxConcurrent: 1 };
type Field = keyof PerformanceValues;
type Profile = ReturnType<typeof resolvePerformanceProfile>;
type Draft = {
  preset: PerformancePreset;
  portable: boolean;
  metered: boolean;
  custom: Partial<Record<Field, string>>;
};
const defaults: Draft = { preset: 'standard', portable: false, metered: false, custom: {} };

function resolve(draft: Draft) {
  const policy: PerformancePolicy = {
    organization, ...(draft.portable && { device: portable }), ...(draft.metered && { network: metered }),
  };
  const entries = Object.entries(draft.custom);
  if (!entries.length) return resolvePerformanceProfile(policy, { preset: draft.preset });
  const overrides = Object.fromEntries(entries.map(([name, text]) => {
    if (!text.trim()) throw new RangeError('Empty setting');
    return [name, Number(text)];
  }));
  return resolvePerformanceProfile(policy, { preset: draft.preset, overrides });
}

function ceiling(draft: Draft, field: Field) {
  const all: PerformanceValues[] = [organization];
  if (draft.portable) all.push({ ...organization, ...portable });
  if (draft.metered) all.push({ ...organization, ...metered });
  return Math.min(...all.map(values => values[field]));
}

function preview(draft: Draft): { profile: Profile | null; invalid: Field[] } {
  try {
    return { profile: resolve(draft), invalid: [] };
  } catch {
    return { profile: null, invalid: fields.filter(field => {
      if (!(field in draft.custom)) return false;
      try {
        resolve({ ...draft, custom: { [field]: draft.custom[field] } });
        return false;
      } catch {
        return true;
      }
    }) };
  }
}

const columns: ColumnNode[] = [
  { headerName: '伝票番号', field: 'code', width: 110 },
  { headerName: '数量（個）', field: 'quantity', align: 'right', format: '#,##0', width: 100 },
  { headerName: '倉庫', field: 'location', width: 86 },
];
const stockColumns: ColumnNode[] = [
  { headerName: '品目番号', width: 112 }, { headerName: '在庫（個）', width: 104, type: 'number', align: 'right' },
];
const count = 12;
const theme = { defaultRowHeight: 28, colHeaderHeight: 30, headerBackground: '#e8f1f6' };

function sample(profile: Profile, previous?: GridController) {
  const grid = new GridController({ ...profile.grid, rowCount: count, colCount: 2, formulaPolicy: 'literal' });
  grid.setData(Array.from({ length: count }, (_, row) => [
    'A-' + (row + 1), previous ? Number(previous.getValue(row, 1)) : 10 + row,
  ]));
  return grid;
}

function reader(profile: Profile) {
  return new AsyncRowModel<Movement>({
    ...profile.model, maxQueuedBlocks: 4,
    fetcher: async (offset, limit) => {
      const rows = Array.from({ length: Math.min(limit, TOTAL - offset) }, (_, i) => movement(offset + i + 1));
      return { total: TOTAL, rows };
    },
  });
}

function Exercise() {
  const [draft, setDraft] = useState(defaults);
  const [current, setCurrent] = useState(() => {
    const profile = resolve(defaults);
    return { profile, grid: sample(profile), model: reader(profile) };
  });
  const [selected, select] = useState(() => movement(1));
  const [read, setRead] = useState('');
  const [last, setLast] = useState('');
  const [confirmed, confirm] = useState(false);
  const [message, announce] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const request = useRef<AbortController | null>(null);
  const { profile: shown, invalid } = preview(draft);
  const { grid, model, profile } = current;
  const replaceGrid = !!shown && JSON.stringify(shown.grid) !== JSON.stringify(profile.grid);
  const replaceModel = !!shown && JSON.stringify(shown.model) !== JSON.stringify(profile.model);
  const history = grid.undo.canUndo() || grid.undo.canRedo();
  const needsConfirmation = replaceGrid && history;
  const changed = !!shown && JSON.stringify(shown) !== JSON.stringify(profile);
  useEffect(() => () => { request.current?.abort(); }, []);

  function edit(next: Draft) {
    setDraft(next);
    confirm(false);
    announce('適用するまで、下の表は現在の設定で動作します。');
  }

  function apply() {
    if (!shown || busy || !changed || (needsConfirmation && !confirmed)) return;
    const next = resolve(draft);
    setCurrent({
      profile: next, grid: replaceGrid ? sample(next, grid) : grid, model: replaceModel ? reader(next) : model,
    });
    if (replaceModel) {
      setRead('');
      setReady(false);
    }
    confirm(false);
    announce('設定を反映しました。選択した伝票と在庫数を引き継ぎました。');
  }

  async function load() {
    setBusy(true);
    const size = model.getBlockSize();
    try {
      const start = (model.getStats().requests + 1) * size;
      const pending = model.ensureRange(start, start + 4 * size - 1);
      const active = model.getStats().activeBlocks;
      await pending;
      setRead('同時取得 ' + active + ' 件 ／ 保持 ' + model.getStats().cachedBlocks + ' ブロック');
    } catch {
      setRead('読み込みを中止しました。');
    } finally {
      setBusy(false);
    }
  }

  async function update(total: number) {
    const job = new AbortController();
    request.current = job;
    setBusy(true);
    confirm(false);
    const patches = Array.from({ length: total }, (_, row) => ({
      row, col: 1, text: String(Number(grid.getValue(row, 1)) + 1),
    }));
    const result = await grid.applyCellPatches(patches, { signal: job.signal });
    if (job.signal.aborted) return;
    setLast(result.status === 'limit' ? '更新セル上限を超えたため、変更していません。' :
      result.applied + ' 件を ' + result.chunks + ' 回に分けて更新しました。');
    request.current = null;
    setBusy(false);
  }

  function replay(redo: boolean) {
    if (redo) grid.redoLast();
    else grid.undoLast();
    setLast((redo ? '更新をやり直しました。' : '直近の更新を取り消しました。') + '残り ' + grid.undo.undoDepth + ' 回');
    confirm(false);
  }

  const historySize = grid.undo.usage;
  return <div className="profile-setup" data-testid="profile-setup">
    <div className="async-toolbar">
      <label>用途<select value={draft.preset} onChange={e => edit({ ...draft, preset: e.target.value as PerformancePreset })}>
        {Object.entries(presets).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
      <label>端末<select value={draft.portable ? 'mobile' : 'desk'}
        onChange={e => edit({ ...draft, portable: e.target.value === 'mobile' })}>
        <option value="desk">標準端末</option><option value="mobile">省メモリ</option>
      </select></label>
      <label>回線<select value={draft.metered ? 'limited' : 'normal'}
        onChange={e => edit({ ...draft, metered: e.target.value === 'limited' })}>
        <option value="normal">通常回線</option><option value="limited">通信量を節約</option>
      </select></label>
      <button type="button" onClick={() => edit(defaults)}>初期値に戻す</button>
    </div>
    <p>個別に変える項目にチェックを入れてください。用途ごとの値には組織・端末・回線のうち最も低い上限が適用されます。</p>
    <table className="profile-matrix">
      <thead><tr><th>項目</th><th>現在</th><th>要求値</th><th>適用後</th><th>上限と調整理由</th></tr></thead>
      <tbody>{fields.map(field => {
        const custom = draft.custom[field];
        const difference = shown?.differences.find(item => item.field === field);
        const limit = ceiling(draft, field);
        return <tr key={field} data-field={field} data-invalid={invalid.includes(field)}>
          <th scope="row">
            <label><input type="checkbox" checked={custom !== undefined} aria-label={names[field] + 'を指定'}
              onChange={event => {
                const next = { ...draft.custom };
                if (event.target.checked) next[field] = String(Math.min(performanceProfiles[draft.preset][field], limit));
                else delete next[field];
                edit({ ...draft, custom: next });
              }} />{names[field]}</label>
          </th>
          <td data-label="現在">{format.format(profile.effective[field])}</td>
          <td data-label="要求値">
            {custom === undefined ? format.format(performanceProfiles[draft.preset][field]) :
              <input aria-label={names[field] + 'の要求値'} type="number" value={custom} max={limit}
                step={field === 'timeBudgetMs' ? 'any' : 1} aria-invalid={invalid.includes(field)}
                onChange={e => edit({ ...draft, custom: { ...draft.custom, [field]: e.target.value } })} />}
          </td>
          <td data-label="適用後">{shown ? format.format(shown.effective[field]) : '—'}</td>
          <td data-label="上限">{format.format(limit)}　{difference?.limitedBy.map(reason => reasons[reason]).join('・')}</td>
        </tr>;
      })}</tbody>
    </table>
    {!shown && <p role="alert">{invalid.map(field => names[field]).join('・')} の入力が無効です。空欄、負数、上限超過を避け、処理時間以外は整数で入力してください。現在の設定を維持します。</p>}
    {needsConfirmation && <label className="profile-check"><input type="checkbox" checked={confirmed}
      onChange={e => confirm(e.target.checked)} />在庫数を引き継ぎ、取消・やり直しの履歴を新しくする</label>}
    <div className="async-toolbar">
      <button type="button" className="async-primary" disabled={!changed || busy || (needsConfirmation && !confirmed)}
        onClick={apply}>負荷設定を適用</button>
      <output>{message}</output>
    </div>
    <div className="profile-exercises">
      <article>
        <h3>伝票の読み込み</h3>
        <p data-testid="profile-selection">選択中　{selected.code}　{selected.quantity} 個</p>
        <TaibleAsyncGrid columns={columns} model={model} height={170} theme={theme} locale={jaJP}
          labels={{ region: '負荷設定の伝票' }} onCellClick={record => select(record)}
          onStateChange={state => setReady(state.status === 'ready')} />
        <div className="async-toolbar"><button type="button" disabled={!ready || busy} onClick={load}>4ブロックを取得</button></div>
        <p data-testid="profile-reads">1回 {model.getBlockSize()} 行　{read}</p>
      </article>
      <article>
        <h3>在庫の更新</h3>
        <p data-testid="profile-quantity">A-1　{String(grid.getValue(0, 1))} 個　／　A-12　{String(grid.getValue(11, 1))} 個</p>
        <TaibleGrid controller={grid} columns={stockColumns} height={170} width={216} locale={jaJP} theme={theme}
          showRowNumbers={false} selectionDisabled contextMenu="none" filterable={false} sortable={false} />
        <div className="async-toolbar">
          <button type="button" disabled={busy} onClick={() => void update(12)}>12品目に各1個追加</button>
          <button type="button" disabled={busy} onClick={() => void update(1)}>先頭に1個追加</button>
          <button type="button" disabled={busy || !grid.undo.canUndo()} onClick={() => replay(false)}>更新を1回戻す</button>
          <button type="button" disabled={busy || !grid.undo.canRedo()} onClick={() => replay(true)}>直前の取消をやり直す</button>
        </div>
        <p data-testid="profile-history">取消可能 {grid.undo.undoDepth} 回　{historySize.cells} セル・推定 {historySize.bytes} バイト</p>
        <p role="status">{last}</p>
      </article>
    </div>
  </div>;
}

export function ProfileExample() {
  const [started, start] = useState(false);
  return <section className="async-stock" aria-labelledby="profile-title">
    <h2 id="profile-title">端末と回線に合わせて調整</h2>
    <p>端末と回線を手動で選び、取得量・更新量・履歴をまとめて調整します。変更はこの欄の見本だけに反映します。</p>
    {!started && <div className="async-toolbar">
      <button className="async-primary" type="button" onClick={() => start(true)}>負荷設定を試す</button>
    </div>}
    {started && <Exercise />}
  </section>;
}
