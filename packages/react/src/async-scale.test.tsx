import { createRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AsyncRowModel } from '@ai-path/tb-data';
import { TaibleAsyncGrid, type TaibleAsyncGridHandle } from './index.js';

afterEach(cleanup);

it('preserves exact logical rows for rounded native scroll events and reaches the real endpoints', async () => {
  const total = 1_000_000_000;
  const ref = createRef<TaibleAsyncGridHandle<{ id: number }>>();
  const model = new AsyncRowModel({
    maxCachedBlocks: 2, fetcher: async (offset, count) => ({
      total, rows: Array.from({ length: Math.min(count, total - offset) }, (_, i) => ({ id: offset + i })),
    }),
  });
  render(<TaibleAsyncGrid model={model} columns={[{ headerName: 'ID', field: 'id' }]} ref={ref} height={120} />);
  const region = screen.getByTestId('taible-async-grid');
  const ready = async () => waitFor(() => expect(ref.current!.getSnapshot().status).toBe('ready'));
  await ready();
  const last = total - ref.current!.getSnapshot().loadedRows;
  for (const row of [1, 6_172_840, 7_999_999, 8_000_000, 8_000_001, last - 1, last]) {
    act(() => ref.current!.scrollToRow(row));
    await ready();
    fireEvent.scroll(region);
    await ready();
    expect(ref.current!.getRow(row)).toEqual({ id: row });
    expect(ref.current!.getSnapshot().start).toBe(row);
  }
  fireEvent.keyDown(region, { key: 'ArrowUp' });
  await ready();
  expect(ref.current!.getSnapshot().start).toBe(last - 1);
  region.scrollTop = 2_999_999;
  fireEvent.scroll(region);
  await ready();
  expect(ref.current!.getSnapshot().start).toBe(last);
  region.scrollTop = 1_500_000;
  fireEvent.scroll(region);
  await ready();
  expect(ref.current!.getSnapshot().start).toBe(Math.round(last / 2));
  fireEvent.keyDown(region, { key: 'Home' });
  await ready();
  expect(region.scrollTop).toBe(0);
});
