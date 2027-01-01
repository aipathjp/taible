import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollabRelay, type RelayPolicy } from './relay.js';
import { CollabSession } from './session.js';
import type { CollabMessage } from './transport.js';

const documentId = 'doc';
const member = (site: string) => ({
  site, actor: 'actor-' + site, workspace: 'w', documentId, generation: 'v1', active: true,
  subscribe: true, write: site === 'editor', presence: true, expiresAt: Date.now() + 60_000,
});
const policy = (actor: ReturnType<typeof member>): RelayPolicy => ({ read: () => actor, cell: key => key === 'qty' });
const op = (clock: number, key = 'qty', site = 'editor'): CollabMessage => ({
  documentId, type: 'op', op: { kind: 'cell', value: clock, key, clock, site },
});
const presence: CollabMessage = { documentId, type: 'presence', state: { site: 'editor' } };

describe('document relay', () => {
  afterEach(() => vi.useRealTimers());

  it('separates subscriptions, allowed writes and presence in real sessions', () => {
    const relay = new CollabRelay('w', documentId);
    const source = member('editor');
    const sender = new CollabSession(source.site, relay.connect(policy(source)), { documentId });
    const receive = relay.connect(policy(member('reader')));
    const viewer = new CollabSession('reader', receive, { documentId });
    const isolated = relay.connect({ ...policy({ ...member('limited'), presence: false }), cell: () => false });
    const hidden = vi.fn();
    isolated.subscribe(hidden);
    expect(() => viewer.setCell('qty', 12)).toThrow();
    expect(() => sender.setCell('private', 11)).toThrow();
    sender.setCell('qty', 12);
    expect(viewer.doc.get('qty')).toBe(12);
    sender.updatePresence({ name: 'untrusted', color: '#123', active: { row: 2, col: 1 },
      selection: { start: { row: 2, col: 1 }, end: { row: 40, col: 4 } } });
    expect(viewer.presence.list()).toEqual([{ site: 'editor', active: { row: 2, col: 1 } }]);
    expect(hidden).not.toHaveBeenCalled();
    source.active = false;
    relay.sweep();
    expect(viewer.presence.list()).toHaveLength(0);
    expect(() => sender.setCell('qty', 1)).toThrow();
    expect(viewer.doc.get('qty')).toBe(12);
    viewer.leave();
    expect(() => receive.subscribe(vi.fn())).toThrow();
    isolated.close();
  });

  it('rejects unbound workspaces, actors, sites, document messages, invalid sizes and replay', () => {
    const relay = new CollabRelay('w', documentId, { maxBytes: 200, presenceMs: 100 });
    const source = member('editor');
    const sender = relay.connect(policy(source));
    const target = vi.fn();
    relay.connect(policy(member('reader'))).subscribe(target);
    for (const patch of [{ workspace: 'other' }, { documentId: 'other' }, { actor: 'impostor' }]) {
      expect(() => relay.connect(policy({ ...source, ...patch }))).toThrow();
    }
    for (const message of [
      op(2), op(1, 'qty', 'other'), { ...op(1), documentId: 'other' }, { ...presence, documentId: 'other' },
      { ...presence, state: { site: 'other' } }, { type: 'leave', documentId, site: 'reader' },
      { ...presence, state: { site: 'editor', name: '明'.repeat(100) } },
    ]) expect(() => sender.send(message as CollabMessage)).toThrow();
    sender.send(op(1));
    expect(() => sender.send(op(1))).toThrow();
    expect(target).toHaveBeenCalledTimes(1);
    const next = relay.connect(policy(source));
    expect(() => sender.send(op(2))).toThrow();
    expect(() => next.send(op(1))).toThrow();
    next.send(op(2));
    expect(target).toHaveBeenCalledTimes(2);
    const writer = relay.connect(policy({ ...source, subscribe: false }));
    expect(() => writer.subscribe(vi.fn())).toThrow();
    expect(() => writer.send(presence)).toThrow();
    writer.send(op(3));
    expect(target).toHaveBeenCalledTimes(3);
    expect(() => new CollabRelay('w', 'doc', { maxBytes: 0 })).toThrow();
    expect(() => new CollabRelay('w', 'doc', { presenceMs: Infinity })).toThrow();
  });

  it('withdraws presence on pause and expires it without replay, then rejects a revoked pending write', () => {
    vi.useFakeTimers();
    const relay = new CollabRelay('w', documentId);
    const actor = member('editor');
    const source = relay.connect(policy(actor));
    const observer = relay.connect(policy(member('reader')));
    const target = vi.fn();
    observer.subscribe(target);
    source.send(presence);
    vi.advanceTimersByTime(30_000);
    relay.sweep();
    expect(target.mock.calls.map(([m]) => m.type)).toEqual(['presence', 'leave']);
    source.send(presence);
    source.pause();
    expect(target.mock.calls.map(([m]) => m.type)).toEqual(['presence', 'leave', 'presence', 'leave']);
    expect(() => source.queue(presence)).toThrow();
    source.queue(op(1));
    source.discardPending();
    source.queue(op(1));
    source.queue(op(2));
    expect(() => source.send(op(1))).toThrow();
    expect(source.resume()).toBe(2);
    expect(target).toHaveBeenCalledTimes(6);
    source.pause();
    source.queue(op(3));
    actor.generation = 'revoked';
    expect(() => source.resume()).toThrow();
    actor.generation = 'v1';
    expect(() => source.resume()).toThrow();
    expect(target).toHaveBeenCalledTimes(6);
    vi.advanceTimersByTime(30_000);
    expect(() => observer.pause()).toThrow();
  });

  it('revalidates pending operations and suppresses messages to paused or revoked subscribers', () => {
    const relay = new CollabRelay('w', documentId);
    const reader = member('reader');
    const source = policy(member('editor'));
    let allowed = true;
    const sender = relay.connect({ ...source, cell: () => allowed });
    const target = relay.connect(policy(reader));
    const listener = vi.fn();
    target.subscribe(listener);
    target.pause();
    sender.send(op(1));
    expect(target.resume()).toBe(0);
    reader.subscribe = false;
    sender.send(op(2));
    expect(listener).not.toHaveBeenCalled();
    sender.pause();
    sender.queue(op(3));
    allowed = false;
    expect(() => sender.resume()).toThrow();
    allowed = true;
    expect(() => sender.resume()).toThrow();
    const blocked = relay.connect({ ...source, cell: (() => Promise.reject()) as never });
    expect(() => blocked.send(op(3))).toThrow();
    const unavailable = relay.connect({ ...source, cell: () => { throw new Error(); } });
    expect(() => unavailable.send(op(3))).toThrow();
  });

  it('stops delivering a stale broadcast even when a synchronous listener disconnects its source', () => {
    const relay = new CollabRelay('w', documentId);
    const sender = relay.connect(policy(member('editor')));
    const target = vi.fn();
    relay.connect(policy(member('throw'))).subscribe(() => { throw new Error(); });
    relay.connect(policy(member('first'))).subscribe(() => sender.close());
    relay.connect(policy(member('next'))).subscribe(target);
    sender.send(op(1));
    expect(target).not.toHaveBeenCalled();
  });
});
