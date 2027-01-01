import { describe, expect, it, vi } from 'vitest';
import { SheetEngine } from '@ai-path/tb-formula';
import { GridToolSession, type GridToolGrant } from './session.js';

const grant = () => ({
  actor: 'viewer', workspace: 'one', book: 'stock', generation: 'v1',
  active: true, writable: false, expiresAt: Date.now() + 100_000,
});
const cell = { row: 0, col: 0 };
const limits = { maxCells: 8, maxCalls: 10 };
const range = { startRow: 0, startCol: 0, endRow: 1, endCol: 1 };
const denied = { ok: false, error: 'access denied' };

describe('authenticated grid tool sessions', () => {
  it('registers no mutators for a viewer, ignores forged fields and binds the book before dispatch', () => {
    const engine = new SheetEngine();
    const actor = grant();
    const tools = new GridToolSession(engine, {
      ...limits, read: () => actor,
      policy: { allow: ['get_cell', 'get_range', 'set_cell', 'define_name', 'evaluate'], formulas: 'full-engine' },
    });
    expect(tools.list('stock').map(tool => tool.name)).toEqual(['get_cell', 'get_range']);
    expect(tools.list('another')).toEqual([]);
    expect(tools.call('another', 'get_cell', cell)).toEqual(denied);
    expect(tools.call('stock', 'get_cell', { ...cell, book: 'other' }).ok).toBe(false);
    expect(tools.call('stock', 'set_cell', { ...cell, content: 'secret' }).ok).toBe(false);
    expect(engine.getValue(cell)).toBeNull();
    expect(tools.call('stock', 'get_cell', cell)).toEqual({ ok: true, output: { value: '' } });
    expect(tools.usage()).toEqual({ calls: 3, cells: 1 });
    tools.close();
    expect(tools.list('stock')).toEqual([]);
    expect(tools.call('stock', 'get_cell', cell)).toEqual(denied);
  });

  it('reserves bounded calls, ranges and writes cumulatively and never exceeds the limit', () => {
    const engine = new SheetEngine();
    const actor = { ...grant(), writable: true };
    const tools = new GridToolSession(engine, {
      read: () => actor, maxCells: 5, maxCalls: 4, policy: { allow: ['get_range', 'set_cell'], bounds: range },
    });
    expect(tools.call('stock', 'set_cell', { ...cell, content: 12 }).ok).toBe(true);
    expect(tools.call('stock', 'get_range', range)).toMatchObject({ output: { rows: [['12', ''], ['', '']] } });
    expect(tools.call('stock', 'set_cell', { ...cell, content: 18 }).ok).toBe(false);
    expect(tools.call('stock', 'get_range', { ...range, endCol: 2 }).ok).toBe(false);
    expect(tools.call('stock', 'get_range', range)).toEqual(denied);
    expect(tools.usage()).toEqual({ calls: 4, cells: 5 });
    expect(engine.getValue(cell)).toBe(12);
  });

  it('checks before writing and after reading, hides exceptions and refuses reentrant calls', () => {
    const engine = new SheetEngine();
    const actor = { ...grant(), writable: true };
    const tools = new GridToolSession(engine, {
      ...limits, read: () => actor, policy: {
        allow: ['set_cell'], authorize: () => {
          expect(tools.call('stock', 'get_cell', cell)).toEqual(denied);
          actor.active = false;
          return true;
        },
      },
    });
    expect(tools.call('stock', 'set_cell', { ...cell, content: 18 })).toEqual(denied);
    expect(engine.getValue(cell)).toBeNull();
    actor.active = true;
    expect(tools.active).toBe(false);
    const viewer = new GridToolSession(engine, { ...limits, read: () => actor });
    vi.spyOn(engine, 'getValue').mockImplementationOnce(() => { throw new Error('private content'); })
      .mockImplementationOnce(() => { actor.generation = 'v2'; return 'hidden'; });
    expect(viewer.call('stock', 'get_cell', cell)).toEqual({ ok: false, error: 'tool failed' });
    expect(viewer.call('stock', 'get_cell', cell)).toEqual(denied);
    const asyncGrant = new GridToolSession(engine, {
      ...limits, read: () => actor, policy: { authorize: (() => Promise.reject(new Error())) as never },
    });
    expect(asyncGrant.call('stock', 'get_cell', cell).ok).toBe(false);
  });

  it('permanently closes on changed membership, expiry or invalid grants', () => {
    const engine = new SheetEngine();
    for (const patch of [
      { workspace: 'other' }, { book: 'other' }, { actor: 'other' }, { expiresAt: 1 }, { writable: true },
    ]) {
      const actor = grant();
      const tools = new GridToolSession(engine, { ...limits, read: () => actor });
      Object.assign(actor, patch);
      expect(tools.list('stock')).toEqual([]);
    }
    for (const invalid of [{ maxCalls: -1 }, { maxCells: 1.25 }, { maxCells: 0 }]) {
      expect(() => new GridToolSession(engine, { ...limits, ...invalid, read: grant })).toThrow();
    }
    for (const invalid of [{ actor: '' }, { active: false }, { expiresAt: NaN }]) {
      const read = (): GridToolGrant => ({ ...grant(), ...invalid });
      expect(() => new GridToolSession(engine, { ...limits, read })).toThrow();
    }
  });
});
