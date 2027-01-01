import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  GridController, TaibleGrid, TaibleGroup, TaibleTable, buildDesignTheme, buildTheme,
  deserializeDesign, resolveTheme, serializeDesign, type GridDesign, type GridTheme,
} from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const make = () => new GridController({ rowCount: 3, colCount: 2 });
const grid = () => screen.getByRole('grid');
const glass = buildDesignTheme({ template: 'liquidGlass', borderRadius: 32 });

describe('control materials and grid frames', () => {
  it('restores exact overrides and rejects invalid settings before rendering', () => {
    const design: GridDesign = {
      template: 'glassNight', material: 'solid', borderRadius: 0, reduceTransparency: false,
    };
    expect(deserializeDesign(serializeDesign(design))).toEqual(design);
    expect(buildDesignTheme(design)).toMatchObject({ material: 'solid', borderRadius: 0 });
    expect(glass).toMatchObject({ material: 'glass', borderRadius: 32 });
    expect(buildDesignTheme({ template: 'glassNight' }).material).toBe('glass');
    expect(buildDesignTheme({ template: 'sales' }).borderRadius).toBeUndefined();
    expect(buildTheme({ overrides: { borderRadius: 0.5 } }).borderRadius).toBe(0.5);
    for (const fields of [
      { material: '' }, { material: 'blur' }, { reduceTransparency: 1 }, { borderRadius: -1 },
      { borderRadius: 32.01 }, { borderRadius: NaN }, { borderRadius: Infinity }, { borderRadius: '8' },
    ]) {
      expect(() => resolveTheme(fields as Partial<GridTheme>)).toThrow();
      expect(() => buildTheme({ overrides: fields as Partial<GridTheme> })).toThrow();
      expect(() => serializeDesign({ template: 'sales', ...fields } as GridDesign)).toThrow();
      expect(() => deserializeDesign(JSON.stringify({ template: 'sales', version: 1, ...fields }))).toThrow();
    }
  });

  it('keeps the standalone viewport square and reserves the radius outside the editor and filter', () => {
    const c = make();
    const { rerender } = render(<TaibleGrid controller={c} theme={glass} width={320} height={240} />);
    const frame = grid().parentElement!;
    expect(frame.style.width).toBe('320px');
    expect(frame.style.height).toBe('240px');
    expect(frame.style.padding).toBe('10px');
    expect(frame.style.borderRadius).toBe('32px');
    expect(grid().style.width).toBe('300px');
    expect(grid().style.height).toBe('220px');
    expect(grid().style.borderRadius).toBe('');
    act(() => c.beginEdit(0, 0, 'new'));
    expect(document.activeElement).toBe(screen.getByTestId('lattica-editor'));
    rerender(<TaibleGrid controller={c} theme={{ borderRadius: 0 }} width={320} height={240} />);
    expect(screen.getByTestId<HTMLInputElement>('lattica-editor').value).toBe('new');
    expect(frame.style.padding).toBe('0px');
    expect(grid().style.width).toBe('320px');
    act(() => c.cancelEdit());
    rerender(<TaibleGrid controller={c} theme={glass} autoSize="content" maxWidth={145} maxHeight={110} />);
    expect(frame.style.width).toBe('145px');
    expect(frame.style.height).toBe('110px');
    expect(grid().style.width).toBe('125px');
    fireEvent.click(screen.getByTestId('lattica-filter-0'));
    expect(frame.contains(screen.getByRole('dialog'))).toBe(false);
    expect(screen.getByRole('dialog').style.borderRadius).toBe('32px');
    fireEvent.click(screen.getByText('Cancel'));
    expect(document.activeElement).toBe(grid());
    rerender(<TaibleGrid controller={c} theme={glass} fill />);
    expect(frame.style.width).toBe('100%');
    expect(frame.style.height).toBe('100%');
    rerender(<TaibleGrid controller={c} theme={glass} fill autoHeight />);
    expect(frame.style.height).toBe((c.getHeaderHeight() + c.getRowHeight(0) * 3 + 20) + 'px');
  });

  it('accounts for the frame exactly once around selection and action rails', () => {
    const c = make();
    const rowControls = { keys: [0, 1, 2], selection: { selectedKeys: new Set<number>(), onChange: vi.fn() },
      onRequestAdd: vi.fn(), actionWidth: 44 };
    const props = { controller: c, rowControls, theme: glass, width: 360, height: 300 };
    const { rerender, container } = render(<TaibleTable {...props} />);
    const table = screen.getByTestId('taible-table');
    expect(table.style.padding).toBe('10px');
    expect(table.style.borderRadius).toBe('32px');
    expect(table.style.width).toBe('360px');
    expect(table.style.height).toBe('300px');
    expect(grid().style.width).toBe('256px');
    expect(grid().style.height).toBe((280 - glass.fontSize - 12) + 'px');
    expect(container.querySelector('[data-taible-frame]')).toBeNull();
    rerender(<TaibleTable {...props} autoSize="content" maxWidth={220} maxHeight={120} />);
    expect(table.style.width).toBe('220px');
    expect(grid().style.width).toBe('116px');
    expect(table.style.height).toBe('120px');
  });

  it('carries glass from tab navigation through each table and preserves grid identity through theme changes', () => {
    const tables = [
      { id: 'a', title: 'First', controller: make(), rowControls: { keys: [0, 1, 2] } },
      { id: 'b', title: 'Second', controller: make() },
    ];
    const view = (design: GridDesign) =>
      <TaibleGroup title="Queue" tables={tables} layout="tabs" design={design} nonce="unit" />;
    const { rerender, container } = render(view({ template: 'liquidGlass' }));
    const tabs = screen.getByRole('tablist');
    const table = screen.getByRole('tabpanel');
    const first = grid();
    expect(tabs.dataset.material).toBe('glass');
    expect(tabs.classList.contains('tb-controls')).toBe(true);
    expect(table.style.borderRadius).toBe('18px');
    expect(table.dataset.material).toBe('glass');
    expect(container.querySelector<HTMLElement>('.tb-group')!.dataset.material).toBe('glass');
    expect(screen.getByTestId('taible-table').dataset.material).toBe('glass');
    expect(first.dataset.material).toBe('glass');
    expect(first.style.background).toBe('transparent');
    expect(first.querySelector('canvas')!.style.clipPath).toContain('inset');
    expect(first.style.opacity).toBe('');
    expect(container.querySelector('[data-taible-frame]')).toBeNull();
    expect(screen.getByTestId('taible-table').style.padding).toBe('0px');
    expect(container.querySelector('style')!.getAttribute('nonce')).toBe('unit');
    rerender(view({ template: 'liquidGlass', reduceTransparency: true }));
    expect(tabs.dataset.material).toBe('solid');
    expect(first.dataset.material).toBe('solid');
    expect(first.querySelector('canvas')!.style.clipPath).toBe('');
    expect(grid()).toBe(first);
    rerender(view({ template: 'sales', material: 'glass' }));
    expect(tabs.dataset.material).toBe('glass');
    expect(table.style.borderRadius).toBe('');
    rerender(view({ template: 'sales' }));
    expect(tabs.classList.contains('tb-controls')).toBe(false);
    expect(grid()).toBe(first);
  });

  it('uses one backdrop for the rails and viewport, keeping the native compact actions legible', () => {
    const c = make();
    const props = {
      controller: c, width: 290, height: 230,
      rowControls: {
        keys: [1, 2, 3], actionWidth: 40,
        actions: [{ id: 'download', label: 'Download', onRequest: vi.fn() }],
        selection: { selectedKeys: new Set([1]), onChange: vi.fn() },
      },
    };
    const { rerender } = render(<TaibleTable {...props} theme={glass} />);
    const host = screen.getByTestId('taible-table');
    const size = [host.style.width, host.style.height, grid().style.width];
    expect(host.style.backdropFilter).toContain('blur');
    expect(grid().style.backdropFilter).toBe('');
    expect(screen.getAllByRole('combobox')[0]!.style.background).toBe('transparent');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select row 1' }).checked).toBe(true);
    rerender(<TaibleTable {...props} theme={{ ...glass, material: 'solid' }} />);
    expect(host.style.backdropFilter).toBe('');
    expect([host.style.width, host.style.height, grid().style.width]).toEqual(size);
    expect(screen.getAllByRole('combobox')[0]!.style.background).not.toBe('transparent');
  });

  it('observes accessibility and print changes and keeps an unframed glass menu in viewport coordinates', () => {
    const media = Object.assign(new EventTarget(), { matches: false });
    const match = vi.fn(() => media);
    vi.stubGlobal('matchMedia', match);
    const c = make();
    c.setCellText(0, 0, 'unchanged');
    const { unmount } = render(<TaibleGrid controller={c} theme={{ material: 'glass', headerBackground: 'ivory' }} />);
    const node = grid();
    expect(node.style.backdropFilter).toContain('blur');
    expect(match).toHaveBeenCalledWith(expect.stringMatching(/prefers-reduced-transparency.*prefers-contrast.*forced-colors.*print/));
    fireEvent.contextMenu(node, { clientX: 65, clientY: 40 });
    const menu = screen.getByRole('menu');
    expect(menu.parentNode).toBe(document.body);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(document.activeElement).toBe(node);
    act(() => {
      media.matches = true;
      media.dispatchEvent(new Event('change'));
    });
    expect(node.dataset.material).toBe('solid');
    expect(node.style.backdropFilter).toBe('');
    expect(grid()).toBe(node);
    act(() => {
      media.matches = false;
      media.dispatchEvent(new Event('change'));
    });
    expect(node.dataset.material).toBe('glass');
    expect(c.copySelection()).toEqual([['unchanged']]);
    unmount();
    vi.stubGlobal('matchMedia', undefined);
    render(<TaibleGrid controller={c} theme={glass} />);
    expect(grid().dataset.material).toBe('glass');
  });

  it('clips only scrolling headers where they meet frozen columns and rows', () => {
    const c = new GridController({ rowCount: 30, colCount: 12, frozenRows: 1, frozenCols: 1 });
    render(<TaibleGrid controller={c} theme={glass} width={360} height={230} />);
    fireEvent.wheel(grid(), { deltaX: 43, deltaY: 14 });
    const cols = screen.getAllByRole('columnheader');
    const rows = screen.getAllByRole('rowheader');
    expect(cols.some(header => header.style.clipPath.includes('43px'))).toBe(true);
    expect(rows.some(header => header.style.clipPath.includes('14px'))).toBe(true);
    expect(cols.at(-1)!.style.clipPath).toBe('');
    expect(rows.at(-1)!.style.clipPath).toBe('');
  });

  it('clips scrolling group titles at the fixed group without turning either into a leaf', () => {
    const c = new GridController({ rowCount: 2, colCount: 3, frozenCols: 1 });
    const columns = [
      { headerName: 'Fixed', children: [{ headerName: 'ID', width: 90 }] },
      { headerName: 'Movable', children: [{ headerName: 'Price', width: 170 }, { headerName: 'Count', width: 160 }] },
    ];
    render(<TaibleGrid controller={c} columns={columns} theme={glass} width={300} height={180} />);
    fireEvent.wheel(grid(), { deltaX: 60, deltaY: 0 });
    expect(screen.getByRole('columnheader', { name: 'Fixed' }).style.clipPath).toBe('');
    expect(screen.getByRole('columnheader', { name: 'Movable' }).style.clipPath).toContain('60px');
  });
});
