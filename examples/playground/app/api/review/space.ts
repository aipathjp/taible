import { commitRecord, type RecordLedger } from '@ai-path/tb-data';
import { createHash, randomUUID } from 'node:crypto';
import {
  TableApproval, TableAdvisor, WorkflowRunner, advisorLimits,
  type AdvisorPreferences, type AdvisorProfile, type AIProvider, type GenerateObjectRequest, type TableReview,
} from '@ai-path/tb-ai';
import { CollabRelay, CollabSession } from '@ai-path/tb-collab';
import { SheetEngine } from '@ai-path/tb-formula';
import { GridToolSession } from '@ai-path/tb-mcp';
import { samples, titles, type ReviewState, type Style, type Target } from '../../review/model';

const organization = { maxRows: 100, maxOutputTokens: 512, maxInputBytes: 4096, maxCalls: 4, maxCredits: 6 };
const columns = ['quantity', 'minimum'];
const allowed = { columns, choices: { template: Object.keys(titles) } };
const slot = { personal: 0, shared: 1 };
const readerLimit = 3;

function check(value: unknown): asserts value {
  if (!value) throw new Error('Action declined');
}

/** This offline, deterministic rule uses no model and consumes no model tokens.
 * In an application, register only approved providers on the server. */
const rules: AIProvider = {
  model: 'local-stock-rules',
  async generateText() { throw new Error('Structured requests only'); },
  async generateObject<T>({ prompt }: GenerateObjectRequest) {
    const data: { purpose: string; rows: [number, number][] } = JSON.parse(prompt);
    const shortage = data.rows.some(([units, min]) => units < min);
    const template = data.purpose === 'stock' ? (shortage ? 'inventory' : 'inspection')
      : (shortage ? 'accessible' : 'print');
    const object = { kind: 'proposal', changes: { template } } as T;
    return { object, usage: { inputTokens: 0, outputTokens: 0 } };
  },
};

type Input = Record<string, unknown>;
function exact(body: Input, ...keys: string[]) {
  check(Object.keys(body).every(key => ['method', 'scope', ...keys].includes(key)));
}

export class ReviewSpace {
  readonly scope = randomUUID();
  readonly expiresAt = Date.now() + 15 * 60_000;
  readonly #actor = randomUUID();
  readonly #workspace = randomUUID();
  readonly #book = randomUUID();
  readonly #engine = new SheetEngine();
  readonly #versions = { personal: 1, shared: 1 };
  readonly #previous: Partial<Record<Target, Style>> = {};
  #canShare = true;
  #target: Target = 'personal';
  #generation = 1;
  #offer?: TableReview;
  #active = true;
  #preferences: AdvisorPreferences = {};
  #profile: AdvisorProfile = 'standard';
  #readOutput?: unknown;
  #writing?: () => boolean;

  get active() { return this.#active && this.expiresAt > Date.now(); }

  #grant() {
    return {
      active: this.active, actor: this.#actor, workspace: this.#workspace,
      book: this.#book, expiresAt: this.expiresAt, generation: this.scope,
    };
  }

  readonly #viewer = new GridToolSession(this.#engine, {
    read: () => this.#grant(), maxCalls: readerLimit, maxCells: readerLimit * 2,
    policy: { bounds: { startRow: 0, startCol: 0, endRow: 0, endCol: 1 } },
  });
  readonly #writer = new GridToolSession(this.#engine, {
    read: () => ({ ...this.#grant(), writable: true }), maxCalls: 100, maxCells: 100,
    policy: {
      allow: ['set_cell'], bounds: { startRow: 0, startCol: 0, endRow: 0, endCol: 1 },
      authorize: step => step.name === 'set_cell' && step.input.col === slot[this.#target] &&
        typeof step.input.content === 'string' && Object.hasOwn(titles, step.input.content) && this.#writing?.() === true,
    },
  });

  #style(target: Target) {
    return this.#engine.getValue({ row: 0, col: slot[target] }) as Style;
  }

  readonly #approval = new TableApproval({
    ttlMs: 60_000,
    read: () => ({
      ...this.#grant(), target: this.#target, document: this.#book, canShare: this.#canShare,
      settings: { template: this.#style(this.#target) }, scope: allowed,
      version: this.#versions[this.#target], permissionVersion: this.#generation,
    }),
    commit: (next, review, current) => {
      const target = review.target;
      const previous = this.#style(target);
      const runner = new WorkflowRunner(step => this.#writer.call(this.#book, step.tool, step.input),
        { authorize: current });
      this.#writing = current;
      try {
        const result = runner.run([{ tool: 'set_cell', input: {
          row: 0, col: slot[target], content: next.template,
        } }], current);
        if (result[0]?.status !== 'applied') return false;
        this.#previous[target] = previous;
        this.#versions[target]++;
        return true;
      } finally { this.#writing = undefined; }
    },
  });

  readonly #advisor = new TableAdvisor(organization, ['stock', 'paper'].map(purpose => ({
    destination: 'local', purpose, columns, provider: rules, charge: 2,
    grant: () => this.active ? this.scope + '.' + this.#generation : null,
  })));

  readonly #relay = new CollabRelay(this.#workspace, this.#book);
  readonly #site = randomUUID();
  #member = true;
  #paused = false;
  #pending?: { revision: number; quantity: number };
  #conflict = false;
  #visibleUntil = 0;
  readonly #stock: RecordLedger = {
    workspace: this.#workspace, revision: 1, receipts: [], audit: [],
    rows: [{ key: 'envelope', revision: 1, deletedAt: null, values: { quantity: samples[0]!.quantity } }],
  };
  readonly #sender = this.#relay.connect({
    read: () => ({
      ...this.#grant(), actor: this.#site, active: this.active && this.#member,
      documentId: this.#book, site: this.#site, subscribe: true, write: true, presence: true,
    }),
    cell: (key, direction) => direction === 'write' && key === 'quantity',
  });
  readonly #observer = new CollabSession(this.#actor, this.#relay.connect({
    read: () => ({ ...this.#grant(), documentId: this.#book, site: this.#actor,
      subscribe: true, write: false, presence: true }),
    cell: (key, direction) => direction === 'read' && key === 'quantity',
  }), { documentId: this.#book });

  constructor() {
    for (const col of [0, 1]) this.#engine.setContent({ row: 0, col }, 'minimal');
  }

  #rows() {
    const first = this.#stock.rows[0]!.values.quantity;
    return samples.map((row, i) => i === 0 && typeof first === 'number' ? { ...row, quantity: first } : row);
  }

  // Only this server transaction writes the confirmed quantity. Neither
  // presence nor a CRDT update can silently overwrite a newer row version.
  #confirm(actor: string, baseRevision: number, quantity: number) {
    const reply = commitRecord(this.#stock, {
      actor, workspace: this.#workspace, scope: this.scope, active: this.active,
      expiresAt: this.expiresAt, canReadAudit: false, maxReceipts: 512, auditRetentionMs: 900_000,
      read: () => ['quantity'],
      authorize: change => change.key === 'envelope' && change.action === 'update' &&
        (actor === this.#actor || (actor === this.#site && this.#member)),
      validate: row => Number.isSafeInteger(row.values.quantity) && quantity >= 0 && quantity <= 999_999,
      fingerprint: value => createHash('sha256').update(value).digest('hex'),
    }, Date.now(), {
      scope: this.scope, key: 'envelope', operationId: randomUUID(), action: 'update', baseRevision, changes: { quantity },
    });
    return reply.result === 'saved' || reply.result === 'unchanged';
  }

  #resume(choice?: 'saved' | 'pending') {
    check(this.#paused);
    if (!choice && this.#pending && this.#pending.revision !== this.#stock.revision) {
      this.#conflict = true;
      return 'conflict';
    }
    const pending = this.#pending;
    if (choice === 'saved') this.#sender.discardPending();
    this.#paused = false;
    this.#pending = undefined;
    this.#conflict = false;
    try {
      const sent = this.#sender.resume();
      if (choice === 'saved') return 'kept';
      const value = this.#observer.doc.get('quantity');
      check(sent === 1 && pending && pending.quantity === value);
      const revision = choice ? this.#stock.revision : pending.revision;
      return this.#confirm(choice ? this.#actor : this.#site, revision, pending.quantity) ? 'delivered' : 'denied';
    } catch { return 'denied'; }
  }

  #peer(method: string) {
    if (method === 'announce') {
      this.#sender.send({ type: 'presence', state: { site: this.#site, active: { row: 0, col: 1 } }, documentId: this.#book });
      this.#visibleUntil = Date.now() + 30_000;
      return 'announced';
    }
    if (method === 'pause') {
      const quantity = this.#rows()[0]!.quantity + 1;
      check(this.#member && !this.#paused && quantity <= 999_999);
      this.#sender.pause();
      this.#paused = true;
      const clock = this.#observer.doc.getClock() + 1;
      this.#sender.queue({ type: 'op', documentId: this.#book, op: {
        kind: 'cell', site: this.#site, key: 'quantity', clock, value: quantity,
      } });
      this.#pending = { revision: this.#stock.revision, quantity };
      return 'queued';
    }
    if (method === 'resume') return this.#resume();
    if (method === 'remove') {
      this.#member = false;
      this.#pending = undefined;
      this.#conflict = false;
      this.#relay.sweep();
      return 'removed';
    }
    check(method === 'viewerWrite');
    try { this.#observer.setCell('quantity', 999); }
    catch { return 'denied'; }
    throw new Error('Unexpected write');
  }

  async #invalidate() {
    this.#generation++;
    if (this.#offer) {
      const ticket = this.#offer.ticket;
      this.#offer = undefined;
      await this.#approval.decide(ticket, false);
    }
  }

  async run(body: Input): Promise<string> {
    const { method, target } = body;
    this.#readOutput = undefined;
    check(this.active && typeof method === 'string');
    if (method === 'propose' || method === 'restore') {
      exact(body, 'target', 'version', ...(method === 'propose' ? ['destination', 'purpose', 'columns'] : []));
      check((target === 'personal' || (target === 'shared' && this.#canShare)) && body.version === this.#versions[target]);
      const previous = this.#previous[target];
      const generation = this.#generation;
      const current = this.#style(target);
      let template: string;
      if (method === 'propose') {
        const { destination, purpose } = body;
        check(typeof destination === 'string' && typeof purpose === 'string' &&
          JSON.stringify(body.columns) === JSON.stringify(columns));
        const suggestion = await this.#advisor.propose({
          ...this.#preferences, destination, purpose, columns,
        }, this.#rows(), allowed, this.#profile);
        check(suggestion.kind === 'proposal' && suggestion.changes.template);
        template = suggestion.changes.template;
      } else { check(previous); template = previous; }
      check(this.active && body.version === this.#versions[target] && generation === this.#generation);
      if (current === template) return 'same';
      this.#target = target;
      this.#offer = this.#approval.offer({ kind: 'proposal', changes: { template } }, method === 'restore' ? 'restore' : 'apply');
      return 'offered';
    }
    if (method === 'decide') {
      exact(body, 'ticket', 'approved', 'target');
      check(typeof body.approved === 'boolean' && this.#offer && this.#offer.target === target && body.ticket === this.#offer.ticket);
      const ticket = this.#offer.ticket;
      this.#offer = undefined;
      const receipt = await this.#approval.decide(ticket, body.approved);
      check(receipt);
      return receipt.result;
    }
    if (method === 'stock') {
      exact(body, 'revision', 'quantity');
      check(typeof body.revision === 'number' && typeof body.quantity === 'number');
      if (body.revision !== this.#stock.revision) return 'conflict';
      check(this.#confirm(this.#actor, body.revision, body.quantity));
      await this.#invalidate();
      return 'saved';
    }
    if (method === 'resolvePending') {
      exact(body, 'revision', 'choice');
      check(this.#conflict && this.#member && this.#pending && (body.choice === 'saved' || body.choice === 'pending'));
      if (body.revision !== this.#stock.revision) return 'conflict';
      const result = this.#resume(body.choice);
      if (result === 'delivered') await this.#invalidate();
      return result;
    }
    if (method === 'limits') {
      exact(body, 'profile', 'maxRows', 'maxOutputTokens');
      const { profile, maxRows, maxOutputTokens } = body;
      check((profile === 'standard' || profile === 'compact') &&
        typeof maxRows === 'number' && typeof maxOutputTokens === 'number');
      advisorLimits(organization, { maxRows, maxOutputTokens }, profile);
      this.#preferences = { maxRows, maxOutputTokens };
      this.#profile = profile;
      return 'limits';
    }
    if (method === 'tool') {
      exact(body, 'name', 'input', 'book');
      check(typeof body.name === 'string' && (body.book === undefined || typeof body.book === 'string'));
      const result = this.#viewer.call(body.book === undefined ? this.#book : body.book, body.name, body.input);
      if (result.ok) this.#readOutput = result.output;
      return result.ok ? 'read' : 'denied';
    }
    exact(body);
    if (method === 'refresh') return 'ready';
    if (method === 'reset') { this.#preferences = {}; this.#profile = 'standard'; return 'limits'; }
    if (method === 'withdraw') { this.#canShare = false; await this.#invalidate(); return 'withdrawn'; }
    const result = this.#peer(method);
    if (result === 'delivered') await this.#invalidate();
    return result;
  }

  close() {
    this.#active = false;
    this.#viewer.close(); this.#writer.close();
    this.#relay.sweep();
    this.#offer = undefined;
  }

  state(result: string): ReviewState {
    check(this.active);
    this.#relay.sweep();
    const offer = this.#offer && this.#offer.expiresAt > Date.now() ? this.#offer : undefined;
    return {
      scope: this.scope, expiresAt: this.expiresAt, rows: this.#rows(), stockRevision: this.#stock.revision, result,
      settings: { personal: this.#style('personal'), shared: this.#style('shared') },
      versions: { ...this.#versions }, canShare: this.#canShare,
      canRestore: { personal: !!this.#previous.personal, shared: !!this.#previous.shared },
      review: offer && {
        target: offer.target, operation: offer.operation, version: offer.version, ticket: offer.ticket,
        expiresAt: offer.expiresAt, before: offer.changes[0]!.before as Style, after: offer.changes[0]!.after as Style,
      },
      history: this.#approval.audit().slice(-10).reverse().map(({ operation, result, version, target, at }) =>
        ({ operation, result, version, target, at })),
      profile: this.#profile, organization, usage: this.#advisor.usage(), budget: advisorLimits(organization, this.#preferences, this.#profile),
      tools: { output: result === 'read' ? this.#readOutput : undefined, available: this.#viewer.list(this.#book).map(item => item.name), calls: this.#viewer.usage().calls, maxCalls: readerLimit },
      peer: { status: this.#member ? (this.#paused ? 'paused' : 'online') : 'removed',
        visibleUntil: this.#observer.presence.list().length ? this.#visibleUntil : 0, pending: Number(!!this.#pending),
        canResume: this.#paused && !this.#conflict, conflict: this.#conflict ? this.#pending : undefined },
    };
  }
}
