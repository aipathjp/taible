// @vitest-environment node
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GridController, TaibleTable } from './index.js';

it('renders fixed controls and the grid without DOM globals', () => {
  expect(typeof document).toBe('undefined');
  const html = renderToStaticMarkup(
    <TaibleTable controller={new GridController({ rowCount: 2, colCount: 1 })} rowControls={{
      keys: ['a', 'b'], selection: { selectedKeys: new Set(['a']), onChange() {} }, onRequestAdd() {},
    }} />,
  );
  expect(html).toContain('lattica-grid');
  expect(html).toContain('Select all matching rows');
  expect(html).toContain('Add row');
});
