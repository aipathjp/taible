import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GridController } from './controller.js';
import { LatticaGrid, TOOLTIP_DELAY_MS } from './LatticaGrid.js';
import { EditorRegistry, type CustomEditorContext } from './editors.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const makeGrid = () => new GridController({ rowCount: 2, colCount: 2 });

describe('complete data replacement', () => {
  it('distinguishes resizing from loading a new matrix, including out-of-view writes', () => {
    const c = makeGrid();
    const engine = c.engine;
    const remote = { row: 500000, col: 300 };
    c.setData([['=B2', null], [null, 916]]);
    engine.setContent(remote, 'outside');
    c.setRowCount(1);
    c.setColCount(1);
    expect(c.getValue(0, 0)).toBe(916);
    c.setRowCount(2);
    c.setColCount(2);
    expect(c.getValue(1, 1)).toBe(916);
    c.setRecords([{ total: '=B2' }], ['total']);
    expect(c.engine).toBe(engine);
    expect(engine.size).toBe(1);
    expect(engine.getValue(remote)).toBeNull();
    expect(c.getEditText(0, 0)).toBe('=B2');
    expect(c.getValue(0, 0)).toBeNull();
    c.setRowCount(2);
    c.setColCount(2);
    expect(c.getValue(1, 1)).toBeNull();
    c.setCellText(1, 1, '12');
    expect(c.getValue(0, 0)).toBe(12);
  });

  it('drops old arrays, readers, blocked targets and cached aggregates at unchanged dimensions', () => {
    const c = makeGrid();
    c.setData([['=SEQUENCE(2,2)']]);
    expect(c.engine.getValue({ row: 1, col: 1 })).toBe(4);
    c.setData([['=B2', 3], ['=D1', 7]]);
    c.engine.setContent({ row: 0, col: 3 }, 9);
    expect(c.aggregateColumn(0, 'sum')).toBe(16);
    c.setData([['=D1', 1], ['=B1+1', 5]]);
    expect(c.aggregateColumn(0, 'sum')).toBe(2);
    expect(c.getValue(0, 0)).toBeNull();
    c.setData([['=SEQUENCE(2,2)', 'blocker'], []]);
    expect(c.getValue(0, 0)).toBe('#SPILL!');
    c.setData([['=SEQUENCE(2,2)', null], []]);
    expect(c.engine.size).toBe(1);
    expect(c.getValue(1, 1)).toBe(4);
  });

  it('clips sparse input to retained dimensions without visiting every empty address', () => {
    const c = makeGrid();
    c.setCellText(1, 1, 'old');
    c.setColCount(1);
    const rows: number[][] = [];
    rows[1] = [4, 8];
    rows[2] = [9];
    const write = vi.spyOn(c.engine, 'setContent');
    c.setData(rows, { resize: false });
    expect(write).toHaveBeenCalledTimes(1);
    expect(c.getValue(0, 0)).toBeNull();
    expect(c.getValue(1, 0)).toBe(4);
    expect([c.getRowCount(), c.getColCount()]).toEqual([2, 1]);
    c.setColCount(2);
    c.setRowCount(3);
    expect(c.getValue(1, 1)).toBeNull();
    expect(c.getValue(2, 0)).toBeNull();
    c.setRecords([], ['a', 'b'], { resize: false });
    expect(c.engine.size).toBe(0);
    expect([c.getRowCount(), c.getColCount()]).toEqual([3, 2]);
    c.setRecords([], ['code']);
    expect([c.getRowCount(), c.getColCount()]).toEqual([0, 1]);
    c.engine.setContent({ row: 12, col: 1 }, '=SEQUENCE(1,3)');
    c.setData([]);
    expect([c.getRowCount(), c.getColCount(), c.engine.size]).toEqual([0, 0, 0]);
    expect(c.engine.getValue({ row: 12, col: 3 })).toBeNull();
  });

  it('publishes one complete snapshot and retires the draft, annotations, invalid cells and both history stacks', () => {
    const c = makeGrid();
    c.setData([['old', 'other'], [1, 2]]);
    c.setCellText(0, 1, 'edit');
    c.setCellText(0, 1, 'later');
    c.undoLast();
    expect([c.undo.canUndo(), c.undo.canRedo()]).toEqual([true, true]);
    c.setComment(0, 0, 'previous note');
    c.setComment(1, 1, 'outside note');
    c.setCellSparkline(1, 1, [1, 2, 3], 'line');
    c.toggleDetail(1);
    c.runSearch('old');
    c.validation.recordResult(0, 0, false);
    c.beginEdit(0, 0, 'unsaved');
    const snapshots: unknown[] = [];
    const record = (event: string) => snapshots.push([
      event, c.getEdit(), c.getDisplay(0, 0), c.comments.list(), c.search.count,
      c.validation.getInvalid(), c.details.expandedRows(), c.undo.canUndo(), c.undo.canRedo(),
    ]);
    c.on('edit', () => record('edit'));
    c.on('change', () => record('change'));
    const commit = vi.fn();
    c.on('cellcommit', commit);

    c.setData([['new']]);
    c.updateDraft('late');
    c.commitEdit();
    c.undoLast();
    c.redoLast();
    expect(snapshots).toEqual(['edit', 'change'].map(event => [
      event, null, 'new', [], 0, [], [], false, false,
    ]));
    expect(commit).not.toHaveBeenCalled();
    expect(c.search.current()).toBeNull();
    expect(c.getCellStyle(0, 0)).toBeNull();
    c.setRowCount(2);
    c.setColCount(2);
    expect(c.getCellSparkline(1, 1, 80, 24)).toBeNull();
    expect(c.getRowHeight(1)).toBe(24);
    expect(c.hasComment(1, 1)).toBe(false);
  });

  it('never exposes an old aggregate under a new field name while retiring models', () => {
    const c = makeGrid();
    c.setRecords([{ previous: 916 }], ['previous']);
    c.setSummaryRows([{ cells: { incoming: 'sum' } }]);
    c.setComment(0, 0, 'note');
    c.toggleDetail(0);
    c.validation.recordResult(0, 0, false);
    c.runSearch('916');
    const totals: string[] = [];
    const observe = () => { totals.push(c.getSummaryDisplay(0, 0)); };
    for (const model of [c.validation, c.comments, c.details, c.search]) model.subscribe(observe);
    c.on('change', observe);
    c.setRecords([{ incoming: 7 }], ['incoming']);
    expect(totals).not.toContain('916');
    expect(totals.at(-1)).toBe('7');
  });

  it('preserves formula permissions, masking, validation rules, locks and configured layout', async () => {
    const c = new GridController({
      rowCount: 2, colCount: 3,
      formulaAccess: { columns: [0], ranges: [{ top: 0, left: 1, bottom: 0, right: 1 }] },
    });
    c.applyColumnDefs([
      { headerName: 'Total', editable: false },
      { headerName: 'Units' },
      { headerName: 'Code', copyPolicy: 'redact' },
    ]);
    c.setCellReadOnly(1, 1, true);
    c.setColumnValidator(1, value => value !== 9);
    c.setRowTree([{ row: 0, children: [{ row: 1 }] }]);
    c.merges.add({ row: 1, col: 0, rowspan: 1, colspan: 2 });
    c.resizeRow(0, 42);
    c.setData([['=B1', 5, 'first'], ['=C1', '=1+3']]);
    c.setData([['=B1', 9, 'second'], ['=C1', '=1+3']]);
    expect(c.getValue(0, 0)).toBe(9);
    expect(c.getValue(1, 0)).toBe('#REF!');
    expect(c.engine.getValue({ row: 1, col: 1 })).toBe('=1+3');
    expect(c.getDisplay(0, 2)).toBe('•••');
    for (const [row, col] of [[0, 0], [1, 1], [0, 2]] as const) expect(c.isCellEditable(row, col)).toBe(false);
    expect(await c.validation.validate(0, 1, 9)).toBe(false);
    expect(c.isRowParent(0)).toBe(true);
    expect(c.getMerge(1, 1)?.colspan).toBe(2);
    expect(c.getRowHeight(0)).toBe(42);
  });

  it('discards delayed validation and pending previews, including work outside the next view', async () => {
    const c = makeGrid();
    let finish!: (ok: boolean) => void;
    c.setColumnValidator(1, () => new Promise<boolean>(resolve => { finish = resolve; }));
    const reject = vi.fn();
    c.on('inputreject', reject);
    c.beginEdit(1, 1, 'old');
    c.commitEdit();
    const previous = await c.planPaste([['value']]);
    c.setData([['fresh']]);
    finish(false);
    await Promise.resolve();
    expect(reject).not.toHaveBeenCalled();
    expect(c.validation.getInvalid()).toEqual([]);
    expect(c.applyPastePlan(previous).status).toBe('stale');
    await expect(c.retryPaste(previous)).rejects.toThrow(/stale/);
    c.applyColumnDefs([{ headerName: 'Code', review: { mode: 'warn', validate: () => new Promise(() => {}) } }]);
    const preview = c.planPaste([['late']]);
    c.setData([], { resize: false });
    await expect(preview).rejects.toThrow(/aborted/);
    expect(c.engine.size).toBe(0);
  });

  it('invalidates unapplied work even on an empty load without resizing', async () => {
    const c = makeGrid();
    const result = await c.applyCellPatches([{ row: 0, col: 0, text: 'first' }, { row: 1, col: 0, text: 'second' }], {
      chunkSize: 1,
      timeBudgetMs: 1000,
      yieldToHost: async () => c.setData([], { resize: false }),
    });
    expect(result).toMatchObject({ status: 'stale', applied: 1, remaining: 1 });
    expect(c.undo.canUndo()).toBe(false);
    expect(c.engine.size).toBe(0);
  });
});

describe('replacement during edit callbacks', () => {
  it.each(['sanitizeDraft', 'commitTransform'] as const)('does not resurrect the draft in %s', hook => {
    const c = makeGrid();
    c.setColumnInput(0, {
      [hook]: (text: string) => {
        c.setData([['different']]);
        return text;
      },
    });
    const commit = vi.fn();
    c.on('cellcommit', commit);
    c.beginEdit(0, 0, 'draft');
    c.updateDraft('input');
    c.commitEdit();
    expect(c.getEdit()).toBeNull();
    expect(c.getDisplay(0, 0)).toBe('different');
    expect(commit).not.toHaveBeenCalled();
  });

  it.each([1, 2, 3])('rechecks ownership when live metadata switches sheets on read %i', read => {
    const c = makeGrid();
    c.beginEdit(0, 0, 'old draft');
    let reads = 0;
    c.setCellMetaProvider(() => {
      if (++reads === read) c.setData([['replacement']]);
      return null;
    });
    c.commitEdit();
    expect(c.getDisplay(0, 0)).toBe('replacement');
    expect(c.undo.canUndo()).toBe(false);
  });

  it.each(['change', 'cellcommit'] as const)('does not validate old input after a reload from %s', event => {
    const c = makeGrid();
    const validate = vi.fn(() => false);
    const persist = vi.fn();
    c.setColumnValidator(0, validate);
    c.on('cellcommit', persist);
    const release = c.on(event, () => {
      release();
      c.setData([['new']]);
    });
    c.beginEdit(0, 0, 'old draft');
    c.commitEdit();
    expect(c.getDisplay(0, 0)).toBe('new');
    expect(validate).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledTimes(event === 'change' ? 0 : 1);
  });
});

describe('mounted grid replacement', () => {
  it('closes a same-address edit without a commit and reloads only for new records or bindings', () => {
    const c = makeGrid();
    const rows = [{ code: '001', amount: 9 }];
    const commit = vi.fn();
    const show = (data: typeof rows, headerName: string, field = 'code', preserveText = false) => (
      <LatticaGrid controller={c} rows={data} columns={[{ headerName, field, preserveText }]} onCellCommit={commit} />
    );
    const { rerender } = render(show(rows, 'Code'));
    act(() => {
      c.setComment(0, 0, 'note');
      c.beginEdit(0, 0, 'draft');
    });
    const editor = screen.getByTestId('lattica-editor');
    rerender(show(rows, 'Renamed'));
    expect(screen.getByTestId('lattica-editor')).toBe(editor);
    expect(c.getComment(0, 0)).toBe('note');
    rerender(show(rows, 'Code', 'code', true));
    expect(c.getValue(0, 0)).toBe('001');
    expect(c.getComment(0, 0)).toBeNull();
    rerender(show(rows, 'Amount', 'amount'));
    expect(c.getValue(0, 0)).toBe(9);
    act(() => c.beginEdit(0, 0, 'unsaved'));
    const stale = screen.getByTestId('lattica-editor');
    rerender(show([{ code: '002', amount: 15 }], 'Amount', 'amount'));
    expect(screen.queryByTestId('lattica-editor')).toBeNull();
    fireEvent.blur(stale);
    c.commitEdit();
    expect(c.getValue(0, 0)).toBe(15);
    expect(commit).not.toHaveBeenCalled();
  });

  it('retires the old IME surface and accepts fresh typing in the same cell', () => {
    const c = makeGrid();
    render(<LatticaGrid controller={c} imeSafeInput />);
    const previous = screen.getByTestId('lattica-ime-surface');
    fireEvent.compositionStart(previous);
    fireEvent.change(previous, { target: { value: 'old' } });
    act(() => c.setData([['new']]));
    const next = screen.getByTestId('lattica-ime-surface');
    expect(next).not.toBe(previous);
    fireEvent.compositionEnd(previous);
    expect(c.getEdit()).toBeNull();
    fireEvent.change(next, { target: { value: 'fresh' } });
    fireEvent.keyDown(screen.getByTestId('lattica-editor'), { key: 'Enter' });
    expect(c.getDisplay(0, 0)).toBe('fresh');
  });

  it('ignores stale commit and cancel callbacks from a replaced custom editor', () => {
    const c = makeGrid();
    const sessions: CustomEditorContext[] = [];
    const editors = new EditorRegistry();
    const destroy = vi.fn();
    editors.registerEditor('custom', context => {
      sessions.push(context);
      return { destroy };
    });
    render(<LatticaGrid controller={c} editors={editors} columns={[{ headerName: 'Name', editor: 'custom' }]} />);
    act(() => c.beginEdit(0, 0, 'first'));
    act(() => {
      c.setData([['second']]);
      c.beginEdit(0, 0);
    });
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(sessions).toHaveLength(2);
    act(() => {
      sessions[0]!.commit('stale');
      sessions[0]!.cancel();
    });
    expect(c.getEdit()?.draft).toBe('second');
    act(() => sessions[1]!.commit('latest'));
    expect(c.getDisplay(0, 0)).toBe('latest');
  });

  it.each(['rows', 'controller'])('removes open and pending tooltips and menus when switching %s', kind => {
    vi.useFakeTimers();
    let c = makeGrid();
    const { rerender } = render(<LatticaGrid controller={c} />);
    const swap = () => {
      if (kind === 'rows') act(() => c.setData([[1]]));
      else {
        c = makeGrid();
        rerender(<LatticaGrid controller={c} />);
      }
    };
    const grid = () => screen.getByTestId('lattica-grid');
    const hover = (note: string) => {
      act(() => c.setComment(0, 0, note));
      fireEvent.mouseMove(grid(), { clientX: 60, clientY: 32 });
    };
    const wait = () => act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS); });
    hover('first');
    wait();
    expect(screen.getByTestId('lattica-tooltip').textContent).toBe('first');
    swap();
    expect(screen.queryByTestId('lattica-tooltip')).toBeNull();
    hover('pending');
    swap();
    wait();
    expect(screen.queryByTestId('lattica-tooltip')).toBeNull();
    fireEvent.contextMenu(grid(), { clientX: 60, clientY: 32 });
    expect(screen.getByRole('menu')).toBeTruthy();
    swap();
    expect(screen.queryByRole('menu')).toBeNull();
    hover('latest');
    wait();
    expect(screen.getByTestId('lattica-tooltip').textContent).toBe('latest');
  });
});

it('never mounts the old draft into the editor of another controller', () => {
  const previous = makeGrid();
  const current = makeGrid();
  previous.setData([['old']]);
  current.setData([['new']]);
  const editors = new EditorRegistry();
  const mounted: string[] = [];
  editors.registerEditor('local', ({ value }) => {
    mounted.push(value);
    return {};
  });
  const columns = [{ headerName: 'Value', editor: 'local' }];
  current.applyColumnDefs(columns);
  const show = (controller: GridController) => <LatticaGrid controller={controller} columns={columns} editors={editors} />;
  const { rerender } = render(show(previous));
  act(() => previous.beginEdit(0, 0, 'prior draft'));
  rerender(show(current));
  expect(screen.queryByTestId('lattica-editor-custom')).toBeNull();
  expect(mounted).toEqual(['prior draft']);
  act(() => current.beginEdit(0, 0));
  expect(mounted).toEqual(['prior draft', 'new']);
});

it('does not hand the old draft to a custom editor registered alongside new records', () => {
  const c = makeGrid();
  const editors = new EditorRegistry();
  const mounted: string[] = [];
  editors.registerEditor('external', ({ value }) => {
    mounted.push(value);
    return {};
  });
  const columns = [{ headerName: 'Value', field: 'value', editor: 'external' }];
  const { rerender } = render(<LatticaGrid controller={c} columns={columns} rows={[{ value: 'first' }]} />);
  act(() => c.beginEdit(0, 0, 'edited'));
  rerender(<LatticaGrid controller={c} columns={columns} rows={[{ value: 'second' }]} editors={editors} />);
  expect(mounted).toEqual([]);
  act(() => c.beginEdit(0, 0));
  expect(mounted).toEqual(['second']);
});
