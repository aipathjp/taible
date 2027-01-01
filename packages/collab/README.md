# @ai-path/tb-collab

Realtime collaboration primitives for Taible. It provides a last-writer-wins
CRDT for cell values (`TableDocument`), a presence registry for remote cursors
and selections, a transport abstraction with an in-memory implementation for
tests and local demos, and `CollabSession` which wires them together into the
single object a UI layer talks to. Fractional order keys (`keyBetween`) support
stable ordering of inserted rows/columns.

## Install

```sh
pnpm add @ai-path/tb-collab@1
```

## API overview

### CollabSession + InMemoryNetwork

A `CollabSession` applies and broadcasts local edits and merges remote ones. The
`InMemoryNetwork` connects multiple sessions in-process — ideal for tests.

```ts
import { CollabSession, InMemoryNetwork } from '@ai-path/tb-collab';

const network = new InMemoryNetwork();
const alice = new CollabSession('alice', network.connect(), { name: 'Alice', color: '#e11' });
const bob = new CollabSession('bob', network.connect(), { name: 'Bob' });

alice.setCell('A1', 'hello');
bob.doc.get('A1'); // 'hello' — replicated through the network

alice.updatePresence({ active: { row: 1, col: 1 } });
alice.leave();
bob.leave();
```

### Session policy and migration to 1.0

The unscoped form above still supports a dedicated, trusted, single-document
channel. It accepts only unscoped messages. For a named document, give every
participant the same `documentId`. Both missing and mismatched IDs are rejected.
A named channel never falls back to unscoped messages.

```ts
const network = new InMemoryNetwork();
const readers = new Set(['alice', 'bob']);
const writers = new Set(['alice']);
function join(localSite: string) {
  return new CollabSession(localSite, network.connect(), {
    documentId: 'orders',
    authorize({ site, message }) {
      // Validate both the local viewer and the origin of each message.
      return readers.has(localSite) && readers.has(site) &&
        (message.type !== 'op' || writers.has(site));
    },
  });
}

const alice = join('alice');
const bob = join('bob');
alice.setCell('A1', 42);
bob.doc.get('A1'); // 42
writers.delete('alice');
// alice.setCell('A1', 43) now throws before sending or applying the edit.
alice.leave();
bob.leave();
```

- `authorize({ direction, site, documentId, message })` runs synchronously on
  each validated message in both directions (`send` and `receive`). The request
  and message are immutable copies. Return exactly `true` to allow the action.
  Exceptions and promises deny access. Without a callback the session trusts
  the participants on the matching channel. A document ID routes messages and
  grants no confidentiality on a shared transport.
- Invalid, self-originating, mismatched or denied inbound messages leave the
  clock, document and presence unchanged. Denied local edits throw. A successful
  synchronous send precedes the local update. It does not acknowledge storage
  or delivery. `leave()` stops further activity even if sending the notice
  throws or permission has been revoked. A transport owner must separately
  close any resources it owns and expire stale peer presence.
- Use `session.setCell()` and `session.updatePresence()` for writes. In 1.0
  `session.doc` and `session.presence` are read-only views for queries and
  subscriptions. Replace direct mutations such as `session.doc.setLocal()`.
  Standalone `TableDocument` and `PresenceRegistry` remain mutable for trusted
  applications and do not perform session authorization.

**At the relay**, authenticate participants, bind each sender to a unique
site and document, recheck current read/write access on every action and
disconnect revoked sessions. Isolate subscriptions before delivering any data.
Treat client-supplied sites, names and IDs as claims. Enforce payload size and
nesting before parsing, per-time-window quotas, document size and participant
limits. Restrict keys and coordinates to the application's accessible range.
The in-process bus forwards to every connected peer and provides no isolation
against a raw subscriber. On revocation, discard any previously visible data
that the local application should no longer retain.

**Wire format.** Use plain JSON objects with only the declared properties.
Identifiers and names are 1–128 UTF-16 code units, keys 1–256, without leading
or trailing whitespace, control characters or reserved prototype keys.
Cell values are null, booleans, finite numbers or text up to 32,767 code units.
Text permits tabs and line breaks. A Lamport clock must be a positive safe
integer at most 1,000,000 ticks ahead of the local clock. Reconcile larger
gaps through an authenticated resync. Presence accepts an optional display
name, hex color (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`), active cell and
selection. Both coordinates are integers from 0 through 2,147,483,647.

### TableDocument (CRDT)

`TableDocument` is a self-contained LWW cell store. `setLocal` produces a
`CellOp` to broadcast; `applyRemote` merges an incoming op; `merge` folds in
another document's ops.

```ts
import { TableDocument } from '@ai-path/tb-collab';

const doc = new TableDocument('site-1');
const op = doc.setLocal('A1', 42);
doc.get('A1');     // 42
doc.snapshot();    // { A1: 42 }

const other = new TableDocument('site-2');
other.applyRemote(op);
```

### Presence

```ts
import { PresenceRegistry, type PresenceState } from '@ai-path/tb-collab';

const presence = new PresenceRegistry();
const state: PresenceState = { site: 'bob', name: 'Bob', active: { row: 2, col: 2 } };
presence.set(state);
presence.remove('bob');
```

### Order keys

`keyBetween` / `keysBetween` generate fractional-index strings for ordering
inserted items; `isOrderKey` validates them.

```ts
import { keyBetween } from '@ai-path/tb-collab';

const k = keyBetween(null, null);  // first key
const k2 = keyBetween(k, null);    // sorts after k
```

To bridge a real backend, implement the `CollabTransport` interface
(`send` + `subscribe`) and pass it to `CollabSession` in place of the in-memory
transport.

## License

The public release is [GPL-3.0-only](https://github.com/aipathjp/taible/blob/main/LICENSE)
as of version 1.0.0. AI-Path, Inc. may grant a named recipient separate
written terms for rights it can license. This package grants no such permission.
See the [notice](https://github.com/aipathjp/taible/blob/main/NOTICE) for the scope
of earlier licenses and third-party rights. Each archive includes a source
workspace and [build instructions](https://github.com/aipathjp/taible/blob/main/BUILD.md).
