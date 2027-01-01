import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GridController, TaibleDesignPanel, TaibleGrid, buildDesignTheme, columnWidthPresets, computeColumnSizing,
  deserializeDesign, jaJP, serializeDesign, tablePresentation, type ColumnRole, type ColumnWidthControls,
} from './index.js';

afterEach(cleanup);
const columns = [{ column: 'item', label: 'Name' }, { column: 'sku', label: 'Number' }];
const fields = columns.map(entry => entry.column);
const defs = [{ headerName: 'Name', field: 'item' }, { headerName: 'No.', id: 'sku', field: 'code', editable: false }];
const roles: ColumnRole[] = [{ column: 'item', role: 'name' }, { column: 'sku', role: 'code' }];

describe('approved table display snapshots', () => {
  it('separates design, layout, copy and sizing while ignoring the data analysis plan', () => {
    const settings = {
      template: 'inventory', mode: 'system', layout: 'tabs', showRowNumbers: false, includeHeaders: true,
      borderRadius: 0, material: 'glass', columnRoles: roles, verticalAlign: 'bottom', fontSize: 16,
      cellPadding: { left: 0, top: 5 }, headerLevels: [{ align: 'center' }], lines: 'strong',
      analysis: { rows: ['item'], columns: [], value: 'sku', agg: 'count' },
    } as const;
    const result = tablePresentation(Object.freeze(settings), fields);
    expect(result).toEqual({
      design: {
        template: 'inventory', mode: 'system', borderRadius: 0, material: 'glass', verticalAlign: 'bottom', fontSize: 16,
        cellPadding: { left: 0, top: 5 }, headerLevels: [{ align: 'center' }], lines: 'strong',
      },
      layout: 'tabs', showRowNumbers: false, includeHeaders: true, columnSizing: { rules: { item: 'name', sku: 'code' } },
    });
    expect(result.design.cellPadding).not.toBe(settings.cellPadding);
    expect(result.design.headerLevels![0]).not.toBe(settings.headerLevels[0]);
    expect(deserializeDesign(serializeDesign(result.design))).toEqual(result.design);
    expect(tablePresentation({}, [])).toEqual({
      design: { template: 'minimal' }, layout: 'wrap', showRowNumbers: true, includeHeaders: false,
      columnSizing: { rules: {} },
    });
  });

  it('projects approved viewport settings without changing copy, appearance or host sizing', () => {
    const original = { includeHeaders: true, showRowNumbers: false, template: 'ledger' };
    const base = tablePresentation(original, fields);
    expect(base).not.toHaveProperty('bodyScroll');
    for (const maxVisibleRows of [1, 8, 1000, 1001, Number.MAX_SAFE_INTEGER]) {
      const fixed = tablePresentation({ ...original, fixedHeaders: true, maxVisibleRows }, fields);
      expect(fixed).toEqual({ ...base, bodyScroll: { maxVisibleRows } });
      expect(fixed).not.toHaveProperty('autoHeight');
      expect(tablePresentation({ ...original, maxVisibleRows }, fields)).toEqual(fixed);
    }
    for (const settings of [{ fixedHeaders: false }, { fixedHeaders: false, maxVisibleRows: 8 }]) {
      expect(tablePresentation({ ...original, ...settings }, fields)).toEqual({ ...base, bodyScroll: false });
    }
    for (const invalid of [
      { fixedHeaders: true }, { fixedHeaders: 0 }, { maxVisibleRows: 1.1 }, { maxVisibleRows: 0 },
      { maxVisibleRows: Infinity }, { maxVisibleRows: -1 }, { maxVisibleRows: Number.MAX_SAFE_INTEGER + 1 },
      { maxVisibleRows: '4' }, { maxVisibleRows: null }, { autoHeight: true }, { bodyScroll: false },
    ]) expect(() => tablePresentation(invalid as never, fields)).toThrow(TypeError);
  });

  it('keeps three distinct line strengths and applies roles in font units even in constrained widths', () => {
    const contrast = (['subtle', 'normal', 'strong'] as const)
      .map(lines => buildDesignTheme(tablePresentation({ lines }, []).design).gridLineColor);
    expect(new Set(contrast).size).toBe(3);
    const fit = (fontSize: number) => {
      const { design, columnSizing } = tablePresentation({ fontSize, columnRoles: roles }, fields);
      return computeColumnSizing(defs, { ...columnSizing, viewportWidth: 120, theme: buildDesignTheme(design) });
    };
    expect(fit(26).overflow).toBeGreaterThan(fit(12).overflow);
    expect(fit(26).widths[1]).toBeGreaterThan(fit(12).widths[1]!);
  });

  it('rejects invalid fields, duplicates and code without invoking accessors', () => {
    const get = vi.fn(() => 'item');
    const getter = Object.defineProperty({}, 'template', { enumerable: true, get });
    const property = Object.defineProperty({}, 'column', { enumerable: true, get });
    const item = Object.defineProperty([], '0', { enumerable: true, get });
    const hole = Object.assign(new Array(1), { extra: 'sku' });
    const foreign = Object.setPrototypeOf(['sku'], null);
    for (const bad of [null, foreign, ['x', 'x'], [''], ['__proto__'], ['prototype'], [3], new Array(1), hole, item]) {
      expect(() => tablePresentation({}, bad as never)).toThrow(TypeError);
    }
    for (const bad of [
      getter, { template: 'unknown' }, { material: 'blur' }, { borderRadius: 33 }, { layout: 'row' },
      { lines: false }, { showRowNumbers: 1 }, { includeHeaders: 'yes' }, { layout: 'tabs', onClick: get },
      { columnRoles: get }, { columnRoles: item }, { columnRoles: [property] },
      { columnRoles: [roles[0], roles[0]] }, { columnRoles: [{ role: 'name' }] },
      { columnRoles: [{ column: 'item' }] }, { columnRoles: [{ column: 'unknown', role: 'name' }] },
      { columnRoles: [{ column: 'item', role: 'constructor' }] },
      { columnRoles: [{ column: 'item', role: get }] }, { columnRoles: [{ column: get, role: 'code' }] },
      { analysis: { rows: ['unknown'] } }, { analysis: { columns: get } }, { analysis: { value: get } },
      { analysis: { agg: get } }, { analysis: { rows: item } }, { cellPadding: { right: get } },
    ]) expect(() => tablePresentation(bad as never, fields)).toThrow(TypeError);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('controlled column width presets', () => {
  it('uses stable ids, retains unrelated manual widths and preserves edit and permission state', () => {
    const grid = new GridController({ rowCount: 1, colCount: 2 });
    grid.setCellText(0, 0, 'Item');
    const update = vi.fn();
    function App() {
      const [value, setValue] = useState(roles);
      const { design, columnSizing } = tablePresentation({ template: 'ledger', columnRoles: value }, fields);
      return <>
        <TaibleDesignPanel design={design} onChange={vi.fn()} columnWidths={{
          columns, value,
          onChange(next, column) {
            update(next, column);
            grid.resetColumnWidths(column === undefined ? undefined : fields.indexOf(column));
            setValue(next);
          },
          onResetManualWidths: () => grid.resetColumnWidths(),
        }} />
        <TaibleGrid controller={grid} columns={defs} columnSizing={columnSizing} width={630} height={130} />
      </>;
    }
    render(<App />);
    const field = screen.getByRole('combobox', { name: 'Column' });
    const role = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Width preset' });
    expect(within(role).getAllByRole('option')).toHaveLength(10);
    act(() => {
      grid.setColumnWidth(0, 170);
      grid.setColumnWidth(1, 95);
      grid.resetColumnWidths(5);
    });
    expect(grid.getColumnWidths()).toEqual([170, 95]);
    fireEvent.change(role, { target: { value: 'note' } });
    expect(grid.getColumnWidth(0)).toBeGreaterThan(170);
    expect(grid.getColumnWidth(1)).toBe(95);
    fireEvent.change(field, { target: { value: 'sku' } });
    expect(role.value).toBe('code');
    for (const preset of Object.keys(columnWidthPresets)) {
      fireEvent.change(role, { target: { value: preset } });
      expect(update).toHaveBeenLastCalledWith([{ column: 'item', role: 'note' }, { column: 'sku', role: preset }], 'sku');
    }
    fireEvent.change(role, { target: { value: '' } });
    expect(update).toHaveBeenLastCalledWith([{ column: 'item', role: 'note' }], 'sku');
    act(() => grid.setColumnWidth(0, 99));
    fireEvent.click(screen.getByText('Reset manual widths'));
    expect(grid.getColumnWidth(0)).toBeGreaterThan(99);
    expect(grid.getValue(0, 0)).toBe('Item');
    expect(grid.isCellEditable(0, 1)).toBe(false);
    fireEvent.click(screen.getByText('Set all to automatic'));
    expect(update).toHaveBeenLastCalledWith([], undefined);
    act(() => grid.undoLast());
    expect(grid.getValue(0, 0)).toBeNull();
  });

  it('localizes the controls and falls back to an available field when the host changes columns', () => {
    const display = (controls: ColumnWidthControls) =>
      <TaibleDesignPanel design={{ template: 'factory' }} locale={jaJP} onChange={vi.fn()} columnWidths={controls} />;
    const onChange = vi.fn();
    const view = render(display({ columns, value: roles, onChange }));
    const select = screen.getByRole('combobox', { name: '対象列' });
    fireEvent.change(select, { target: { value: 'sku' } });
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '幅の役割' }).value).toBe('code');
    view.rerender(display({ columns: [columns[0]!], value: [roles[0]!], onChange }));
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '幅の役割' }).value).toBe('name');
    expect(screen.queryByText('手動の幅を解除')).toBeNull();
    view.rerender(display({ columns: [], value: [], onChange }));
    expect(screen.queryByText('列幅のプリセット')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('approved view names', () => {
  it('keeps preset identifiers separate from design and requires the current host allowlist', () => {
    const settings = { template: 'ledger', viewPreset: 'Priority' };
    expect(() => tablePresentation(settings, fields)).toThrow(TypeError);
    const allowed = ['All', 'Priority'];
    const presentation = tablePresentation(settings, fields, allowed);
    expect(presentation.viewPreset).toBe('Priority');
    expect(presentation.design).toEqual({ template: 'ledger' });
    allowed.pop();
    expect(() => tablePresentation(settings, fields, allowed)).toThrow(TypeError);
    expect(() => tablePresentation(settings, fields, ['Priority', 'Priority'])).toThrow(TypeError);
    const withRules = { ...settings, filters: [] };
    expect(() => tablePresentation(withRules, fields, ['Priority'])).toThrow(TypeError);
    const read = vi.fn();
    const accessors = Object.defineProperty({}, 'viewPreset', { enumerable: true, get: read });
    expect(() => tablePresentation(accessors, fields, ['Priority'])).toThrow(TypeError);
    expect(read).not.toHaveBeenCalled();
  });
});
