// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { GridController, TaibleGroup, buildDesignTheme, useDesignTheme } from './index.js';

it('renders grouped grids and the system-mode fallback without browser globals', () => {
  expect(typeof window).toBe('undefined');
  function Example() {
    const design = { template: 'night', mode: 'system' } as const;
    const theme = useDesignTheme(design);
    return <TaibleGroup title="Overview" layout="tabs" design={design} nonce="test" tables={[
      { id: 'a', title: 'First', controller: new GridController({ rowCount: 1, colCount: 1 }), theme },
      { id: 'b', title: 'Second', controller: new GridController({ rowCount: 2, colCount: 1 }) },
    ]} />;
  }
  const html = renderToStaticMarkup(<Example />);
  expect(html).toContain(buildDesignTheme({ template: 'night', mode: 'light' }).background);
  expect(html).toContain('nonce="test"');
  expect(html).toContain('aria-selected="true"');
  expect(html.match(/data-testid="lattica-grid"/g)).toHaveLength(2);
  expect(html).not.toContain('lattica-static-table');
});
