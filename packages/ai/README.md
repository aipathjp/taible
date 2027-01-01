# @ai-path/tb-ai

AI and local analysis helpers for Taible. Provider requests use a
provider-agnostic `AIProvider` interface and a governance layer (`AIClient`)
that enforces a call budget and accumulates token usage, so the package never
depends on a specific model vendor. It ships a deterministic `MockProvider` for
tests and offline development, and a suite of grid-aware capabilities:
natural-language → formula/operation, AI-generated columns, smart fill (with a
deterministic rule fast-path), semantic search, schema inference, anomaly
detection, text operations, and a HITL workflow planner/runner.

## Install

```sh
pnpm add @ai-path/tb-ai@1
```

## API overview

### Provider & client

```ts
import { MockProvider, AIClient } from '@ai-path/tb-ai';

const provider = new MockProvider({ texts: ['=A1+B1'], objects: [{ formula: 'A1+B1' }] });
const client = new AIClient(provider, { maxCalls: 50, maxOutputTokens: 512 });

await client.generateText({ prompt: 'hi' });
client.getUsage();     // { inputTokens, outputTokens }
client.getCallCount();
```

Starting in 1.0, `maxOutputTokens` sets the default and the ceiling for each
request. Supply a positive safe integer. A smaller explicit limit is allowed.
Invalid or larger requests are rejected locally and consume no call slot.
`maxCalls` accepts a non-negative safe integer, with zero disabling calls.
Each attempted provider call consumes a slot even if it fails. Omit a limit
for unbounded behavior on that dimension. Configure your provider to honor
the requested output limit and enforce shared budgets on the server.

### Reviewing display settings and named views

Give an AI client a bounded list of public field IDs, allowed choices and
approved **names** of host-defined views. `proposeTable(client, request, scope)`
sends the request and that scope. Keep record values and private rules out of
both. Other helpers such as column generation may send their input values to
the provider. Choose and authorize that provider before use.

Here an explicit input object takes the same validation path as a provider
response. The review function requires the current scope and settings.

```ts
import {
  analyzeTable, previewTableProposal, validateTableProposal,
  type TableProposalScope, type TableSettings,
} from '@ai-path/tb-ai';

const scope = {
  columns: ['area', 'amount'],
  choices: {
    viewPreset: ['All', 'Large'], template: ['ledger', 'minimal'],
    fixedHeaders: [true, false], maxVisibleRows: [4, 8],
  },
  analysis: { dimensions: ['area'], measures: ['amount'], aggregates: ['sum'] },
} as const satisfies TableProposalScope;
const current: TableSettings = { viewPreset: 'All' };
const candidate = validateTableProposal({
  kind: 'proposal', changes: { viewPreset: 'Large', maxVisibleRows: 8 },
}, scope);
const preview = previewTableProposal(current, candidate, scope);

export const review = candidate.kind === 'question' ? candidate.question : preview.changes;
export function decide(approved: boolean, liveScope: TableProposalScope, live: TableSettings) {
  return preview.confirm(approved, liveScope, live);
}

const rows = [{ area: 'North', amount: 140 }, { area: 'West', amount: 120 }];
const report = analyzeTable(rows, {
  rows: ['area'], columns: [], value: 'amount', agg: 'sum',
}, scope, { maxRows: 100, maxCells: 50 });
const sourceRows = report.details(0, 0).map(i => rows[i]!);
```

Show a clarification question as text, or display the proposed changes for
review. Call `decide` only with a real decision. Rejection or no change returns
`null`. A changed scope, proposal or snapshot is rejected. After approval,
`tablePresentation(next, columns, allowedViewPresets)` in `@ai-path/tb-react`
projects the settings onto display options. It returns the approved
`viewPreset` name. Resolve the name in the current host registry and recheck
the viewer's permissions and the rule version before calling
`applyFieldViewQuery`. Reopen review if the rules changed under the same
name. No rule, authorization, write or save is supplied by the model.

To allow fixed headings, include `true` in `fixedHeaders` and list the
allowed `maxVisibleRows` values from 1 to 1,000. A row count implies fixed
headings. A simultaneous request to disable them is rejected.

`analyzeTable` runs locally on the exact authorized rows you pass after
filtering. `details(row, col)` returns input positions, `details(row)` gives
a subtotal and `details()` gives all contributing positions. Keep this input
order for drill-down and copying. The built-in ceilings are 250,000 input
rows, 5,000 row groups, 256 column groups and 100,000 intersections.
The host may lower these limits.

### Natural language → formula

`nlToFormula` returns a validated `NlFormulaResult` (the formula is parsed by
`@ai-path/tb-formula`, so `valid`/`error` reflect real syntax checks).

```ts
import { nlToFormula, explainFormula, fixFormula } from '@ai-path/tb-ai';

const result = await nlToFormula(client, 'sum of column A', { context: 'A1:A20 is sales' });
result.formula; // e.g. '=SUM(A1:A20)'
result.valid;   // true when it parses

await explainFormula(client, '=VLOOKUP(A1,B:C,2,0)');
await fixFormula(client, '=SUM(A1:A', 'unexpected end of input');
```

### Generate a column & smart fill

```ts
import { generateColumn, smartFill } from '@ai-path/tb-ai';

const cells = await generateColumn(
  client,
  [['Paper', 'Blue'], ['Ink', 'Black']],
  { template: 'Write a short description for {0} in {1}.' },
);
cells[0]?.value;       // generated text
cells[0]?.provenance;  // { model, prompt, usage }

// smartFill prefers a deterministic rule; falls back to the client only if needed.
const filled = await smartFill(
  [{ input: 'john@x.com', output: 'john' }],
  ['jane@x.com', 'bob@x.com'],
  client,
); // ['jane', 'bob']
```

### Semantic search

```ts
import { SemanticIndex, cosineSimilarity, type Embedder } from '@ai-path/tb-ai';

const embedder: Embedder = (text) => /* your embedding model */ embed(text);
const index = new SemanticIndex(embedder);
await index.add('row-1', 'quarterly revenue report');
await index.add('row-2', 'office supplies invoice');
const hits = await index.search('earnings', 5); // [{ id, score }, …] by descending similarity
```

### NL → grid operation & workflow

`nlToOperation` returns a validated `GridOperation` (sort/filter/summarize/none).
`planWorkflow` plans a list of `WorkflowStep`s restricted to allowed tool names,
and `WorkflowRunner` executes approved steps with a HITL approval callback and an
audit trail.

```ts
import { nlToOperation, planWorkflow, WorkflowRunner } from '@ai-path/tb-ai';

const op = await nlToOperation(client, 'sort by revenue descending', ['name', 'revenue']);
// e.g. { op: 'sort', col: 1, direction: 'desc' }

const steps = await planWorkflow(client, 'clean and sort the data', ['sort', 'filter']);
const runner = new WorkflowRunner(step => apply(step), { audit: 'redacted' });
const audit = runner.run(steps, step => reviewSynchronously(step));
```

#### Migrating workflows to 1.0

Calling `run(steps)` without a reviewer now applies no steps. Pass an explicit
review callback. Only the boolean `true` approves the exact step shown for review.
The runner copies and freezes a plain JSON plan before the first review. Objects
with accessors, cycles or non-JSON values are invalid. Validate tool-specific
inputs and recheck permissions at the point of application on the server.

Use `runAsync` when review, authorization or execution can be asynchronous.
It waits for each operation in order. A promise returned by a reviewer cannot
approve a synchronous `run`. A synchronous executor that unexpectedly returns
a promise may have started work. The runner reports failure and stops. It
cannot roll back effects already initiated.

```ts
const reviewed = new WorkflowRunner(step => applyOnServer(step), {
  authorize: step => checkCurrentPermission(step),
  stopOnRejection: true,
  audit: 'redacted',
});
const entries = await reviewed.runAsync(steps, step => showReviewDialog(step));
```

A rejected review or authorization check stops the run by default. A thrown
error, rejected promise or result with its own boolean data property
`ok: false` always marks the step as `failed` and stops both execution modes.
This includes a failed `ToolDispatcher.call` result passed through unchanged.
A bare `false` remains a valid result. The runner ignores inherited flags
and getters when checking `ok`.

By default both the returned entries and `getAudit()` include only a tool
name, status and null input. Restrict tool names to a fixed, non-sensitive
allowlist. A dispatcher failure uses a generic message even in a full audit.

To retain the previous full audit and continue after a rejection, opt in
explicitly. Only do this for independent steps and in an environment
authorized to handle raw inputs, rationale, results and error messages.

```ts
const independent = new WorkflowRunner(step => apply(step), {
  audit: 'full',
  stopOnRejection: false,
});
const fullAudit = independent.run(steps, step => reviewSynchronously(step));
```

### Other exports

- `inferCellType` / `inferColumnType` / `normalizeValue` / `detectDuplicateRows` — schema inference.
- `zScoreOutliers` / `iqrOutliers` / `detectColumnOutliers` (+ `mean`, `stddev`) — anomaly detection.
- `summarizeValues` / `translateValues` / `classifyValues` — bulk text operations.
- `inferRule` / `applyRule` (`FillRule`) — the deterministic fill primitives behind `smartFill`.
- `suggestRule` / `matchesSpec` / `fitRate` (`RuleSpec`) — rule generation.
- `withProvenance` (`Provenance`, `AICommand`) — attach model/usage provenance to AI-produced edits.

## License

The public release is [GPL-3.0-only](https://github.com/aipathjp/taible/blob/main/LICENSE)
as of version 1.0.0. AI-Path, Inc. may grant a named recipient separate
written terms for rights it can license. This package grants no such permission.
See the [notice](https://github.com/aipathjp/taible/blob/main/NOTICE) for the scope
of earlier licenses and third-party rights. Each archive includes a source
workspace and [build instructions](https://github.com/aipathjp/taible/blob/main/BUILD.md).
