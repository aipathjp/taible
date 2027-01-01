# @ai-path/tb-mcp

## 1.0.0

- The public release uses `GPL-3.0-only`. The package name is unchanged.
- `createGridTools(engine)` now exposes `get_cell` and `get_range` by default. Writes, evaluation and name definitions require explicit permission.
- Validate inputs, bound ranges, recheck authorization for each call and suppress raw handler errors by default. Formula tools require a trusted, isolated engine.

## 0.2.0 (2026-07-05)

- Renamed from `@ai-path/lattica-mcp` — the product is now **Taible**. No API changes; package name only.
