# @ai-path/tb-collab

## 1.0.0

- The public release uses `GPL-3.0-only`. The package name is unchanged.
- Validate document scope, messages, presence and clocks before applying changes. Use `authorize` to check the current sender and receiver permissions.
- Use `CollabSession` methods for writes and its read-only views for queries. `leave()` closes local and remote activity.
- Unscoped sessions still work on a dedicated trusted channel. Named sessions require an exact document match.

## 0.2.0 (2026-07-05)

- Renamed from `@ai-path/lattica-collab` — the product is now **Taible**. No API changes; package name only.
