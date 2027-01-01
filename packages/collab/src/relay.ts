import { identifier, received } from './boundary.js';
import type { CollabMessage, CollabTransport, MessageHandler } from './transport.js';

/** Bind the site to a verified actor at the relay, never to message fields.
 * Change generation whenever membership or accessible cells change. */
export interface RelayGrant {
  readonly actor: string;
  readonly site: string;
  readonly workspace: string;
  readonly documentId: string;
  readonly generation: string;
  readonly expiresAt: number;
  readonly active: boolean;
  readonly subscribe: boolean;
  readonly write: boolean;
  /** Share only the site and its active position. Use a server-assigned
   * opaque site. Display names, colors and ranges are never forwarded. */
  readonly presence: boolean;
}

export interface RelayPolicy {
  /** Resolve the current authenticated session at each use. */
  readonly read: () => RelayGrant;
  /** Authorize a single cell independently for send and delivery. */
  readonly cell: (key: string, direction: 'read' | 'write') => boolean;
}

export interface RelayConnection extends CollabTransport {
  /** Suppress delivery and withdraw presence immediately. */
  pause(): void;
  /** Queue only a validated cell operation, never stale presence. */
  queue(message: CollabMessage): void;
  /** Discard a pending draft explicitly after the actor resolves a conflict. */
  discardPending(): void;
  /** Reauthorize the connection and every queued operation before sending. */
  resume(): number;
  close(): void;
}

type Peer = {
  read: RelayPolicy['read'];
  cell: RelayPolicy['cell'];
  grant: RelayGrant;
  clock: number;
  paused: boolean;
  visibleUntil: number;
  listeners: Set<MessageHandler>;
  pending: CollabMessage[];
};

function allow(ok: boolean): asserts ok {
  if (!ok) throw new Error('Collaboration action not allowed');
}

function grantFor(source: RelayGrant, workspace: string, documentId: string): RelayGrant {
  const { actor, site, generation, active, expiresAt, subscribe, write, presence } = source;
  allow(active === true && source.workspace === workspace && source.documentId === documentId &&
    Number.isSafeInteger(expiresAt) && expiresAt > Date.now());
  return {
    workspace, documentId, active, actor: identifier(actor), site: identifier(site),
    generation: identifier(generation), expiresAt,
    subscribe: subscribe === true, write: write === true, presence: presence === true,
  };
}

function cellAllowed(peer: Peer, key: string, direction: 'read' | 'write') {
  try {
    const result: unknown = peer.cell(key, direction);
    if (result instanceof Promise) void result.catch(() => false);
    return result === true;
  } catch {
    return false;
  }
}

/** A bounded, synchronous relay for one server-owned document. The host must
 * also authenticate connections, rate-limit ingress and call sweep on logout,
 * permission notifications and a timer. Use a fresh site for a fresh replica. */
export class CollabRelay {
  readonly #workspace: string;
  readonly #document: string;
  readonly #sites = new Map<string, { actor: string; clock: number }>();
  readonly #peers = new Set<Peer>();
  readonly #maxBytes: number;
  readonly #presenceMs: number;

  constructor(workspace: string, documentId: string, options: { maxBytes?: number; presenceMs?: number } = {}) {
    this.#workspace = identifier(workspace);
    this.#document = identifier(documentId);
    const { maxBytes = 65_536, presenceMs = 30_000 } = options;
    allow(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 262_144);
    allow(Number.isSafeInteger(presenceMs) && presenceMs > 0 && presenceMs <= 300_000);
    this.#maxBytes = maxBytes;
    this.#presenceMs = presenceMs;
  }

  #live(peer: Peer) {
    if (!this.#peers.has(peer)) return false;
    try {
      const now = grantFor(peer.read(), this.#workspace, this.#document);
      if (JSON.stringify(now) === JSON.stringify(peer.grant)) return true;
    } catch {
      // An unavailable authorizer invalidates the connection and its queue.
    }
    this.#close(peer);
    return false;
  }

  #withdraw(peer: Peer) {
    if (!peer.visibleUntil) return;
    peer.visibleUntil = 0;
    this.#broadcast(peer, Object.freeze({ type: 'leave', documentId: this.#document, site: peer.grant.site }));
  }

  #close(peer: Peer) {
    this.#peers.delete(peer);
    peer.listeners.clear();
    peer.pending.length = 0;
    this.#withdraw(peer);
  }

  #broadcast(from: Peer, message: CollabMessage) {
    for (const target of [...this.#peers]) {
      if (from === target || target.paused || !target.grant.subscribe) continue;
      if (message.type === 'op' && !cellAllowed(target, message.op.key, 'read')) continue;
      if (message.type !== 'op' && !target.grant.presence) continue;
      for (const listener of [...target.listeners]) {
        if (message.type !== 'leave' && (!this.#live(from) || from.paused)) return;
        if (!this.#live(target) || !target.listeners.has(listener)) break;
        if (message.type === 'op') target.clock = Math.max(target.clock, message.op.clock);
        try { listener(message); }
        catch { this.#close(target); }
      }
    }
  }

  #validate(peer: Peer, input: CollabMessage, queued: number) {
    const message = received(input, this.#document, peer.clock);
    allow(new TextEncoder().encode(JSON.stringify(message)).length <= this.#maxBytes);
    const { site, write, subscribe, presence } = peer.grant;
    if (message.type === 'op') {
      const op = message.op;
      allow(write && op.site === site && op.clock === peer.clock + queued + 1 && cellAllowed(peer, op.key, 'write'));
    } else if (message.type === 'presence') {
      allow(subscribe && presence && message.state.site === site);
    } else allow(message.site === site);
    allow(this.#live(peer));
    return message;
  }

  #send(peer: Peer, input: CollabMessage) {
    allow(!peer.paused && this.#live(peer));
    let message = this.#validate(peer, input, 0);
    if (message.type === 'leave') { this.#close(peer); return; }
    if (message.type === 'op') {
      peer.clock = message.op.clock;
      this.#sites.get(peer.grant.site)!.clock = peer.clock;
    } else {
      const { site, active } = message.state;
      const state = Object.freeze(active ? { site, active } : { site });
      message = Object.freeze({ type: 'presence' as const, documentId: this.#document, state });
      peer.visibleUntil = Date.now() + this.#presenceMs;
    }
    this.#broadcast(peer, message);
  }

  sweep() {
    for (const peer of this.#peers) {
      if (this.#live(peer) && peer.visibleUntil <= Date.now()) this.#withdraw(peer);
    }
  }

  connect({ read, cell }: RelayPolicy): RelayConnection {
    const grant = grantFor(read(), this.#workspace, this.#document);
    const existing = this.#sites.get(grant.site);
    allow(existing ? existing.actor === grant.actor : this.#sites.size < 128);
    for (const previous of this.#peers) {
      if (previous.grant.site === grant.site) this.#close(previous);
    }
    const clock = existing?.clock ?? 0;
    this.#sites.set(grant.site, { actor: grant.actor, clock });
    const peer: Peer = {
      grant, read, cell, clock, paused: false, visibleUntil: 0, pending: [], listeners: new Set(),
    };
    this.#peers.add(peer);
    const transport: RelayConnection = {
      subscribe: listener => {
        allow(grant.subscribe && this.#live(peer) && peer.listeners.size < 16);
        peer.listeners.add(listener);
        return () => { peer.listeners.delete(listener); };
      },
      send: input => this.#send(peer, input),
      pause: () => {
        allow(this.#live(peer));
        peer.paused = true;
        this.#withdraw(peer);
      },
      queue: input => {
        allow(peer.paused && peer.pending.length < 32 && this.#live(peer));
        const message = this.#validate(peer, input, peer.pending.length);
        allow(message.type === 'op');
        peer.pending.push(message);
      },
      discardPending: () => {
        allow(peer.paused && this.#live(peer));
        peer.pending.length = 0;
      },
      resume: () => {
        allow(peer.paused && this.#live(peer));
        const pending = peer.pending.splice(0);
        try {
          pending.forEach((message, index) => this.#validate(peer, message, index));
          peer.paused = false;
          for (const message of pending) this.#send(peer, message);
          return pending.length;
        } catch {
          this.#close(peer);
          throw new Error('Collaboration resume denied');
        }
      },
      close: () => this.#close(peer),
    };
    return Object.freeze(transport);
  }
}
