import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ColumnDef } from '@ai-path/tb-core';
import { GridController, TaibleGrid, type CellComponent, type ComponentCell } from './index.js';
import { bindComponents } from './cell-components.js';

afterEach(cleanup);
const defs: ColumnDef[] = [
  { headerName: 'Job', field: 'job', editable: false },
  { headerName: 'Flag', field: 'state', editable: false, type: 'text' },
  { headerName: 'Last', field: 'last', editable: false },
];

const link = (href: string, onNavigate = vi.fn()): CellComponent => ({
  kind: 'link', name: 'job', destinations: [href], href: () => href,
  hint: cell => 'Open ' + cell.display, onNavigate,
});

it('binds only registered, read-only components to their own grid', () => {
  const columns = { job: 'job' };
  const entry = link('#item');
  const map = new Map(defs.map((def, i) => [i, def]));
  expect(() => bindComponents({ registry: [], columns }, map)).toThrow(/Unregistered/);
  expect(() => bindComponents({ registry: [entry, entry], columns }, map)).toThrow(/duplicate/);
  expect(() => bindComponents({ registry: [{ ...entry, name: '' }], columns }, map)).toThrow(/Invalid/);
  expect(() => bindComponents({ registry: [{ ...entry, kind: 'html' } as never], columns }, map)).toThrow(/Invalid/);
  for (const def of [{ ...defs[0]!, editable: true }, { ...defs[0]!, type: 'link' }]) {
    expect(() => bindComponents({ registry: [entry], columns }, new Map([[0, def]]))).toThrow(/read-only/);
  }
});

it('renders literal titles, uses one button for paint and hit testing, and dispatches exactly once after remount', () => {
  const nav = vi.fn();
  const badge = vi.fn();
  const hint = (cell: ComponentCell) => 'Review ' + cell.display;
  const renderPair = () => render(<>{['first', 'second'].map(id => {
    const grid = new GridController({ rowCount: 4, colCount: 3, frozenRows: 1, frozenCols: 1 });
    grid.setData([['<b>One</b>', 'Urgent', 'Item'], ['Two', '', ''], ['Three', 'Later', ''], ['Four', '', '']]);
    return <TaibleGrid key={id} controller={grid} columns={defs} theme={{ fontSize: id === 'first' ? 12 : 16 }}
      width={212} height={76} rowKeys={['a', 'b', 'c', 'd']} nonce="demo" cellComponents={{
        columns: { job: 'job', state: 'flag' }, registry: [
          link('#' + id, nav), { name: 'flag', kind: 'badge', hint, onRequest: badge },
        ],
      }} />;
  })}</>);
  const pair = renderPair();
  expect(pair.container.querySelector('b')).toBeNull();
  expect(screen.getAllByRole('link', { name: '<b>One</b>' })).toHaveLength(2);
  expect(screen.getAllByTitle('Review Urgent')).toHaveLength(2);
  expect(screen.queryByTitle('Open Four')).toBeNull();
  const button = screen.getAllByRole('button', { name: 'Urgent' })[0]!;
  fireEvent.click(button, { ctrlKey: true });
  fireEvent.click(button, { button: 2 });
  expect(badge).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(badge).toHaveBeenCalledWith(expect.objectContaining({ display: 'Urgent', physicalRow: 0, rowKey: 'a' }));
  fireEvent.click(screen.getAllByRole('link')[0]!);
  expect(nav.mock.calls[0]![0]).toBe('#first');
  pair.unmount();
  renderPair();
  fireEvent.click(screen.getAllByRole('link', { name: '<b>One</b>' })[1]!);
  expect(nav).toHaveBeenCalledTimes(2);
  expect(nav.mock.calls[1]![0]).toBe('#second');
});

it('rejects malformed, executable, credential-bearing, unregistered and stale destinations', () => {
  const onNavigate = vi.fn();
  const grid = new GridController({ rowCount: 2, colCount: 3 });
  grid.setData([['View', 'Read', ''], ['Second', 'Next', '']]);
  const safe = 'https://example.test/catalog';
  let href = '';
  const candidate: CellComponent = {
    kind: 'link', name: 'job', hint: cell => cell.display,
    destinations: [safe, 'javascript:void(0)', 'invalid', 'https://u@example.test/', 'https://:x@example.test/', safe + ' '],
    href: () => href, onNavigate,
  };
  const view = () => <TaibleGrid controller={grid} columns={defs} cellComponents={{
    columns: { job: 'job' }, registry: [candidate],
  }} />;
  const ui = render(view());
  for (href of [...candidate.destinations.slice(1), safe + '/extra']) {
    ui.rerender(view());
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('View')).toBeTruthy();
  }
  href = safe;
  ui.rerender(view());
  const target = screen.getByRole('link', { name: 'View' });
  href = '#unknown';
  fireEvent.click(target);
  expect(onNavigate).not.toHaveBeenCalled();
  href = safe;
  grid.engine.setContent({ row: 0, col: 0 }, 'Changed');
  fireEvent.click(target);
  expect(onNavigate).not.toHaveBeenCalled();
  ui.rerender(view());
  fireEvent.click(screen.getByRole('link', { name: 'Changed' }));
  expect(onNavigate).toHaveBeenCalledOnce();
  ui.rerender(<TaibleGrid controller={grid} columns={[{ ...defs[0]!, copyPolicy: 'redact' }, ...defs.slice(1)]}
    cellComponents={{ columns: { job: 'job' }, registry: [candidate] }} />);
  expect(screen.queryByRole('link')).toBeNull();
});

it('does not publish suppressed displays before column effects run during server rendering', () => {
  const controller = new GridController({ rowCount: 1, colCount: 1 });
  controller.setCellText(0, 0, 'Suppressed');
  const markup = renderToStaticMarkup(<TaibleGrid controller={controller}
    columns={[{ ...defs[0]!, copyPolicy: 'deny' }]}
    cellComponents={{ registry: [link('#report')], columns: { job: 'job' } }} />);
  expect(markup).not.toContain('Suppressed');
});
