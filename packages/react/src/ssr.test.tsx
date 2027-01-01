// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

type ReactModule = typeof import('./index.js');

const controller = (mod: ReactModule) => new mod.GridController({ rowCount: 4, colCount: 3 });

describe('SSR safety', () => {
  it('evaluates the public module graph without DOM globals', async () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
    await expect(import('./index.js')).resolves.toBeTruthy();
  });

  it('server-renders grid-adjacent React components without DOM globals', async () => {
    const mod = await import('./index.js');
    const rendered = [
      renderToStaticMarkup(createElement(mod.LatticaGrid, { controller: controller(mod), width: 100, height: 100 })),
      renderToStaticMarkup(createElement(mod.LatticaColumnSettings, { controller: controller(mod) })),
      renderToStaticMarkup(createElement(mod.LatticaStatusBar, { controller: controller(mod) })),
      renderToStaticMarkup(createElement(mod.LatticaFormulaBar, { controller: controller(mod) })),
    ];

    for (const html of rendered) {
      expect(typeof html).toBe('string');
      expect(html.length).toBeGreaterThan(0);
    }
  });
});

it('server-renders text identifiers and inert labels with their original characters', async () => {
  const { GridController, TaibleGrid, renderStaticTable } = await import('./index.js');
  const sheet = new GridController({ rowCount: 0, colCount: 0, formulaPolicy: 'literal' });
  const columns = [{ headerName: 'Code', field: 'code', preserveText: true }];
  sheet.setRecords([{ code: '0012' }, { code: '=1+2' }, { code: '<x>' }], columns);
  expect(renderToStaticMarkup(createElement(TaibleGrid, { controller: sheet, columns }))).toContain('lattica-grid');
  const html = renderToStaticMarkup(renderStaticTable(sheet, columns));
  expect(html).toContain('0012');
  expect(html).toContain('=1+2');
  expect(html).toContain('&lt;x&gt;');
});

it('server-renders controlled column choices from approved display settings', async () => {
  const { TaibleDesignPanel, tablePresentation } = await import('./index.js');
  const value = [{ column: 'sku', role: 'code' }] as const;
  const { design } = tablePresentation({ columnRoles: value }, ['sku']);
  const html = renderToStaticMarkup(createElement(TaibleDesignPanel, {
    design, onChange() {},
    columnWidths: { columns: [{ column: 'sku', label: 'Reference' }], value, onChange() {} },
  }));
  expect(html).toContain('Reference');
  expect(html).toContain('Width preset');
});
