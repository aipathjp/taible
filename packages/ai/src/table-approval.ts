import { check, type TableProposal, type TableProposalScope, type TableSettings } from './table-policy.js';
import { previewTableProposal, type TableChange, type TablePreview } from './table-proposal.js';

/** Supplied by the server, never by the requesting client or a model. Change
 * permissionVersion on any membership, role or policy change. */
export interface TableAuthority {
  actor: string;
  workspace: string;
  document: string;
  target: 'personal' | 'shared';
  version: number;
  permissionVersion: number;
  expiresAt: number;
  active: boolean;
  canShare?: boolean;
  settings: TableSettings;
  scope: TableProposalScope;
}

type Operation = 'apply' | 'restore';
type Identity = Readonly<Pick<TableAuthority,
  'actor' | 'workspace' | 'document' | 'target' | 'permissionVersion' | 'version' | 'expiresAt'>>;

export interface TableReview extends Identity {
  readonly ticket: string;
  readonly operation: Operation;
  readonly changes: readonly TableChange[];
}

export interface TableDecision extends Identity {
  readonly operation: Operation;
  readonly at: number;
  readonly result: 'applied' | 'restored' | 'rejected' | 'failed' | 'stale';
}

export interface TableApprovalOptions {
  /** Resolve a trusted, current grant and settings from an authenticated session. */
  read: () => TableAuthority;
  /** Use the identity/version in review for a conditional write in the same
   * transaction as the permission check. Check again after asynchronous work.
   * Return true only once the write has succeeded. */
  commit: (next: TableSettings, review: TableReview, current: () => boolean) => boolean | Promise<boolean>;
  ttlMs: number;
}

type Pending = { review: TableReview; preview: TablePreview; identity: Identity };

function identity(state: TableAuthority, expiresAt: number): Identity {
  const { actor, workspace, document, target, permissionVersion, version } = state;
  check(state.active === true && (target === 'personal' || (target === 'shared' && state.canShare === true)), 'grant');
  check([actor, workspace, document].every(value => typeof value === 'string' && !!value.trim() && value.length <= 128), 'identity');
  check([permissionVersion, version, state.expiresAt].every(n => Number.isSafeInteger(n) && n >= 0), 'version');
  check(Date.now() < expiresAt && expiresAt <= state.expiresAt, 'expiry');
  return { actor, workspace, document, target, permissionVersion, version, expiresAt };
}

/** One outstanding proposal per authenticated server session. Keep this instance
 * and its ticket on the server. Distributed hosts must use a shared transactional
 * ticket store and conditional writes instead of separate in-memory instances. */
export class TableApproval {
  readonly #options: TableApprovalOptions;
  readonly #history: TableDecision[] = [];
  #pending?: Pending;
  #running = false;

  constructor(options: TableApprovalOptions) {
    const { read, commit, ttlMs } = options;
    check(Number.isSafeInteger(ttlMs) && ttlMs > 0 && ttlMs <= 600_000, 'approval period');
    this.#options = { read, commit, ttlMs };
  }

  /** Supply a server-historic candidate for restore. No model output grants
   * permission to change the target or to restore a previous version. */
  offer(candidate: TableProposal, operation: Operation = 'apply'): TableReview {
    check(!this.#running && (operation === 'apply' || operation === 'restore'), 'operation');
    const state = this.#options.read();
    const bound = identity(state, Math.min(Date.now() + this.#options.ttlMs, state.expiresAt));
    const preview = previewTableProposal(state.settings, candidate, state.scope);
    check(preview.changes.length, 'empty change');
    const review = Object.freeze({ ...bound, operation, ticket: crypto.randomUUID(), changes: preview.changes });
    this.#pending = { review, preview, identity: bound };
    return review;
  }

  #access(pending: Pending, completed = false) {
    const state = this.#options.read();
    const actual = identity(state, pending.identity.expiresAt);
    // A successful conditional save can advance the settings version. It
    // cannot change the authenticated actor, target or grant generation.
    const expected = completed ? { ...pending.identity, version: actual.version } : pending.identity;
    check(JSON.stringify(actual) === JSON.stringify(expected), 'stale identity');
    return state;
  }

  #verify(pending: Pending) {
    const state = this.#access(pending);
    return pending.preview.confirm(true, state.scope, state.settings)!;
  }

  /** Only the ticket and a literal decision cross back over the wire. Consume
   * before executing any callback, including a callback that later fails. */
  async decide(ticket: string, approved: boolean): Promise<TableDecision | null> {
    const pending = this.#pending;
    if (!pending || pending.review.ticket !== ticket) return null;
    this.#pending = undefined;
    this.#running = true;
    const { review, identity } = pending;
    let open = true;
    const current = () => {
      if (!open) return false;
      try { this.#verify(pending); return true; }
      catch { return false; }
    };
    let result: TableDecision['result'] = 'stale';
    try {
      const next = this.#verify(pending);
      if (approved !== true) result = 'rejected';
      else {
        result = 'failed';
        if (await this.#options.commit(next, review, current) === true) {
          result = 'stale';
          this.#access(pending, true);
          result = review.operation === 'apply' ? 'applied' : 'restored';
        }
      }
    } catch {
      // Keep the stage-specific status. Application exceptions may contain data.
    } finally {
      open = false;
      this.#running = false;
    }
    const entry = Object.freeze({ ...identity, at: Date.now(), operation: review.operation, result });
    this.#history.push(entry);
    if (this.#history.length > 100) this.#history.shift();
    return entry;
  }

  /** Recent decisions only. Persist returned decisions in the host's audit store. */
  audit(): readonly TableDecision[] { return this.#history.slice(); }
}
