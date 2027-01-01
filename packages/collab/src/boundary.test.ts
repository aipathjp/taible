import { describe, expect, it, vi } from 'vitest';
import {
  CollabSession, InMemoryNetwork, type CellOp, type CollabMessage, type CollabRequest,
  type CollabSessionOptions, type CollabTransport, type MessageHandler, type PresenceState,
} from './index.js';

const operation: CellOp = { kind: 'cell', key: 'A1', value: 10, site: 'peer', clock: 1 };
const update: CollabMessage = { type: 'op', op: operation };
const point = { row: 1, col: 2 };
const range = { start: point, end: { row: 0, col: 0 } };

describe('CollabSession boundary', () => {
  it('isolates two documents and a legacy channel, including selection and leave', () => {
    const net = new InMemoryNetwork();
    const alice = new CollabSession('alice', net.connect(), { documentId: 'one' });
    const bob = new CollabSession('bob', net.connect(), { documentId: 'one' });
    const other = new CollabSession('alice', net.connect(), { documentId: 'two' });
    const reader = new CollabSession('reader', net.connect(), { documentId: 'two' });
    const unscoped = new CollabSession('unscoped', net.connect());
    const legacy = new CollabSession('legacy', net.connect());

    alice.setCell('A1', 'first');
    other.setCell('A1', 'second');
    unscoped.setCell('A1', 'local');
    alice.updatePresence({ active: point });
    other.updatePresence({ selection: range });
    unscoped.updatePresence({ name: 'Local' });
    expect(bob.doc.snapshot()).toEqual({ A1: 'first' });
    expect(reader.doc.snapshot()).toEqual({ A1: 'second' });
    expect(legacy.doc.snapshot()).toEqual({ A1: 'local' });
    expect(bob.presence.list()).toEqual([{ site: 'alice', active: point }]);
    expect(reader.presence.list()).toEqual([{ site: 'alice', selection: range }]);
    expect(legacy.presence.list()).toEqual([{ site: 'unscoped', name: 'Local' }]);
    alice.leave();
    expect(bob.presence.list()).toEqual([]);
    expect(reader.presence.get('alice')).toBeDefined();
    expect(legacy.presence.list()).toHaveLength(1);
  });

  it('checks the current policy for every direction, site and action, including leave', () => {
    const net = new InMemoryNetwork();
    let send = true, receive = true;
    const authorize = vi.fn((request: CollabRequest) => {
      expect(Object.isFrozen(request)).toBe(true);
      return request.direction === 'send' ? send : receive;
    });
    const options = { documentId: 'doc', authorize, color: '#1a2b3c', name: 'Alice' };
    const alice = new CollabSession('alice', net.connect(), options);
    const bob = new CollabSession('bob', net.connect(), { documentId: 'doc' });
    options.documentId = 'two';
    options.name = 'Override';
    options.authorize = vi.fn(() => true);
    alice.setCell('a', false);
    alice.updatePresence({ selection: range });
    expect(bob.presence.get('alice')?.name).toBe('Alice');
    bob.setCell('a', 1);
    bob.updatePresence({ active: point });
    send = receive = false;
    expect(() => alice.setCell('a', 2)).toThrow('not allowed');
    expect(() => alice.updatePresence({ active: point })).toThrow('not allowed');
    expect(alice.doc.getClock()).toBe(2);
    expect(alice.doc.get('a')).toBe(1);
    expect(bob.doc.get('a')).toBe(1);
    expect(alice.presence.get('alice')?.active).toBeUndefined();
    expect(bob.presence.get('alice')?.active).toBeUndefined();

    bob.setCell('a', 4);
    bob.updatePresence({ name: 'New' });
    bob.leave();
    expect(alice.doc.getClock()).toBe(2);
    expect(alice.doc.get('a')).toBe(1);
    expect(alice.presence.get('bob')).toEqual({ site: 'bob', active: point });
    alice.leave();
    expect(authorize.mock.calls.map(([r]) => [r.direction, r.site, r.message.type])).toEqual([
      ['send', 'alice', 'op'], ['send', 'alice', 'presence'],
      ['receive', 'bob', 'op'], ['receive', 'bob', 'presence'],
      ['send', 'alice', 'op'], ['send', 'alice', 'presence'],
      ['receive', 'bob', 'op'], ['receive', 'bob', 'presence'],
      ['receive', 'bob', 'leave'], ['send', 'alice', 'leave'],
    ]);
    expect(authorize.mock.calls.every(([r]) => r.documentId === 'doc' && r.message.documentId === 'doc')).toBe(true);
  });

  it('rejects invalid local metadata and policy before subscribing', () => {
    const connection = new InMemoryNetwork().connect();
    const watch = vi.spyOn(connection, 'subscribe');
    for (const site of ['', ' ', ' a', 'a\tb', 'a\nb', 'x'.repeat(129), 'a\u202eb', '\ud800', 'constructor', '__proto__']) {
      expect(() => new CollabSession(site, connection)).toThrow(TypeError);
    }
    for (const options of [
      { documentId: '' }, { documentId: null }, { documentId: 42 }, { name: false },
      { color: 'red' }, { color: '#abcde' }, { color: 'url(x)' }, { authorize: false },
      { unexpected: 1 }, { get name(): string { throw Error('getter'); } },
    ]) {
      expect(() => new CollabSession('me', connection, options as CollabSessionOptions)).toThrow(TypeError);
    }
    expect(watch).not.toHaveBeenCalled();
  });

  it('filters malformed, oversized, mismatched and self-originating messages before policy', () => {
    const net = new InMemoryNetwork();
    const authorize = vi.fn(() => true);
    const local = new CollabSession('me', net.connect(), { authorize });
    const peer = net.connect();
    local.updatePresence({ active: point });
    authorize.mockClear();
    const read = vi.fn(() => 'op');
    const invalid = [
      null, [], true, undefined, Object.create(update), Object.create(null), { type: 'other', site: 'peer' },
      { type: 'op' }, { type: 'op', state: {} }, { ...update, site: 'peer' }, { ...update, documentId: 'other' },
      { type: 'leave', site: 'me' }, { type: 'leave', site: '' }, { type: 'leave', op: operation },
      { ...update, [Symbol()]: 1 }, Object.defineProperty({ ...update }, 'type', { get: read }),
      Object.defineProperty({ ...update }, 'op', { enumerable: false }),
      Object.defineProperty({ ...update }, 'op', { get: read }),
      JSON.parse('{"type":"leave","site":"peer","__proto__":{}}'),
      ...[
        { kind: 'row' }, { key: 1 }, { key: '\0' }, { key: 'x'.repeat(257) }, { key: 'prototype' },
        { value: Infinity }, { value: NaN }, { value: {} }, { value: [] }, { value: 3n },
        { value: 'a'.repeat(32_768) }, { value: undefined }, { value: '\u001b' }, { site: 'me' },
        { clock: 0 }, { clock: -1 }, { clock: 3.5 }, { clock: '2' }, { clock: 1_000_001 },
        { clock: Number.MAX_SAFE_INTEGER }, { clock: NaN }, { clock: Infinity }, { extra: 1 },
      ].map(patch => ({ type: 'op', op: { ...operation, ...patch } })),
      ...[
        { site: 'me' }, { site: 3 }, { name: 'x'.repeat(129) }, { color: 'javascript:abc' },
        { color: '0' }, { active: {} }, { active: null }, { active: { row: -1, col: 0 } },
        { active: { row: 1, col: 1.5 } }, { active: { row: '3', col: 2 } },
        { active: { row: 1, col: 0x80000000 } }, { active: { ...point, key: true } },
        { selection: false }, { selection: { start: point } }, { selection: { start: 1, end: point } },
      ].map(patch => ({ type: 'presence', state: { site: 'peer', ...patch } })),
    ];
    for (const message of invalid) peer.send(message as CollabMessage);
    expect(read).not.toHaveBeenCalled();
    expect(authorize).not.toHaveBeenCalled();
    expect(local.doc.getClock()).toBe(0);
    expect(local.doc.snapshot()).toEqual({});
    expect(local.presence.list()).toEqual([{ site: 'me', active: point }]);
    // A valid message still works after errors; the permitted jump is relative.
    peer.send({ type: 'op', op: { ...operation, clock: 1_000_000, value: true } });
    expect(local.setCell('x', 'a').clock).toBe(1_000_001);
    expect(local.doc.get('A1')).toBe(true);
  });

  it('uses the same limits on send and exposes detached, immutable session state', () => {
    const net = new InMemoryNetwork();
    const t = net.connect();
    const wire = vi.spyOn(t, 'send');
    const local = new CollabSession('me', t);
    const peer = new CollabSession('peer', net.connect());
    expect(() => local.setCell('key', Infinity)).toThrow(TypeError);
    expect(() => local.setCell('key', 'x'.repeat(32_768))).toThrow(TypeError);
    expect(() => local.updatePresence({ site: 'peer' } as PresenceState)).toThrow(TypeError);
    expect(() => local.updatePresence({ active: { row: -1, col: 0 } })).toThrow(TypeError);
    expect(wire).not.toHaveBeenCalled();
    expect(local.doc.getClock()).toBe(0);
    expect(local.presence.list()).toHaveLength(0);
    const edit = vi.fn(), moved = vi.fn();
    const stop = peer.doc.subscribe(edit);
    const end = peer.presence.subscribe(moved);
    const key = '字'.repeat(256);
    const value = 'a'.repeat(32_760) + '😀\r\n\t00';
    const op = local.setCell(key, value);
    expect(peer.doc.has(key)).toBe(true);
    expect(peer.doc.get(key)).toBe(value);
    expect(peer.doc.exportOps()).toEqual([op]);
    expect(edit).toHaveBeenCalledWith(op);
    expect(Object.isFrozen(op)).toBe(true);
    expect(Object.isFrozen(wire.mock.calls[0]![0])).toBe(true);
    stop();
    local.setCell(key, null);
    expect(peer.doc.has(key)).toBe(false);
    expect(edit).toHaveBeenCalledTimes(1);
    const start = { row: 0x7fffffff, col: 0 };
    local.updatePresence({ color: '#A0bc', active: start, selection: { start, end: point } });
    start.row = 3;
    const seen = peer.presence.get('me')!;
    expect(seen.active?.row).toBe(0x7fffffff);
    expect(Object.isFrozen(seen)).toBe(true);
    expect(Object.isFrozen(seen.active)).toBe(true);
    expect(Object.isFrozen(seen.selection)).toBe(true);
    expect(Object.isFrozen(seen.selection?.start)).toBe(true);
    expect(moved).toHaveBeenCalledOnce();
    end();
    local.updatePresence({ color: '#ffaa1234' });
    expect(moved).toHaveBeenCalledOnce();
    expect('setLocal' in local.doc).toBe(false);
    expect('applyRemote' in local.doc).toBe(false);
    expect('set' in local.presence).toBe(false);
  });

  it('fails closed for exceptions, promises and truthy non-booleans', () => {
    for (const authorize of [() => { throw Error('internal'); }, async () => true, async () => { throw Error('internal'); }, () => 1]) {
      const net = new InMemoryNetwork();
      const peer = net.connect();
      const messages = vi.fn();
      peer.subscribe(messages);
      const local = new CollabSession('me', net.connect(), { authorize } as unknown as CollabSessionOptions);
      expect(() => local.setCell('a', true)).toThrow('not allowed');
      peer.send(update);
      expect(local.doc.getClock()).toBe(0);
      local.leave();
      expect(messages).not.toHaveBeenCalled();
    }
  });

  it('denies changes after leaving even if the transport retains a callback or throws', () => {
    let handler!: MessageHandler;
    const off = vi.fn();
    const broken: CollabTransport = {
      subscribe(fn) { handler = fn; return off; },
      send() { throw Error('offline'); },
    };
    const session = new CollabSession('me', broken);
    expect(() => session.setCell('A1', true)).toThrow('offline');
    expect(() => session.updatePresence({ name: 'V' })).toThrow('offline');
    expect(session.presence.list()).toHaveLength(0);
    expect(() => session.leave()).toThrow('offline');
    expect(off).toHaveBeenCalledOnce();
    handler(update);
    session.leave();
    expect(() => session.setCell('A1', true)).toThrow('not allowed');
    expect(() => session.updatePresence({})).toThrow('not allowed');
    expect(session.doc.getClock()).toBe(0);
  });

  it('protects bound identity and reserves a timestamp during synchronous sends', () => {
    const net = new InMemoryNetwork();
    const peer = net.connect();
    const local = new CollabSession('me', net.connect());
    expect(local.site).toBe('me');
    Object.defineProperty(local, 'site', { value: 'forged' });
    const seen: string[] = [];
    const faults: unknown[] = [];
    peer.subscribe(message => {
      if (message.type === 'op') {
        seen.push(message.op.site);
        try { local.setCell('A1', false); } catch (error) { faults.push(error); }
      }
    });
    local.setCell('A1', true);
    expect(faults).toHaveLength(1);
    expect(seen).toEqual(['me']);
    expect(local.doc.get('A1')).toBe(true);
    expect(local.doc.getClock()).toBe(1);
  });

  it('checks for reentrant close during authorization and delivery', () => {
    for (const action of ['receive', 'send', 'delivery']) {
      const net = new InMemoryNetwork();
      const peer = net.connect();
      const session = new CollabSession('me', net.connect(), {
        authorize(request) {
          if (request.direction === action) session.leave();
          return true;
        },
      });
      if (action === 'receive') peer.send(update);
      else {
        if (action === 'delivery') peer.subscribe(() => session.leave());
        expect(() => session.setCell('key', true)).toThrow();
      }
      expect(session.doc.getClock()).toBe(0);
    }
  });
});
