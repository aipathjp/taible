'use client';

import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { normalizeRange, parseClipboard, toClipboardText } from '@ai-path/tb-core';
import {
  TaibleDesignPanel, TaibleGroup, jaJP, selectedRowKeys, useDesignTheme, useGridController,
  type CellMetaProvider, type GridColumnSizing, type GridDesign, type RowKey, type RowSelection, type TaibleGridHandle, type TaibleGroupItem, type TaibleGroupLayout,
} from '@ai-path/tb-react';
import {
  cellRules, compare, createProjects, detailColumns, details, locked, projectColumns, projectViews,
  summaryColumns, updateByKey, visibleProjects, widthColumns, widthRoles, widths, type Project,
} from './projects';
import { ProjectDialog, type DialogRequest } from './ProjectDialog';
import './operations.css';

const initial: GridDesign = { template: 'liquidGlass', mode: 'system' };
const shared = {
  autoHeight: true, showRowNumbers: false, tabNavigation: false, overflowTooltip: true,
  outsideClickDeselects: false, contextMenu: 'clipboard-only',
} as const;
const report = { ...shared, filterable: false, sortable: false } as const;
const detailSizing = { rules: { item: 'status', cost: 'amount', share: 'status' } } as const;
const summarySizing = { rules: {
  category: { basis: '5em', min: '4em', weight: 0 }, count: { basis: '4em', min: '4em', weight: 0 },
  estimate: 'amount', actual: 'amount', balance: 'amount',
} } as const;
const yen = new Intl.NumberFormat('ja-JP');
const format = (n: number) => yen.format(n) + ' 円';

export default function Operations() {
  const [grid] = useState(createProjects);
  const projectRef = useRef<TaibleGridHandle>(null);
  const [maxVisibleRows, setMaxVisibleRows] = useState<number | undefined>(8);
  const [windowRows, setWindowRows] = useState('');
  const detailGrid = useGridController({ rowCount: 0, colCount: detailColumns.length });
  const summaryGrid = useGridController({ rowCount: 0, colCount: summaryColumns.length });
  const [revision, refresh] = useReducer(n => n + 1, 0);
  useEffect(() => grid.on('change', refresh), [grid]);
  const { keys, visible, current } = useMemo(() => visibleProjects(grid), [grid, revision]);
  const comparison = useMemo(() => compare(visible), [visible]);
  const detail = useMemo(() => details(current), [current]);
  const total = comparison[comparison.length - 1]!;
  const [layout, setLayout] = useState<TaibleGroupLayout>('wrap');
  const [columnSizing, setSizing] = useState<GridColumnSizing>(widths.balanced);
  const preset = Object.keys(widths).find(key => widths[key as keyof typeof widths] === columnSizing);
  const roles = useMemo(() => widthRoles(columnSizing), [columnSizing]);
  const [design, setDesign] = useState(initial);
  const [settings, setSettings] = useState(false);
  const [dialog, setDialog] = useState<DialogRequest>();
  const [selectedKeys, setSelection] = useState<Set<RowKey>>(new Set());
  const [notice, setNotice] = useState('');
  const [example, setExample] = useState<{ hint: string; revision: number }>();
  const [clipboard, setClipboard] = useState('');
  const [showClipboard, setShowClipboard] = useState(false);
  const nextId = useRef(111);
  const added = useRef<string | null>(null);
  useEffect(() => {
    if (added.current === null) return;
    // Resolve the new key after the sorted view and scroll bounds have updated.
    const row = visible.findIndex(project => project.id === added.current);
    added.current = null;
    if (row >= 0) projectRef.current?.scrollCellIntoView(row, grid.getActiveCell().col);
  }, [grid, visible]);
  const theme = useDesignTheme(design);
  const rules = useMemo<CellMetaProvider>(() => (row, col) => {
    const meta = cellRules(grid, row, col);
    return meta.readOnly ? { background: theme.headerBackground, color: theme.headerTextColor, ...meta } : meta;
  }, [grid, theme]);
  const rowSelection = useMemo<RowSelection>(() => ({
    selectedKeys, onChange: setSelection, isSelectable: ({ key }) => !locked.has(String(key)),
  }), [selectedKeys]);
  const copyRows = useMemo(() => {
    if (!showClipboard || !selectedKeys.size) return [];
    const eligible = new Set(selectedRowKeys(grid, keys, rowSelection));
    return visible.flatMap(({ id }, row) => eligible.has(id) ? [row] : []);
  }, [grid, keys, visible, rowSelection, selectedKeys, showClipboard]);
  const bounds = normalizeRange(grid.selection.getSelectionBounds());
  const destination = visible[bounds.top];
  const scrollable = maxVisibleRows !== undefined && visible.length > maxVisibleRows;
  const range = scrollable ? windowRows || '1〜' + maxVisibleRows : '';

  function trackWindow() {
    const rows = scrollable && projectRef.current?.getRowClientRects();
    setWindowRows(rows && rows.length ? (rows[0]!.row + 1) + '〜' + (rows[rows.length - 1]!.row + 1) : '');
  }
  function reveal(row: number) {
    projectRef.current?.scrollCellIntoView(row, grid.getActiveCell().col);
  }

  const field = widthColumns[grid.getPhysicalCol(grid.getActiveCell().col)]!.column;
  const atEnd = field === 'rating' || field === 'due';
  function jump(column: 'id' | 'rating') {
    const col = grid.view.cols.getVisualIndex(widthColumns.findIndex(entry => entry.column === column));
    const { row } = grid.getActiveCell();
    grid.selection.setActive({ row, col });
    projectRef.current?.scrollCellIntoView(row, col);
    projectRef.current?.focus();
  }

  function applyExample(index: string) {
    const view = projectViews[Number(index)];
    if (!view) return;
    grid.applyFieldViewQuery({ ...view.query, replaceFilters: true });
    if (grid.getRowCount()) {
      grid.selection.setActive({ row: 0, col: 0 });
      projectRef.current?.scrollCellIntoView(0, 0);
    }
    setNotice('');
    setExample({ hint: view.hint, revision: grid.dataRevision });
  }

  // Keep the current filters and order valid after the complete edit or undo.
  function refreshQuery() {
    if (hasQuery()) grid.reapplyView();
  }

  function hasQuery() {
    return grid.sortLevelCount > 0 || widthColumns.some((_, col) => grid.hasColumnFilter(col));
  }

  function open(action: 'view' | 'edit' | 'remove', key: RowKey) {
    const project = visible.find(row => row.id === key);
    if (project) setDialog({ action, project });
  }

  function save(next: Project | null) {
    if (!dialog || dialog.action === 'view') return;
    if (dialog.action === 'add') {
      if (!next) return;
      const id = 'P-' + nextId.current++;
      grid.insertRow(grid.view.rows.length, { ...next, id });
      added.current = id;
      const hidden = grid.view.rows.getVisualIndex(grid.view.rows.length - 1) < 0;
      setNotice(id + ' を追加しました。' + (hidden ? '絞り込みの対象外です。' : ''));
    } else {
      const id = dialog.project.id;
      if (!updateByKey(grid, id, next)) setNotice('対象の行を確認できませんでした。');
      else {
        if (next) refreshQuery();
        setNotice(id + (next ? ' を更新しました。' : ' を削除しました。「元に戻す」で復元できます。'));
      }
    }
    setDialog(undefined);
  }

  function copy(matrix: string[][]) {
    const text = toClipboardText(matrix);
    setClipboard(text);
    setNotice('表示値を転記欄に取り込みました。');
    void navigator.clipboard?.writeText(text).then(
      () => setNotice('表示値をコピーしました。'),
      () => setNotice('転記欄からテキストをコピーできます。'),
    );
  }

  function copyVisible(rows: number[]) {
    copy(rows.map(row => Array.from({ length: grid.getColCount() }, (_, col) => grid.getDisplay(row, col))));
  }

  function paste() {
    try {
      setNotice('変更はありません。読み取り専用のセルと同じ表示値はそのまま残ります。');
      grid.paste(parseClipboard({ text: clipboard }));
    } catch {
      setNotice('貼り付ける範囲を小さくしてください。');
    }
  }

  const tables: TaibleGroupItem[] = [
    {
      ...shared, id: 'projects', title: '案件一覧', width: 1100, controller: grid,
      columns: projectColumns, columnSizing, cellMeta: rules, gridRef: projectRef,
      bodyScroll: maxVisibleRows ? { maxVisibleRows } : false,
      onLayoutChange: trackWindow,
      linkActivation: 'click',
      onCellAction: ({ value }) => open('view', String(value)),
      onInputReject: e => {
        const field = widthColumns[grid.getPhysicalCol(e.col)]?.column;
        if (field === 'rating') setNotice('評価は1から5までの整数で入力してください。');
        else if (field === 'due') setNotice('期限日は 2027-02-14 のように実在する日付を入力してください。');
        else setNotice(e.reason === 'option' ? '区分に合う進捗を選んでください。' : '入力の形式を確認してください。');
      },
      onCellCommit: e => {
        // The details form updates multiple fields of one row in a transaction.
        if (e.source !== 'details') refreshQuery();
        if (e.source === 'paste') setNotice(e.changes.length + ' セルに貼り付けました。');
      },
      rowControls: {
        keys, labels: { add: '＋ 追加' }, onRequestAdd: () => setDialog({ action: 'add' }),
        selection: rowSelection,
        actions: [
          { id: 'edit', label: '詳細', onRequest: ({ key }) => open('edit', key) },
          {
            id: 'remove', label: '削除', onRequest: ({ key }) => open('remove', key),
            disabledReason: ({ key }) => locked.has(String(key)) ? '確定済み' : null,
          },
        ],
      },
    },
    {
      ...report, id: 'costs', title: current ? '費用明細　' + current.id + ' ' + current.name : '費用明細　対象なし',
      width: 385, controller: detailGrid, columnSizing: detailSizing, columns: detailColumns, rows: detail,
    },
    {
      ...report, id: 'comparison', title: '区分別の比較（円）', width: 565,
      controller: summaryGrid, columnSizing: summarySizing, columns: summaryColumns, rows: comparison,
    },
  ];

  return (
    <main lang="ja" className="operations" style={{
      '--paper': theme.background, '--ink': theme.textColor, '--accent': theme.activeBorder,
      '--line': theme.gridLineColor, '--curve': Math.min(theme.borderRadius ?? 6, 12) + 'px',
    } as CSSProperties}>
      <div className="ops-workspace">
        <header className="ops-heading">
          <div>
            <h1>企画展の案件管理</h1>
            <p>架空のデータです。編集内容はこの画面だけに反映されます。</p>
          </div>
          <button type="button" className="ops-primary" aria-expanded={settings} aria-controls="ops-settings"
            onClick={() => setSettings(!settings)}>
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M1 5h4m5 0h9M1 15h9m5 0h4" /><circle cx="7.5" cy="5" r="2.5" /><circle cx="12.5" cy="15" r="2.5" />
            </svg>
            表示設定
          </button>
        </header>
        <div id="ops-settings" hidden={!settings}>
          {settings && <TaibleDesignPanel
            design={design} onChange={setDesign} locale={jaJP} resetDesign={initial}
            columnWidths={{
              columns: widthColumns, value: roles,
              onChange(next, changed) {
                const index = widthColumns.findIndex(field => field.column === changed);
                grid.resetColumnWidths(changed === undefined ? undefined : index);
                // Retain custom weights and manual widths on unrelated columns.
                setSizing({ rules: Object.fromEntries(next.map(({ column, role }) => [
                  column, column === changed ? role : columnSizing.rules?.[column] ?? role,
                ])) });
              },
              onResetManualWidths: () => grid.resetColumnWidths(),
            }}
          />}
        </div>

        <dl className="ops-totals">
          <div><dt>表示中の案件</dt><dd>{visible.length} <span>/ {keys.length} 件</span></dd></div>
          <div><dt>見積合計</dt><dd>{format(total.estimate)}</dd></div>
          <div><dt>実績合計</dt><dd>{format(total.actual)}</dd></div>
          <div><dt>残額</dt><dd>{format(total.estimate - total.actual)}</dd></div>
        </dl>

        <section className="ops-tools" aria-label="案件一覧の操作">
          <div>
            <label>配置
              <select aria-label="配置" value={layout} onChange={e => setLayout(e.target.value as TaibleGroupLayout)}>
                <option value="wrap">自動折り返し</option><option value="joined">横並び</option>
                <option value="stack">縦積み</option><option value="tabs">タブ</option>
              </select>
            </label>
            <label>列幅
              <select aria-label="列幅" value={preset ?? 'custom'} onChange={e => {
                setSizing(widths[e.target.value as keyof typeof widths]);
                grid.resetColumnWidths();
              }}>
                {!preset && <option disabled value="custom">{roles.length ? '列別に設定' : '自動'}</option>}
                <option value="balanced">標準</option><option value="titles">案件名を広く</option>
                <option value="amounts">金額を広く</option>
              </select>
            </label>
          </div>
          <div>
            <button type="button" disabled={!grid.undo.canUndo()} onClick={() => { grid.undoLast(); setNotice('元に戻しました。'); }}>元に戻す</button>
            <button type="button" disabled={!grid.undo.canRedo()} onClick={() => { grid.redoLast(); setNotice('やり直しました。'); }}>やり直す</button>
            <button type="button" disabled={!selectedKeys.size} onClick={() => setSelection(new Set())}>選択解除</button>
            <button type="button" className="ops-reset" disabled={!hasQuery()} onClick={() => { grid.clearView(); setNotice('絞り込みと並べ替えを解除しました。'); }}>絞り込み・並べ替え解除</button>
            <button type="button" aria-expanded={showClipboard} aria-controls="ops-copy" onClick={() => setShowClipboard(!showClipboard)}>Excel と転記</button>
          </div>
        </section>
        <div className="ops-transfer" id="ops-copy" hidden={!showClipboard}>
          <label>転記欄（タブ区切り）
            <textarea rows={2} value={clipboard} spellCheck={false} onChange={e => setClipboard(e.target.value)} />
          </label>
          <div>
            <button type="button" onClick={() => copy(grid.copySelection())} disabled={!destination}>一覧の表示値をコピー</button>
            <button type="button" disabled={!copyRows.length} onClick={() => copyVisible(copyRows)}>選択行をコピー（{copyRows.length} 件）</button>
            <button type="button" disabled={!visible.length} onClick={() => copyVisible(visible.map((_, row) => row))}>
              表示中の全行をコピー（{visible.length} 件）
            </button>
            <button type="button" onClick={paste} disabled={!destination || !clipboard}>一覧に貼り付け</button>
            {destination && <span>開始位置　{destination.id}・{bounds.left + 1} 列目</span>}
          </div>
        </div>
        <p role="status" className="ops-note">{!visible.length
          ? '該当する案件がありません。絞り込みを解除すると一覧に戻れます。'
          : notice || (example?.revision === grid.dataRevision && example.hint) || '番号で参照、ダブルクリックで編集。列の ▽ から日付・金額・色・信号で絞り込めます。'}</p>
        <section className="ops-tools ops-window" aria-label="案件一覧の表示位置">
          <div>
            <label>条件例
              <select aria-label="絞り込みと並べ替えの例" value="" onChange={event => applyExample(event.target.value)}>
                <option value="" disabled>条件を選ぶ</option>
                {projectViews.map((view, index) => <option key={view.label} value={index}>{view.label}</option>)}
              </select>
            </label>
            <label>明細
              <select aria-label="案件一覧の表示行数" value={maxVisibleRows ?? ''}
                onChange={event => setMaxVisibleRows(Number(event.target.value) || undefined)}>
                {[4, 6, 8].map(n => <option key={n} value={n}>見出し固定・{n}行</option>)}
                <option value="">全行表示</option>
              </select>
            </label>
          </div>
          <div>
            <button type="button" disabled={!visible.length}
              onClick={() => jump(atEnd ? 'id' : 'rating')}>
              {atEnd ? '番号へ' : '期限・評価へ'}
            </button>
            <span>{range ? range + ' / ' : ''}{visible.length} 行</span>
            <button type="button" disabled={!scrollable}
              onClick={() => reveal(0)}>先頭へ</button>
            <button type="button" disabled={!scrollable}
              onClick={() => reveal(visible.length - 1)}>末尾へ</button>
          </div>
        </section>
        <TaibleGroup title="案件と費用" tables={tables} layout={layout} design={design} locale={jaJP} />
        <p className="ops-note">セルを選ぶと、対応する案件の明細を表示します。確定済みの行は編集できません。参照コードは先頭のゼロや等号を保ちます。</p>
        {dialog && <ProjectDialog request={dialog} close={() => {
          setDialog(undefined);
          if (dialog.action === 'view') projectRef.current?.focus();
        }} submit={save} />}
      </div>
    </main>
  );
}
