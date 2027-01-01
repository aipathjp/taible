import type { SheetEngine } from '@ai-path/tb-formula';
import { ToolDispatcher, type ToolCallResult } from './dispatcher.js';
import { policy, type GridToolPolicy, type GridToolRequest } from './policy.js';
import { createGridTools } from './tools.js';

/** Read from a trusted authentication context. Bump the generation on any
 * permission change, even if the same actor is granted access again later. */
export interface GridToolGrant {
  readonly actor: string;
  readonly workspace: string;
  readonly book: string;
  readonly generation: string;
  readonly expiresAt: number;
  readonly active: boolean;
  /** A second, explicit tool allowlist is still required to enable writes. */
  readonly writable?: boolean;
}

export interface GridToolSessionOptions {
  /** Bind only the engine belonging to this actor, workspace and workbook. */
  readonly read: () => GridToolGrant;
  readonly policy?: GridToolPolicy;
  readonly maxCalls: number;
  /** Total cells addressed by all successful authorizations. A trusted
   * full-engine formula counts as one call and requires an isolated engine. */
  readonly maxCells: number;
}

function valid(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function binding(grant: GridToolGrant) {
  const { actor, workspace, book, generation, expiresAt, active, writable } = grant;
  if (active !== true || ![actor, workspace, book, generation].every(
    value => typeof value === 'string' && !!value.trim() && value.length <= 128,
  ) || !valid(expiresAt) || expiresAt <= Date.now()) throw new Error('Invalid grid session');
  return JSON.stringify([actor, workspace, book, generation, expiresAt, writable === true]);
}

const denied = (): ToolCallResult => ({ ok: false, error: 'access denied' });

/** Server-side session for one authenticated connection and one isolated engine.
 * Never return a dispatcher or a handler to the client. Reconnect with a new
 * session after revocation; do not reuse a session for a second workbook. */
export class GridToolSession {
  readonly #dispatcher: ToolDispatcher;
  readonly #read: () => GridToolGrant;
  readonly #binding: string;
  readonly #book: string;
  readonly #maxCalls: number;
  readonly #maxCells: number;
  #calls = 0;
  #cells = 0;
  #closed = false;
  #dispatching = false;

  constructor(engine: SheetEngine, options: GridToolSessionOptions) {
    const { read, maxCalls, maxCells } = options;
    if (!valid(maxCalls) || !valid(maxCells)) throw new Error('Invalid session limits');
    this.#read = read;
    this.#maxCalls = maxCalls;
    this.#maxCells = maxCells;
    const initial = read();
    this.#binding = binding(initial);
    this.#book = initial.book;
    const grants = policy(options.policy ?? {});
    const allow = [...grants.allow].filter(name =>
      initial.writable === true || name === 'get_cell' || name === 'get_range');
    const authorize = (request: GridToolRequest) => {
      const decision: unknown = grants.authorize ? grants.authorize(request) : true;
      if (decision instanceof Promise) void decision.catch(() => undefined);
      if (decision !== true || !this.active) return false;
      const size = request.name === 'get_range'
        ? (request.input.endRow - request.input.startRow + 1) * (request.input.endCol - request.input.startCol + 1)
        : 1;
      if (size > this.#maxCells - this.#cells) return false;
      this.#cells += size;
      return true;
    };
    this.#dispatcher = new ToolDispatcher(createGridTools(engine, {
      allow, authorize, bounds: grants.bounds, formulas: grants.formulas ? 'full-engine' : undefined,
      maxRangeCells: grants.maxRangeCells, maxTextLength: grants.maxTextLength, maxOutputLength: grants.maxOutputLength,
    }));
  }

  get active(): boolean {
    if (this.#closed) return false;
    try { this.#closed = this.#binding !== binding(this.#read()); }
    catch { this.#closed = true; }
    return !this.#closed;
  }

  close() { this.#closed = true; }

  usage() { return { calls: this.#calls, cells: this.#cells }; }

  list(book: string): ReturnType<ToolDispatcher['list']> {
    return book === this.#book && this.active ? structuredClone(this.#dispatcher.list()) : [];
  }

  /** Reserve attempts before dispatch, including invalid or rejected calls.
   * Revalidate again before returning a potentially sensitive result. */
  call(book: string, name: string, input: unknown): ToolCallResult {
    if (book !== this.#book || this.#dispatching || this.#calls >= this.#maxCalls || !this.active) return denied();
    this.#dispatching = true;
    this.#calls++;
    try {
      const result = this.#dispatcher.call(name, input);
      return this.active ? result : denied();
    } finally {
      this.#dispatching = false;
    }
  }
}
