import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { type ColumnDef, type ColumnCopyPolicy } from '@ai-path/tb-core';
import { ClipboardPolicyError, GridController, LatticaGrid, renderStaticTable, TOOLTIP_DELAY_MS } from './index.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function sheet(...policies: (ColumnCopyPolicy | undefined)[]) {
  const controller = new GridController({ rowCount: 1, colCount: policies.length });
  const columns: ColumnDef[] = policies.map((copyPolicy, i) => ({ headerName: 'Field ' + i, copyPolicy }));
  controller.applyColumnDefs(columns);
  return { controller, columns };
}

describe('column output limits', () => {
  it('caps edit exports at the requested representation even after reordering columns', () => {
    const { controller: c } = sheet('display', 'plainValue', 'formula', 'redact', undefined);
    c.setData([[1.555, '=A1*2', '=2+2', 'hidden', '=3+5']]);
    c.setDisplayOverride((_, col) => col === 0 ? '=label' : null);
    c.selection.selectAll();
    expect(c.copySelection()).toEqual([['=label', '3.11', '4', '•••', '8']]);
    expect(c.copySelection('edit')).toEqual([['=label', '3.11', '=2+2', '•••', '=3+5']]);
    expect(c.copySelection('edit', {}, 'copy')[0]![0]).toBe("'=label");
    c.moveColumn(0, 3);
    c.selection.selectAll();
    expect(c.copySelection('edit')[0]).toEqual(['3.11', '=2+2', '=label', '•••', '=3+5']);
    c.selection.setActive({ row: 0, col: 1 });
    expect(c.copySelection('edit', {}, 'cut')).toEqual([['=2+2']]);
    c.selection.setActive({ row: 0, col: 0 });
    expect(() => c.copySelection('display', {}, 'cut')).toThrow(ClipboardPolicyError);
    c.setCellText(0, 0, '');
    expect(c.copySelection('edit')).toEqual([['']]);
    expect(() => c.applyColumnDefs([{ headerName: 'X', copyPolicy: 'bad' as ColumnCopyPolicy }])).toThrow();
  });

  it('distinguishes no-copy from suppression and avoids disclosing protected values through summaries and print', () => {
    const { controller: c, columns } = sheet('noCopy', 'redact', 'deny');
    c.setData([[3, 5129, 'restricted-label']]);
    c.setSummaryRows([{ cells: { 1: 'sum', 2: 'count' } }]);
    c.selection.selectAll();
    expect(c.getDisplay(0, 0)).toBe('3');
    expect(c.getValue(0, 1)).toBeNull();
    expect(c.getEditText(0, 2)).toBe('');
    expect(c.getCellStyle(0, 1)).toBeNull();
    expect(c.getCellVisual(0, 1)).toBeNull();
    expect(c.getCellSparkline(0, 1, 100, 22)).toBeNull();
    expect(c.columnFacets(1)).toEqual([]);
    expect(c.columnFormatFacets(2)).toEqual([]);
    expect(c.selectionSummary()).toMatchObject({ sum: 3, count: 1 });
    expect(c.aggregateColumn(1, 'sum')).toBeNull();
    expect(c.getSummaryDisplay(0, 1)).toBe('');
    expect(c.isCellEditable(0, 2)).toBe(false);
    expect(() => c.copySelection()).toThrow(ClipboardPolicyError);
    c.selection.setActive({ row: 0, col: 2 });
    expect(() => c.copySelection('edit')).toThrow(ClipboardPolicyError);
    for (const defs of [columns, undefined]) {
      const html = renderToStaticMarkup(renderStaticTable(c, defs));
      expect(html).toContain('•••');
      expect(html).not.toMatch(/restricted-label|5129/);
    }
    c.applyColumnDefs([]);
    c.beginEdit(0, 2);
    c.applyColumnDefs(columns);
    expect(c.getEdit()).toBeNull();
    expect(c.engine.getContent({ row: 0, col: 2 })).toBe('restricted-label');
  });

  it('uses a single safe matrix for native HTML, text and menu transfers', async () => {
    const props = sheet('display', 'plainValue');
    const c = props.controller;
    c.setData([['internal-id', '=2+3']]);
    c.selection.selectAll();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const error = vi.fn();
    render(<LatticaGrid {...props} displayValue={(_, col) => col ? null : '=Label'} clipboardMode="edit" onClipboardError={error} />);
    const grid = screen.getByRole('grid');
    const data = new DataTransfer();
    fireEvent.copy(grid, { clipboardData: data });
    expect(data.getData('text/plain')).toBe("'=Label\t5");
    expect(data.getData('text/html')).toContain("<td>'=Label</td><td>5</td>");
    fireEvent.contextMenu(grid, { clientX: 60, clientY: 40 });
    fireEvent.mouseDown(screen.getByText('Copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("'=Label\t5"));
    fireEvent.cut(grid);
    expect(error).toHaveBeenCalledWith('cut');
    expect(c.engine.getContent({ row: 0, col: 0 })).toBe('internal-id');
    act(() => c.beginEdit(0, 0));
    const editor = screen.getByTestId('lattica-editor');
    expect(fireEvent.copy(editor, { clipboardData: new DataTransfer() })).toBe(false);
    expect(fireEvent.paste(editor, { clipboardData: new DataTransfer() })).toBe(true);
    expect(fireEvent.copy(grid, { clipboardData: new DataTransfer() })).toBe(true);
  });

  it('signals a denied copy, removes private tooltip and filter surfaces, and cancels a stale cut', async () => {
    const { controller: c } = sheet(undefined);
    c.setData([['private-label']]);
    let resolve!: () => void;
    const pending = new Promise<void>(done => { resolve = done; });
    vi.stubGlobal('navigator', { clipboard: { writeText: () => pending } });
    const { rerender } = render(<LatticaGrid controller={c} />);
    const grid = screen.getByRole('grid');
    fireEvent.cut(grid);
    const tooltip = vi.fn(() => 'private-label');
    rerender(<LatticaGrid controller={c} columns={[{ headerName: 'Private', copyPolicy: 'deny' }]} cellTooltip={tooltip} />);
    resolve();
    await pending;
    expect(c.engine.getContent({ row: 0, col: 0 })).toBe('private-label');
    fireEvent.focus(grid);
    expect(grid.textContent).not.toContain('private-label');
    expect(screen.queryByTestId('lattica-filter-0')).toBeNull();
    fireEvent.copy(grid, { clipboardData: new DataTransfer() });
    fireEvent.click(screen.getByRole('alert'));
    expect(screen.queryByRole('alert')).toBeNull();
    vi.useFakeTimers();
    fireEvent.mouseMove(grid, { clientX: 60, clientY: 40 });
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 1));
    expect(tooltip).not.toHaveBeenCalled();
  });

  it('enforces physical formula access on initial, pasted, restored, and inserted content', () => {
    const c = new GridController({ rowCount: 1, colCount: 3, formulaPolicy: 'literal',
      formulaAccess: { columns: [2], ranges: [{ top: 0, left: 1, bottom: 9, right: 1 }] } });
    c.setData([['=A2', 4, '=B1*2']]);
    expect(c.getDisplay(0, 0)).toBe('=A2');
    expect(c.getDisplay(0, 2)).toBe('8');
    c.paste([['=B1', '5', '=A1']]);
    expect(c.getDisplay(0, 0)).toBe('=B1');
    expect(c.getDisplay(0, 2)).toBe('10');
    c.paste([['=A1', '3', '=A1']], 'edit');
    expect(c.getDisplay(0, 2)).toBe('#REF!');
    c.undoLast();
    expect(c.getDisplay(0, 2)).toBe('10');
    c.insertRow(1, ['=A1', 6, '=B2+1']);
    expect(c.getDisplay(1, 2)).toBe('7');
    c.setColumnOptions(2, ['=B2+1']);
    c.setCellText(1, 2, '=B2+1');
    expect(c.engine.getValue({ row: 1, col: 0 })).toBe('=A1');
  });
});
