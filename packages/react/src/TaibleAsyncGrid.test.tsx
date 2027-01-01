import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AsyncRowModel, type RowBlock } from '@ai-path/tb-data';
import { ClipboardLimitError, jaJP, TaibleAsyncGrid, type TaibleAsyncGridHandle } from './index.js';
import { createMockContext } from './test-utils.js';

type Row = { id: string; value: number };
const columns = [{ headerName: 'Identifier', field: 'id', width: 144 }, { headerName: 'Value', field: 'value', format: '0.00' }];
const data = (offset: number, count: number, total = 1_000_000) => ({
  total,
  rows: Array.from({ length: Math.max(0, Math.min(count, total - offset)) }, (_, i) => ({
    id: String(offset + i).padStart(6, '0'), value: offset + i,
  })),
});
const remote = () => screen.getByTestId('taible-async-grid');
const grid = () => screen.getByTestId('lattica-grid');
const refForRows = () => createRef<TaibleAsyncGridHandle<Row>>();
const flush = () => act(async () => { await Promise.resolve(); });
const original = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  HTMLCanvasElement.prototype.getContext = original;
});

describe('TaibleAsyncGrid', () => {
  it('paints only the requested window as literal text, preserving groups, widths and typed formats', async () => {
    const context = createMockContext();
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => context, writable: true });
    const fetcher = vi.fn(async (offset: number, limit: number) => data(offset, limit));
    const model = new AsyncRowModel({ blockSize: 10, maxCachedBlocks: 2, fetcher });
    const ref = refForRows();
    const onCellClick = vi.fn();
    const grouped = [{ headerName: 'Values', children: [
      ...columns, { headerName: 'Remote', field: 'remote' }, { headerName: 'Empty' },
    ] }];
    const { rerender } = render(<StrictMode>
      <TaibleAsyncGrid ref={ref} columns={grouped} model={model} width={530} height={144} onCellClick={onCellClick}
        getValue={(record, column) => {
          if (column.field === 'remote') return '=1+1';
          if (column.field === 'id') return record.id;
          if (column.field === 'value') return record.value;
          return null;
        }} />
    </StrictMode>);
    await flush();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(ref.current!.getSnapshot()).toMatchObject({ status: 'ready', start: 0, end: 4, total: 1_000_000, loadedRows: 4 });
    expect(grid().getAttribute('aria-rowcount')).toBe('4');
    expect(screen.getByText('Values')).toBeTruthy();
    expect(screen.getByText('Identifier').closest('[role="columnheader"]')?.getAttribute('style')).toContain('144px');
    expect(screen.queryByLabelText('filter column 1')).toBeNull();
    expect(screen.queryByLabelText('sort column 1')).toBeNull();
    const texts = context.calls.filter(call => call.method === 'fillText').map(call => call.args[0]);
    expect(texts).toEqual(expect.arrayContaining(['000001', '1.00', '=1+1']));
    fireEvent.mouseDown(grid(), { clientX: 40, clientY: 60 });
    expect(onCellClick).toHaveBeenCalledWith({ id: '000000', value: 0 }, 0, 0);
    fireEvent.keyDown(grid(), { key: 'x' });
    expect(screen.queryByTestId('lattica-editor')).toBeNull();
    const clipboardData = new DataTransfer();
    fireEvent.copy(grid(), { clipboardData });
    expect(clipboardData.getData('text/plain')).toBe('');
    rerender(<StrictMode>
      <TaibleAsyncGrid ref={ref} columns={columns} model={model} height={120} width={420} />
    </StrictMode>);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(remote().style.width).toBe('420px');
  });

  it('jumps to the middle and end, reads no more than requested blocks, and supports native scrolling and keys', async () => {
    const fetcher = vi.fn(async (offset: number, limit: number) => data(offset, limit));
    const model = new AsyncRowModel({ fetcher, blockSize: 8, maxCachedBlocks: 2 });
    const ref = refForRows();
    const onStateChange = vi.fn();
    render(<TaibleAsyncGrid ref={ref} columns={columns} model={model} height={120} onStateChange={onStateChange} />);
    await flush();
    act(() => ref.current!.scrollToRow(500_000));
    await flush();
    expect(ref.current!.getRow(500_000)?.id).toBe('500000');
    expect(ref.current!.getRow(0)).toBeUndefined();
    expect(ref.current!.getRow(500_004)).toBeUndefined();
    expect(remote().scrollTop).toBeGreaterThan(0);
    act(() => ref.current!.scrollToRow(999_999));
    await flush();
    expect(ref.current!.getSnapshot()).toMatchObject({
      total: 1_000_000, start: 999_996, end: 1_000_000, loadedRows: 4,
      stats: { fetchedRows: 24, cachedBlocks: 2, requests: 3, evictions: 1 },
    });
    expect(ref.current!.getRow(999_999)?.value).toBe(999_999);
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([0, 500_000, 999_992]);
    expect(onStateChange).toHaveBeenLastCalledWith(ref.current!.getSnapshot());
    remote().scrollTop = 0;
    fireEvent.scroll(remote());
    await flush();
    expect(ref.current!.getRow(0)?.value).toBe(0);
    for (const [key, start] of [['ArrowDown', 1], ['ArrowUp', 0], ['PageDown', 4], ['PageUp', 0], ['End', 999996], ['Home', 0]] as const) {
      fireEvent.keyDown(grid(), { key });
      await flush();
      expect(ref.current!.getSnapshot().start).toBe(start);
    }
    expect(() => ref.current!.scrollToRow(-1)).toThrow(/index/);
    act(() => {
      ref.current!.scrollToRow(0);
      ref.current!.retry();
      ref.current!.cancel();
    });
    expect(ref.current!.getSnapshot().status).toBe('ready');
  });

  it('keeps a viewport larger than the cache and queue without evicting its own visible rows or retrying', async () => {
    const fetcher = vi.fn(async (offset: number, limit: number) => data(offset, limit));
    const model = new AsyncRowModel({ fetcher, blockSize: 2, maxCachedBlocks: 1, maxConcurrent: 1, maxQueuedBlocks: 0 });
    const ref = refForRows();
    render(<TaibleAsyncGrid columns={columns} model={model} height={168} ref={ref} />);
    await flush();
    expect(ref.current!.getSnapshot()).toMatchObject({ loadedRows: 6, stats: { cachedBlocks: 1, requests: 3 } });
    expect(ref.current!.getRow(0)?.id).toBe('000000');
    expect(model.getRow(0)).toBeUndefined();
    act(() => ref.current!.scrollToRow(1));
    await flush();
    expect(ref.current!.getRow(1)?.value).toBe(1);
    expect(ref.current!.getRow(6)?.value).toBe(6);
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([0, 2, 4, 6]);
  });

  it('honors explicit model lookahead, retains the anchor on refresh and clamps when results shrink', async () => {
    let total = 100;
    const model = new AsyncRowModel({ blockSize: 10, prefetchBlocks: 1, maxCachedBlocks: 2,
      fetcher: async (offset, limit) => data(offset, limit, total) });
    const ref = refForRows();
    render(<TaibleAsyncGrid columns={columns} model={model} height={120} ref={ref} />);
    await flush();
    expect(model.getStats().requests).toBe(2);
    act(() => ref.current!.scrollToRow(12));
    expect(ref.current!.getRow(12)?.value).toBe(12);
    act(() => ref.current!.refresh());
    await flush();
    expect(ref.current!.getSnapshot().start).toBe(12);
    total = 8;
    act(() => ref.current!.refresh());
    await flush();
    expect(ref.current!.getSnapshot()).toMatchObject({ start: 4, end: 8, loadedRows: 4, total: 8 });
    expect(ref.current!.getRow(7)?.value).toBe(7);
  });

  it('does not poll empty or failed results and retries an incomplete result only on request', async () => {
    let responses = 0;
    const model = new AsyncRowModel<Row>({ fetcher: async () => {
      responses++;
      if (responses === 1) throw new Error('unexpected response detail');
      if (responses === 2) return { rows: [], total: 10 };
      return { rows: [], total: 0 };
    } });
    const ref = refForRows();
    const { rerender } = render(<TaibleAsyncGrid columns={columns} model={model} ref={ref} />);
    await flush();
    expect(screen.getByText('Could not load rows')).toBeTruthy();
    expect(screen.queryByText('unexpected response detail')).toBeNull();
    rerender(<TaibleAsyncGrid columns={columns} model={model} ref={ref} height={160} />);
    expect(responses).toBe(1);
    fireEvent.click(screen.getByText('Retry'));
    await flush();
    expect(responses).toBe(2);
    expect(ref.current!.getSnapshot().status).toBe('error');
    fireEvent.click(screen.getByText('Retry'));
    await flush();
    expect(screen.getByText('No matching rows')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(ref.current!.getSnapshot()).toMatchObject({ status: 'empty', total: 0, loadedRows: 0 });
    fireEvent.scroll(remote());
    expect(responses).toBe(3);
  });

  it('coalesces requests, aborts obsolete reads and never displays late arrivals from a different query or model', async () => {
    const pending: { resolve: (rows: RowBlock<Row>) => void; signal?: AbortSignal }[] = [];
    const model = new AsyncRowModel<Row>({ blockSize: 10, fetcher: (_offset, _limit, signal) =>
      new Promise(resolve => { pending.push({ resolve, signal }); }) });
    const ref = refForRows();
    const { rerender, unmount } = render(<TaibleAsyncGrid columns={columns} model={model} queryKey="a" height={120} ref={ref} />);
    await flush();
    expect(screen.getByText('Loading rows…')).toBeTruthy();
    act(() => {
      ref.current!.scrollToRow(1);
      ref.current!.scrollToRow(1);
    });
    expect(pending).toHaveLength(1);
    act(() => ref.current!.scrollToRow(50));
    expect(pending[0]!.signal!.aborted).toBe(true);
    expect(ref.current!.getRow(50)).toBeUndefined();
    expect(grid().getAttribute('aria-rowcount')).toBe('0');
    fireEvent.click(screen.getByText('Cancel'));
    expect(pending[1]!.signal!.aborted).toBe(true);
    expect(screen.getByText('Loading cancelled')).toBeTruthy();
    fireEvent.click(screen.getByText('Retry'));
    await act(async () => pending[2]!.resolve(data(50, 10, 70)));
    expect(ref.current!.getSnapshot()).toMatchObject({ status: 'ready', total: 70, start: 50 });
    rerender(<TaibleAsyncGrid columns={columns} model={model} queryKey="b" height={120} ref={ref} />);
    await flush();
    expect(ref.current!.getSnapshot()).toMatchObject({ status: 'loading', start: 0, total: null });
    expect(model.isTotalKnown()).toBe(false);
    expect(remote().hasAttribute('data-total')).toBe(false);
    await act(async () => pending[0]!.resolve(data(0, 10, 55)));
    expect(ref.current!.getSnapshot().total).toBeNull();
    const second = new AsyncRowModel<Row>({ fetcher: async () => data(0, 2, 2) });
    rerender(<TaibleAsyncGrid columns={columns} model={second} queryKey="b" height={120} ref={ref} />);
    await flush();
    expect(pending[3]!.signal!.aborted).toBe(true);
    await act(async () => pending[3]!.resolve(data(0, 10, 77)));
    expect(ref.current!.getSnapshot()).toMatchObject({ total: 2, loadedRows: 2 });
    act(() => second.invalidate());
    expect(ref.current!.getSnapshot()).toMatchObject({ status: 'cancelled', total: null, loadedRows: 0 });
    expect(ref.current!.getRow(0)).toBeUndefined();
    unmount();
  });

  it('sizes visible records from parent measurements, multiline headings and font metrics', async () => {
    let resize!: (entries: { contentRect: { height: number } }[]) => void;
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly handler: typeof resize) {}
      observe(element: Element) {
        if (element.getAttribute('data-testid') === 'taible-async-grid') resize = this.handler;
      }
      disconnect() {}
    });
    const model = new AsyncRowModel<Row>({ fetcher: async () => data(0, 100) });
    const ref = refForRows();
    const defs = [{ headerName: 'Line\nname', children: [
      { headerName: 'No.', field: 'id' }, { headerName: 'Amount', field: 'value', showWhen: 'closed' as const },
    ] }];
    const { rerender } = render(<TaibleAsyncGrid fill columns={defs} model={model} ref={ref} />);
    await flush();
    act(() => resize([{ contentRect: { height: 0 } }, { contentRect: { height: 210 } }]));
    expect(ref.current!.getSnapshot().loadedRows).toBe(6);
    expect(grid().getAttribute('aria-colcount')).toBe('1');
    rerender(<TaibleAsyncGrid fill columns={defs} model={model} ref={ref} theme={{ fontSize: 20, headerLineHeight: undefined, headerPaddingY: undefined }} />);
    expect(ref.current!.getSnapshot().loadedRows).toBe(3);
    expect(remote().style.height).toBe('100%');
  });

  it('renders collapsed defaults, missing fields and booleans without reading inherited fields', async () => {
    const model = new AsyncRowModel({ fetcher: async () => ({ rows: [{ active: false, amount: null }], total: 1 }) });
    const columns = [{ headerName: 'Group', collapsible: true, collapsedByDefault: true, children: [
      { headerName: 'Hide', field: 'hidden', showWhen: 'open' as const },
      { headerName: 'Active', field: 'active', showWhen: 'closed' as const },
      { headerName: 'Missing', field: 'toString' }, { headerName: 'Empty' },
      { headerName: 'Amount', field: 'amount' },
    ] }];
    render(<TaibleAsyncGrid columns={columns} model={model} />);
    await waitFor(() => expect(remote().dataset.status).toBe('ready'));
    expect(grid().getAttribute('aria-colcount')).toBe('4');
    expect(screen.queryByText('Hide')).toBeNull();
    fireEvent.mouseDown(grid(), { clientX: 20, clientY: 52 });
  });

  it('rejects empty definitions before loading', () => {
    const model = new AsyncRowModel<Row>({ fetcher: async () => data(0, 1) });
    expect(() => render(<TaibleAsyncGrid columns={[]} model={model} />)).toThrow(/column/);
    expect(model.getStats().requests).toBe(0);
  });
});

it('drops records when a key is removed and makes a previously captured handle harmless', async () => {
  let total = 40;
  const model = new AsyncRowModel<Row>({ fetcher: async (offset, count) => data(offset, count, total) });
  const ref = refForRows();
  const { rerender } = render(<TaibleAsyncGrid ref={ref} model={model} queryKey="previous" columns={columns} />);
  await flush();
  const previous = ref.current!;
  expect(previous.getSnapshot().total).toBe(40);
  total = 3;
  rerender(<TaibleAsyncGrid ref={ref} model={model} columns={columns} />);
  await flush();
  expect(ref.current!.getSnapshot()).toMatchObject({ total: 3, loadedRows: 3 });
  act(() => {
    previous.scrollToRow(2);
    previous.refresh();
  });
  expect(model.getStats().requests).toBe(2);
  expect(model.getTotal()).toBe(3);
  expect(() => ref.current!.scrollToRow(Number.MAX_SAFE_INTEGER)).toThrow(/index/);
});

it('retires the success callback when a consumer cancels during block notification', async () => {
  const model = new AsyncRowModel<Row>({ fetcher: async () => data(0, 100) });
  const ref = refForRows();
  const unsubscribe = model.subscribe(() => {
    unsubscribe();
    ref.current!.cancel();
  });
  render(<TaibleAsyncGrid ref={ref} model={model} columns={columns} height={10} />);
  await flush();
  expect(ref.current!.getSnapshot()).toMatchObject({ status: 'cancelled', loadedRows: 0 });
  act(() => ref.current!.retry());
  expect(ref.current!.getSnapshot()).toMatchObject({ status: 'ready', loadedRows: 1 });
  expect(model.getStats().requests).toBe(1);
});

describe('display-only window copy and layout', () => {
  it('protects formulas, quotes multiline text, formats numbers and excludes offscreen and cached rows', async () => {
    const model = new AsyncRowModel<Row>({ fetcher: async () => data(0, 100) });
    const ref = refForRows();
    const defs = [...columns, { headerName: 'Literal', field: 'formula' }, { headerName: 'Note', field: 'note' }];
    render(<TaibleAsyncGrid columns={defs} ref={ref} model={model} height={72}
      getValue={(row, column) => {
        if (column.field === 'formula') return '=1+1';
        if (column.field === 'note') return 'line\t"one"\ntwo';
        return column.field === 'id' ? row.id : row.value;
      }} />);
    expect(ref.current!.copyVisibleRows()).toBe('');
    await flush();
    let text = '';
    act(() => { text = ref.current!.copyVisibleRows(); });
    expect(text).toBe('000000\t0.00\t\'=1+1\t"line\t""one""\ntwo"\r\n000001\t1.00\t\'=1+1\t"line\t""one""\ntwo"');
    act(() => {
      ref.current!.scrollToRow(8);
      // The model can already have these rows while the old frame is still mounted.
      expect(ref.current!.copyVisibleRows()).toBe('');
    });
    act(() => { text = ref.current!.copyVisibleRows(); });
    expect(text).toContain('000008\t8.00');
    expect(text).not.toContain('000000');
    expect(text).not.toContain('000010');
    expect(model.getStats().requests).toBe(1);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'should not overwrite');
    fireEvent.paste(grid(), { clipboardData });
    expect(ref.current!.getRow(8)?.id).toBe('000008');
  });

  it('returns no text for an obsolete query, an empty result, a failed read or an unmounted instance', async () => {
    let query = 1;
    const model = new AsyncRowModel<Row>({ fetcher: async () => {
      if (query === 3) throw Error('failed');
      return data(0, 10, query === 1 ? 10 : 0);
    } });
    const ref = refForRows();
    const show = () => <TaibleAsyncGrid model={model} queryKey={query} columns={columns} ref={ref} />;
    const { rerender, unmount } = render(show());
    await flush();
    const previous = ref.current!;
    query = 2;
    rerender(show());
    await flush();
    expect(previous.copyVisibleRows()).toBe('');
    expect(ref.current!.copyVisibleRows()).toBe('');
    query = 3;
    rerender(show());
    await flush();
    expect(ref.current!.copyVisibleRows()).toBe('');
    const failed = ref.current!;
    unmount();
    expect(failed.copyVisibleRows()).toBe('');
  });

  it('checks the shared clipboard ceilings and follows horizontal scrolling in the live grid', async () => {
    const model = new AsyncRowModel<Row>({ fetcher: async () => data(0, 100) });
    const ref = refForRows();
    const defs = columns.map(col => ({ ...col, width: 120 }));
    const show = (width: number, maxCells = 4) => <TaibleAsyncGrid columns={defs} ref={ref}
      model={model} width={width} height={72} clipboardLimits={{ maxCells }} />;
    const { rerender } = render(show(240, 3));
    await flush();
    act(() => { expect(() => ref.current!.copyVisibleRows()).toThrow(ClipboardLimitError); });
    rerender(show(120));
    act(() => { expect(ref.current!.copyVisibleRows()).toBe('000000\r\n000001'); });
    fireEvent.wheel(grid(), { deltaX: 120, deltaY: 0 });
    act(() => { expect(ref.current!.copyVisibleRows()).toBe('0.00\r\n1.00'); });
    const track = screen.getByRole('scrollbar', { name: 'Scroll columns' });
    fireEvent.keyDown(track, { key: 'Home' });
    act(() => { expect(ref.current!.copyVisibleRows()).toBe('000000\r\n000001'); });
    fireEvent.keyDown(track, { key: 'End' });
    expect(ref.current!.getSnapshot().start).toBe(0);
    act(() => { expect(ref.current!.copyVisibleRows()).toBe('0.00\r\n1.00'); });
    rerender(show(0));
    expect(ref.current!.copyVisibleRows()).toBe('');
  });

  it('includes inherited and column-specific insets in capacity and honors locale and fitting rules', async () => {
    const model = new AsyncRowModel<Row>({ fetcher: async (offset, limit) => data(offset, limit) });
    const ref = refForRows();
    const theme = { fontSize: 14, defaultRowHeight: 26, colHeaderHeight: 32,
      cellPadding: { top: 10, bottom: 10 }, useThemeSizing: true };
    const { rerender } = render(<TaibleAsyncGrid columns={columns} ref={ref} model={model} height={292}
      theme={theme} locale={jaJP} width={400} columnSizing={{ rules: { id: { fixed: 190 } } }} />);
    expect(screen.getByText('読み込み中…')).toBeTruthy();
    await flush();
    expect(grid().getAttribute('lang')).toBe('ja-JP');
    expect(screen.getByText('Identifier').closest('[role="columnheader"]')?.getAttribute('style')).toContain('190px');
    act(() => ref.current!.scrollToRow(999_999));
    await flush();
    expect(ref.current!.getSnapshot()).toMatchObject({ start: 999_994, end: 1_000_000, loadedRows: 6 });
    expect(grid().style.height).toBe('272px');
    act(() => { expect(ref.current!.copyVisibleRows()).toContain('999999\t999999.00'); });
    const taller = [{ ...columns[0]!, cellPadding: { bottom: 22 } }, columns[1]!];
    rerender(<TaibleAsyncGrid columns={taller} ref={ref} model={model} height={292} theme={theme} />);
    expect(ref.current!.getSnapshot()).toMatchObject({ start: 999_995, end: 1_000_000, loadedRows: 5 });
    expect(grid().style.height).toBe('292px');
  });
});

it('accounts for one outer rounded frame when copying columns and reaching the last padded row', async () => {
  const model = new AsyncRowModel<Row>({ fetcher: async (offset, limit) => data(offset, limit) });
  const ref = refForRows();
  const theme = { borderRadius: 32, fontSize: 14, defaultRowHeight: 26, colHeaderHeight: 32,
    cellPadding: { top: 10, bottom: 10 }, useThemeSizing: true };
  const defs = [
    { headerName: 'ID', field: 'id', width: 120 },
    { headerName: 'Amount', field: 'value', format: '#,##0', width: 120 },
    { headerName: 'Additional', field: 'id', width: 120 },
  ];
  const { container, rerender } = render(
    <TaibleAsyncGrid columns={defs} ref={ref} model={model} height={292} width={260} theme={theme} />,
  );
  await flush();
  act(() => ref.current!.scrollToRow(999_999));
  await flush();
  expect(container.querySelectorAll('[data-taible-frame]')).toHaveLength(1);
  const frame = remote().parentElement!;
  expect(frame.style.borderRadius).toBe('32px');
  expect(frame.style.padding).toBe('10px');
  expect(frame.style.width).toBe('260px');
  expect(frame.style.height).toBe('292px');
  expect(remote().style.width).toBe('240px');
  expect(grid().style.height).toBe('272px');
  expect(ref.current!.getSnapshot()).toMatchObject({ start: 999_994, end: 1_000_000, loadedRows: 6 });
  act(() => { expect(ref.current!.copyVisibleRows().split('\r\n').at(-1)).toBe('999999\t999,999'); });
  rerender(<TaibleAsyncGrid columns={defs} ref={ref} model={model} height={292} theme={theme} />);
  expect(frame.style.width).toBe('100%');
  rerender(<TaibleAsyncGrid columns={defs} ref={ref} model={model} height={292} theme={theme} fill />);
  expect(frame.style.height).toBe('100%');
  expect(frame.style.width).toBe('100%');
  rerender(<TaibleAsyncGrid columns={defs} ref={ref} model={model} height={292} width={260} />);
  await flush();
  expect(remote().scrollTop).toBeGreaterThan(0);
  expect(ref.current!.getSnapshot().end).toBe(1_000_000);
});

it('keeps the async viewport transparent through theme changes without losing visible values', async () => {
  const fetcher = vi.fn(async (start: number, limit: number) => data(start, limit));
  const model = new AsyncRowModel({ blockSize: 20, fetcher });
  const ref = refForRows();
  const settings = { ref, columns, model, width: 520, height: 200 };
  const { rerender } = render(<TaibleAsyncGrid {...settings} theme={{ material: 'glass', borderRadius: 12 }} />);
  await waitFor(() => expect(remote().dataset.status).toBe('ready'));
  const text = ref.current!.copyVisibleRows();
  expect(text).toContain('000000');
  expect(remote().style.background).toBe('transparent');
  expect(remote().parentElement!.style.backdropFilter).toContain('blur');
  expect(grid().style.background).toBe('transparent');
  rerender(<TaibleAsyncGrid {...settings} theme={{ material: 'glass', borderRadius: 12, reduceTransparency: true }} />);
  expect(remote().dataset.material).toBe('solid');
  expect(ref.current!.copyVisibleRows()).toBe(text);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
