import { describe, expect, it, vi } from 'vitest';
import { SheetEngine } from '@ai-path/tb-formula';
import {
  createGridTools, ToolDispatcher, MAX_OUTPUT_LENGTH, MAX_RANGE_CELLS, MAX_TEXT_LENGTH,
  type GridToolBounds, type GridToolName, type GridToolPolicy, type GridToolRequest,
} from './index.js';

const cell = { row: 1, col: 2 };
const range = { startRow: 1, startCol: 2, endRow: 2, endCol: 3 };

describe('grid access policy', () => {
  it('registers only reads by default and exposes exactly the selected grants', () => {
    const engine = new SheetEngine();
    const defaults = createGridTools(engine);
    const dispatcher = new ToolDispatcher(defaults);
    expect(dispatcher.list().map(t => t.name)).toEqual(['get_cell', 'get_range']);
    expect(dispatcher.call('set_cell', { ...cell, content: 7 })).toEqual({ ok: false, error: 'unknown tool' });
    expect(dispatcher.has('define_name')).toBe(false);
    expect(dispatcher.has('evaluate')).toBe(false);
    expect(engine.getValue(cell)).toBeNull();
    expect(createGridTools(engine, { allow: [] })).toEqual([]);
    const [write] = createGridTools(engine, { allow: ['set_cell'] });
    expect(write!.name).toBe('set_cell');
    expect(write!.description).toContain('literal');
    expect(write!.inputSchema).toMatchObject({ properties: { content: { pattern: '^(?!\\s*=)' } } });
    expect(() => new ToolDispatcher([...defaults, defaults[0]!])).toThrow('duplicate');
  });

  it('rejects invalid policy, conflicting grants, and malformed or elevated budgets', () => {
    const engine = new SheetEngine();
    const invalid = [
      { write: true }, { formulas: true }, { allow: 'set_cell' }, { allow: ['get_cell', 'get_cell'] },
      { allow: Object.defineProperty(['get_cell'], 0, { enumerable: false }) },
      { allow: Object.defineProperty(['get_cell'], 0, { get: () => 'get_cell' }) },
      { allow: ['constructor'] }, { allow: new Array(2) }, { allow: new Array(6) }, { allow: [42] },
      { authorize: 1 }, { bounds: {} }, { bounds: { ...range, endCol: 0 } },
      { formulas: 'full-engine', bounds: range }, { allow: ['evaluate'] }, { allow: ['define_name'] },
      { maxRangeCells: MAX_RANGE_CELLS + 1 }, { maxTextLength: MAX_TEXT_LENGTH + 1 },
      { maxOutputLength: MAX_OUTPUT_LENGTH + 1 }, { maxOutputLength: '1' },
      { maxRangeCells: 0 }, { maxTextLength: -1 }, { maxRangeCells: 2.5 }, { maxOutputLength: NaN },
      { maxRangeCells: Infinity }, Object.create({ allow: [] }), null,
    ];
    for (const option of invalid) expect(() => createGridTools(engine, option as GridToolPolicy)).toThrow();
  });

  it('validates own data fields, safe coordinates and finite scalars before authorization', () => {
    const engine = new SheetEngine();
    const authorize = vi.fn(() => true);
    const dispatcher = new ToolDispatcher(createGridTools(engine, { allow: ['set_cell'], authorize }));
    const valid = { ...cell, content: 'ok' };
    const read = vi.fn();
    for (const data of [
      Object.create(valid), Object.defineProperty({ ...valid }, 'row', { get: read }),
      Object.defineProperty({ ...valid }, 'col', { enumerable: false }), { ...valid, [Symbol()]: true },
      { ...valid, extra: 1 }, { ...valid, row: 2 ** 53 }, { ...valid, col: Infinity },
      JSON.parse('{"row":1,"col":2,"content":"ok","__proto__":{}}'),
      { ...cell, content: 1n }, { ...cell, content: NaN }, { ...cell, content: Infinity },
      { ...cell, content: {} }, cell,
    ]) expect(dispatcher.call('set_cell', data).ok).toBe(false);
    expect(authorize).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(engine.getValue(cell)).toBeNull();
    expect(dispatcher.call('set_cell', Object.assign(Object.create(null), valid)).ok).toBe(true);
    expect(engine.getValue(cell)).toBe('ok');
  });

  it('captures static grants, enforces inclusive bounds and denies partial or oversized ranges before reading', () => {
    const engine = new SheetEngine();
    const read = vi.spyOn(engine, 'getValue');
    const bounds = { ...range };
    const allow: GridToolName[] = ['get_cell', 'set_cell', 'get_range'];
    const dispatcher = new ToolDispatcher(createGridTools(engine, { allow, bounds, maxRangeCells: 2 }));
    bounds.endRow = 100;
    allow.push('define_name');
    expect(dispatcher.has('define_name')).toBe(false);
    for (const address of [{ row: 0, col: 2 }, { row: 3, col: 3 }, { row: 2, col: 1 }, { row: 2, col: 4 }]) {
      expect(dispatcher.call('get_cell', address).ok).toBe(false);
      expect(dispatcher.call('set_cell', { ...address, content: 9 }).ok).toBe(false);
    }
    for (const bad of [range, { ...range, startRow: 0 }, { ...range, endRow: 3 }]) {
      expect(dispatcher.call('get_range', bad)).toMatchObject({ ok: false });
    }
    expect(read).not.toHaveBeenCalled();
    expect(dispatcher.call('set_cell', { ...cell, content: 7 }).ok).toBe(true);
    const row: GridToolBounds = { ...range, endRow: 1 };
    expect(dispatcher.call('get_range', row)).toEqual({ ok: true, output: { rows: [['7', '']] } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('bounds input and aggregate output lengths, without leaking partial results', () => {
    const engine = new SheetEngine();
    const dispatcher = new ToolDispatcher(createGridTools(engine, {
      allow: ['get_cell', 'set_cell', 'get_range'], maxTextLength: 4, maxOutputLength: 4,
    }));
    expect(dispatcher.call('set_cell', { ...cell, content: '12345' }).ok).toBe(false);
    expect(dispatcher.call('set_cell', { ...cell, content: '1234' }).ok).toBe(true);
    expect(dispatcher.call('get_cell', cell).output).toEqual({ value: '1234' });
    engine.setContent({ row: 1, col: 3 }, 'X');
    expect(dispatcher.call('get_range', range)).toEqual({ ok: false, error: 'output too large' });
    engine.setContent(cell, '12345');
    expect(dispatcher.call('get_cell', cell)).toEqual({ ok: false, error: 'output too large' });
  });

  it('separates literal and formula permissions, accepting only valid identifiers', () => {
    const engine = new SheetEngine();
    const set = createGridTools(engine, { allow: ['set_cell'] })[0]!;
    for (const content of ['=1', ' =2', '\t=3', '=']) expect(() => set.handler({ ...cell, content })).toThrow('disabled');
    expect(engine.getValue(cell)).toBeNull();
    const trusted = new ToolDispatcher(createGridTools(engine, {
      allow: ['set_cell', 'define_name'], formulas: 'full-engine',
    }));
    expect(trusted.has('evaluate')).toBe(false);
    expect(trusted.call('define_name', { name: 'rate', formula: '=2' }).ok).toBe(true);
    expect(trusted.call('set_cell', { ...cell, content: '=rate*3' }).ok).toBe(true);
    expect(engine.getValue(cell)).toBe(6);
    for (const name of ['A1', 'TRUE', 'abc DEF', 'constructor', '__proto__', ' ', 'x'.repeat(256)]) {
      expect(trusted.call('define_name', { name, formula: '=1' }).ok).toBe(false);
    }
    expect(engine.getNames()).toEqual(['RATE']);
    expect(trusted.call('set_cell', { ...cell, content: '=' + '1'.repeat(8192) }).ok).toBe(false);
    expect(trusted.call('define_name', { name: 'rate', formula: '1'.repeat(8193) }).ok).toBe(false);
    expect(engine.getValue(cell)).toBe(6);
  });

  it('checks the same immutable request for direct and dispatched calls even after permissions change', () => {
    const engine = new SheetEngine();
    const data = { ...cell, content: 3 };
    let granted = true;
    const authorize = vi.fn((request: GridToolRequest) => {
      expect(Object.isFrozen(request)).toBe(true);
      expect(Object.isFrozen(request.input)).toBe(true);
      if (request.name !== 'set_cell') return false;
      data.content = 99;
      return granted && request.input.content === 3;
    });
    const tools = createGridTools(engine, { allow: ['set_cell', 'get_cell'], authorize });
    const dispatcher = new ToolDispatcher(tools);
    const direct = tools.find(t => t.name === 'set_cell')!.handler;
    expect(dispatcher.call('set_cell', data).ok).toBe(true);
    expect(engine.getValue(cell)).toBe(3);
    expect(dispatcher.call('get_cell', cell).ok).toBe(false);
    granted = false;
    expect(() => direct({ ...cell, content: 3 })).toThrow('tool denied');
    expect(dispatcher.call('set_cell', data)).toEqual({ ok: false, error: 'tool denied' });
    expect(authorize).toHaveBeenCalledTimes(4);
    expect(engine.getValue(cell)).toBe(3);
  });

  it('fails closed on a non-boolean, a promise or an exception without echoing data', () => {
    const engine = new SheetEngine();
    for (const decision of [1, 'yes', {}, Promise.resolve(true), Promise.reject('private')]) {
      const [write] = createGridTools(engine, { allow: ['set_cell'], authorize: () => decision as unknown as boolean });
      expect(() => write!.handler({ ...cell, content: 5 })).toThrow('denied');
    }
    const denied = createGridTools(engine, { allow: ['set_cell'], authorize: () => { throw new Error('private'); } });
    expect(() => denied[0]!.handler({ ...cell, content: 5 })).toThrow(/^tool failed$/);
    expect(engine.getValue(cell)).toBeNull();
    vi.spyOn(engine, 'getValue').mockImplementation(() => { throw new Error('private engine value'); });
    const dispatcher = new ToolDispatcher(createGridTools(engine));
    expect(dispatcher.call('get_cell', cell)).toEqual({ ok: false, error: 'tool failed' });
    expect(dispatcher.call('private name', {})).toEqual({ ok: false, error: 'unknown tool' });
  });
});
