import { describe, expect, it, vi } from 'vitest';
import {
  AIClient, MockProvider, previewTableProposal, proposeTable, validateTableProposal,
  type TableProposalScope, type TableSettings,
} from './index.js';

const scope = {
  columns: ['area', 'type', 'net'],
  choices: {
    mode: ['light', 'dark', 'system'], template: ['report', 'paper'], density: ['compact', 'spacious'],
    layout: ['stack', 'tabs'], font: ['sans', 'serif'], fontSize: [10, 15, 32],
    lines: ['subtle', 'strong'], accent: ['#00aABB'], showRowNumbers: [false], includeHeaders: [true],
    role: ['name', 'amount'],
    verticalAlign: ['top', 'bottom'], borderRadius: [0, 6.5, 32], material: ['solid', 'glass'],
    cellPadding: { top: [0, 1.25], left: [8, 256] },
  },
  analysis: { dimensions: ['area', 'type'], measures: ['net'], aggregates: ['sum', 'min', 'avg'] },
} as const;
const plan = { rows: ['area'], columns: ['type'], value: 'net', agg: 'sum' } as const;
const changes = {
  mode: 'dark', template: 'paper', layout: 'tabs', density: 'compact', font: 'serif', fontSize: 15,
  lines: 'strong', accent: '#00aABB', showRowNumbers: false, includeHeaders: true,
  columnRoles: [{ column: 'net', role: 'amount' }], analysis: plan,
  verticalAlign: 'bottom', borderRadius: 6.5, material: 'glass', cellPadding: { top: 0, left: 8 },
} as const;
const answer = { kind: 'proposal', changes } as const;
const question = { kind: 'question', question: 'Which field should be grouped?' } as const;

function fieldOrder(schema: unknown) {
  const [variant] = (schema as {
    oneOf: [{ properties: { changes: { properties: object } } }];
  }).oneOf;
  return Object.keys(variant.properties.changes.properties);
}

describe('proposeTable', () => {
  it('uses the governed object API and only sends the instruction and authorized choices', async () => {
    const provider = new MockProvider({ objects: [answer] });
    const generate = vi.spyOn(provider, 'generateObject');
    const client = new AIClient(provider, { maxCalls: 1, maxOutputTokens: 300 });
    const request = 'Use the paper template, dark mode, tabs, compact, serif, font size 15, strong lines, accent #00aABB, ' +
      'hide row numbers, include headers, align bottom, radius 6.5, glass, padding top 0 left 8, ' +
      'set column role net to amount, sum net by area and type';
    const result = await proposeTable(client, request, scope);
    expect(result).toEqual(answer);
    expect(result).not.toBe(answer);
    const input = generate.mock.calls[0]![0];
    expect(JSON.parse(input.prompt)).toEqual({ request, ...scope });
    expect(input.maxOutputTokens).toBe(300);
    expect(input.system).toContain('Axis names are not column role requests');
    expect(input.system).toContain('return verticalAlign first, then cellPadding');
    expect(input.system).toContain('Do not include analysis or columnRoles in appearance-only requests.');
    expect(fieldOrder(input.schema).slice(-3)).toEqual(['cellPadding', 'columnRoles', 'analysis']);
    expect(Object.keys(input.schema as object)).toEqual(['oneOf']);
    expect(input.schema).toMatchObject({ oneOf: [
      {
        type: 'object', additionalProperties: false, required: ['kind', 'changes'],
        properties: {
          kind: { enum: ['proposal'] },
          changes: { type: 'object', minProperties: 1, additionalProperties: false, properties: {
            layout: { enum: ['stack', 'tabs'] },
            verticalAlign: { enum: ['top', 'bottom'] },
            borderRadius: { enum: [0, 6.5, 32] }, material: { enum: ['solid', 'glass'] },
            cellPadding: {
              type: 'object', minProperties: 1, additionalProperties: false,
              properties: { top: { enum: [0, 1.25] }, left: { enum: [8, 256] } },
            },
            columnRoles: { maxItems: 3, items: {
              required: ['column', 'role'], additionalProperties: false,
            } },
            analysis: {
              additionalProperties: false, required: ['rows', 'columns', 'value', 'agg'],
              properties: { agg: { enum: ['sum', 'min', 'avg'] } },
            },
          } },
        },
      },
      {
        type: 'object', additionalProperties: false, required: ['kind', 'question'],
        properties: { kind: { enum: ['question'] }, question: { type: 'string', minLength: 1, maxLength: 240 } },
      },
    ] });
    expect(client.getUsage().outputTokens).toBeGreaterThan(0);
    await expect(proposeTable(client, request, scope)).rejects.toThrow('maxCalls');
  });

  it('asks instead of accepting an otherwise allowed patch with unrelated roles or alignment', async () => {
    const client = new AIClient(new MockProvider({ objects: [answer, { kind: 'proposal', changes: {
      cellPadding: { left: 8 }, verticalAlign: 'bottom',
    } }] }));
    for (const request of ['Use the paper layout and sum net by area and type', 'set padding']) {
      const result = await proposeTable(client, request, scope);
      expect(result.kind).toBe('question');
      expect(previewTableProposal({}, result, scope).confirm(true)).toBeNull();
    }
  });

  it('keeps alignment ahead of padding and omits unauthorized fields and hints', async () => {
    const provider = new MockProvider({ objects: [question, question, question] });
    const spy = vi.spyOn(provider, 'generateObject');
    const client = new AIClient(provider);
    const cellPadding = { left: [0, 4] };
    const verticalAlign = ['middle'] as const;
    for (const choices of [{ cellPadding, verticalAlign }, { cellPadding }, { verticalAlign }]) {
      await proposeTable(client, 'align', { columns: [], choices });
    }
    const inputs = spy.mock.calls.map(([input]) => input);
    expect(inputs.map(input => fieldOrder(input.schema))).toEqual([
      ['verticalAlign', 'cellPadding'], ['cellPadding'], ['verticalAlign'],
    ]);
    expect(inputs[0]!.system).toContain('上寄せ top');
    expect(inputs[0]!.system).toContain('余白');
    expect(inputs[1]!.system).not.toContain('verticalAlign');
    expect(inputs[2]!.system).not.toContain('cellPadding');
  });

  it('asks a question when unclear and handles a scope without display changes or dimensions', async () => {
    const client = new AIClient(new MockProvider({ objects: [question] }));
    const minimal = {
      columns: ['n'], analysis: { dimensions: [], measures: ['n'], aggregates: ['count'] },
    } as const;
    expect(await proposeTable(client, '  ', minimal)).toMatchObject({ kind: 'question' });
    expect(client.getCallCount()).toBe(0);
    expect(await proposeTable(client, 'summarize', minimal)).toEqual(question);
  });

  it('rejects malformed inputs before a call, invalid responses and stale policies', async () => {
    const client = new AIClient(new MockProvider({ objects: [
      { kind: 'proposal', changes: { mode: 'delete' } }, { kind: 'proposal', changes: { template: 'paper' } },
    ] }));
    const extra = { ...scope, rows: [{ net: 'private input' }] };
    await expect(proposeTable(client, 'format', extra)).rejects.toThrow();
    await expect(proposeTable(client, 'x'.repeat(2049), scope)).rejects.toThrow();
    await expect(proposeTable(client, 5 as unknown as string, scope)).rejects.toThrow();
    expect(client.getCallCount()).toBe(0);
    const local = { columns: [], choices: { template: ['paper'] } };
    await expect(proposeTable(client, 'layout', local)).rejects.toThrow();
    const pending = proposeTable(client, 'layout', local);
    local.choices.template.push('new');
    await expect(pending).rejects.toThrow('stale scope');
  });

  it('does not trust the schema handed to a provider as its authorization policy', async () => {
    const provider = new MockProvider({ objects: [{ kind: 'proposal', changes: { template: 'unknown' } }] });
    const client = new AIClient(provider);
    const spy = vi.spyOn(provider, 'generateObject');
    const pending = proposeTable(client, 'layout', scope);
    const schema = spy.mock.calls[0]![0].schema as {
      oneOf: [{ properties: { changes: { properties: { template: { enum: string[] } } } } }];
    };
    schema.oneOf[0].properties.changes.properties.template.enum.push('unknown');
    await expect(pending).rejects.toThrow();
    expect(scope.choices.template).toEqual(['report', 'paper']);
  });
});

describe('bounded data viewport proposals', () => {
  const local = {
    columns: [], choices: { fixedHeaders: [true, false], maxVisibleRows: [1, 8, 1000], mode: ['light', 'dark'] },
  } as const;
  const change = (changes: TableSettings) => ({ kind: 'proposal', changes }) as const;

  it('offers only approved limits and shows the implied switch in the preview before applying it', async () => {
    const candidate = change({ maxVisibleRows: 8 });
    const provider = new MockProvider({ objects: [candidate, change({ fixedHeaders: false })] });
    const spy = vi.spyOn(provider, 'generateObject');
    const client = new AIClient(provider);
    const normalized = await proposeTable(client, '明細は8行', local);
    const request = spy.mock.calls[0]![0];
    expect(request.system).toContain('maxVisibleRows');
    expect(request.system).toContain('fixedHeaders false');
    expect(request.schema).toMatchObject({ oneOf: [{ properties: { changes: { properties: {
      fixedHeaders: { enum: [true, false] }, maxVisibleRows: { enum: [1, 8, 1000] },
    } } } }, { type: 'object' }] });
    expect(normalized).toEqual(change({ fixedHeaders: true, maxVisibleRows: 8 }));
    const current = { fixedHeaders: false, maxVisibleRows: 1, includeHeaders: true };
    const preview = previewTableProposal(current, candidate, local);
    expect(preview.changes).toEqual([
      { field: 'fixedHeaders', before: false, after: true },
      { field: 'maxVisibleRows', before: 1, after: 8 },
    ]);
    expect(preview.confirm(false)).toBeNull();
    expect(candidate.changes).toEqual({ maxVisibleRows: 8 });
    expect(current.fixedHeaders).toBe(false);
    const next = preview.confirm(true)!;
    expect(next).toEqual({ fixedHeaders: true, maxVisibleRows: 8, includeHeaders: true });
    const off = { columns: [], choices: { fixedHeaders: [false] } };
    const release = await proposeTable(client, '固定解除', off);
    expect(spy.mock.calls[1]![0].system).not.toContain('maxVisibleRows');
    expect(previewTableProposal(next, release, off).confirm(true)).toEqual({ ...next, fixedHeaders: false });
  });

  it('checks an existing limit and rechecks the live policy before enabling it', () => {
    const on = change({ fixedHeaders: true });
    expect(() => previewTableProposal({}, on, local)).toThrow('visible rows');
    expect(() => previewTableProposal({ maxVisibleRows: 4 }, on, local)).toThrow('visible rows');
    const current = { fixedHeaders: false, maxVisibleRows: 8 };
    const preview = previewTableProposal(current, on, local);
    expect(preview.changes).toEqual([{ field: 'fixedHeaders', before: false, after: true }]);
    expect(preview.confirm(true)).toEqual({ fixedHeaders: true, maxVisibleRows: 8 });
    const stricter = { columns: [], choices: { fixedHeaders: [true], maxVisibleRows: [1] } };
    expect(() => preview.confirm(true, stricter)).toThrow('stale scope');
    expect(() => preview.confirm(true, local, { ...current, maxVisibleRows: 1 })).toThrow('stale settings');
    expect(() => validateTableProposal(change({ fixedHeaders: false }), stricter)).toThrow();
    // A larger manual viewport can survive an unrelated appearance change.
    const large = { fixedHeaders: true, maxVisibleRows: 1001 };
    expect(previewTableProposal(large, change({ mode: 'dark' }), local).confirm(true)).toEqual({ ...large, mode: 'dark' });
  });

  it('rejects contradictory changes, missing permissions and out-of-budget options before execution', () => {
    for (const choices of [
      { fixedHeaders: [true] }, { maxVisibleRows: [8] }, { fixedHeaders: [false], maxVisibleRows: [8] },
      { fixedHeaders: [true], maxVisibleRows: [1001] }, { fixedHeaders: [true], maxVisibleRows: [0] },
    ]) expect(() => validateTableProposal(question, { columns: [], choices })).toThrow(TypeError);
    for (const maxVisibleRows of [1, 1000]) {
      const proposal = change({ fixedHeaders: true, maxVisibleRows });
      expect(validateTableProposal(proposal, local)).toEqual(proposal);
    }
    for (const bad of [
      { fixedHeaders: false, maxVisibleRows: 8 }, { fixedHeaders: null, maxVisibleRows: 8 },
      { maxVisibleRows: 8.5 }, { maxVisibleRows: -1 }, { maxVisibleRows: 0 }, { maxVisibleRows: 1001 },
      { maxVisibleRows: 4 }, { maxVisibleRows: '8' }, { maxVisibleRows: Infinity }, { maxVisibleRows: NaN },
      { fixedHeaders: 'true' }, { autoHeight: true }, { bodyScroll: false }, { maxHeight: 999 },
    ]) expect(() => validateTableProposal({ kind: 'proposal', changes: bad }, local)).toThrow(TypeError);
    expect(() => validateTableProposal(change({ maxVisibleRows: 8 }), scope)).toThrow();
    expect(() => validateTableProposal(change({ fixedHeaders: true }), scope)).toThrow();
  });
});

describe('table proposal policy', () => {
  it('rejects unknown operations, properties, fields, unsafe keys and mixed responses', () => {
    for (const input of [
      null, undefined, 1, [], {}, new Date(), Object.create({ kind: 'proposal' }),
      { ...answer, save: true }, { ...answer, question: '?' }, { ...question, changes },
      { ...question, question: '' }, { ...question, question: 'q'.repeat(241) },
      { ...question, question: '<b>?</b>' }, { ...question, question: 'https://example.test' },
      { kind: 'delete' }, JSON.parse('{"kind":"proposal","changes":{"__proto__":1}}'),
      { ...answer, [Symbol('hidden')]: true },
    ]) expect(() => validateTableProposal(input, scope)).toThrow(TypeError);

    for (const change of [
      {}, { template: 'unknown' }, { template: 'constructor' }, { fontSize: 14 },
      { fontSize: 9 }, { fontSize: 33 }, { fontSize: 10.1 }, { fontSize: '15' },
      { showRowNumbers: 0 }, { showRowNumbers: true }, { includeHeaders: undefined },
      { cellPadding: {} }, { cellPadding: [0, 8] }, { cellPadding: { top: 8 } }, { cellPadding: { bottom: 0 } },
      { cellPadding: { top: 257 } }, { cellPadding: { top: NaN } }, { cellPadding: { top: '0' } },
      { cellPadding: { top: -0.2 } }, { cellPadding: { horizontal: 0 } },
      { verticalAlign: 'middle' }, { verticalAlign: 'center' }, { material: 'transparent' }, { reduceTransparency: false },
      { borderRadius: 5 }, { borderRadius: Infinity }, { borderRadius: 33 }, { borderRadius: -1 },
      { borderRadius: '6.5' }, { borderRadius: null },
      { role: 'name' }, { accent: 'red' }, { rows: [] }, { permission: true }, { code: 'run' },
      { columnRoles: [] }, { columnRoles: [{ column: 'secret', role: 'name' }] },
      { columnRoles: [{ column: 'net', role: 'date' }] },
      { columnRoles: [{ column: 'net', role: 'name' }, { column: 'net', role: 'amount' }] },
      { columnRoles: [{ column: 'net', role: 'amount', onClick() {} }] },
      { analysis: { ...plan, maxCells: 9000 } }, { analysis: { ...plan, agg: 'max' } },
      { analysis: { ...plan, value: 'area' } }, { analysis: { ...plan, rows: ['net'] } },
      { analysis: { ...plan, rows: ['type'] } }, { analysis: { ...plan, columns: [] , calc: 'sum' } },
    ]) expect(() => validateTableProposal({ kind: 'proposal', changes: change }, scope)).toThrow(TypeError);
    const displayOnly = { columns: [], choices: { showRowNumbers: [true] } };
    expect(() => validateTableProposal({ kind: 'proposal', changes: { analysis: plan } }, displayOnly)).toThrow();
  });

  it('rejects malformed catalogs and arrays before reading callbacks', () => {
    const callback = vi.fn();
    const list = Object.assign(['net'], { toJSON: callback });
    const badList = Object.defineProperty(['net'], 0, { get: callback });
    const malformed = [
      { columns: [] }, { columns: ['area', 'area'] }, { choices: {}, columns: new Array(2) },
      ...[
        { cellPadding: {} }, { cellPadding: [] }, { cellPadding: { bottom: [0, 0] } },
        { cellPadding: { right: [256.1] } }, { cellPadding: { left: [undefined] } },
        { cellPadding: Object.defineProperty({}, 'top', { get: callback, enumerable: true }) },
        { borderRadius: [0, Infinity] }, { verticalAlign: ['center'] }, { material: ['water'] },
      ].map(choices => ({ columns: [], choices })),
      { columns: ['prototype'] }, { columns: ['__proto__'] }, { columns: ['a.b'] }, { columns: ['x'.repeat(65)] },
      { columns: ['id'], choices: { role: ['script'] } }, { columns: [], choices: { role: ['code'] } },
      { columns: ['id'], choices: { fontSize: [14, 14] } }, { columns: Array(129).fill('a') },
      { columns: list }, { columns: badList }, { columns: 'a' }, { columns: null },
      { columns: ['n'], analysis: { dimensions: [], measures: ['x'], aggregates: ['sum'] } },
      { columns: ['n'], analysis: { dimensions: [], measures: ['n'], aggregates: ['custom'] } },
      Object.defineProperty({ columns: [] }, 'choices', { get: callback, enumerable: true }),
    ];
    for (const bad of malformed) expect(() => validateTableProposal(answer, bad as TableProposalScope)).toThrow();
    const access = Object.defineProperty({}, 'font', { enumerable: true, get: callback });
    expect(() => validateTableProposal({ kind: 'proposal', changes: access }, scope)).toThrow();
    expect(() => validateTableProposal({ kind: 'proposal', changes: { mode: callback } }, scope)).toThrow();
    expect(callback).not.toHaveBeenCalled();
  });

  it('enforces the total axis and merged role budgets', () => {
    const columns = Array.from({ length: 65 }, (_, i) => 'c' + i);
    const catalog = { columns, choices: { role: ['name'] },
      analysis: { dimensions: columns, measures: ['c0'], aggregates: ['sum'] } } as const;
    const analysis = { ...plan, rows: ['c0', 'c1', 'c2'], columns: ['c3', 'c4'], value: 'c0' };
    expect(() => validateTableProposal({ kind: 'proposal', changes: { analysis } }, catalog)).toThrow('axes');
    const role = (column: string) => ({ column, role: 'name' as const });
    const base = { columnRoles: columns.slice(0, 64).map(role) };
    expect(() => previewTableProposal(base, { kind: 'proposal', changes: { columnRoles: [role('c64')] } }, catalog))
      .toThrow('role count');
  });
});

describe('previewTableProposal', () => {
  it('shows only changed settings, preserves other column roles and requires explicit approval', () => {
    const current = {
      template: 'current', fontSize: 15, showRowNumbers: true,
      columnRoles: [{ column: 'type', role: 'code' }, { column: 'net', role: 'note' }],
    } as const;
    const view = previewTableProposal(current, answer, scope);
    expect(view.changes.find(c => c.field === 'fontSize')).toBeUndefined();
    expect(view.changes.find(c => c.field === 'template')).toEqual({ field: 'template', before: 'current', after: 'paper' });
    expect(view.confirm(false)).toBeNull();
    expect(view.confirm('yes' as unknown as boolean)).toBeNull();
    const approved = view.confirm(true)!;
    expect(approved).toEqual({ ...changes, columnRoles: [{ column: 'type', role: 'code' }, { column: 'net', role: 'amount' }] });
    expect(current.columnRoles[1].role).toBe('note');
    expect(approved.columnRoles).not.toBe(current.columnRoles);
    expect(approved.analysis).not.toBe(changes.analysis);
    expect(Object.isFrozen(view.changes.find(c => c.field === 'analysis')!.after)).toBe(true);
    expect(Object.isFrozen(current.columnRoles)).toBe(false);
    (approved.analysis!.rows as string[]).push('other');
    expect(view.confirm(true)?.analysis?.rows).toEqual(['area']);
  });

  it('merges padding by edge, preserves explicit zero, and binds the review to the live choices', () => {
    const current = { cellPadding: { bottom: 8, right: 4, top: 1.25 }, borderRadius: 0 };
    const candidate = { kind: 'proposal', changes: { cellPadding: { top: 0, left: 256 }, borderRadius: 32 } } as const;
    const preview = previewTableProposal(current, candidate, scope);
    const diff = preview.changes.find(c => c.field === 'cellPadding')!;
    expect(diff.before).toEqual(current.cellPadding);
    expect(diff.after).toEqual({ bottom: 8, right: 4, top: 0, left: 256 });
    expect(Object.isFrozen(diff.after)).toBe(true);
    expect(preview.confirm(true)).toEqual({ borderRadius: 32, cellPadding: diff.after });
    expect(preview.confirm(true)!.cellPadding).not.toBe(diff.after);
    expect(current.cellPadding.top).toBe(1.25);
    expect(() => preview.confirm(true, { ...scope, choices: { ...scope.choices, cellPadding: [0, 1.25, 256] } }))
      .toThrow('stale scope');
    current.cellPadding.bottom = 2;
    expect(() => preview.confirm(true)).toThrow('stale settings');
    const same = { kind: 'proposal', changes: { cellPadding: { top: 1.25 } } } as const;
    expect(previewTableProposal(current, same, scope).confirm(true)).toBeNull();
    expect(previewTableProposal({ cellPadding: {} }, same, scope).confirm(true)).toEqual(same.changes);
  });

  it('supports a common padding list but requires authorization for every side', async () => {
    const common = { columns: [], choices: { cellPadding: [0, 6], verticalAlign: ['middle'] } } as const;
    const candidate = { kind: 'proposal', changes: {
      cellPadding: { top: 0, right: 6, bottom: 6, left: 0 }, verticalAlign: 'middle',
    } } as const;
    const provider = new MockProvider({ objects: [candidate] });
    const spy = vi.spyOn(provider, 'generateObject');
    const pending = proposeTable(new AIClient(provider), 'align middle, padding top 0 right 6 bottom 6 left 0', common);
    const input = spy.mock.calls[0]![0];
    expect(JSON.parse(input.prompt).choices.cellPadding).toEqual({ top: [0, 6], right: [0, 6], bottom: [0, 6], left: [0, 6] });
    expect(await pending).toEqual(candidate);
    expect(previewTableProposal({}, candidate, common).confirm(true)).toEqual(candidate.changes);
    const absent = { columns: [], choices: { verticalAlign: ['middle'] } } as const;
    expect(() => validateTableProposal(candidate, absent)).toThrow('choice');
  });

  it('does not approve clarifications or empty diffs and checks live inputs again', () => {
    const base: TableSettings = { template: 'paper' };
    expect(previewTableProposal(base, question, scope).confirm(true)).toBeNull();
    const same = { kind: 'proposal', changes: { template: 'paper' } } as const;
    expect(previewTableProposal(base, same, scope).confirm(true)).toBeNull();
    const current = { template: 'report' };
    const draft = { kind: 'proposal' as const, changes: { template: 'paper' } };
    const local = { ...scope, columns: ['area', 'type', 'net'] };
    const view = previewTableProposal(current, draft, local);
    expect(() => view.confirm(true, scope, { template: 'new' })).toThrow('stale settings');
    expect(() => view.confirm(true, { ...scope, columns: [...scope.columns, 'extra'] })).toThrow('stale scope');
    draft.changes.template = 'report';
    expect(() => view.confirm(true)).toThrow('stale proposal');
    local.columns.push('extra');
    expect(() => view.confirm(true)).toThrow('stale scope');
    expect(previewTableProposal({}, answer, scope).confirm(true)).toEqual(changes);
  });
});

describe('host-defined view presets', () => {
  const views = ['全件', '売上上位10件', '売上平均超'];
  const local = { columns: [], choices: { viewPreset: views } };
  const candidate = { kind: 'proposal', changes: { viewPreset: views[1]! } } as const;

  it('sends only allowed preset names, with no records or filter definitions', async () => {
    const provider = new MockProvider({ objects: [candidate] });
    const generate = vi.spyOn(provider, 'generateObject');
    const request = '売上上位10件を表示';
    const result = await proposeTable(new AIClient(provider), request, local);
    expect(result).toEqual(candidate);
    const input = generate.mock.calls[0]![0];
    expect(JSON.parse(input.prompt)).toEqual({ request, ...local });
    expect(input.system).toContain('viewPreset');
    expect(fieldOrder(input.schema)).toEqual(['viewPreset']);
    expect(JSON.stringify(input.schema)).toContain(JSON.stringify({ enum: views }));
  });

  it('reviews one change and rechecks both the latest choices and the active view on approval', () => {
    const current = { viewPreset: views[0] };
    const preview = previewTableProposal(current, candidate, local);
    expect(preview.changes).toEqual([{ field: 'viewPreset', before: views[0], after: views[1] }]);
    expect(preview.confirm(false)).toBeNull();
    expect(() => preview.confirm(true, { columns: [], choices: { viewPreset: ['全件'] } })).toThrow('stale scope');
    expect(() => preview.confirm(true, local, { viewPreset: views[2] })).toThrow('stale settings');
    expect(preview.confirm(true, local, current)).toEqual(candidate.changes);
    expect(current.viewPreset).toBe('全件');
    expect(() => previewTableProposal(current, answer, scope)).toThrow(TypeError);
  });

  it('rejects unlisted names, expressions, nested rules and unauthorized carry-over', () => {
    expect(() => validateTableProposal(candidate, scope)).toThrow(TypeError);
    for (const invalid of ['other', '', 1, { filters: [] }, { sort: [] }]) {
      expect(() => validateTableProposal({ kind: 'proposal', changes: { viewPreset: invalid } }, local)).toThrow(TypeError);
    }
    for (const invalid of [['=A1'], ['price>100'], ['constructor'], ['same', 'same']]) {
      expect(() => validateTableProposal(candidate, { columns: [], choices: { viewPreset: invalid } })).toThrow(TypeError);
    }
    const getter = vi.fn();
    const changes = Object.defineProperty({}, 'viewPreset', { enumerable: true, get: getter });
    expect(() => validateTableProposal({ kind: 'proposal', changes }, local)).toThrow(TypeError);
    expect(getter).not.toHaveBeenCalled();
  });
});
