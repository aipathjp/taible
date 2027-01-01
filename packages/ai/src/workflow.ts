/**
 * Agent workflow with HITL approval + audit (Part A / Phase A12).
 *
 * Splits an AI-driven, multi-step grid task into two clearly separated phases:
 *
 * 1. **Planning** ({@link planWorkflow}) — the model proposes an ordered list of
 *    {@link WorkflowStep}s via the injected {@link AIClient}. Steps referencing a
 *    tool outside the caller-supplied allowlist are dropped, so a hallucinated
 *    tool can never reach execution.
 * 2. **Execution** ({@link WorkflowRunner}) — nothing is applied without explicit
 *    human approval (HITL). An injected {@link StepExecutor} performs the actual
 *    side effects, keeping this module decoupled from the data/grid layer. Every
 *    reviewed step yields an {@link AuditEntry}. Callers can redact its payload.
 *
 * All model access is through {@link AIClient}, and all side effects go through
 * the executor, so every path is testable offline with a mock provider.
 */

import type { AIClient } from './client.js';

/** A single planned operation: an allowlisted tool plus its opaque input. */
export interface WorkflowStep {
  tool: string;
  input: unknown;
  rationale?: string;
}

/** Outcome record for one step, accumulated into the audit trail. */
export interface AuditEntry {
  step: WorkflowStep;
  status: 'applied' | 'rejected' | 'failed';
  output?: unknown;
  error?: string;
}

/** Performs the side effect. Throw or return an own data property `ok: false` on failure. */
export type StepExecutor = (step: WorkflowStep) => unknown;

/** Structured result of {@link planWorkflow} (model output shape). */
export interface PlanResult {
  steps: WorkflowStep[];
}

/** JSON schema handed to the model describing the planned step list. */
const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['steps'],
  properties: {
    steps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tool', 'input'],
        properties: {
          tool: { type: 'string' },
          input: {},
          rationale: { type: 'string' },
        },
      },
    },
  },
} as const;

/** Workflow inputs are immutable JSON data. Do not invoke accessors or toJSON. */
function snapshot(input: unknown, copies = new Map<object, object | null>()): unknown {
  if (input === null || typeof input === 'string' || typeof input === 'boolean' || Number.isFinite(input)) return input;
  if (typeof input !== 'object') throw new TypeError('Expected a JSON workflow value');
  const cached = copies.get(input);
  if (cached === null) throw new TypeError('Cyclic workflow input');
  if (cached) return cached;
  copies.set(input, null);
  const read = (key: string) => {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!field?.enumerable || !('value' in field)) throw new TypeError('Expected an own data property');
    return snapshot(field.value, copies);
  };
  const keys = Reflect.ownKeys(input);
  const proto = Object.getPrototypeOf(input);
  let result: object;
  if (Array.isArray(input)) {
    if (proto !== Array.prototype || keys.length !== input.length + 1) throw new TypeError('Invalid workflow list');
    result = Array.from({ length: input.length }, (_, i) => read(String(i)));
  } else {
    if (proto !== Object.prototype && proto !== null) throw new TypeError('Expected a plain workflow object');
    result = Object.fromEntries(keys.map(key => {
      if (typeof key !== 'string' || key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new TypeError('Invalid workflow property');
      }
      return [key, read(key)];
    }));
  }
  copies.set(input, result);
  return Object.freeze(result);
}

function isStep(value: unknown): value is WorkflowStep {
  if (!value || typeof value !== 'object') return false;
  const step = value as Partial<WorkflowStep>;
  return Object.hasOwn(step, 'tool') && typeof step.tool === 'string' && step.tool.trim().length > 0 &&
    Object.hasOwn(step, 'input') && (step.rationale === undefined || typeof step.rationale === 'string') &&
    Object.keys(step).every(key => key === 'tool' || key === 'input' || key === 'rationale');
}

function prepareSteps(steps: readonly WorkflowStep[]): WorkflowStep[] {
  const copy = snapshot(steps);
  if (!Array.isArray(copy) || !copy.every(isStep)) throw new TypeError('Invalid workflow steps');
  return copy;
}

/**
 * Plan a multi-step workflow for `instruction`, restricted to `toolNames`.
 * Malformed or disallowed steps are dropped. Planning never executes a tool.
 */
export async function planWorkflow(
  client: AIClient,
  instruction: string,
  toolNames: readonly string[],
): Promise<WorkflowStep[]> {
  const allowed = new Set(toolNames);
  const { object } = await client.generateObject<unknown>({
    system:
      'You plan a multi-step grid task as an ordered list of tool invocations. ' +
      'Use only the provided tools, referencing each by its exact name, and give ' +
      'a short rationale per step.',
    prompt: `Available tools: ${toolNames.join(', ')}\n\nInstruction: ${instruction}`,
    schema: PLAN_SCHEMA,
  });

  const list = object && typeof object === 'object' && Object.getOwnPropertyDescriptor(object, 'steps')?.value;
  if (!Array.isArray(list) || Reflect.ownKeys(list).length !== list.length + 1) return [];
  const steps: WorkflowStep[] = [];
  for (let i = 0; i < list.length; i++) {
    try {
      const step = snapshot(Object.getOwnPropertyDescriptor(list, i)?.value);
      if (isStep(step) && allowed.has(step.tool)) steps.push(step);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      // Ignore malformed model output under the same policy as malformed steps.
    }
  }
  return steps;
}

type Decision = (step: WorkflowStep) => boolean | PromiseLike<boolean>;
type AuditMode = 'full' | 'redacted';
type RunEntry<Mode extends AuditMode> = Mode extends 'full' ? AuditEntry : {
  readonly step: { readonly tool: string; readonly input: null; readonly rationale?: never };
  readonly status: AuditEntry['status'];
  readonly output?: never;
  readonly error?: never;
};

interface WorkflowOptions<Mode extends AuditMode> {
  /** Rejection stops by default. Only explicit false permits later independent steps. */
  stopOnRejection?: boolean;
  /** Optional permission check immediately before an approved operation. */
  authorize?: Decision;
  /** Only tool name, null input and status are logged unless explicitly set to full. */
  audit?: Mode;
}

// A promise is never a synchronous approval. The caller records a rejection
// or failure immediately, even if the misplaced promise rejects later.
function deferred(value: unknown): boolean {
  if (value instanceof Promise) void value.catch(() => undefined);
  return typeof (value as PromiseLike<unknown> | null)?.then === 'function';
}

function syncDecision(value: unknown): boolean {
  return !deferred(value) && value === true;
}

// Dispatcher-style executors report failure as data. Never invoke a getter
// or include an untrusted tool message in the resulting audit entry.
function checkedOutput(value: unknown): unknown {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    const flag = Object.getOwnPropertyDescriptor(value, 'ok');
    if (flag && Object.hasOwn(flag, 'value') && flag.value === false) {
      throw new Error('Tool reported failure');
    }
  }
  return value;
}

/** Each run snapshots the entire plan before the first human review. */
export class WorkflowRunner<Mode extends AuditMode = 'redacted'> {
  private readonly executor: StepExecutor;
  private readonly options: WorkflowOptions<Mode>;
  private readonly audit: RunEntry<Mode>[] = [];

  constructor(executor: StepExecutor, options: WorkflowOptions<Mode> = {}) {
    this.executor = executor;
    this.options = Object.assign(Object.create(null), options);
    const { audit, stopOnRejection, authorize } = this.options;
    if (Object.keys(this.options).some(key => !['audit', 'stopOnRejection', 'authorize'].includes(key)) ||
        (stopOnRejection !== undefined && typeof stopOnRejection !== 'boolean') ||
        (authorize !== undefined && typeof authorize !== 'function')) {
      throw new TypeError('Invalid workflow policy');
    }
    if (audit !== undefined && audit !== 'full' && audit !== 'redacted') throw new TypeError('Invalid audit policy');
  }

  private record(entries: RunEntry<Mode>[], step: WorkflowStep, status: AuditEntry['status'], detail?: unknown) {
    const entry: AuditEntry = { step, status };
    if (this.options.audit !== 'full') {
      entry.step = Object.freeze({ tool: step.tool, input: null });
    } else if (status === 'failed') {
      const message: unknown = detail instanceof Error ? Object.getOwnPropertyDescriptor(detail, 'message')?.value : detail;
      entry.error = typeof message === 'string' ? message : 'Workflow failed';
    } else if (status === 'applied' && detail !== undefined) {
      // An unsupported return value cannot undo a successfully completed operation.
      try { entry.output = snapshot(detail); }
      catch { entry.output = '[non-JSON output omitted]'; }
    }
    const logged = Object.freeze(entry) as RunEntry<Mode>;
    this.audit.push(logged);
    entries.push(logged);
  }

  /** Synchronous decisions and execution only. Omitted approval rejects the step. */
  run(steps: readonly WorkflowStep[], approve?: (step: WorkflowStep) => boolean): RunEntry<Mode>[] {
    const entries: RunEntry<Mode>[] = [];
    for (const step of prepareSteps(steps)) {
      try {
        if (!syncDecision(approve?.(step)) ||
            (this.options.authorize !== undefined && !syncDecision(this.options.authorize(step)))) {
          this.record(entries, step, 'rejected');
          if (this.options.stopOnRejection !== false) break;
          continue;
        }
        // Catch native async functions before they can start work. A synchronous
        // wrapper may still return a promise, which we also detect below.
        if (Object.prototype.toString.call(this.executor) === '[object AsyncFunction]') {
          throw new TypeError('Async executor requires runAsync.');
        }
        const output = this.executor(step);
        if (deferred(output)) throw new TypeError('Async executor started in run. Use runAsync.');
        this.record(entries, step, 'applied', checkedOutput(output));
      } catch (error) {
        this.record(entries, step, 'failed', error);
        break;
      }
    }
    return entries;
  }

  /** Await each decision, permission check and executor in sequence. Only literal true approves. */
  async runAsync(steps: readonly WorkflowStep[], approve?: Decision): Promise<RunEntry<Mode>[]> {
    const entries: RunEntry<Mode>[] = [];
    for (const step of prepareSteps(steps)) {
      try {
        if (await approve?.(step) !== true ||
            (this.options.authorize !== undefined && await this.options.authorize(step) !== true)) {
          this.record(entries, step, 'rejected');
          if (this.options.stopOnRejection !== false) break;
          continue;
        }
        this.record(entries, step, 'applied', checkedOutput(await this.executor(step)));
      } catch (error) {
        this.record(entries, step, 'failed', error);
        break;
      }
    }
    return entries;
  }

  /** An independent array of immutable audit entries, including completed async operations. */
  getAudit(): RunEntry<Mode>[] {
    return [...this.audit];
  }
}
