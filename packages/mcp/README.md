# @ai-path/tb-mcp

Exposes a Taible grid to AI agents as a transport-agnostic tool registry. Each
`GridTool` bundles a stable name, a description, a JSON-schema input definition,
and a synchronous handler over a `@ai-path/tb-formula` `SheetEngine` — the handlers
know nothing about MCP wire framing or networking. The `ToolDispatcher` wraps a
tool list with name lookup and a uniform `{ ok, output | error }` result, so a
thin MCP server (or any agent loop) can marshal calls without bespoke glue.

## Install

```sh
pnpm add @ai-path/tb-mcp@1 @ai-path/tb-formula@1
```

## Read-only by default

`createGridTools(engine)` registers only `get_cell` and `get_range`. Each handler
accepts a plain record and checks all fields before touching the engine. All
addresses are zero-based. `get_cell` returns the formatted engine value and
`get_range` returns a matrix of strings.

```ts
import { SheetEngine } from '@ai-path/tb-formula';
import { createGridTools, ToolDispatcher } from '@ai-path/tb-mcp';

const engine = new SheetEngine();
engine.setContent({ row: 0, col: 0 }, 42);
const reader = new ToolDispatcher(createGridTools(engine));
reader.list().map(tool => tool.name); // ['get_cell', 'get_range']
reader.has('set_cell'); // false
reader.call('get_cell', { row: 0, col: 0 }); // { ok: true, output: { value: '42' } }
```

## Per-call authorization

Choose the engine and policy on the authenticated server. Create separate
engines for each organization and data scope. A permitted cell may already
contain the result of a formula referring to other data. Include only results
the caller may see. Address bounds alone cannot isolate those dependencies.

```ts
const permissions = new Set(['read', 'edit']);
const tools = createGridTools(engine, {
  allow: ['get_cell', 'get_range', 'set_cell'],
  bounds: { startRow: 0, startCol: 0, endRow: 9, endCol: 2 },
  maxRangeCells: 12,
  maxTextLength: 200,
  maxOutputLength: 2000,
  authorize: request => request.name === 'set_cell'
    ? permissions.has('edit') && request.input.col === 1
    : permissions.has('read'),
});
const dispatcher = new ToolDispatcher(tools);
dispatcher.call('set_cell', { row: 0, col: 1, content: 7 }); // allowed
permissions.delete('edit');
dispatcher.call('set_cell', { row: 0, col: 1, content: 8 }); // denied
```

`allow` replaces the default list. Use `[]` to disable all operations. Static
grants, inclusive bounds and limits are copied at creation. Use `authorize`
to check current permission and any required user approval on every invocation.
It receives a frozen `GridToolRequest` with a tool name and its validated input.
Only synchronous `true` grants access. If authorization requires an asynchronous
lookup, resolve it on the server before creating a request-specific registry.

A direct handler and a dispatched call use the same checks. A failed direct
handler throws a sanitized error. `call` returns `{ ok: false, error }` and omits
untrusted exception text. A tool list describes the static grants and never
substitutes for a call-time check.

## Migration from 0.x

Explicitly opt into writes with `set_cell`. This permits literals only. The
engine also supports formulas which can read other cells, spill into neighboring
addresses and reference named ranges. Only enable them in a separate, trusted
engine whose entire contents and formula authors are trusted for this caller.

To restore the previous set of operations for such an engine, grant all five
tool names and opt into full-engine formulas. Supply your own approval check
when operations require human review.

```ts
const trusted = createGridTools(engine, {
  allow: ['get_cell', 'set_cell', 'get_range', 'evaluate', 'define_name'],
  formulas: 'full-engine',
  authorize: request => checkCurrentApproval(request),
});
```

`formulas: 'full-engine'` cannot be combined with `bounds`. Without it, formula
writes are rejected, and listing `evaluate` or `define_name` is a configuration
error. The tool budgets below constrain direct calls. Enforce rate limits,
request sizes and formula execution budgets separately on the server.

## Limits

All optional budgets take positive safe integers up to the indicated ceiling.

| Option | Default and maximum |
| --- | --- |
| `maxRangeCells` | 100,000 cells per `get_range` |
| `maxTextLength` | 32,767 UTF-16 code units per string input |
| `maxOutputLength` | 1,000,000 UTF-16 code units across displayed values per result |

Formulas have a separate ceiling of 8,192 code units and defined names have a
ceiling of 255. The lower applicable limit wins. Oversized results fail as a
whole. `MAX_RANGE_CELLS`, `MAX_TEXT_LENGTH` and `MAX_OUTPUT_LENGTH` expose the defaults.
`GridToolPolicy`, `GridToolName`, `GridToolBounds` and `GridToolRequest` describe
the policy. `GridTool`, `ToolCallResult` and `formatValue` remain available.

## License

The public release is [GPL-3.0-only](https://github.com/aipathjp/taible/blob/main/LICENSE)
as of version 1.0.0. AI-Path, Inc. may grant a named recipient separate
written terms for rights it can license. This package grants no such permission.
See the [notice](https://github.com/aipathjp/taible/blob/main/NOTICE) for the scope
of earlier licenses and third-party rights. Each archive includes a source
workspace and [build instructions](https://github.com/aipathjp/taible/blob/main/BUILD.md).
