import { describe, expect, it } from 'vitest';
import { aggregate, computeSummaryCell, type CellValue, type SummaryRowAggregate } from '@ai-path/tb-core';
import { GridController } from './controller.js';

function grid(rowCount: number, colCount = 1) {
  return new GridController({ rowCount, colCount, formulaPolicy: 'allow' });
}

// Count real reads without retaining one spy call (and its address) per row.
function trackReads(c: GridController) {
  let reads = 0;
  const read = c.engine.getValue.bind(c.engine);
  c.engine.getValue = cell => {
    reads++;
    return read(cell);
  };
  return () => reads;
}

const rules: SummaryRowAggregate[] = ['sum', 'avg', 'count', 'min', 'max'];

describe('column statistics across paints', () => {
  it('shares one column scan across visible cells, footer rules and selection changes', () => {
    const size = 100_000;
    const c = grid(size);
    c.engine.setContent({ row: 0, col: 0 }, 10);
    c.engine.setContent({ row: 1, col: 0 }, 20);
    c.engine.setContent({ row: size - 1, col: 0 }, 30);
    c.setDataBar(0, '#111');
    c.setSummaryRows(rules.map(rule => ({ cells: { 0: rule } })));
    const reads = trackReads(c);
    for (let pass = 0; pass < 3; pass++) {
      c.selection.setActive({ row: pass, col: 0 });
      expect(c.getCellVisual(1, 0)?.bar?.ratio).toBe(0.5);
      for (let row = 2; row <= 31; row++) expect(c.getCellVisual(row, 0)).toBeNull();
      expect(rules.map((_, row) => c.getSummaryDisplay(row, 0))).toEqual(['60', '20', '3', '10', '30']);
      expect(c.aggregateColumn(0, 'sum')).toBe(60);
    }
    expect(reads()).toBe(size + 3 * 31);

    c.setColumnFormat(0, '0.00');
    c.setSummaryRows([{ cells: { 0: 'max' } }]);
    c.setColorScale(0, ['#000', '#fff']);
    expect(c.getSummaryDisplay(0, 0)).toBe('30.00');
    expect(c.getCellVisual(1, 0)).toEqual({ background: '#808080' });
    c.setIconSet(0, 'traffic');
    expect(c.getCellVisual(size - 1, 0)?.icon?.level).toBe(2);
    expect(reads()).toBe(size + 3 * 31 + 2);
  });

  it('uses the full physical range for visuals but never reads hidden rows for totals alone', () => {
    const c = grid(4);
    c.setData([[1], [2], [3], [5]]);
    c.setDataBar(0, '#222');
    c.setSummaryRows([{ cells: { 0: 'sum' } }]);
    expect(c.getSummaryDisplay(0, 0)).toBe('11');
    c.setColumnFilter(0, [{ kind: 'gt', value: 1 }]);
    const reads = trackReads(c);
    expect(c.getSummaryDisplay(0, 0)).toBe('10');
    expect(reads()).toBe(3);
    expect(c.getCellVisual(0, 0)?.bar?.ratio).toBe(0.25);
    expect(c.getCellVisual(1, 0)?.bar?.ratio).toBe(0.5);
    expect(c.getSummaryDisplay(0, 0)).toBe('10');
    expect(reads()).toBe(4 + 2);
    c.view.rows.setHidden([3], true);
    expect(c.getCellVisual(1, 0)?.bar?.ratio).toBe(0.5);
    expect(c.getSummaryDisplay(0, 0)).toBe('5');
    c.clearView();
    expect(c.getSummaryDisplay(0, 0)).toBe('11');
  });

  it('preserves the visible order of floating-point additions after sorting and moving rows', () => {
    const c = grid(3);
    c.setData([[1e16], [-1e16], [1]]);
    c.setSummaryRows([{ cells: { 0: 'sum' } }]);
    expect(c.getSummaryDisplay(0, 0)).toBe('1');
    expect(c.aggregateColumn(0, 'avg')).toBe(1 / 3);
    c.toggleSort(0);
    expect(c.getSummaryDisplay(0, 0)).toBe('0');
    expect(c.aggregateColumn(0, 'avg')).toBe(0);
    c.view.rows.setOrder([1, 0, 2]);
    expect(c.getSummaryDisplay(0, 0)).toBe('1');
  });

  it('matches core coercion for mixed values and excludes numeric text from visual bounds', () => {
    const data = [2, 8, '9', -0, true, false, ' ', '', null, NaN, Infinity, 'Infinity', '0x10', '-5', 'bad', '=1/0'];
    const c = grid(data.length);
    data.forEach((value, row) => c.engine.setContent({ row, col: 0 }, value));
    c.setSummaryRows(rules.map(rule => ({ cells: { 0: rule } })));
    c.setDataBar(0, '#111');
    const values = data.map((_, row) => c.engine.getValue({ row, col: 0 }) as CellValue);
    rules.forEach((rule, index) => {
      expect(c.aggregateColumn(0, rule)).toBe(aggregate(values, rule));
      expect(c.getSummaryDisplay(index, 0)).toBe(computeSummaryCell(values, rule));
    });
    expect(c.getCellVisual(0, 0)?.bar?.ratio).toBe(0.25);
    for (const row of [2, 4, 9, 10, 15]) expect(c.getCellVisual(row, 0)).toBeNull();
    const reads = trackReads(c);
    expect(c.aggregateColumn(0, 'median')).toBe(aggregate(values, 'median'));
    expect(c.aggregateColumn(0, 'median')).toBe(aggregate(values, 'median'));
    expect(reads()).toBe(data.length);
    c.setData([]);
    expect(c.getSummaryDisplay(0, 0)).toBe('');
    expect(c.aggregateColumn(0, 'median')).toBeNull();
  });

  it('invalidates dependent columns on direct writes, pastes, undo, redo and resizing', () => {
    const c = grid(3, 2);
    c.setData([[1, '=A1*10'], [3, '=A2*10'], [9, '=A3*10']]);
    c.setSummaryRows([{ cells: { 1: 'sum' } }]);
    c.setDataBar(1, '#333');
    const check = (sum: number, ratio: number) => {
      expect(c.getSummaryDisplay(0, 1)).toBe(String(sum));
      expect(c.getCellVisual(1, 1)?.bar?.ratio).toBeCloseTo(ratio);
    };
    check(130, 0.25);
    c.setCellText(2, 0, '5');
    check(90, 0.5);
    c.undoLast();
    check(130, 0.25);
    c.redoLast();
    check(90, 0.5);
    c.engine.setContent({ row: 2, col: 0 }, 11);
    check(150, 0.2);
    c.selection.setActive({ row: 0, col: 0 });
    c.paste([['2'], ['4']]);
    check(170, 2 / 9);
    c.undoLast();
    check(150, 0.2);
    c.redoLast();
    check(170, 2 / 9);
    c.setRowCount(2);
    check(60, 1);
    c.setRowCount(3);
    check(170, 2 / 9);
  });

  it('accounts for the replacement and removal of a spill anchored in another column', () => {
    const c = grid(3, 2);
    c.setDataBar(1, '#111');
    c.setSummaryRows([{ cells: { 1: 'sum' } }]);
    const anchor = { row: 0, col: 0 };
    c.engine.setContent(anchor, '=SEQUENCE(3,2)');
    expect(c.getSummaryDisplay(0, 1)).toBe('12');
    expect(c.getCellVisual(1, 1)?.bar?.ratio).toBe(0.5);
    c.engine.setContent(anchor, '=SEQUENCE(2,2,10,2)');
    expect(c.getSummaryDisplay(0, 1)).toBe('28');
    expect(c.getCellVisual(1, 1)?.bar?.ratio).toBe(1);
    c.engine.setContent(anchor, null);
    expect(c.getSummaryDisplay(0, 1)).toBe('');
    expect(c.getCellVisual(1, 1)).toBeNull();
  });

  it('checks the current mask before every read and resolves fields against the current view', () => {
    const c = grid(2, 2);
    c.setData([[1000, 10], [2000, 20]]);
    const cost = { headerName: 'Cost', field: 'cost', format: '#,##0' };
    const other = { headerName: 'Other', field: 'other' };
    c.applyColumnDefs([cost, other]);
    c.setDataBar(0, '#111');
    c.setCellSparkline(0, 0, [1, 2]);
    let calls = 0;
    c.setSummaryRows([{ cells: { cost: 'sum' } }, { cells: { cost: () => String(++calls) } }]);
    expect(c.getSummaryDisplay(0, 0)).toBe('3,000');
    expect(c.getCellVisual(0, 0)?.bar?.ratio).toBe(0);
    c.moveColumn(0, 2);
    expect(c.getSummaryDisplay(0, 1)).toBe('3,000');
    for (const copyPolicy of ['redact', 'deny'] as const) {
      c.applyColumnDefs([{ ...cost, copyPolicy }, other]);
      const reads = trackReads(c);
      expect(c.getSummaryDisplay(0, 1)).toBe('');
      expect(c.getSummaryDisplay(1, 1)).toBe('');
      expect(c.getCellVisual(0, 1)).toBeNull();
      expect(c.getCellSparkline(0, 1, 100, 20)).toBeNull();
      expect(c.aggregateColumn(1, 'sum')).toBeNull();
      expect(c.aggregateColumn(1, 'count')).toBe(0);
      expect(reads()).toBe(0);
      expect(calls).toBe(0);
    }
    c.engine.setContent({ row: 0, col: 0 }, 50);
    c.applyColumnDefs([cost, other]);
    expect(c.getSummaryDisplay(0, 1)).toBe('2,050');
    c.applyColumnDefs([other, cost]);
    expect(c.getSummaryDisplay(0, 0)).toBe('30');
    expect(c.getSummaryDisplay(0, 1)).toBe('');
    c.hideColumn(0);
    expect(c.getSummaryDisplay(0, 0)).toBe('');
    c.showAllColumns();
    expect(c.getSummaryDisplay(0, 0)).toBe('30');
  });

  it('invokes custom rules on each read with fresh arrays in visible order', () => {
    const c = grid(3);
    c.setData([[1], [2], [3]]);
    c.view.rows.setOrder([2, 1, 0]);
    c.view.rows.setHidden([1], true);
    let label = 'A';
    c.setSummaryRows([{ cells: { 0: values => label + values.splice(0).join('/') } }, { cells: { 0: 'sum' } }]);
    expect(c.getSummaryDisplay(1, 0)).toBe('4');
    expect(c.getSummaryDisplay(0, 0)).toBe('A3/1');
    label = 'B';
    expect(c.getSummaryDisplay(0, 0)).toBe('B3/1');
    expect(c.getSummaryDisplay(1, 0)).toBe('4');
  });

  it('evicts old columns and never shares statistics with another controller', () => {
    const c = grid(1, 257);
    c.engine.setContent({ row: 0, col: 0 }, 7);
    const reads = trackReads(c);
    for (let col = 0; col < 257; col++) c.aggregateColumn(col, 'sum');
    expect(c.aggregateColumn(256, 'count')).toBe(0);
    expect(reads()).toBe(257);
    expect(grid(1).aggregateColumn(0, 'sum')).toBeNull();
    expect(c.aggregateColumn(0, 'sum')).toBe(7);
    expect(reads()).toBe(258);
  });

  it('does not fetch cell values for inactive layers, and tracks rule changes', () => {
    const c = grid(2, 2);
    c.setData([[2, 3], [4, 5]]);
    const reads = trackReads(c);
    c.setDataBar(1, '#222');
    expect(c.getCellVisual(0, 0)).toBeNull();
    expect(c.getCellSparkline(0, 0, 80, 12)).toBeNull();
    expect(c.getCellStyle(0, 0)).toBeNull();
    expect(reads()).toBe(0);
    c.conditionalFormat.addRule({ kind: 'gt', value: 1, style: { background: '#ffaa00' } });
    expect(c.getCellStyle(0, 0)).toEqual({ background: '#ffaa00' });
    c.conditionalFormat.clear();
    expect(c.getCellStyle(0, 0)).toBeNull();
    c.validation.recordResult(0, 0, false);
    expect(c.getCellStyle(0, 0)?.color).toBe('#b00020');
    expect(reads()).toBe(1);
  });
});

describe('sparse column invalidation', () => {
  it.each(['literal', 'allow'] as const)('only rescans affected columns in %s mode', formulaPolicy => {
    const rowCount = 25_000;
    const c = new GridController({ rowCount, colCount: 9, formulaPolicy });
    const cols = Array.from({ length: 8 }, (_, i) => i);
    for (const col of cols) {
      c.engine.setContent({ row: 0, col }, col + 1);
      c.engine.setContent({ row: rowCount - 1, col }, 10);
    }
    c.setSummaryRows([{ cells: Object.fromEntries(cols.map(col => [col, 'sum'])) }]);
    const reads = trackReads(c);
    const totals = cols.map(col => col + 11);
    const paint = (scans: number) => {
      const before = reads();
      expect(cols.map(col => c.getSummaryDisplay(0, col))).toEqual(totals.map(String));
      expect(reads() - before).toBe(scans * rowCount);
    };
    paint(8);
    paint(0);
    c.setCellText(4, 8, 'note');
    paint(0);
    c.undoLast();
    paint(0);
    c.redoLast();
    paint(0);
    const note = { row: 4, col: 8 };
    c.engine.setContent(note, '=');
    c.engine.setContent(note, 'other');
    c.engine.setContent(note, '=1+1');
    paint(0);

    c.setCellText(0, 2, '50');
    totals[2] = 60;
    paint(1);
    c.undoLast();
    totals[2] = 13;
    paint(1);
    c.redoLast();
    totals[2] = 60;
    paint(1);
    c.selection.setActive({ row: 0, col: 3 });
    c.paste([['30', '60'], ['32', '70']]);
    totals[3] = 72;
    totals[4] = 140;
    paint(2);
    c.undoLast();
    totals[3] = 14;
    totals[4] = 15;
    paint(2);
  });

  it('tracks transitive formula changes and errors without discarding unrelated or unchanged results', () => {
    const c = grid(2, 5);
    c.setData([[1, '=A1*2', '=10/B1', 20, '=A1>=0'], [2, '=A2*2', '=10/B2', 30, '=A2>=0']]);
    c.setColorScale(1, ['#000', '#fff']);
    const reads = trackReads(c);
    const check = (expected: number[], scans: number) => {
      const before = reads();
      expect([0, 1, 2, 3, 4].map(col => c.aggregateColumn(col, 'sum'))).toEqual(expected);
      expect(reads() - before).toBe(scans * 2);
    };
    check([3, 6, 7.5, 50, 2], 5);
    expect(c.getCellVisual(0, 1)?.background).toBe('#000000');
    c.engine.setContent({ row: 0, col: 0 }, 5);
    check([7, 14, 3.5, 50, 2], 3);
    expect(c.getCellVisual(0, 1)?.background).toBe('#ffffff');
    c.engine.setContent({ row: 0, col: 0 }, 0);
    expect(c.getDisplay(0, 2)).toBe('#DIV/0!');
    check([2, 4, 2.5, 50, 2], 3);
    c.engine.setContent({ row: 0, col: 0 }, 1);
    check([3, 6, 7.5, 50, 2], 3);
  });

  it('refreshes scalar formulas in permitted columns even when formulas elsewhere are literal', () => {
    const c = new GridController({
      rowCount: 2, colCount: 3, formulaPolicy: 'literal',
      formulaAccess: { columns: [1], ranges: [{ top: 0, left: 0, bottom: 1, right: 0 }] },
    });
    c.setData([[3, '=A1*10', '=A1*10'], [4, '=A2*10', 15]]);
    expect(c.aggregateColumn(1, 'sum')).toBe(70);
    expect(c.aggregateColumn(2, 'sum')).toBe(15);
    c.engine.setContent({ row: 0, col: 0 }, 9);
    const reads = trackReads(c);
    expect(c.aggregateColumn(1, 'sum')).toBe(130);
    expect(c.aggregateColumn(2, 'sum')).toBe(15);
    expect(reads()).toBe(2);
    c.engine.setContent({ row: 0, col: 1 }, 0);
    expect(c.aggregateColumn(1, 'sum')).toBe(40);
    expect(c.aggregateColumn(2, 'sum')).toBe(15);
    expect(reads()).toBe(4);
  });

  it('evicts columns entered and left by a spill when its input changes', () => {
    const c = grid(2, 5);
    const input = { row: 0, col: 0 };
    c.engine.setContent(input, 3);
    c.engine.setContent({ row: 0, col: 1 }, '=SEQUENCE(2,A1)');
    c.engine.setContent({ row: 0, col: 4 }, 11);
    const reads = trackReads(c);
    const check = (expected: (number | null)[]) => {
      const before = reads();
      expect([1, 2, 3, 4].map(col => c.aggregateColumn(col, 'sum'))).toEqual(expected);
      return reads() - before;
    };
    expect(check([5, 7, 9, 11])).toBe(8);
    c.engine.setContent(input, 2);
    expect(check([4, 6, null, 11])).toBe(6);
    c.engine.setContent(input, 3);
    expect(check([5, 7, 9, 11])).toBe(6);
    c.engine.setContent({ row: 1, col: 3 }, 15);
    expect(check([null, null, 15, 11])).toBe(6);
  });

  it('never retains intermediate results across a nested read and write during evaluation', () => {
    const c = grid(1, 3);
    c.setData([[1, '=A1*2', 20]]);
    const sums = () => [0, 1, 2].map(col => c.aggregateColumn(col, 'sum'));
    expect(sums()).toEqual([1, 2, 20]);
    const read = c.engine.getValue.bind(c.engine);
    let during: number | null = null;
    c.engine.getValue = address => {
      if (during === null && address.col === 0) {
        during = 0;
        during = c.aggregateColumn(0, 'sum');
        c.engine.setContent({ row: 0, col: 2 }, 99);
      }
      return read(address);
    };
    c.engine.setContent({ row: 0, col: 0 }, 4);
    expect(during).toBe(4);
    expect(sums()).toEqual([4, 8, 99]);
  });

  it('does not retain an incomplete scan if a write interrupts a read', () => {
    const c = grid(2, 2);
    c.setData([[1, 20], [2, 30]]);
    expect(c.aggregateColumn(1, 'sum')).toBe(50);
    const read = c.engine.getValue.bind(c.engine);
    let pending = true;
    c.engine.getValue = address => {
      if (pending && address.row === 1) {
        pending = false;
        c.engine.setContent({ row: 0, col: 0 }, 9);
      }
      return read(address);
    };
    c.aggregateColumn(0, 'sum');
    expect(c.aggregateColumn(0, 'sum')).toBe(11);
  });

  it('invalidates previous statistics and restores caching if an evaluation throws', () => {
    const c = grid(1, 2);
    c.setData([[1, '=A1*2']]);
    expect(c.aggregateColumn(0, 'sum')).toBe(1);
    const read = c.engine.getValue.bind(c.engine);
    c.engine.getValue = () => { throw new Error('unavailable'); };
    expect(() => c.engine.setContent({ row: 0, col: 0 }, 4)).toThrow('unavailable');
    c.engine.getValue = read;
    const reads = trackReads(c);
    expect(c.aggregateColumn(0, 'sum')).toBe(4);
    expect(c.aggregateColumn(0, 'sum')).toBe(4);
    expect(reads()).toBe(1);
  });
});
