/** A session owns one local site and one document for its entire lifetime. */
import type { CellValue } from '@ai-path/tb-core';
import { TableDocument, type CellOp } from './crdt.js';
import { PresenceRegistry, type PresenceState } from './presence.js';
import type { CollabMessage, CollabTransport } from './transport.js';
import { fields, identifier, operation, presence, received } from './boundary.js';

export interface CollabRequest {
  readonly direction: 'send' | 'receive';
  /** Claimed origin. The relay must authenticate and bind it to the sender. */
  readonly site: string;
  readonly documentId?: string;
  readonly message: CollabMessage;
}

export interface CollabSessionOptions {
  /** Omit only for a dedicated, trusted, single-document channel. */
  documentId?: string;
  /** Synchronous, checked on every message. Only literal true authorizes. */
  authorize?: (request: CollabRequest) => boolean;
  /** Display name advertised to peers via presence. */
  name?: string;
  /** Hexadecimal CSS caret/selection color. */
  color?: string;
}

export type DocumentView = Readonly<Pick<TableDocument,
  'site' | 'get' | 'has' | 'getClock' | 'snapshot' | 'exportOps' | 'subscribe'>>;
export type PresenceView = Readonly<Pick<PresenceRegistry, 'get' | 'list' | 'subscribe'>>;

export class CollabSession {
  readonly #doc: TableDocument;
  readonly #presence = new PresenceRegistry();
  readonly #unsubscribe: () => void;
  readonly #transport: CollabTransport;
  readonly #identity: PresenceState;
  readonly #scope: { readonly documentId?: string };
  readonly #authorize?: CollabSessionOptions['authorize'];
  #closed = false;
  #sending = false;

  /** Read-only views. Writes must pass through the session. */
  readonly doc: DocumentView;
  readonly presence: PresenceView;

  constructor(site: string, transport: CollabTransport, options: CollabSessionOptions = {}) {
    const { documentId, authorize, name, color } = fields(options, ['documentId', 'authorize', 'name', 'color']);
    this.#identity = presence({ site, name, color });
    this.#scope = documentId === undefined ? {} : { documentId: identifier(documentId) };
    if (authorize !== undefined && typeof authorize !== 'function') {
      throw new TypeError('Invalid collaboration policy');
    }
    this.#authorize = authorize as CollabSessionOptions['authorize'];
    const doc = new TableDocument(site);
    this.#doc = doc;
    const registry = this.#presence;
    this.doc = Object.freeze({
      site, get: doc.get.bind(doc), has: doc.has.bind(doc), getClock: doc.getClock.bind(doc),
      snapshot: doc.snapshot.bind(doc), exportOps: doc.exportOps.bind(doc), subscribe: doc.subscribe.bind(doc),
    });
    this.presence = Object.freeze({
      get: registry.get.bind(registry), list: registry.list.bind(registry), subscribe: registry.subscribe.bind(registry),
    });
    this.#transport = transport;
    this.#unsubscribe = transport.subscribe(message => this.#receive(message));
  }

  get site(): string {
    return this.#identity.site;
  }

  /** Send an authorized edit before reflecting it locally. */
  setCell(key: string, value: CellValue): CellOp {
    const clock = this.#doc.getClock();
    const op = operation({ kind: 'cell', key, value, clock: clock + 1, site: this.#identity.site }, clock);
    this.#send(Object.freeze({ ...this.#scope, type: 'op', op }));
    this.#doc.applyRemote(op);
    return op;
  }

  /** A caller cannot override the session site. */
  updatePresence(partial: Omit<PresenceState, 'site'>): void {
    const patch = fields(partial, ['name', 'color', 'active', 'selection']);
    const state = presence({ ...this.#identity, ...patch });
    this.#send(Object.freeze({ ...this.#scope, type: 'presence', state }));
    this.#presence.set(state);
  }

  /** Local cleanup is unconditional, including revoked access or send failure. */
  leave(): void {
    if (this.#closed) return;
    this.#closed = true;
    try {
      const { site } = this.#identity;
      const message = Object.freeze({ ...this.#scope, type: 'leave' as const, site });
      if (this.#allowed('send', site, message)) this.#transport.send(message);
    } finally {
      this.#unsubscribe();
      this.#presence.remove(this.#identity.site);
    }
  }

  #allowed(direction: CollabRequest['direction'], site: string, message: CollabMessage): boolean {
    const authorize = this.#authorize;
    if (!authorize) return true;
    try {
      const decision: unknown = authorize(Object.freeze({ ...this.#scope, direction, site, message }));
      // Async callbacks are a contract error. Deny immediately and prevent a
      // rejected native promise from surfacing as an unhandled rejection.
      if (decision instanceof Promise) void decision.catch(() => false);
      return decision === true;
    } catch {
      return false;
    }
  }

  #send(message: CollabMessage): void {
    // Two reentrant local writes cannot share a Lamport timestamp. A
    // synchronous policy or peer can also close the session before returning.
    if (this.#closed || this.#sending) throw new Error('Collaboration action not allowed');
    this.#sending = true;
    try {
      if (!this.#allowed('send', this.#identity.site, message) || this.#closed) {
        throw new Error('Collaboration action not allowed');
      }
      this.#transport.send(message);
      if (this.#closed) throw new Error('Collaboration session closed');
    } finally {
      this.#sending = false;
    }
  }

  #receive(input: unknown): void {
    if (this.#closed) return;
    let message: CollabMessage;
    try {
      message = received(input, this.#scope.documentId, this.#doc.getClock());
    } catch {
      return;
    }
    const site = message.type === 'op' ? message.op.site
      : message.type === 'presence' ? message.state.site : message.site;
    if (site === this.#identity.site || !this.#allowed('receive', site, message) || this.#closed) return;
    switch (message.type) {
      case 'op':
        this.#doc.applyRemote(message.op);
        return;
      case 'presence':
        this.#presence.set(message.state);
        return;
      case 'leave':
        this.#presence.remove(site);
    }
  }
}
