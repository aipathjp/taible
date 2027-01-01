import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ColumnDef, ColumnNode } from '@ai-path/tb-core';
import { GridController, TaibleGroup, renderStaticTable, type PrintCell, type PrintReport } from './index.js';

afterEach(cleanup);

const defs: ColumnDef[] = [
  { headerName: 'Team', field: 'team' },
  { headerName: 'Item', field: 'name' },
  { headerName: 'Quantity', field: 'n', id: 'units', format: '#,##0', align: 'right', verticalAlign: 'top' },
  { headerName: 'Internal', field: 'code', copyPolicy: 'redact' },
  { headerName: 'Private', field: 'draft', copyPolicy: 'noCopy' },
  { headerName: 'Comment', field: 'comment' },
  { headerName: 'Other', field: 'other' },
  { headerName: 'Unbound' },
];
const tree: ColumnNode[] = [defs[0]!, { headerName: 'Details', children: defs.slice(1) }];
function setup() {
  const grid = new GridController({ rowCount: 6, colCount: defs.length, frozenRows: 1 });
  grid.applyColumnDefs(defs);
  grid.setData(['A', 'A', 'A', 'A', 'B', 'B'].map((team, i) =>
    [team, '記録' + i + '\n' + 'あ'.repeat(48), 1000 + i, 'NEVER', 'draft', 'note', 4, 'unknown']));
  grid.setRowGrouping({ columns: [0], rowGroupKey: row => row < 4 ? 'A' : 'B' });
  grid.setSummaryRows([{ label: 'Total', cells: { n: 'sum', code: 'count' } }]);
  grid.hideColumn(5);
  return grid;
}

it('prints authorized visible values with units, changes, repeated headings, clipped groups and filtered totals', () => {
  const grid = setup();
  grid.setColumnAutoFilter(0, { values: ['A'] });
  const before = vi.fn((cell: PrintCell) => cell.id === 'units' ? '1,000' : undefined);
  const report: PrintReport = {
    columns: ['team', 'name', 'units', 'code', 'draft', 'comment'],
    units: { units: '個' }, rowsPerPage: 1, before, legend: 'Previous → current',
  };
  const output = renderStaticTable(grid, tree, { report, caption: 'Weekly', includeRowNumbers: true });
  const { container } = render(output);
  const pages = screen.getAllByRole('table');
  expect(pages).toHaveLength(3);
  for (const page of pages) {
    expect(page.textContent).toContain('Quantity (個)');
    expect(page.textContent).toContain('Previous → current');
    expect(page.textContent).toContain('記録0');
    expect(page.querySelector('tbody')!.textContent).toContain('A');
    expect(page.textContent).not.toMatch(/NEVER|Internal|Private|Other|draft|note|unknown|Comment|Unbound/);
  }
  expect(pages[1]!.style.breakBefore).toBe('page');
  expect(container.querySelectorAll('del')).toHaveLength(3);
  expect(container.querySelectorAll('ins')[2]!.textContent).toBe('1,003');
  expect(container.querySelector('tfoot')!.textContent).toContain('4,006');
  expect(new Set(before.mock.calls.map(([cell]) => cell.id))).toEqual(new Set(['team', 'name', 'units']));
  expect(grid.getRowCount()).toBe(4);
});

it('warns about truncation without changing totals, never recovers covered values from an omitted anchor', () => {
  const grid = setup();
  grid.merges.add({ row: 0, col: 0, rowspan: 1, colspan: 2 });
  const report = { columns: ['name', 'units'] };
  const html = renderToStaticMarkup(renderStaticTable(grid, tree, { report, maxRows: 2, includeHeaders: false }));
  expect(html).toContain('+4 more rows');
  expect(html).toContain('6,015');
  expect(html).not.toContain('記録0');
  expect(html).toContain('記録1');
  const merged = renderToStaticMarkup(renderStaticTable(grid, tree, {
    report: { columns: ['team', 'name'], omitted: count => '省略 ' + count }, maxRows: 3,
  }));
  expect(merged).toContain('省略 3');
  expect(merged).toMatch(/colSpan="2"/i);
  expect(merged).not.toContain('記録2A');
});

it('handles reordered groups, rejects ambiguous identities and does not infer permission from missing columns', () => {
  const grid = setup();
  const report = { columns: ['name', 'team', 'units'] };
  grid.moveColumn(1, 0);
  const html = renderToStaticMarkup(renderStaticTable(grid, tree, { report }));
  expect(html.match(/>Details</g)).toHaveLength(2);
  expect(() => renderStaticTable(grid, tree, { report: { ...report, rowsPerPage: 0 } })).toThrow(/page/);
  expect(() => renderStaticTable(grid, [defs[0]!, defs[0]!], { report })).toThrow(/Ambiguous/);
  expect(renderToStaticMarkup(renderStaticTable(grid, undefined, { report }))).toContain('report="empty"');
  expect(renderToStaticMarkup(renderStaticTable(grid, [defs[1]!], { report }))).toContain('report="empty"');
  grid.setColumnAutoFilter(0, { values: [] });
  expect(renderToStaticMarkup(renderStaticTable(grid, tree, { report }))).toContain('1 / 1');
});

it('uses the configured projection for browser printing', () => {
  const grid = setup();
  render(<TaibleGroup title="Group" tables={[{
    id: 'first', title: 'First', controller: grid, columns: tree, printReport: { columns: ['units'] },
  }]} />);
  act(() => window.dispatchEvent(new Event('beforeprint')));
  expect(screen.getByRole('table').textContent).toContain('Quantity');
  expect(screen.getByRole('table').textContent).not.toContain('Item');
  act(() => window.dispatchEvent(new Event('afterprint')));
  expect(screen.queryByRole('table')).toBeNull();
});
