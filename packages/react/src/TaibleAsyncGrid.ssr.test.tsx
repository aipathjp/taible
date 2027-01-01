// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AsyncRowModel } from '@ai-path/tb-data';
import { TaibleAsyncGrid } from './index.js';

it('server-renders headers and a loading status without fetching or publishing any cached rows', async () => {
  const fetcher = vi.fn(async () => ({ rows: [{ code: 'previous' }], total: 1 }));
  const model = new AsyncRowModel({ fetcher });
  await model.ensureRange(0, 0);
  const html = renderToStaticMarkup(<TaibleAsyncGrid model={model} queryKey="different"
    columns={[{ field: 'code', headerName: 'Identifier' }]} />);
  expect(html).toContain('lattica-grid');
  expect(html).toContain('Identifier');
  expect(html).toContain('Loading rows');
  expect(html).not.toContain('previous');
  expect(html).not.toContain('data-total=');
  expect(fetcher).toHaveBeenCalledOnce();
});
