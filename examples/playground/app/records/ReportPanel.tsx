'use client';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { serializeDelimited } from '@ai-path/tb-io';
import {
  recordReport, RecordWindow, type FieldViewQuery, type RecordPage, type RecordPageRequest,
  type RecordSelection, type RecordSlice, type RecordSummary, type StoredRecord,
} from '@ai-path/tb-data';
import { code, areas, reportScope, sections, type BatchPreview, type Screen } from './model';
import type { useRecords } from './client';

type Props = Pick<ReturnType<typeof useRecords>, 'call' | 'refresh'> & { screen: Screen; disabled: boolean };
const size = 6;
const format = (n: number) => new Intl.NumberFormat('ja-JP').format(n);
const initial = { period: '2027-01', area: '', section: '', minimum: 0 };

function filter(area: string, section: string, minimum: number): FieldViewQuery {
  const filters: NonNullable<FieldViewQuery['filters']>[number][] = [];
  if (area) filters.push({ field: 'area', filter: { values: [area] } });
  if (section) filters.push({ field: 'section', filter: { values: [section] } });
  if (minimum) filters.push({ field: 'quantity', filter: { conditions: [{ kind: 'number', op: 'gte', value: minimum }] } });
  return { filters, sort: [{ field: 'quantity', direction: 'desc', mode: 'number' }] };
}

function download(rows: StoredRecord[]) {
  const csv = serializeDelimited([
    ['番号', '地区', '工程', '品名', '数量', '時刻'],
    ...rows.map(r => [code(r.key), ...['area', 'section', 'name', 'quantity', 'time'].map(k => String(r.values[k] ?? ''))]),
  ], { protectFormulas: true });
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'records.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function ReportPanel({ screen, call, refresh, disabled }: Props) {
  const [refreshId, reload] = useState(0);
  const [criteria, setCriteria] = useState(initial);
  const { period, area, section, minimum } = criteria;
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ key: string; page: RecordPage }>();
  const [mode, setMode] = useState<RecordSelection['mode']>('page');
  const [excluded, exclude] = useState<string[]>([]);
  const [review, setReview] = useState<BatchPreview>();
  const [drill, setDrill] = useState<StoredRecord[]>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const window = useMemo(() => new RecordWindow<RecordPage>(), []);
  const ticket = useRef(0);
  const request = useMemo<RecordPageRequest>(() => ({
    query: filter(area, section, minimum), offset, limit: size,
  }), [area, section, minimum, offset]);
  const policy = useMemo(() => reportScope(screen.scope, screen.revision, period, value => value),
    [screen.scope, screen.revision, period]);
  const key = JSON.stringify([policy, request, refreshId]);
  const local = useMemo(() => recordReport(screen.rows.filter(row => row.values.period === period), policy, request).page,
    [screen.rows, period, policy, request]);
  const page = result?.key === key ? result.page : undefined;
  const aligned = page && page.complete && page.revision === screen.revision &&
    JSON.stringify([page.matched, page.page, page.groups, page.rows, page.facets]) ===
    JSON.stringify([local.matched, local.page, local.groups, local.rows, local.facets]);
  const selection: RecordSelection = {
    mode, excluded, stamp: (mode === 'all' ? page?.stamp : page?.pageStamp) ?? '',
  };

  useEffect(() => {
    ticket.current++;
    setResult(undefined); setError(''); setReview(undefined); setDrill(undefined); setWorking(false);
    void window.load(key, signal => call<RecordPage>(screen.scope, 'report', { request, period }, signal))
      .then(value => { if (value && window.read(key) === value) setResult({ key, page: value }); })
      .catch(() => setError('集計を取得できません。保存先を再読込してください。'));
    return () => { window.clear(); ticket.current++; };
  }, [key, window, call, screen.scope, period, request, refreshId]);

  function reset() {
    setReview(undefined); exclude([]); setDrill(undefined); setMode('page');
  }
  useEffect(() => { reset(); }, [screen.scope, screen.revision]);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setCriteria({ period: String(data.get('period')), area: String(data.get('area')), section: String(data.get('section')), minimum: Number(data.get('minimum')) });
    setOffset(0);
    reset();
  }

  async function inspect(slice: RecordSlice, csv = false) {
    if (!page || !aligned || working) return;
    const turn = ++ticket.current;
    setWorking(true); setDrill(undefined); setError('');
    try {
      const rows = await call<StoredRecord[]>(screen.scope, 'evidence', { request, period, stamp: page.stamp, slice });
      if (ticket.current !== turn) return;
      if (csv) download(rows);
      else setDrill(rows);
    } catch {
      if (ticket.current === turn) setError('保存先が変わりました。再読込後に集計を選び直してください。');
    } finally { if (ticket.current === turn) setWorking(false); }
  }

  async function batch(approve: boolean) {
    if (!page || !aligned || disabled || working || (approve && !review)) return;
    const turn = ++ticket.current;
    setWorking(true); setError('');
    try {
      const body = { request, period, selection };
      if (approve) {
        await call(screen.scope, 'apply', { ...body, ticket: review!.ticket });
        if (ticket.current === turn) { reset(); await refresh(); }
      } else {
        const next = await call<BatchPreview>(screen.scope, 'preview', body);
        if (ticket.current === turn) setReview(next);
      }
    } catch {
      if (ticket.current === turn) {
        reset();
        setError('確認した版・対象・有効期限を照合できません。再読込して保存状況をご確認ください。');
      }
    } finally { if (ticket.current === turn) setWorking(false); }
  }

  function amount(item: RecordSummary | undefined, selection: RecordSlice, label: string) {
    if (!item) return '—';
    return <button type="button" aria-label={label + 'の明細'} disabled={!aligned || working}
      onClick={() => void inspect(selection)}>{format(item.sum)}</button>;
  }
  function move(next: number) {
    if (mode === 'page') exclude([]);
    setOffset(next); setReview(undefined); setDrill(undefined);
  }
  function options(axis: 'row' | 'column') {
    if (!aligned) return <option value="">再照合が必要です</option>;
    const choices = page!.facets[axis];
    return <>
      <option value="">{choices.length ? 'すべて' : '候補なし'}</option>
      {choices.map(({ value, count }) =>
        <option key={String(value)} value={String(value)}>{String(value)}（{format(count)}件）</option>)}
    </>;
  }
  const total = page ? page.matched.count + page.matched.missing : 0;
  return <section className="record-panel rec-report" aria-label="保存済みの集計">
    <h2>保存済みの集計</h2>
    <p>地区と工程ごとに数量を集計します。合計を選ぶと、同じ版の明細を保存先から読み直します。</p>
    <form className="rec-actions" onSubmit={apply}>
      <label>対象月<select aria-label="対象月" name="period" defaultValue={period}><option>2027-01</option><option>2026-12</option></select></label>
      <label>地区<select key={'a' + key + aligned} aria-label="地区" name="area" disabled={!aligned} defaultValue={area}>
        {options('row')}</select></label>
      <label>工程<select key={'s' + key + aligned} aria-label="工程" name="section" disabled={!aligned} defaultValue={section}>
        {options('column')}</select></label>
      <label>数量の下限<input type="number" name="minimum" min="0" max="999999" defaultValue={0} required /></label>
      <button disabled={working || !aligned}>条件を適用</button>
      <button type="button" disabled={working} onClick={() => { ticket.current++; window.clear(); reset(); setResult(undefined); setWorking(true); void refresh().then(ok => {
        setWorking(false);
        if (ok) { setOffset(0); reload(n => n + 1); }
        else setError('再照合できません。集計を再読込してください。');
      }); }}>集計を再読込</button>
    </form>
    <p>地区と工程の件数は、適用した条件のうち、その項目以外で絞り込んだ結果です。</p>
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">保存済みの明細を照合しています。</p>}
    {page && <>
      <p className="rec-result">{period} ・ {area || '全地区'} ・ {section || '全工程'} ・ {format(minimum)} 点以上 ・ 版 {page.revision}
        ・ {aligned ? '保存先と一致' : '部分集計・再読込が必要です'} ・ 未入力 {page.matched.missing} 件を除外</p>
      <p className="rec-total">条件一致 {total} 件　数量 {format(page.matched.sum)} 点</p>
      {total === 0 ? <p>該当する明細はありません。</p> : <>
        <div className="rec-matrix">
          <table aria-label="地区と工程別の数量">
            <thead><tr><th>地区</th>{sections.map(s => <th key={s}>{s}</th>)}<th>計</th></tr></thead>
            <tbody>{areas.map(a => <tr key={a}>
              <th>{a}</th>
              {sections.map(s => <td key={s}>{amount(page.groups.find(g => g.row === a && g.column === s), { row: a, column: s }, a + '・' + s)}</td>)}
              <td>{amount(page.groups.find(g => g.row === a && g.column === undefined), { row: a }, a + '計')}</td>
            </tr>)}</tbody>
            <tfoot><tr><th>計</th>{sections.map(s => <td key={s}>
              {amount(page.groups.find(g => g.row === undefined && g.column === s), { column: s }, s + '計')}
            </td>)}<td>{amount(page.matched, {}, '総計')}</td></tr></tfoot>
          </table>
        </div>
        {drill && <div className="rec-pending" aria-label="根拠明細">
          <strong>根拠 {drill.length} 件 ・ 合計 {format(drill.reduce((n, d) => n + Number(d.values.quantity), 0))} 点</strong>
          <span>{drill.map(d => code(d.key) + ' ' + d.values.name + ' ' + d.values.quantity + '点').join(' ／ ')}</span>
        </div>}
        <div className="rec-actions">
          <button disabled={!offset || working} onClick={() => move(offset - size)}>前のページ</button>
          <span>表示 {offset + 1}–{offset + page.rows.length} 件 ／ このページ {format(page.page.sum)} 点</span>
          <button disabled={offset + size >= total || working} onClick={() => move(offset + size)}>次のページ</button>
          <button disabled={!aligned || working} onClick={() => void inspect({}, true)}>条件一致全件を CSV 保存</button>
        </div>
        <fieldset disabled={!aligned || disabled || working}>
          <legend>時刻を 14:00 に変更</legend>
          <div className="rec-actions">{(['page', 'all'] as const).map(value =>
            <label key={value}><input type="radio" name="scope" checked={mode === value} onChange={() => {
              setMode(value); exclude([]); setReview(undefined);
            }} />{value === 'page' ? 'このページ' : '条件一致全件'}</label>)}
          </div>
          <p>処理から外す明細を選んでください。確定済みの明細は自動で除外します。</p>
          <div className="rec-items">{page.rows.map(row => <label key={row.key}>
            <input aria-label={code(row.key) + ' を除外'} type="checkbox" disabled={!!row.values.confirmed}
              checked={excluded.includes(row.key)} onChange={event => {
                exclude(event.target.checked ? [...excluded, row.key] : excluded.filter(id => id !== row.key));
                setReview(undefined);
              }} />
            <span>{code(row.key)}　{String(row.values.name)}<br />{row.values.quantity} 点　{row.values.confirmed ? '保護' : row.values.time || '未設定'}</span>
          </label>)}</div>
          <div className="rec-actions">
            <button onClick={() => void batch(false)}>対象を確認</button>
            {review && <>
              <strong>対象 {review.count} 件 ・ 除外 {review.excluded} ・ 重複 {review.duplicates} ・ 保護 {review.locked}</strong>
              <button className="primary" disabled={!review.count} onClick={() => void batch(true)}>確認した明細を更新</button>
              <button onClick={() => setReview(undefined)}>確認を取り消す</button>
            </>}
          </div>
        </fieldset>
      </>}
    </>}
  </section>;
}
