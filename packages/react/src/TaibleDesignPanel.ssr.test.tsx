// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { TaibleDesignPanel, jaJP } from './index.js';

it('renders a labeled design panel and system fallback without a browser', () => {
  const html = renderToStaticMarkup(<TaibleDesignPanel nonce="sample" locale={jaJP}
    design={{ template: 'liquidGlass', mode: 'system', borderRadius: 0 }} onChange={vi.fn()} />);
  expect(html).toContain('nonce="sample"');
  expect(html).toContain('lang="ja-JP"');
  expect(html).toContain('セル内の余白');
  expect(html).toContain('data-material="glass"');
  expect(html).toContain('value="0"');
});
