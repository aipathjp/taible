# Taible

Taible is a React data grid with a headless spreadsheet engine. Use it for
editable records, grouped reports, formula sheets or a window onto a large
server-side result. Cells are drawn on canvas. Headers, editors, controls
and printable tables use the DOM.

**Moving to 1.0?** The public license is [GPL-3.0-only](LICENSE) for this
version. The `@ai-path/tb-*` package names and `LatticaGrid` remain available.
Clipboard operations now use displayed values by default. Review the
[migration guide](docs/USAGE.md#upgrading-from-0x) before upgrading.

**[導入企業向け日本語ガイド](docs/guides/ja/1.0/)** では、1.0 の変更点と操作例、移行手順、受け入れ確認表を PDF と HTML で提供しています。

## Quick start

In an application with React and React DOM 18 or newer, install the packages
you import directly. Keep the Taible packages on the same release.

```sh
pnpm add @ai-path/tb-react@1 @ai-path/tb-core@1
```

```tsx
'use client';
import type { ColumnNode } from '@ai-path/tb-core';
import { LatticaGrid, useGridController } from '@ai-path/tb-react';

const columns: ColumnNode[] = [
  { field: 'code', headerName: 'Code', type: 'text', preserveText: true },
  { headerName: 'Order', children: [
    { field: 'due', headerName: 'Due', type: 'date' },
    { field: 'amount', headerName: 'Amount', type: 'number', format: '#,##0' },
  ] },
];
const rows = [
  { code: '007', due: '2027-02-03', amount: 1250 },
  { code: '012', due: '2027-01-14', amount: 840 },
];

export default function Orders() {
  const controller = useGridController({ rowCount: 0, colCount: 0, formulaPolicy: 'literal' });
  return <LatticaGrid controller={controller} rows={rows} columns={columns}
    width={680} bodyScroll={{ maxVisibleRows: 8 }}
    columnSizing={{ rules: { code: 'code', due: 'date', amount: 'amount' } }} />;
}
```

Open a column menu with its triangle or **Alt + Down**. Select dates by year,
month or day, combine two conditions, or set several sort priorities. Copy a
formatted amount into a spreadsheet with **Ctrl+C** or **⌘C**. The code
column preserves leading zeros in Taible.

Use stable references for `rows` and `columns`. A replacement `rows` array
reloads the controller and clears undo history. Persist approved edits in the
host application and check permissions again at the write boundary.

## Choose a component

| Need | Start with |
| --- | --- |
| One editable table with frozen headings and summaries | `LatticaGrid` or its alias `TaibleGrid` |
| Selection by persistent record ID and an action rail | `TaibleTable` with `rowControls` |
| Titled panels with independent selections and filters | `TaibleGroup` with `wrap`, `joined`, `stack` or `tabs` |
| A design picker and saved presentation settings | `TaibleDesignPanel`, `serializeDesign` and `deserializeDesign` |
| A read-only view over server-side blocks | `TaibleAsyncGrid` and `AsyncRowModel` |
| A reviewable proposal or drill-down report | `previewTableProposal` and `analyzeTable` |

[Usage and migration](docs/USAGE.md) includes examples for all eight packages.
See [AGENTS.md](AGENTS.md) for integration conventions and [the change
history](docs/PROGRESS.md) for release notes.

## Packages

| Package | Description | Runtime deps |
|---------|-------------|--------------|
| [`@ai-path/tb-core`](packages/core) | Framework-agnostic engine: A1 coords, virtualization math, sparse data store, selection, command/undo, multi-level header flattening, typed emitter | **none** |
| [`@ai-path/tb-formula`](packages/formula) | Clean-room Excel-compatible formula engine: lexer → Pratt parser → evaluator + incremental dependency graph (`#CYCLE!` detection), 150 functions, dynamic-array spill, LAMBDA, structured references | core |
| [`@ai-path/tb-data`](packages/data) | Index mapping, sort and filter models, nested rows and lazy block loading | core |
| [`@ai-path/tb-react`](packages/react) | `LatticaGrid`, `TaibleTable`, IME-aware editing, grouping headers and `GridController` | core, data, formula and React peers |
| [`@ai-path/tb-io`](packages/io) | CSV/TSV (RFC 4180), clipboard (TSV + HTML), dependency-free XLSX export (stored-ZIP + CRC-32) | core |
| [`@ai-path/tb-collab`](packages/collab) | Realtime: LWW table CRDT, fractional indexing for stable row/col order, presence, transport abstraction | core |
| [`@ai-path/tb-ai`](packages/ai) | Provider-independent helpers for formulas, table operations and analysis | core, data, formula |
| [`@ai-path/tb-mcp`](packages/mcp) | Grid tool registry and dispatcher | formula |

## Run the examples

```sh
pnpm install --frozen-lockfile
pnpm run build
node examples/playground/verify-consumption.mjs
pnpm --filter ./examples/playground dev
```

Open the local playground at `http://localhost:4310`. Try `/operations` for
grouped headings and row controls, `/reports` for linked and printable tables,
`/entry` for detailed paste review, `/insights` for analysis and `/async` for
block loading. The development server enables `/records` for save, conflict
and recovery workflows and `/review` for approval, budget and permission
checks. Production builds show read-only versions of these two examples.
The [build guide](BUILD.md) covers archive integrity and compatibility checks.

Run `pnpm exec vitest run --coverage`, `pnpm run lint`, `pnpm run typecheck`
and `pnpm run docs:build` before submitting changes. The library's coverage
thresholds apply to the package sources selected in `vitest.config.ts`.
Browser tests, examples, documentation and packaging checks run separately.

## License

Taible 1.0.0 is offered under the [GNU General Public License, version 3 only](LICENSE)
(`GPL-3.0-only`). Without an independent written agreement, this is the only
license offered for the release as a whole.

AI-Path, Inc. may expressly license a specific recipient in writing to
distribute covered software without providing source code. Such a license
extends only to the works, uses and recipients it names and the rights
AI-Path, Inc. can grant. This README and the public distribution grant no
such permission. Third-party rights and obligations remain in effect.

The [notice](NOTICE) explains the [original MIT terms](LICENSES/legacy-MIT.txt)
for earlier versions and portions released under them. Those terms do not
extend to new code in 1.0.0. See [BUILD.md](BUILD.md) for instructions on
rebuilding from a checkout or the source included in an npm archive.
