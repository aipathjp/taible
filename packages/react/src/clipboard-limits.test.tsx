import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LatticaGrid } from './LatticaGrid.js';
import { GridController } from './controller.js';
import { ClipboardLimitError } from '@ai-path/tb-core';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('bounded controller clipboard operations', () => {
  it('refuses a full-sheet copy before resolving even the first display or raw value', () => {
    const c = new GridController({ rowCount: 50_000, colCount: 40 });
    c.selection.selectAll();
    const display = vi.fn(() => 'label');
    c.setDisplayOverride(display);
    const edit = vi.spyOn(c, 'getEditText');
    expect(() => c.copySelection()).toThrow(ClipboardLimitError);
    expect(() => c.copySelection('edit', { maxCells: 2_000_000 })).toThrow(/maxCells/);
    expect(display).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  it('checks all source cells before parsing and all converted cells before any write', () => {
    const c = new GridController({ rowCount: 2, colCount: 1, clipboardLimits: { maxRows: 2, maxCellChars: 2 } });
    c.setData([['a'], ['b']]);
    const parse = vi.fn((label: string) => label === 'x' ? 'longer' : label);
    c.setColumnPasteParser(0, parse);
    const changed = vi.fn();
    c.on('cellcommit', changed);
    expect(() => c.paste([['c'], ['d'], ['e']])).toThrow(/maxRows/);
    expect(() => c.paste([['c'], ['long']])).toThrow(/maxCellChars/);
    expect(() => c.paste([['c'], ['d']], 'edit', { maxCells: 1 })).toThrow(/maxCells/);
    expect(parse).not.toHaveBeenCalled();
    expect(() => c.paste([['c'], ['x']])).toThrow(/maxCellChars/);
    expect(parse).toHaveBeenCalledTimes(2);
    c.selection.selectAll();
    expect(c.copySelection()).toEqual([['a'], ['b']]);
    expect(changed).not.toHaveBeenCalled();
    expect(c.undo.canUndo()).toBe(false);
    c.paste([['e'], ['f']]);
    expect(c.copySelection()).toEqual([['e'], ['f']]);
  });
});

describe('spreadsheet copy formats', () => {
  it.each(['A\tB', 'A  B', ' A', 'B ', ' ', 'A \r\nB', 'A\n B', 'A\r B', 'A\nB', 'A\rB', 'A\r\nB', 'A\n\nB'])(
    'uses only TSV for whitespace and line breaks in a displayed cell: %j',
    (label) => {
      const controller = new GridController({ rowCount: 1, colCount: 1 });
      controller.setData([['internal']]);
      const onPastePreview = vi.fn();
      render(<LatticaGrid controller={controller} displayValue={() => label} onPastePreview={onPastePreview} />);
      const grid = screen.getByRole('grid');
      const data = new DataTransfer();
      expect(fireEvent.copy(grid, { clipboardData: data })).toBe(false);
      expect(Array.from(data.types)).toEqual(['text/plain']);
      expect(data.getData('text/plain')).toBe(/[\t\r\n]/.test(label) ? '"' + label + '"' : label);
      fireEvent.paste(grid, { clipboardData: data });
      expect(onPastePreview).toHaveBeenCalledExactlyOnceWith([[label]]);
      expect(controller.getValue(0, 0)).toBe('internal');
    },
  );

  it('protects the entire range and previews it once across native and menu copies', async () => {
    const controller = new GridController({ rowCount: 2, colCount: 3 });
    controller.setData([['=1+2', 'a\n\n"b"', null], [4, 5, 6]]);
    controller.selection.selectAll();
    const onPastePreview = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const labels = ['=A1', '-25%', 'left\tright'];
    render(<LatticaGrid controller={controller} onPastePreview={onPastePreview}
      displayValue={(row, col) => row === 1 ? labels[col]! : null} />);
    const grid = screen.getByRole('grid');
    const data = new DataTransfer();
    data.setData('text/html', '<table><tr><td>stale</td></tr></table>');
    fireEvent.copy(grid, { clipboardData: data });
    const text = '3\t"a\n\n""b"""\t\r\n\'=A1\t-25%\t"left\tright"';
    expect(Array.from(data.types)).toEqual(['text/plain']);
    expect(data.getData('text/plain')).toBe(text);
    fireEvent.paste(grid, { clipboardData: data });
    expect(onPastePreview).toHaveBeenCalledExactlyOnceWith([['3', 'a\n\n"b"', ''], ["'=A1", '-25%', 'left\tright']]);
    fireEvent.contextMenu(grid, { clientX: 60, clientY: 40 });
    fireEvent.mouseDown(screen.getByText('Copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(text));
  });

  it('chooses the representation from the authorized cells in trusted edit mode', () => {
    const controller = new GridController({ rowCount: 1, colCount: 2 });
    controller.setData([['=1+2', 'a\tb']]);
    controller.selection.selectAll();
    render(<LatticaGrid controller={controller} clipboardMode="edit" displayValue={() => 'plain'} />);
    const data = new DataTransfer();
    fireEvent.copy(screen.getByRole('grid'), { clipboardData: data });
    expect(Array.from(data.types)).toEqual(['text/plain']);
    expect(data.getData('text/plain')).toBe('=1+2\t"a\tb"');
  });

  it.each([
    '00053', '0.00', '-87.50', '12345678901234567', '1,234.50', '１２．３０％', '€ 1.450,00',
    '4.20E-5', '1/2', '02-03', '2027-04-18', '2027年4月18日', '19:30', '7:30 PM',
    '2027-04-18T19:30:05.000Z',
  ])('keeps the displayed number, code or date %j as plain text', (label) => {
    const controller = new GridController({ rowCount: 1, colCount: 1 });
    render(<LatticaGrid controller={controller} displayValue={() => label} />);
    const data = new DataTransfer();
    fireEvent.copy(screen.getByRole('grid'), { clipboardData: data });
    expect(Array.from(data.types)).toEqual(['text/plain']);
    expect(data.getData('text/plain')).toBe(label);
  });

  it('uses the displayed precision across a range and preserves original inputs in trusted mode', () => {
    const controller = new GridController({ rowCount: 1, colCount: 3 });
    controller.setData([[53, 0, '=-87.5']]);
    controller.setColumnFormat(0, '00000');
    controller.setColumnFormat(1, '0.00');
    controller.setColumnFormat(2, '0.00');
    controller.selection.selectAll();
    const { rerender } = render(<LatticaGrid controller={controller} />);
    const grid = screen.getByRole('grid');
    const display = new DataTransfer();
    fireEvent.copy(grid, { clipboardData: display });
    expect(Array.from(display.types)).toEqual(['text/plain']);
    expect(display.getData('text/plain')).toBe('00053\t0.00\t-87.50');
    rerender(<LatticaGrid controller={controller} clipboardMode="edit" />);
    const edit = new DataTransfer();
    fireEvent.copy(grid, { clipboardData: edit });
    expect(edit.getData('text/plain')).toBe('53\t0\t=-87.5');
    expect(edit.getData('text/html')).toContain('<td>53</td><td>0</td><td>=-87.5</td>');
  });

  it('keeps escaped HTML for ordinary text, including digits, quotes and empty cells', () => {
    const row = ['a b', '', 'a"b', '<b>&', 'A-012', '第2倉庫', '2027年出荷予定'];
    const controller = new GridController({ rowCount: 1, colCount: row.length });
    controller.setData([row]);
    controller.selection.selectAll();
    const onPastePreview = vi.fn();
    render(<LatticaGrid controller={controller} onPastePreview={onPastePreview} />);
    const grid = screen.getByRole('grid');
    const data = new DataTransfer();
    fireEvent.copy(grid, { clipboardData: data });
    expect(data.getData('text/plain')).toBe('a b\t\t"a""b"\t<b>&\tA-012\t第2倉庫\t2027年出荷予定');
    expect(data.getData('text/html')).toContain('<td>a b</td><td></td><td>a"b</td><td>&lt;b&gt;&amp;</td>');
    data.setData('text/html', '<table><tr><td>other</td></tr></table>');
    fireEvent.paste(grid, { clipboardData: data });
    expect(onPastePreview).toHaveBeenCalledExactlyOnceWith([row]);
  });

  it.each([
    ['a\tb', 5, '"a\tb"'],
    ['a\tb', 4, ''],
    ['abc', 5, ''],
  ] as const)('checks all emitted formats before writing %j under a %i-byte limit', (value, maxBytes, expected) => {
    const controller = new GridController({ rowCount: 1, colCount: 1 });
    controller.setData([[value]]);
    const onClipboardError = vi.fn();
    render(<LatticaGrid controller={controller} clipboardLimits={{ maxBytes }} onClipboardError={onClipboardError} />);
    const data = new DataTransfer();
    fireEvent.copy(screen.getByRole('grid'), { clipboardData: data });
    expect(data.getData('text/plain')).toBe(expected);
    expect(data.getData('text/html')).toBe('');
    expect(onClipboardError.mock.calls).toEqual(expected ? [] : [['copy']]);
  });
});

describe('bounded browser clipboard operations', () => {
  it('reports operation names only, never writes a partial matrix and keeps failed cuts intact', async () => {
    const c = new GridController({ rowCount: 1, colCount: 2, clipboardLimits: { maxCellChars: 4 } });
    c.setData([['source', 'b']]);
    const writeText = vi.fn();
    const readText = vi.fn().mockResolvedValue('a\tb');
    vi.stubGlobal('navigator', { clipboard: { writeText, readText } });
    const onClipboardError = vi.fn();
    render(<LatticaGrid controller={c} clipboardLimits={{ maxCellChars: 9, maxColumns: 1 }} onClipboardError={onClipboardError} />);
    const grid = screen.getByTestId('lattica-grid');
    const clipboardData = new DataTransfer();
    expect(fireEvent.copy(grid, { clipboardData })).toBe(false);
    expect(clipboardData.getData('text/plain')).toBe('');
    fireEvent.cut(grid);
    clipboardData.setData('text/plain', 'a\tb');
    fireEvent.paste(grid, { clipboardData });
    for (const label of ['Copy', 'Cut', 'Paste']) {
      fireEvent.contextMenu(grid, { clientX: 60, clientY: 40 });
      fireEvent.mouseDown(screen.getByText(label));
    }
    await waitFor(() => {
      expect(onClipboardError.mock.calls).toEqual([['copy'], ['cut'], ['paste'], ['copy'], ['cut'], ['paste']]);
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(readText).toHaveBeenCalledOnce();
    expect(c.getValue(0, 0)).toBe('source');
    expect(c.getValue(0, 1)).toBe('b');
    expect(c.undo.canUndo()).toBe(false);
  });

  it('does not require an error handler and supports explicit empty text and HTML-only data', () => {
    const c = new GridController({ rowCount: 1, colCount: 2 });
    c.setColumnType(0, 'text');
    render(<LatticaGrid controller={c} clipboardLimits={{ maxCells: 2 }} />);
    const grid = screen.getByTestId('lattica-grid');
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', '<table><tr><td>001</td><td>a<br>b</td></tr></table>');
    fireEvent.paste(grid, { clipboardData });
    expect(c.getValue(0, 0)).toBe('001');
    expect(c.getValue(0, 1)).toBe('a\nb');
    clipboardData.setData('text/plain', '002');
    fireEvent.paste(grid, { clipboardData });
    expect(c.getValue(0, 0)).toBe('002');
    clipboardData.setData('text/plain', '');
    fireEvent.paste(grid, { clipboardData });
    expect(c.getValue(0, 0)).toBe('002');
    clipboardData.setData('text/plain', '1\t2\t3');
    fireEvent.paste(grid, { clipboardData });
    expect(c.getValue(0, 0)).toBe('002');
  });
});

it('lets bounded menu copies, pastes and cuts complete when the selection remains current', async () => {
  const c = new GridController({ rowCount: 1, colCount: 1, clipboardLimits: { maxCellChars: 3 } });
  c.setData([['abc']]);
  const writeText = vi.fn().mockResolvedValue(undefined);
  const readText = vi.fn().mockResolvedValue('123');
  vi.stubGlobal('navigator', { clipboard: { writeText, readText } });
  render(<LatticaGrid controller={c} />);
  const grid = screen.getByTestId('lattica-grid');
  const menu = (label: string) => {
    fireEvent.contextMenu(grid, { clientX: 60, clientY: 40 });
    fireEvent.mouseDown(screen.getByText(label));
  };
  menu('Copy');
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('abc'));
  expect(c.getValue(0, 0)).toBe('abc');
  menu('Paste');
  await waitFor(() => expect(c.getValue(0, 0)).toBe(123));
  menu('Cut');
  await waitFor(() => expect(c.getValue(0, 0)).toBeNull());
  expect(writeText).toHaveBeenLastCalledWith('123');
});
