import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { AIClient } from './client.js';
import { MockProvider } from './provider.js';
import {
  planWorkflow,
  WorkflowRunner,
  type AuditEntry,
  type WorkflowStep,
} from './workflow.js';

/** Build an AIClient whose mock provider returns `object` from generateObject. */
function clientReturning(object: unknown): AIClient {
  return new AIClient(new MockProvider({ objects: [object] }));
}

describe('planWorkflow', () => {
  it('returns validated steps and preserves rationale', async () => {
    const client = clientReturning({
      steps: [
        { tool: 'sort', input: { col: 0 }, rationale: 'order the data' },
        { tool: 'filter', input: { col: 1, condition: 'gt' } },
      ],
    });
    const steps = await planWorkflow(client, 'sort then filter', ['sort', 'filter']);
    expect(steps).toEqual([
      { tool: 'sort', input: { col: 0 }, rationale: 'order the data' },
      { tool: 'filter', input: { col: 1, condition: 'gt' } },
    ]);
  });

  it('drops steps whose tool is not in the allowlist', async () => {
    const client = clientReturning({
      steps: [
        { tool: 'sort', input: 1 },
        { tool: 'rm -rf', input: 2 },
      ],
    });
    const steps = await planWorkflow(client, 'do stuff', ['sort']);
    expect(steps).toEqual([{ tool: 'sort', input: 1 }]);
  });

  it('drops structurally invalid steps', async () => {
    const client = clientReturning({
      steps: [
        { tool: 'sort', input: 1 },
        { tool: 123, input: 2 }, // tool not a string
        { input: 3 }, // missing tool
        { tool: 'sort' }, // missing input
        { tool: 'sort', input: 4, rationale: 5 }, // rationale not a string
        'nope', // not a record
      ],
    });
    const steps = await planWorkflow(client, 'x', ['sort']);
    expect(steps).toEqual([{ tool: 'sort', input: 1 }]);
  });

  it('returns [] when the model omits a steps array', async () => {
    const client = clientReturning({ notSteps: true });
    expect(await planWorkflow(client, 'x', ['sort'])).toEqual([]);
  });

  it('ignores unknown keys, prototype fields and non-data inputs without invoking accessors', async () => {
    const provider = new MockProvider();
    const send = vi.spyOn(provider, 'generateObject');
    const usage = { inputTokens: 1, outputTokens: 2 };
    const getter = vi.fn();
    const list = [
      { tool: 'sort', input: true, custom: 'unsafe' },
      Object.create({ tool: 'sort', input: null }),
      { tool: 'sort', input: Object.defineProperty({}, 'field', { enumerable: true, get: getter }) },
      { tool: 'sort', input: Object.create(null) },
    ];
    send.mockResolvedValueOnce({ object: { steps: list }, usage });
    const client = new AIClient(provider);
    expect(await planWorkflow(client, 'x', ['sort'])).toEqual([{ tool: 'sort', input: {} }]);
    send.mockResolvedValueOnce({ object: Object.defineProperty({}, 'steps', { get: getter }), usage });
    expect(await planWorkflow(client, 'x', ['sort'])).toEqual([]);
    send.mockResolvedValueOnce({ object: { steps: new Array(2) }, usage });
    expect(await planWorkflow(client, 'x', ['sort'])).toEqual([]);
    expect(getter).not.toHaveBeenCalled();
    const broken = new Proxy({}, { getPrototypeOf() { throw new Error('adapter failed'); } });
    send.mockResolvedValueOnce({ object: { steps: [broken] }, usage });
    await expect(planWorkflow(client, 'x', ['sort'])).rejects.toThrow('adapter failed');
  });

  it('returns [] when the model returns a non-object', async () => {
    const client = clientReturning('not an object');
    expect(await planWorkflow(client, 'x', ['sort'])).toEqual([]);
  });
});

const steps: WorkflowStep[] = [
  { tool: 'sort', input: { col: 0 } },
  { tool: 'filter', input: { col: 1 } },
];

describe('WorkflowRunner', () => {
  it('records an applied entry for each explicitly approved step', () => {
    const executor = vi.fn((step: WorkflowStep) => `did ${step.tool}`);
    const runner = new WorkflowRunner(executor, { audit: 'full' });
    const result = runner.run(steps, () => true);

    expect(executor).toHaveBeenCalledTimes(2);
    expect(result).toEqual<AuditEntry[]>([
      { step: steps[0]!, status: 'applied', output: 'did sort' },
      { step: steps[1]!, status: 'applied', output: 'did filter' },
    ]);
  });

  it('skips a rejected step and continues only when explicitly configured', () => {
    const executor = vi.fn((step: WorkflowStep) => step.tool);
    const runner = new WorkflowRunner(executor, { audit: 'full', stopOnRejection: false });
    const result = runner.run(steps, (step) => step.tool !== 'sort');

    expect(executor).toHaveBeenCalledTimes(1);
    expect(executor).toHaveBeenCalledWith(steps[1]);
    expect(result).toEqual<AuditEntry[]>([
      { step: steps[0]!, status: 'rejected' },
      { step: steps[1]!, status: 'applied', output: 'filter' },
    ]);
  });

  it('records an executor throw as failed and halts remaining steps', () => {
    const executor = vi.fn(() => {
      throw new Error('boom');
    });
    const runner = new WorkflowRunner(executor, { audit: 'full' });
    const result = runner.run(steps, () => true);

    expect(executor).toHaveBeenCalledTimes(1);
    expect(result).toEqual<AuditEntry[]>([
      { step: steps[0]!, status: 'failed', error: 'boom' },
    ]);
  });

  it('stops on dispatcher failures even if independent review rejections may continue', async () => {
    const execute = vi.fn(() => ({ ok: false, error: 'private detail' }));
    const approve = vi.fn(() => true);
    const runner = new WorkflowRunner(execute, { stopOnRejection: false });
    const expected = [{ step: { tool: 'sort', input: null }, status: 'failed' }];
    expect(runner.run(steps, approve)).toEqual(expected);
    expect(await runner.runAsync(steps, approve)).toEqual(expected);
    expect(runner.getAudit()).toEqual([...expected, ...expected]);
    expect(approve).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(2);
    const deferred = new WorkflowRunner(async () => execute(), { stopOnRejection: false });
    expect(await deferred.runAsync(steps, approve)).toEqual(expected);
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('checks the own boolean failure marker without reading result accessors', async () => {
    const getter = vi.fn(() => { throw new Error('private message'); });
    const failure = Object.defineProperties(Object.create(null), {
      ok: { value: false }, error: { get: getter }, output: { get: getter },
    });
    const runner = new WorkflowRunner(() => failure, { audit: 'full' });
    const expected = [{ step: steps[0], status: 'failed', error: 'Tool reported failure' }];
    expect(runner.run(steps, () => true)).toEqual(expected);
    expect(await runner.runAsync(steps, () => true)).toEqual(expected);
    const accessor = Object.defineProperty({}, 'ok', { get: getter, enumerable: true });
    for (const result of [
      false, null, undefined, 0, 'false', {}, { ok: 0 }, { ok: 'false' }, { ok: null },
      { ok: true, output: { ok: false } }, Object.create({ ok: false }), accessor, () => false,
    ]) {
      const compatible = new WorkflowRunner(() => result, { audit: 'full' });
      expect(compatible.run(steps, () => true).map(e => e.status)).toEqual(['applied', 'applied']);
      expect((await compatible.runAsync(steps, () => true)).map(e => e.status)).toEqual(['applied', 'applied']);
    }
    expect(getter).not.toHaveBeenCalled();
  });

  it('keeps prior successful steps when a later tool reports failure', async () => {
    const runner = new WorkflowRunner(step => step.tool === 'sort' ? { ok: true, output: false } : { ok: false },
      { audit: 'full' });
    const plan = [...steps, steps[0]!];
    const expected = [
      { step: steps[0], status: 'applied', output: { ok: true, output: false } },
      { step: steps[1], status: 'failed', error: 'Tool reported failure' },
    ];
    expect(runner.run(plan, () => true)).toEqual(expected);
    expect(await runner.runAsync(plan, () => true)).toEqual(expected);
  });

  it('stringifies a non-Error throw value', () => {
    const executor = vi.fn(() => {
      throw 'plain string failure';
    });
    const runner = new WorkflowRunner(executor, { audit: 'full' });
    const result = runner.run([steps[0]!], () => true);
    expect(result).toEqual<AuditEntry[]>([
      { step: steps[0]!, status: 'failed', error: 'plain string failure' },
    ]);
  });

  it('accumulates audit entries across multiple run calls', () => {
    const executor = vi.fn((step: WorkflowStep) => step.tool);
    const runner = new WorkflowRunner(executor, { audit: 'full' });
    runner.run([steps[0]!], () => true);
    runner.run([steps[1]!], () => false);

    expect(runner.getAudit()).toEqual<AuditEntry[]>([
      { step: steps[0]!, status: 'applied', output: 'sort' },
      { step: steps[1]!, status: 'rejected' },
    ]);
  });

  it('getAudit returns a defensive copy', () => {
    const runner = new WorkflowRunner(() => undefined);
    runner.run([steps[0]!], () => true);
    const snapshot = runner.getAudit();
    snapshot.push({ step: { tool: steps[1]!.tool, input: null }, status: 'applied' });
    expect(runner.getAudit()).toHaveLength(1);
  });
});

describe('WorkflowRunner approvals', () => {
  it('defaults to redaction and stops on the first rejection in both execution modes', async () => {
    const execute = vi.fn(() => 'private output');
    const runner = new WorkflowRunner(execute);
    const plan = [{ ...steps[0]!, rationale: 'private rationale' }, steps[1]!];
    const review = vi.fn((step: WorkflowStep) => step.tool === 'filter');
    const first = runner.run(plan, review);
    const second = await runner.runAsync(plan, review);
    expect(first).toEqual([{ step: { tool: 'sort', input: null }, status: 'rejected' }]);
    expect(second).toEqual(first);
    expect(review).toHaveBeenCalledTimes(2);
    expect(execute).not.toHaveBeenCalled();
    const accepted = runner.run(plan, () => true);
    const failed = await runner.runAsync(plan, async () => { throw new Error('private error'); });
    expectTypeOf(first[0]!.step.input).toEqualTypeOf<null>();
    expectTypeOf(accepted[0]!.output).toEqualTypeOf<undefined>();
    expectTypeOf(failed[0]!.error).toEqualTypeOf<undefined>();
    expectTypeOf(runner.getAudit()[0]!.step.rationale).toEqualTypeOf<undefined>();
    expect(runner.getAudit()).toEqual([...first, ...second, ...accepted, ...failed]);
    expect(JSON.stringify(runner.getAudit())).not.toMatch(/private|col|rationale|output|error/);
    const optedIn = new WorkflowRunner(execute, { audit: 'full' }).run(plan, () => true);
    expectTypeOf(optedIn[0]!.step.input).toEqualTypeOf<unknown>();
    expect(optedIn[0]!.output).toBe('private output');
  });

  it('rejects omitted, truthy and promise approval in synchronous runs', async () => {
    const execute = vi.fn();
    const runner = new WorkflowRunner(execute, { audit: 'full', stopOnRejection: false });
    const rejected = steps.map(step => ({ step, status: 'rejected' }));
    expect(runner.run(steps)).toEqual(rejected);
    expect(await runner.runAsync(steps)).toEqual(rejected);
    for (const value of [1, 'true', {}, { then() {} }, Promise.resolve(true), Promise.reject(new Error())]) {
      expect(runner.run(steps, () => value as unknown as boolean)).toEqual(rejected);
    }
    expect(await runner.runAsync(steps, async () => 'true' as unknown as boolean)).toEqual(rejected);
    expect(execute).not.toHaveBeenCalled();
  });

  it('checks current permissions after explicit approval, stopping on rejection when requested', () => {
    const execute = vi.fn();
    const authorize = vi.fn((step: WorkflowStep) => step.tool === 'sort');
    const runner = new WorkflowRunner(execute, { stopOnRejection: true, authorize });
    const plan = [...steps, steps[0]!];
    expect(runner.run(plan, () => false)).toHaveLength(1);
    expect(authorize).not.toHaveBeenCalled();
    expect(runner.run(plan, () => true).map(e => e.status)).toEqual(['applied', 'rejected']);
    expect(authorize).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(1);
    const delayed = new WorkflowRunner(execute, { authorize: async () => true, stopOnRejection: false });
    expect(delayed.run(steps, () => true).map(e => e.status)).toEqual(['rejected', 'rejected']);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('awaits approval, authorization and execution in sequence on frozen plan snapshots', async () => {
    const log: string[] = [];
    const shared = [true, null, 7];
    const input = { x: shared, y: shared };
    const plan = [{ tool: 'first', input }, { tool: 'second', input }];
    const seen: WorkflowStep[] = [];
    const runner = new WorkflowRunner(async step => {
      expect(step).toBe(seen.at(-1));
      await Promise.resolve();
      log.push('apply ' + step.tool);
      return step.input;
    }, { audit: 'full', authorize: async step => {
      expect(step).toBe(seen.at(-1));
      log.push('check ' + step.tool);
      return step.tool !== 'second';
    } });
    const operation = runner.runAsync(plan, async step => {
      seen.push(step);
      log.push('review ' + step.tool);
      await Promise.resolve();
      return true;
    });
    expect(log).toEqual(['review first']);
    shared[2] = 999;
    plan[1]!.tool = 'changed';
    const entries = await operation;
    expect(log).toEqual(['review first', 'check first', 'apply first', 'review second', 'check second']);
    expect(entries.map(e => e.status)).toEqual(['applied', 'rejected']);
    const copy = entries[0]!.step.input as typeof input;
    expect(copy.x).toEqual([true, null, 7]);
    expect(copy.x).toBe(copy.y);
    expect(copy).not.toBe(input);
    for (const item of [entries[0], entries[0]!.step, copy, copy.x, entries[0]!.output]) {
      expect(Object.isFrozen(item)).toBe(true);
    }
    expect(entries[0]!.output).not.toBe(copy);
    expect(runner.getAudit()).toEqual(entries);
  });

  it('stops on async rejection by policy, and always stops on failure', async () => {
    const execute = vi.fn(async () => { throw new Error('not applied'); });
    const runner = new WorkflowRunner(execute, { audit: 'full', stopOnRejection: true });
    expect(await runner.runAsync(steps, async () => false)).toEqual([{ step: steps[0], status: 'rejected' }]);
    expect(execute).not.toHaveBeenCalled();
    expect(await runner.runAsync(steps, async () => true)).toEqual([
      { step: steps[0], status: 'failed', error: 'not applied' },
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(await runner.runAsync(steps, async () => { throw 123; })).toEqual([
      { step: steps[0], status: 'failed', error: 'Workflow failed' },
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('catches a declared async executor before invoking it from run', () => {
    const apply = vi.fn();
    const runner = new WorkflowRunner(async () => apply(), { audit: 'full' });
    expect(runner.run(steps, () => true)).toEqual([
      { step: steps[0], status: 'failed', error: expect.stringContaining('runAsync') },
    ]);
    expect(apply).not.toHaveBeenCalled();
  });

  it('stops if a synchronous wrapper unexpectedly returns a promise', () => {
    const runner = new WorkflowRunner(() => Promise.reject(new Error('failed')), { audit: 'full' });
    expect(runner.run(steps, () => true)).toEqual([
      { step: steps[0], status: 'failed', error: expect.stringContaining('runAsync') },
    ]);
  });

  it('redacts inputs, rationale, results and errors in both returned and accumulated entries', async () => {
    const plan = [{ tool: 'x', input: 'private input', rationale: 'private reason' }];
    const runner = new WorkflowRunner(() => 'private output', { audit: 'redacted' });
    const results = [
      ...runner.run(plan, () => true),
      ...runner.run(plan),
      ...await runner.runAsync(plan, async () => { throw new Error('private error'); }),
    ];
    expect(results).toEqual(['applied', 'rejected', 'failed'].map(status => ({
      step: { tool: 'x', input: null }, status,
    })));
    expect(runner.getAudit()).toEqual(results);
    expect(() => new WorkflowRunner(vi.fn(), { audit: 'invalid' as 'full' })).toThrow('audit');
    for (const options of [{ redact: true }, { stopOnRejection: 'false' }, { authorize: null }]) {
      expect(() => new WorkflowRunner(vi.fn(), options as object)).toThrow('policy');
    }
  });

  it('omits non-JSON results without misreporting a completed operation', () => {
    const runner = new WorkflowRunner(() => 1n, { audit: 'full' });
    expect(runner.run(steps, () => true)[0]).toMatchObject({
      status: 'applied', output: '[non-JSON output omitted]',
    });
  });

  it('rejects malformed inputs before any review or side effect and never reads accessors', () => {
    const execute = vi.fn();
    const approve = vi.fn(() => true);
    const runner = new WorkflowRunner(execute);
    const getter = vi.fn();
    const cycle: unknown[] = [];
    cycle.push(cycle);
    const invalid = [
      { tool: ' ', input: null }, { ...steps[0], extra: 1 },
      ...[cycle, NaN, new Array(2), { [Symbol()]: 0 }, JSON.parse('{"__proto__":1}'), new Date(),
        Object.defineProperty({}, 'input', { enumerable: true, get: getter }),
        Object.defineProperty({}, 'input', { enumerable: false, value: 2 }),
      ].map(input => ({ tool: 'x', input })),
    ];
    expect(() => runner.run({} as WorkflowStep[], approve)).toThrow(TypeError);
    for (const step of invalid) {
      expect(() => runner.run([...steps, step as WorkflowStep], approve)).toThrow(TypeError);
    }
    expect(getter).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(runner.getAudit()).toEqual([]);
  });
});
