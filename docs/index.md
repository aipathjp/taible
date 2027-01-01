---
layout: home

hero:
  name: Taible
  text: Data grid & spreadsheet engine
  tagline: A clean-room, framework-agnostic grid released under GPL-3.0-only.
  actions:
    - theme: brand
      text: Get started
      link: /USAGE
    - theme: alt
      text: Run examples
      link: '#playground'
    - theme: alt
      text: Architecture
      link: /ARCHITECTURE
    - theme: alt
      text: View on GitHub
      link: https://github.com/aipathjp/taible

features:
  - title: Canvas-rendered body
    details: The cell body paints on a single HTML canvas, bypassing React reconciliation so hundreds of thousands of cells scroll smoothly.
  - title: Excel-compatible formula engine
    details: Clean-room lexer → Pratt parser → evaluator with an incremental dependency graph, topological recalculation, and #CYCLE! detection.
  - title: Realtime collaboration
    details: A tombstone-free LWW table CRDT converges deterministically; fractional indexing keeps row/column order stable across concurrent inserts.
  - title: XLSX / CSV interop
    details: RFC 4180 CSV/TSV, TSV + HTML clipboard, and a dependency-free XLSX export (stored-ZIP + CRC-32).
  - title: Multi-level grouping headers
    details: Flatten arbitrary header trees into renderable spans, with sort, filter, merge, search and conditional formatting in the headless controller.
  - title: AI & MCP ready
    details: Provider-agnostic NL→formula helpers and an MCP surface so agents can drive the grid programmatically.
  - title: Source included
    details: Taible 1.0.0 is licensed under GPL-3.0-only. Each npm package includes the source and instructions to rebuild it.
  - title: Strict, tested core
    details: TypeScript strict ESM monorepo with a 100% coverage gate on the published engine packages.
---

## Playground

Run the examples from this version of the source tree with Node.js 20 or newer and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter ./examples/playground dev --hostname 127.0.0.1
```

Open the [local playground](http://127.0.0.1:4310/) or one of these Japanese examples.

- [Project operations](http://127.0.0.1:4310/operations) — edit records, customize a group of tables and copy formatted values.
- [Sales analysis](http://127.0.0.1:4310/insights) — review a settings proposal, inspect a pivot chart and trace its source rows.
- [One million rows](http://127.0.0.1:4310/async) — load rows on demand and control a batch update.
- [File exchange](http://127.0.0.1:4310/export) — export a workbook and preview an XLSX file in the browser.

## Packages

Taible is a pnpm monorepo of focused, framework-agnostic packages:

- [`@ai-path/tb-core`](/packages/core) — engine: A1 coords, virtualization math, sparse data store, selection, command/undo, header flattening.
- [`@ai-path/tb-formula`](/packages/formula) — clean-room Excel-compatible formula engine with dynamic arrays.
- [`@ai-path/tb-react`](/packages/react) — React bindings: canvas grid, DOM editing overlay, grouping headers, `GridController`.
- [`@ai-path/tb-io`](/packages/io) — CSV/TSV, clipboard, dependency-free XLSX export.
- [`@ai-path/tb-data`](/packages/data) — data layer utilities.
- [`@ai-path/tb-collab`](/packages/collab) — realtime LWW CRDT, fractional indexing, presence, transport abstraction.
- [`@ai-path/tb-ai`](/packages/ai) — provider-agnostic AI helpers (NL→formula).
- [`@ai-path/tb-mcp`](/packages/mcp) — Model Context Protocol surface for agent-driven grids.
