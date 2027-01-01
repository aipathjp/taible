import {
  ClipboardBudget, type CellAddress, type CellValue, type ClipboardLimits, type CodecOption,
} from '@ai-path/tb-core';

export type PasteStatus = 'change' | 'clear' | 'same' | 'ignored' | 'warning' |
  'protected' | 'outside' | 'choose' | 'invalid' | 'failed';

export interface PastePreviewCell extends CellAddress {
  readonly input: string;
  readonly status: PasteStatus;
  /** Display labels only. Select an option by index, never by guessing its key. */
  readonly choices?: readonly string[];
  readonly resolvedChoice?: string;
}

export interface PastePlan {
  readonly cells: readonly PastePreviewCell[];
  readonly changes: number;
  readonly warnings: number;
  readonly unchanged: number;
  readonly rejected: number;
}

export interface PastePlanOptions {
  start?: CellAddress;
  blank?: 'skip' | 'clear';
  limits?: ClipboardLimits;
  signal?: AbortSignal;
}

export interface PasteCorrection extends CellAddress {
  text?: string;
  choice?: number;
}

export interface PasteApplyOptions {
  partial?: boolean;
  acceptWarnings?: boolean;
}

export interface PasteResult {
  status: 'applied' | 'blocked' | 'stale' | 'aborted';
  applied: number;
  remaining: number;
}

export interface Draft extends CellAddress {
  input: string;
  choice?: CodecOption;
}

export interface Proposal {
  status: PasteStatus;
  value?: CellValue;
  choices?: readonly CodecOption[];
}

interface Evaluation extends Proposal {
  draft: Draft;
}

interface Host {
  revision(): number;
  inspect(draft: Draft, signal: AbortSignal): Promise<Proposal>;
  writable(cell: Draft, value: CellValue): boolean;
  commit(changes: readonly Evaluation[]): number;
}

interface Session {
  plan: PastePlan;
  rows: Evaluation[];
  revision: number;
  limits: Required<ClipboardLimits>;
  signal: AbortSignal;
  external?: AbortSignal;
  consumed: boolean;
  skipBlank: boolean;
}

function actionable(status: PasteStatus) {
  return status === 'change' || status === 'clear' || status === 'warning';
}

function rejected(status: PasteStatus) {
  return !actionable(status) && status !== 'same' && status !== 'ignored';
}

export class PasteReviewError extends Error {
  constructor(readonly reason: 'stale' | 'aborted') {
    super('Paste preview ' + reason);
  }
}

/** Only the last preview on this sheet can be committed. Candidate keys and
 * converted values stay on the controller, outside the public plan. */
export class PasteReview {
  private active?: AbortController;
  private current?: Session;

  constructor(private readonly host: Host) {}

  cancel() {
    this.active?.abort();
  }

  /** A new sheet must not retain old input, candidates or approval state. */
  discard(): void {
    const request = this.active;
    this.active = undefined;
    this.current = undefined;
    request?.abort();
  }

  async plan(matrix: readonly (readonly string[])[], start: CellAddress, limits: Required<ClipboardLimits>,
    options: PastePlanOptions): Promise<PastePlan> {
    this.cancel();
    new ClipboardBudget(limits).checkMatrix(matrix);
    const drafts: Draft[] = [];
    matrix.forEach((line, r) => line.forEach((input, c) => {
      drafts.push({ row: start.row + r, col: start.col + c, input });
    }));
    return this.run(drafts, limits, options.signal, options.blank === 'skip');
  }

  /** Before apply, re-check the complete corrected plan. After a partial
   * apply, retain only the failures at their original coordinates. */
  async retry(plan: PastePlan, corrections: readonly PasteCorrection[], signal?: AbortSignal) {
    const session = this.current;
    if (!session || session.plan !== plan || session.revision !== this.host.revision() ||
        (session.consumed && !session.rows.length)) throw new PasteReviewError('stale');
    if (session.signal.aborted || session.external?.aborted) throw new PasteReviewError('aborted');
    const edits = new Map(corrections.map(edit => [edit.row + ':' + edit.col, edit]));
    const drafts = session.rows.map(({ draft, choices }) => {
      const fix = edits.get(draft.row + ':' + draft.col);
      if (!fix) return draft;
      const { row, col, input } = draft;
      return { row, col, input: fix.text ?? input, choice: fix.choice === undefined ? undefined : choices?.[fix.choice] };
    });
    this.cancel();
    return this.run(drafts, session.limits, signal, session.skipBlank);
  }

  private async run(drafts: Draft[], limits: Required<ClipboardLimits>, external: AbortSignal | undefined, skipBlank: boolean) {
    const revision = this.host.revision();
    const request = this.active = new AbortController();
    const signal = request.signal;
    const abort = () => request.abort();
    external?.addEventListener('abort', abort, { once: true });
    const check = () => {
      if (signal.aborted || external?.aborted) throw new PasteReviewError('aborted');
      if (revision !== this.host.revision()) throw new PasteReviewError('stale');
    };
    const rows: Evaluation[] = [];
    const inputs = new ClipboardBudget(limits);
    const converted = new ClipboardBudget(limits);
    try {
      check();
      for (const draft of drafts) inputs.add(0, 0, draft.input);
      for (const draft of drafts) {
        // Give the host a chance to cancel long runs of synchronous validators.
        if (rows.length && rows.length % 512 === 0) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          check();
        }
        let proposal: Proposal;
        let interrupt!: () => void;
        const interrupted = new Promise<Proposal>(resolve => { interrupt = () => resolve({ status: 'failed' }); });
        signal.addEventListener('abort', interrupt, { once: true });
        try {
          proposal = skipBlank && draft.input === '' ? { status: 'ignored' } :
            await Promise.race([interrupted, this.host.inspect(draft, signal)]);
        } catch {
          proposal = { status: 'failed' };
        } finally {
          signal.removeEventListener('abort', interrupt);
        }
        check();
        converted.add(0, 0, String(proposal.value ?? ''));
        rows.push({ ...proposal, draft });
      }
      const cells = rows.map(({ status, draft: { row, col, input, choice }, choices }) => Object.freeze({
        row, col, input, status, resolvedChoice: actionable(status) ? choice?.label : undefined,
        choices: choices && Object.freeze(choices.map(choice => choice.label)),
      }));
      const changes = rows.filter(item => actionable(item.status)).length;
      const failures = rows.filter(item => rejected(item.status)).length;
      const warnings = rows.filter(item => item.status === 'warning').length;
      const plan: PastePlan = Object.freeze({
        cells: Object.freeze(cells), changes, warnings, rejected: failures, unchanged: rows.length - changes - failures,
      });
      this.current = { plan, rows, revision, limits, signal, external, consumed: false, skipBlank };
      return plan;
    } finally {
      external?.removeEventListener('abort', abort);
    }
  }

  apply(plan: PastePlan, options: PasteApplyOptions): PasteResult {
    const session = this.current;
    const stopped = (status: PasteResult['status']): PasteResult =>
      ({ status, applied: 0, remaining: plan.changes + plan.rejected });
    if (!session || session.plan !== plan || session.consumed || session.revision !== this.host.revision()) return stopped('stale');
    if (session.signal.aborted || session.external?.aborted) return stopped('aborted');
    if ((plan.rejected && !options.partial) || (plan.warnings && !options.acceptWarnings)) return stopped('blocked');
    const changes = session.rows.filter(item => actionable(item.status));
    if (!changes.every(({ draft, value }) => this.host.writable(draft, value!)) ||
        session.revision !== this.host.revision()) return stopped('stale');
    session.consumed = true;
    session.rows = session.rows.filter(item => rejected(item.status));
    session.revision = this.host.commit(changes);
    return { status: 'applied', applied: changes.length, remaining: session.rows.length };
  }
}
