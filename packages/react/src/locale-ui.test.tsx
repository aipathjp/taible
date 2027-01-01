import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GridController, I18n, LatticaChart, LatticaColumnSettings, LatticaFormulaBar, LatticaGrid, LatticaStatusBar,
  TaibleChart, TaibleColumnSettings, TaibleFormulaBar, TaibleGrid, TaibleGroup, TaibleStatusBar, TaibleTable,
  enUS, jaJP, type TaibleGridHandle, type TaibleGridProps,
} from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const create = (rowCount = 2) => new GridController({ rowCount, colCount: 1 });
const grid = () => screen.getByRole('grid');
const filter = () => screen.getByTestId('lattica-filter-0');
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const menu = () => fireEvent.contextMenu(grid(), { clientX: 65, clientY: 10 });
const key = (element: HTMLElement, name: string) => fireEvent.keyDown(element, { key: name });

describe('view language', () => {
  it('exports the same components under both spellings and falls back per message', () => {
    expect(TaibleGrid).toBe(LatticaGrid);
    expect(TaibleColumnSettings).toBe(LatticaColumnSettings);
    expect(TaibleFormulaBar).toBe(LatticaFormulaBar);
    expect(TaibleStatusBar).toBe(LatticaStatusBar);
    expect(TaibleChart).toBe(LatticaChart);
    const ref = createRef<TaibleGridHandle>();
    const props: TaibleGridProps = {
      controller: create(),
      locale: { ...jaJP, messages: { 'filter.search': '候補を検索' } },
    };
    render(<TaibleGrid ref={ref} {...props} />);
    expect(ref.current!.getRowClientRects()).toHaveLength(2);
    fireEvent.click(filter());
    expect(screen.getByRole('searchbox', { name: '候補を検索' })).toBeTruthy();
    click('Cancel');
    expect(new I18n().t('constructor')).toBe('constructor');
    expect(new I18n().t('{constructor}', {})).toBe('{constructor}');
  });

  it('keeps filtered rows and selected keys independent across localized tables', () => {
    const first = create();
    const second = create();
    first.setData([['a'], ['b']]);
    second.setData([['c'], ['d']]);
    const onRequestAdd = vi.fn();
    const onRequest = vi.fn();
    const onChange = vi.fn();
    render(<TaibleGroup title="Results" locale={jaJP} tables={[
      { id: 'a', title: 'First', controller: first, width: 700, rowControls: {
        keys: ['a', 'b'], selection: { selectedKeys: new Set(['a']), onChange },
        actions: [{ id: 'show', label: '詳細', onRequest }], onRequestAdd,
      } },
      { id: 'b', title: 'Second', controller: second, locale: enUS },
    ]} />);
    const local = screen.getByRole('grid', { name: 'First' });
    const other = screen.getByRole('grid', { name: 'Second' });
    expect(local.lang).toBe('ja-JP');
    expect(other.lang).toBe('en-US');
    const header = screen.getByLabelText<HTMLInputElement>('表示中の選択可能な行をすべて選択');
    expect(header.indeterminate).toBe(true);
    fireEvent.click(header);
    expect(onChange).toHaveBeenCalledWith(new Set(['a', 'b']));
    expect(screen.getByLabelText<HTMLInputElement>('1 行目を選択').checked).toBe(true);
    click('行を追加');
    expect(onRequestAdd).toHaveBeenCalledOnce();
    fireEvent.click(within(screen.getByRole('group', { name: '2 行目の操作' })).getByText('詳細'));
    expect(onRequest).toHaveBeenCalledWith({ row: 1, physicalRow: 1, key: 'b' });

    const trigger = within(local).getByLabelText('filter column 0');
    expect(trigger.title).toBe('1 列目を絞り込む');
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: '1 列目の絞り込み' }).lang).toBe('ja-JP');
    click('すべて解除');
    expect(screen.getByText('2 件中 0 件を選択')).toBeTruthy();
    click('適用');
    expect(document.activeElement).toBe(local);
    expect(first.getRowCount()).toBe(0);
    expect(second.getRowCount()).toBe(2);
    expect(header.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('0 件中 0 件を選択・表示外 1 件');
    fireEvent.click(within(other).getByLabelText('filter column 0'));
    expect(screen.getByRole('searchbox', { name: 'Search values' })).toBeTruthy();
    click('Cancel');
    expect(document.activeElement).toBe(other);
    fireEvent.click(trigger);
    click('絞り込みを解除');
    expect(first.getRowCount()).toBe(2);
    expect(screen.getByRole('status').textContent).toBe('2 件中 1 件を選択・表示外 0 件');
  });

  it('retains the search and draft across language changes, pages, composition and tab navigation', () => {
    const controller = create(53);
    controller.setData([[null], ...Array.from({ length: 52 }, (_, i) => ['Item ' + i])]);
    const { rerender } = render(<TaibleGrid controller={controller} locale={jaJP} />);
    fireEvent.click(filter());
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: '値を検索' });
    expect(document.activeElement).toBe(search);
    const apply = screen.getByTestId('lattica-filter-apply');
    fireEvent.keyDown(search, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(apply);
    key(apply, 'Tab');
    expect(document.activeElement).toBe(search);
    expect(key(search, 'Tab')).toBe(true);
    fireEvent.keyDown(search, { key: 'Escape', isComposing: true });
    click('次へ');
    expect(screen.getByText('2 / 2')).toBeTruthy();
    click('前へ');
    click('すべて解除');
    fireEvent.change(search, { target: { value: '空白' } });
    expect(screen.getByText('（空白）')).toBeTruthy();
    expect(screen.getByTestId('lattica-filter-opt-(blank)')).toBeTruthy();
    click('すべて選択');
    expect(screen.getByText('53 件中 1 件を選択')).toBeTruthy();
    rerender(<TaibleGrid controller={controller} locale={enUS} />);
    expect(search.value).toBe('空白');
    expect(screen.getByText('No matching values')).toBeTruthy();
    expect(screen.getByText('1 / 53 selected')).toBeTruthy();
    rerender(<TaibleGrid controller={controller} locale={jaJP} />);
    fireEvent.change(search, { target: { value: 'absent' } });
    expect(screen.getByText('一致する値はありません')).toBeTruthy();
    click('適用');
    expect(controller.getRowCount()).toBe(1);
    expect(controller.getValue(0, 0)).toBeNull();
    fireEvent.click(filter());
    key(screen.getByRole('searchbox'), 'Escape');
    expect(document.activeElement).toBe(grid());
  });

  it('honors application text and keeps the grid clear of a wrapped summary', () => {
    let observe: ResizeObserverCallback;
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) { observe = cb; }
      observe() {}
      disconnect() {}
    });
    const controller = create();
    const { rerender } = render(<TaibleTable controller={controller} width={240} height={150} locale={jaJP} rowControls={{
      keys: ['first', 'second'], selection: { selectedKeys: new Set(), onChange: vi.fn() },
      onRequestAdd: vi.fn(), labels: { add: '新規明細を作成', selectAll: 'まとめて選択', summary: () => '集計' },
    }} />);
    expect(screen.getByRole('button', { name: '新規明細を作成' }).textContent).toBe('+');
    expect(screen.getByLabelText('まとめて選択')).toBeTruthy();
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('集計');
    act(() => observe([{
      target: status, contentRect: new DOMRect(0, 0, 240, 49.5),
      borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [],
    }], {} as ResizeObserver));
    expect(grid().style.height).toBe('100px');
    expect(screen.getByTestId('taible-row-selection').style.height).toBe('100px');
    expect(screen.getByTestId('taible-row-actions').style.height).toBe('100px');
    rerender(<TaibleTable controller={controller} fill height={150} rowControls={{ keys: ['first', 'second'] }} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(grid().style.height).toBe('150px');
  });

  it('translates built-in menus, keeps focus in the grid and preserves custom menu text', () => {
    const controller = create();
    const { rerender } = render(<TaibleGrid controller={controller} locale={jaJP} showFilterIcons={false} />);
    menu();
    const copy = screen.getByText('コピー');
    expect(document.activeElement).toBe(copy);
    expect(screen.getAllByRole('menuitem').map(e => e.textContent)).toEqual([
      'コピー', '切り取り', '貼り付け', '内容をクリア', '元に戻す', 'やり直す', '絞り込み…', '列を非表示', 'すべての列を表示',
    ]);
    fireEvent.wheel(screen.getByRole('menu'), { deltaY: 30 });
    key(copy, 'ArrowUp');
    expect(document.activeElement).toBe(screen.getByText('すべての列を表示'));
    key(screen.getByText('すべての列を表示'), 'ArrowDown');
    expect(document.activeElement).toBe(copy);
    key(copy, 'Escape');
    expect(document.activeElement).toBe(grid());
    menu();
    key(screen.getByText('絞り込み…'), 'Enter');
    expect(screen.getByRole('searchbox', { name: '値を検索' })).toBeTruthy();
    click('キャンセル');
    menu();
    key(screen.getByText('コピー'), 'Tab');
    expect(screen.queryByRole('menu')).toBeNull();
    menu();
    rerender(<TaibleGrid controller={controller} locale={enUS} />);
    expect(screen.queryByRole('menu')).toBeNull();
    const action = vi.fn();
    rerender(<TaibleGrid controller={controller} locale={jaJP}
      contextMenu={() => [{ id: 'copy', label: '独自の操作', action }]} />);
    menu();
    key(screen.getByText('独自の操作'), ' ');
    expect(action).toHaveBeenCalledOnce();
  });

  it('keeps stable ARIA hooks for header and settings controls while translating their descriptions', () => {
    const controller = create();
    render(<TaibleGrid controller={controller} locale={jaJP} />);
    const sort = screen.getByLabelText('sort column 0');
    expect(sort.title).toBe('1 列目を並べ替える');
    key(sort, 'ArrowDown');
    expect(controller.getSortDirection(0)).toBeNull();
    key(sort, 'Enter');
    expect(controller.getSortDirection(0)).toBe('asc');
    key(sort, ' ');
    expect(controller.getSortDirection(0)).toBe('desc');
    const { rerender } = render(<TaibleColumnSettings controller={controller} locale={jaJP} showWidths />);
    expect(screen.getByText('列の設定')).toBeTruthy();
    expect(screen.getByLabelText('Show A').title).toBe('A を表示');
    const width = screen.getByLabelText<HTMLInputElement>('A の列幅');
    fireEvent.change(width, { target: { value: '75' } });
    expect(controller.getColumnWidth(0)).toBe(75);
    click('列幅をリセット');
    expect(controller.getColumnWidth(0)).not.toBe(75);
    fireEvent.click(screen.getByLabelText('Show A'));
    click('すべて表示');
    expect(controller.getColCount()).toBe(1);
    rerender(<TaibleColumnSettings controller={controller} locale={jaJP} title="表示項目" />);
    expect(screen.getByText('表示項目')).toBeTruthy();
  });
});
