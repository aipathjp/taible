# Taible usage guide

Use the React grid for editable records, the headless packages for calculations
and file conversion, or both. The examples target the public 1.0.0 API.

## Upgrading from 0.x

[導入企業向け日本語ガイド](https://github.com/aipathjp/taible/tree/main/docs/guides/ja/1.0) から、操作例と移行手順、受け入れ確認表をダウンロードできます。

1. Review the [public license](https://github.com/aipathjp/taible/blob/main/LICENSE)
   and [notice](https://github.com/aipathjp/taible/blob/main/NOTICE). The public
   release uses `GPL-3.0-only`. Earlier MIT terms continue to apply to the
   portions they covered. A separate license requires express written permission
   and applies only to the rights and recipients it covers.
2. Upgrade the Taible packages together. Imports remain `@ai-path/tb-*`.
   Existing `LatticaGrid` components and `lattica-*` DOM identifiers are
   retained. `TaibleGrid` is an alias of `LatticaGrid`.
3. Check formatted numbers, text codes, translated labels, merged cells
   and formulas in clipboard workflows. The default is now `display`.
   Opt into `edit` only for trusted exchanges of original input.
4. Choose a formula policy before loading records. The default is `allow`.
   Use `literal` for untrusted input. Enforce access in the application
   before delivering data and again at each protected operation.
5. Check all automation and collaboration paths. Workflows require explicit
   approval, stop on rejection and redact audit details by default.
   Grid tools start read-only. Keep shared sessions on the same document ID
   and use the session methods for writes.
6. Check when your app [replaces records](#replace-records-or-resize-the-view).
   Save pending edits first. Formulas in a new dataset can no longer read
   cells left outside the previous view.

### Check and roll back a staged upgrade

Resolve the packages together and retain the earlier lockfile. Keep one
controller per table while a user edits. Finish composition and confirm that
pending writes have receipts before switching versions. Keep old and new
presentation settings under separate keys. Reuse row IDs and field names,
and reload authorized rows from storage after a switch in either direction.

For a host that still accepts the previous release, detect new operations
before enabling their controls. A missing review API should disable reviewed
paste. Falling through to the old immediate paste path bypasses review.

```ts
import type { GridController } from '@ai-path/tb-react';

export function supportsReviewedPaste(grid: GridController) {
  return typeof grid.planPaste === 'function' && typeof grid.applyPastePlan === 'function';
}
```

The [archive comparison](https://github.com/aipathjp/taible/blob/main/BUILD.md)
checks public import names, ESM and CommonJS consumers, TypeScript contracts,
SSR, edited formulas, filters and the clipboard default. Test your own editor,
localized labels and persistence adapters with both sets of packages before
switching a production application.

## Install

Install only what you import. React views require React and React DOM 18 or
newer. The examples below span all eight packages.

```sh
pnpm add @ai-path/tb-react@1 @ai-path/tb-core@1 @ai-path/tb-data@1 @ai-path/tb-formula@1
pnpm add @ai-path/tb-io@1 @ai-path/tb-ai@1 @ai-path/tb-collab@1 @ai-path/tb-mcp@1
```

For a local tour, install workspace dependencies with
`pnpm install --frozen-lockfile`, run `pnpm run build` and start
`pnpm --filter ./examples/playground dev --hostname 127.0.0.1`.
Open `http://127.0.0.1:4310`. To inspect an optimized build, stop the
development server, run `pnpm --filter ./examples/playground build` and then
`pnpm --filter ./examples/playground start --hostname 127.0.0.1`.

| Route | What to try | Availability |
| --- | --- | --- |
| `/entry`, `/operations`, `/reports` | Paste review, grouped tables and synchronized reports | Development and built app |
| `/insights`, `/export` | Analysis and file output | Development and built app |
| `/settings` | Import appearance, compare readings and reconcile a query | Local comparison works in the browser. Server comparison requires loopback HTTP. |
| `/async` | Remote windows, shared limits and verified totals | The generated examples run in the browser. Server totals require loopback HTTP. |
| `/records`, `/review` | Record saving and reviewed changes | Local development sessions only. Built pages are read-only. |

The sample routes use synthetic data. On loopback HTTP, `/settings` can
compare the local result with `POST /api/settings-query`. In `/async`, opt
into `GET /api/async-report` to fetch a page and verify its totals.
These checks run in both local development and locally served builds.

Temporary development sessions end
on expiry, explicit closure or server restart. For an application, supply
an authenticated data source and durable storage for writes and approvals.

## An editable grid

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

Keep `rows` and `columns` stable across unrelated renders. Creating a new
`rows` array on every render reloads the sheet and discards the active draft.
With the same controller and `rows`, changing a heading or width keeps the
records in place. Changing leaf field bindings or `preserveText` reloads them.
Use `onCellCommit` to persist edits in the host. Avoid mutating the controller
while rendering React. A client component can use the grid in a server-rendered
application without disabling SSR.

Cell access, selection and query operations use visual positions after moves,
sorting and filtering. Use `getPhysicalRow` and `getPhysicalCol` to resolve
storage positions. Row keys, formula coordinates, `cellMeta` and `displayValue`
relate to physical records. Use a stable application key for delayed actions.

### Replace records or resize the view

| Intent | Operation | Effect |
| --- | --- | --- |
| Start with columns and no records | `setRecords([], fields)` | Sets the column count and binds fields for the first `insertRow`. |
| Load a new dataset | `setRecords(records, fields)` or `setData(matrix)` | Removes all previous cells, including formulas and array results beyond the new dimensions. |
| Load into a fixed shape | Pass `{ resize: false }` to either loader | Keeps the dimensions, clips incoming data to fit and discards all previous cells. |
| Temporarily shrink or expand the grid | `setRowCount(n)` or `setColCount(n)` | Retains stored values outside the view. Formulas can still read them. |

A full load cancels the editor and pending paste review, clears undo and
redo, and removes comments, sparklines, search matches, validation results
and expanded details. It emits no `cellcommit`. The same engine keeps its
names, tables and formula policy. Review the retained locks, masks,
validation rules and layout when changing schemas.

## Editing and formulas

```ts
import { SheetEngine } from '@ai-path/tb-formula';

const cell = { row: 0, col: 0 };
const imported = new SheetEngine({ formulaPolicy: 'literal' });
imported.setContent(cell, '=1+2');
imported.getValue(cell); // '=1+2'

const trusted = new SheetEngine();
trusted.setContent(cell, 10);
trusted.setContent({ row: 1, col: 0 }, '=A1*2');
trusted.getValue({ row: 1, col: 0 }); // 20
```

`formulaPolicy` governs incoming cell content. Explicit `evaluateFormula` and
`defineName` calls remain available. Keep those APIs in a trusted scope.
A formula can read other cells in its engine. Provide only data that the
intended viewer may access.

The engine stores plain values without formula state. An independent
write skips recalculation when no formula reads the cell and no array
uses it as a target.

On a trusted sheet, `=SEQUENCE(1,2)` in A1 spills 2 into an empty B1.
An occupied B1 blocks the array with `#SPILL!`. Replacing a successful
array in A1 with a number frees B1, so `=B1+10` in C1 changes from 12
to 10. `setContent` reports the written address and changed results.
Array slots that keep the same value and owner are omitted.

Formulas in a circular reference return `#CYCLE!`. Formulas outside the
loop still run. For example, if A1 refers to itself, `=IFERROR(A1,0)` in
B1 returns 0. Putting `IFERROR` inside the loop cannot resolve it.

- Edit with `beginEdit`, `updateDraft`, `commitEdit` and `cancelEdit`.
  Use `imeSafeInput` for composition from a focused cell. A grid ref exposes
  `commitEditing()` and `cancelEditing()` before opening a dialog.
- For a detail dialog, move focus to the dialog in `onCellClick` or call
  `event.preventDefault()` there to stop grid focus and drag initiation.
  An actionable link still fires `onCellAction`. Choose one handler to open
  it. Moving the pointer after dismissal leaves the selection in place.
- Set a leaf type such as `number`, `date`, `time`, `elapsed`, `dropdown` or
  `link`. Use a format such as `#,##0.00` on numeric columns and
  `overflowTooltip` for clipped labels. Enable `wrap` for multi-line text.
  After changing widths or fonts, call
  `controller.autoSizeRows({ measure, font, lineHeight, rows })` with the
  affected visual row indices. Omit `rows` to measure the whole view.
- Customize display rules with `controller.conditionalFormat.addRule`,
  `setDataBar` or `setIconSet`. Use `runSearch` to search displayed values.
  `fillTo` extends a selection and `undoLast` reverses an undoable edit.

## Copying and pasting with a spreadsheet

The default `clipboardMode="display"` reads the displayed label, including
number formats and `displayValue` overrides. A formula showing `1,250` copies
as `1,250`. Merged cells contribute their label only at the anchor. Placeholders
and hidden backing fields are not added to the copied text.

- `controller.copySelection()` returns a matrix of strings before escaping.
  Use `toClipboardText` or `toClipboardHtml` for spreadsheet output. These
  serializers and the grid protect formula-like labels with an apostrophe,
  leaving ordinary signed numbers and percentages intact.
- A grid copy event normally provides both TSV and HTML. It sends only TSV
  if a cell contains a tab, a line break, consecutive spaces or spaces at
  either end. Display mode also uses TSV alone for numbers, numeric codes
  and common date or time formats. Fields containing tabs, quotes or line
  breaks are quoted to keep each value in one cell.
- Before pasting, format the destination range as **Text** in Excel or
  **Plain text** in Google Sheets. The receiving app controls type detection
  and may still reinterpret values such as `00053`, `0.00` or `-87.50`.
- `parseClipboard` prefers plain TSV. HTML is a fallback unless the caller
  chooses `{ prefer: 'html' }`. Pasting skips read-only cells, covered cells
  and unchanged displayed values, preserving their underlying formulas.
- The default formula engine rejects a leading `=` during display paste.
  With `formulaPolicy: 'literal'`, a text cell can store it literally.
  `clipboardMode="edit"` uses the original edit text and permits formula input
  on a formula-enabled controller. Restrict this mode to trusted transfers.
- Set `preserveText: true` for codes. A spreadsheet may still infer types
  when opening TSV or CSV. Use an XLSX string cell to preserve leading zeros
  in a file. Display text can lose hidden precision or map to more than one
  stored value. Provide a column parser for unambiguous reverse conversion.

```ts
import type { ColumnNode } from '@ai-path/tb-core';
import { parseClipboard, toClipboardText } from '@ai-path/tb-io';

const labels = new Map([['Open', 'O'], ['Done', 'D']]);
const status: ColumnNode = {
  field: 'status', headerName: 'Status', type: 'text', preserveText: true,
  parsePaste: text => text === '' ? '' : labels.get(text) ?? null,
};
const text = toClipboardText([['Open', '1,250']]);
const cells = parseClipboard({ text });
```

Pair this column with a display mapping from `O` and `D` to their labels.
In `parsePaste`, `null` rejects an unknown label and `''` deliberately clears
the cell. The second argument includes both visual and physical coordinates.
Display paste starts at the selection's top left. Edit paste starts at the
active cell.

The default clipboard limits are 100,000 rows, 16,384 columns, 250,000 cells,
65,536 characters per cell and 4,000,000 total characters. Tighten
`clipboardLimits` for a grid and handle `onClipboardError` without logging
cell contents.

### Limit output by column

Use `copyPolicy` on each leaf definition to cap what a grid transfer can
include. The table's display mode stays in effect even if a column permits
more. Edit mode can expose a formula when no column policy is specified.

| Policy | Behavior |
| --- | --- |
| `display` | At most the displayed label, including a display override |
| `plainValue` | In edit mode, the computed scalar instead of the formula |
| `formula` | Permit original edit text in explicit edit mode |
| `noCopy` | Show the column and block copying a range containing it |
| `redact` | Mask output as `•••` and exclude the column from summaries |
| `deny` | Suppress presentation and block copying the range |

Treat these rules as output controls. The controller and sheet engine still
hold the underlying data. Project authorized fields on the server before
loading the grid, and check each export and print request separately.

### Review a paste before saving

Pass `onPastePreview` to receive a matrix from the grid and start a plan.
Keep the plan in memory. Render its cells as text, show warnings, and resolve
ambiguous choices by the option index returned for that cell.

```ts
import type { GridController, PasteCorrection } from '@ai-path/tb-react';

export async function reviewPaste(grid: GridController, matrix: string[][]) {
  let plan = await grid.planPaste(matrix, { blank: 'skip' });
  return {
    initial: plan.cells,
    async correct(changes: PasteCorrection[]) {
      plan = await grid.retryPaste(plan, changes);
      return plan.cells;
    },
    confirm(acceptWarnings: boolean) {
      return grid.applyPastePlan(plan, { acceptWarnings });
    },
    cancel() { grid.cancelPastePlan(); },
  };
}
```

Only call `confirm` after approval. A `blocked` plan needs corrections or a
warning decision. On `stale` or `aborted`, re-read the destination. Use
`partial: true` for an explicit partial import and `retryPaste(plan)` to
review the remainder. A column `codec`, `review` or `emptyValue` requires
this reviewed path for user writes. Choose `blank: 'clear'` deliberately.
An empty string, numeric zero and null can represent different business values.

`applyPastePlan` applies changes to the controller. Persist them separately.
For an atomic import use a draft controller and check every key, revision,
value and permission in one storage transaction. For per-row saves, retain
each operation ID and reconcile unknown results before retrying. The
`/records` example demonstrates both policies. For already validated sparse
changes, `applyCellPatches` reports progress and remaining work. Earlier
chunks stay applied if a later chunk fails or is cancelled.

## Grouped reports, row actions and design

Use one controller per table and a stable ID per panel. Choose `wrap` to
flow into another line, `joined` for a horizontal strip, `stack` for a
vertical list, or `tabs` to show one panel at a time. For a single table
with selection or actions, pass the same `rowControls` to `TaibleTable`.

```tsx
'use client';
import { useState } from 'react';
import type { ColumnNode } from '@ai-path/tb-core';
import {
  TaibleDesignPanel, TaibleGroup, useGridController, type GridDesign, type RowKey,
} from '@ai-path/tb-react';

const columns: ColumnNode[] = [
  { field: 'code', headerName: 'Code', preserveText: true, editable: false },
  { field: 'amount', headerName: 'Amount', type: 'number', format: '#,##0' },
];
const pending = [{ code: '007', amount: 1250 }, { code: '012', amount: 840 }];
const complete = [{ code: '017', amount: 500 }];
const options = { rowCount: 0, colCount: 0, formulaPolicy: 'literal' } as const;

export default function Report({ open }: { open: (id: RowKey) => void }) {
  const left = useGridController(options);
  const right = useGridController(options);
  const [selectedKeys, onChange] = useState<Set<RowKey>>(new Set());
  const [design, setDesign] = useState<GridDesign>({
    template: 'liquidGlass', mode: 'system', density: 'comfortable',
    borderRadius: 12, verticalAlign: 'middle', cellPadding: { left: 10, bottom: 2 },
  });
  return <>
    <TaibleDesignPanel design={design} onChange={setDesign} />
    <TaibleGroup title="Orders" layout="wrap" design={design}
      bodyScroll={{ maxVisibleRows: 8, maxHeight: 320 }}
      tables={[
        {
          id: 'pending', title: 'Pending', controller: left, rows: pending, columns,
          summaryRows: [{ label: 'Total', cells: { amount: 'sum' } }],
          rowControls: {
            keys: pending.map(item => item.code),
            selection: { selectedKeys, onChange, isSelectable: t => t.key !== '012' },
            actions: [{ id: 'view', label: 'View', onRequest: t => open(t.key) }],
          },
        },
        { id: 'done', title: 'Complete', controller: right, rows: complete, columns },
      ]} />
  </>;
}
```

- `bodyScroll` is opt-in. Use positive integer `maxVisibleRows` or
  `maxHeight` in CSS pixels, or both. The smaller limit wins, with room for
  frozen data rows and the first scrolling row. The cap excludes the
  heading and summary bands. A table can override the group or opt out with
  `bodyScroll: false`. For short reports `autoHeight` can then show all rows.
  Printing includes all panels, even inactive tabs. `printMaxRows` defaults
  to 500 per table and reports omissions.
- Supply one unique key per physical record, including filtered-out rows.
  The header checkbox changes only visible selectable rows and keeps
  selections outside the filter. Action callbacks request work from the
  application. Check the current record and permissions by key before
  confirming and executing any destructive operation.
- `TaibleDesignPanel` edits controlled `GridDesign` values. Choose a template
  with `designTemplates`, then tune density, font, rules, accent, header
  levels, corner radius (0–32 px), vertical alignment and padding per edge
  (0–256 px). Each edge inherits independently from theme to column to cell.
  Zero is valid. `reduceTransparency: true` requests an opaque surface.
  Save design JSON with `serializeDesign` and validate it with `deserializeDesign`.
  For a single grid, pass the result of `useDesignTheme(design)` as `theme`.
- `columnSizing.rules` accepts a stable leaf ID or field and presets
  `code`, `name`, `date`, `amount`, `status`, `choice`, `note`, `checkbox` and
  `action`. Use pixel or `em` sizes with minimums, maximums and weights.
  Manual widths take priority. When minimum widths exceed the viewport,
  users can scroll horizontally.

### Totals for filtered rows

`aggregateColumn` and built-in `summaryRows` rules use computed values in
visual order, including rows outside the viewport. The grid can reuse
`sum`, `avg`, `count`, `min`, `max` and `median` results while the column and
view stay unchanged. Edits invalidate affected columns, including changes
from formulas and arrays. A reload, view change or formula replacement
can require a wider rescan.

Built-in footers apply the column's number format. A custom summary
function receives a fresh array on each read and returns the final text.
Masked columns have blank footers.

Color scales, data bars and icon sets use finite numbers from the entire
physical column, including filtered-out rows. A filter can change a total
while leaving the scale of the remaining bars unchanged.

### Review and restore a table's appearance

Version 2 stores appearance, layout, column roles and copy options. Keep
filters, data, AI requests, permissions and endpoints outside this document.
Use stable field IDs from the current authorized schema. `/settings` accepts
`code`, `name`, `reading`, `rawDate`, `day`, `state`, `amount` and `count`.
These are the displayed fields across its detail and summary tables. Its
query uses the source field `date` for both date displays.

Taible applies product defaults, then organization, screen, table and
personal overrides in that order. `sources` identifies the contributing layer
for each setting. A later layer inherits omitted settings. Padding merges by
side and column roles by field ID. Importing a file **replaces the personal
layer**. Omitting a previous personal override restores the inherited value.
Use the same policy for a reviewed AI suggestion after projecting only the
approved appearance fields.

```ts
import {
  previewTablePreferences, resolveTablePreferences, restoreTablePreferences,
  serializeTablePreferences, tablePreferenceKey,
  type PreferencePolicy, type TablePreferences,
} from '@ai-path/tb-react';

export const policy: PreferencePolicy = {
  scope: {
    tenant: 'north', user: 'u7', screen: 'receipts', table: 'daily',
    schemaVersion: '3', permissionVersion: '6',
  },
  columns: ['code', 'name', 'amount'],
  organization: { fontSize: 14 }, locked: ['fontSize'],
  screen: { template: 'ledger' }, table: { maxVisibleRows: 8 },
  maxFontSize: 18, maxVisibleRows: 40,
};

export function reviewAppearance(storage: Storage, fileText: string) {
  const key = tablePreferenceKey(policy.scope);
  const original = storage.getItem(key);
  const before = restoreTablePreferences(policy, original);
  const review = previewTablePreferences(fileText, policy, before.personal);
  return {
    discarded: before.discarded,
    changes: review.changes,
    decide(approved: boolean, live: PreferencePolicy, current: TablePreferences) {
      const next = review.confirm(approved, live, current);
      if (!next) return null;
      if (storage.getItem(key) !== original) throw new Error('Review again');
      const resolved = resolveTablePreferences(live, next);
      storage.setItem(resolved.key, serializeTablePreferences(next, live.columns, live.scope));
      return resolved.presentation;
    },
  };
}

export const portable = serializeTablePreferences({
  density: 'compact', columnRoles: [{ column: 'amount', role: 'amount' }],
}, policy.columns);
```

Try the exported `portable` value in `/settings`. Expand the versioned JSON
importer, paste this file, compare the changes and approve or cancel.

```json
{
  "version": 2,
  "settings": {
    "density": "compact",
    "columnRoles": [{ "column": "amount", "role": "amount" }]
  }
}
```

Pass the current personal layer and policy at the moment the user decides.
Display `changes` before approval. Rejection and a no-op return `null`.
An invalid file or stale review throws. Keep the existing grid on failure
and offer a new comparison. Handle unavailable storage in the host. A shared
store needs its own authorization and conditional write.

Use opaque, non-secret scope IDs of 1–96 letters, numbers, hyphens or
underscores. A private snapshot includes the same six IDs in both its key
and payload. `restoreTablePreferences` discards malformed or mismatched
snapshots and returns the current defaults. An invalid host policy throws.
A portable file omits the scope. `deserializeTablePreferences` also reads a
portable version 1 design. Write new documents with the version 2 serializer.

The version 2 JSON limit is 16 KiB in UTF-8, with at most 128 column roles.
Unknown fields, duplicate keys and unauthorized column IDs are invalid.
Set organization locks on fields defined by the organization. Lower layers
cannot change locked values. Set `maxVisibleRows` from 1 to 1,000 and
`maxFontSize` from 10 to 32. An explicit value above policy fails validation.
A template's inherited font size is capped. A row limit implies fixed headers
when that layer omits `fixedHeaders`. Include `maxVisibleRows` when
setting `fixedHeaders: true` in an imported file.

### Migrate a header and coordinate two reports

```ts
import { migrateHeaderMatrix } from '@ai-path/tb-core';
import { TableSync } from '@ai-path/tb-react';

const tree = migrateHeaderMatrix([
  { headerName: 'Item', field: 'sku' },
  { headerName: 'Amount', field: 'cost', type: 'number' },
], [
  [{ label: 'Order', colspan: 2 }],
  [{ label: 'Item', id: 'sku' }, { label: 'Amount', id: 'cost' }],
]);
if (!tree.ok) throw new Error(tree.issues.map(issue => issue.code).join(', '));
const group = new TableSync({ widths: ['sku'], filters: ['sku'], selection: true });
export const panels = ['current', 'previous'].map(id => ({
  id, columns: tree.columns, sync: { id, group },
  printReport: { columns: ['sku', 'cost'], units: { cost: 'JPY' }, rowsPerPage: 30 },
}));
```

Create the sync group once per host and give each panel its own controller,
title and `rowKeys` in physical order. Selection needs stable keys shared by
the tables. Other synchronization is opt-in. Use `onSkip` to explain a missing
key, mismatched column or busy editor. `rowGrouping` can span adjacent equal
keys in specified physical columns after sorting or filtering. Return `null`
for a row that must remain separate.

Pass a `GridEditSession` through `editSession` to coordinate form submission.
Await `flush()` before navigation and keep drafts when it returns false.
Register links and badges in `cellComponents` in application code. Limit link
destinations to exact authorized HTTPS URLs or local fragments. For a matching
print preview pass the same `printReport` object as `report` to
`renderStaticTable`. Include only columns and prior values that may be printed.
The `/reports` example combines these controls.

## Sort and filter

Open a header menu with its triangle or **Alt + Down**. Select values,
expand a date hierarchy, search, or combine two conditions with AND or OR.
Different columns intersect. Other columns' filters narrow the available
choices and counts. Top, bottom and average comparisons use all numeric
values in the original column before other filters. A tie at a rank boundary
includes every tied row. Use `reapplyView()` after edits or a date rollover.

| Setting | Default and scope |
| --- | --- |
| `filterable` and `sortable` | Both are on. A grid-level `false` disables that operation everywhere. A leaf-level `false` disables it for that column across menus, keyboard commands and available sort keys. |
| `showFilterIcons` and `showSortIcons` | Both are on. Turning off an icon only hides that affordance. |
| `allowRawTextFilter` | Off. Text conditions use displayed labels. Opt in only when the stored text may be shown to this viewer. |
| `editable` | A leaf can disable editing independently of filtering or sorting. |

For an action-only column use `{ field: 'open', headerName: 'Open', type: 'link', editable: false, sortable: false, filterable: false }`.
The built-in UI keeps conditions on hidden and restricted columns when other
columns change. These options govern the UI. A host can still call the
controller, and data already delivered to a browser is available there.
Select authorized records and fields before sending them and recheck each
write, export and privileged operation on the server.

### Reusable field queries

Use stable, unique `field` names to make a preset survive column moves.
`setRecords` and `applyColumnDefs` replace the field list. Named summaries
and object values passed to `insertRow` skip missing or duplicate names.
Hiding a duplicate leaves the name ambiguous. After removing and restoring
columns, bind their fields again. Digit-only summary keys such as `'0'`
always identify physical column positions.

`applyFieldViewQuery` resolves the current columns, validates the complete
request and updates the view once. Unknown, ambiguous or hidden target
fields fail before a change. An optional second argument lists fields in
physical order, using `null` for excluded fields.

```ts
import { queryRowIndices, type FieldViewQuery } from '@ai-path/tb-data';
import { GridController } from '@ai-path/tb-react';

const rows = [
  { area: 'West', amount: 120 },
  { area: 'East', amount: 90 },
  { area: 'North', amount: 140 },
];
const fields = ['area', 'amount'];
const large: FieldViewQuery = {
  replaceFilters: true,
  filters: [{ field: 'amount', filter: {
    conditions: [{ kind: 'number', op: 'gte', value: 100 }],
  } }],
  sort: [
    { field: 'amount', direction: 'desc', mode: 'number' },
    { field: 'area', direction: 'asc', mode: 'text' },
  ],
};
const grid = new GridController({ rowCount: 0, colCount: 0, formulaPolicy: 'literal' });
grid.setRecords(rows, fields);
grid.applyFieldViewQuery(large);
const indices = queryRowIndices(rows, fields, large); // [2, 0]
const selectedRows = indices.map(i => rows[i]!);
grid.applyFieldViewQuery({ replaceFilters: true, sort: [] }); // all records, original order
```

Use `queryRowIndices` to produce the corresponding original positions for
a report. Supply equivalent `display`, `format` and `today` callbacks or
values when needed. It evaluates the supplied records and query independently
of an open grid. Include the complete intended conditions and the same typed
values when reconciling an export.

- `applyViewQuery` takes visual `col` indices in place of field names.
  Missing `filters` or `sort` preserve that part of the view. A supplied sort
  list replaces all keys unless you restrict it with `{ sortColumns: [...] }`
  in the second argument.
- A filter entry with `filter: null` clears that column. `{ values: [] }`
  matches nothing. `replaceFilters: true` drops unspecified filters too,
  including those on hidden columns. Reserve it for a deliberate full reset.
- Sort keys run in priority order, up to 64 levels. Choose `auto`, `number`,
  `text`, `date`, `display` or `natural`. You can specify case sensitivity,
  a custom display order, or a background, text color or icon. Value sorts
  keep blanks last in both directions. Format priority includes blank cells
  with the matching style. Ascending puts the match first, descending last.
- `clearFilters()` retains the sort. `clearSort()` restores the original
  row order and keeps filters. `clearView()` clears both and respects
  collapsed row groups. For a headless `DataView`, `applySort(getValue, [])`
  also restores physical row order while keeping filtered rows hidden.
- `getColumnAutoFilter(col)` and `getSortConfigs()` expose the active rules.
  The version 1 view-state serializer handles simple sort keys. Advanced
  orders export an empty sort list. Hidden row positions can still appear.
  Scope any saved view to its viewer, dataset and revision. Keep search
  terms, filter values and custom lists out of shared design settings.

### Match width, kana and fiscal calendars

The comparison key can fold full-width ASCII and half-width kana, compare
hiragana and katakana, and preserve, trim, collapse or ignore whitespace.
Use the same `normalize` options on text filters and sort keys. The original
text stays available for display and export. To order names by pronunciation,
supply a reading field. Taible does not infer readings from kanji.

```ts
import {
  filterDateKey, queryRowIndices, textKey, type FieldViewQuery, type TextNormalization,
} from '@ai-path/tb-data';

const normalize: TextNormalization = { width: true, kana: true, spaces: 'ignore' };
const receipts = [
  { reading: 'ｱｵｲ ｺｳﾎﾞｳ', date: '2024-03-31' },
  { reading: 'あおい こうぼう', date: '2024-04-01' },
];
const query: FieldViewQuery = {
  filters: [
    { field: 'reading', filter: { conditions: [
      { kind: 'text', op: 'contains', text: 'あおい', normalize },
    ] } },
    { field: 'date', filter: { conditions: [
      { kind: 'period', period: 'thisYear', fiscalStart: 4, dateSystem: 'gregorian' },
    ] } },
  ],
  sort: [{ field: 'reading', direction: 'asc', mode: 'text', normalize }],
};
export const matches = queryRowIndices(receipts, ['reading', 'date'], query, {
  today: '2024-03-31',
}); // [0]
export const key = textKey(receipts[0]!.reading, false, normalize);
export const firstDay = filterDateKey(0, 'excel1904'); // '1904-01-01'
```

`fiscalStart` is a month number from 1 to 12, default 1. Set it on period
or quarter conditions. Month numbers remain calendar months. Supply the
same civil `today` and date system on the client and server. The default
`excel1900` rejects serial 60, the fictitious leap day. `excel1904` uses
1904-01-01 for day zero. `gregorian` rejects numeric serials. Keep invalid
keys (`null`) separate from dates in the result.

## Large datasets

For wide local tables, use a bounded viewport. The grid renders frozen
columns, the scrolling window and a margin set by `overscan`. Group headings
that span the window remain visible. Scroll a column into view with
`gridRef.current?.scrollCellIntoView(row, col)` before targeting its header
controls. Use the controller to address off-screen columns directly.

Scrolling reuses unchanged row and column measurements. The canvas can
reuse line breaks for matching text, font and available width while still
reading live `displayValue` and `cellMeta` callbacks. Call
`controller.refreshCellMeta()` when external metadata changes in place.

### Read a remote window

`TaibleAsyncGrid` is a read-only window onto a server result. Keep a stable,
dedicated model and change `queryKey` when the server query, data source or
permission scope changes. The supplied fetcher receives `(offset, limit, signal)`
and returns a promise of `{ rows, total }`. Apply full-result filters, sorting
and access checks on the server. Pass the signal to the underlying request.

```tsx
'use client';
import { AsyncRowModel, type RowFetcher } from '@ai-path/tb-data';
import { TaibleAsyncGrid } from '@ai-path/tb-react';

type Row = { code: string; amount: number };

export function createModel(fetcher: RowFetcher<Row>) {
  return new AsyncRowModel<Row>({
    fetcher, blockSize: 100, maxConcurrent: 4,
    maxCachedBlocks: 16, maxQueuedBlocks: 8, prefetchBlocks: 1,
  });
}

export function Orders({ model, queryKey }: { model: AsyncRowModel<Row>; queryKey: string }) {
  return <TaibleAsyncGrid model={model} queryKey={queryKey} height={420}
    columns={[{ field: 'code', headerName: 'Code' },
              { field: 'amount', headerName: 'Amount', type: 'number' }]} />;
}
```

`AsyncRowModel` defaults to blocks of 100 rows, no prefetch and unlimited
concurrency, queue and cache. Configure all three limits for remote data.
The cache evicts least recently used blocks. `invalidate()` starts a new
generation and cancels outstanding requests. Two-argument fetchers remain
supported. Inspect `getStats()` and handle rejected loads before retrying.

### Apply sparse edits

`controller.applyCellPatches` snapshots each patch's visual `row`, `col`
and `text` before yielding. Later duplicates count as rejected. In display
mode the grid compares inputs with their displayed values before the first
write. A competing write or a change to the row or column mapping can
stop the request with `status: 'stale'`.

Use `gridPerformancePresets` as a starting point. `maxCells` caps the
request and `chunkSize` caps input cells per chunk. `timeBudgetMs` is a
soft target checked between cells during inspection and writing. Allow
time for the initial snapshot and for individual conversions to finish.
The grid rechecks permissions before writing. Each changed chunk emits
one `cellcommit` and can form one undo step. Check `status`, `applied`,
`rejected`, `unchanged` and `remaining` before retrying. Cancellation and
failure leave earlier writes in place.

### Preview a performance profile

`/async` lets users choose a workload, device and connection without
automatic detection. Supply all organization ceilings from a trusted source.
The device and network can lower those limits. Preset reductions appear in
`differences`. Invalid keys, empty overrides and explicit requests above the
live ceilings throw before a model is created.

```ts
import { AsyncRowModel, type RowFetcher } from '@ai-path/tb-data';
import {
  GridController, performanceProfiles, resolvePerformanceProfile, type PerformancePolicy,
} from '@ai-path/tb-react';

export const policy: PerformancePolicy = {
  organization: { ...performanceProfiles.standard, maxCells: 80_000 },
  device: { undoBytes: 400_000, undoCells: 5000 },
  network: { maxConcurrent: 1, blockSize: 40 },
};
export const preview = resolvePerformanceProfile(policy, {
  preset: 'large', overrides: { chunkSize: 250 },
});
export function createTables(fetcher: RowFetcher<{ code: string }>, plan: typeof preview) {
  return {
    model: new AsyncRowModel({ ...plan.model, maxQueuedBlocks: 2, fetcher }),
    grid: new GridController({ ...plan.grid, rowCount: 100, colCount: 1 }),
  };
}
```

Compare `requested`, `effective` and each difference's `limitedBy` list.
Omit the request to preview the host's `defaultPreset` or `standard`.
Recheck the policy before applying. Preserve edits and selections by key.
Confirm any history reset with the user before replacing a controller.
Keep per-call patch options under host control. These settings limit work
and grant no data access.

### Share read and paint limits across tables

Create one `SharedGridBudget` per dashboard and one `AsyncRowModel` per
table. Give the active table extra weight. A new window can supersede a
queued read. Unmount a hidden grid or call `cancel()` through its ref and
`retry()` when it becomes visible. Keep unsaved edits in the host, keyed by
record ID.

```ts
import {
  AsyncRowModel, GridMetrics, SharedGridBudget, type AsyncReportScope, type RowFetcher,
} from '@ai-path/tb-data';

type Movement = { code: string; quantity: number };
export function createDashboard() {
  const metrics = new GridMetrics(60_000, 1024, false);
  const budget = new SharedGridBudget({
    maxConcurrent: 2, maxQueued: 12, maxPaintsPerFrame: 2,
    timeoutMs: 5000, attempts: 3, retryDelayMs: 250, metrics,
    frame: run => requestAnimationFrame(run),
  });
  function table(fetcher: RowFetcher<Movement>, reportScope: AsyncReportScope, active: () => boolean) {
    return new AsyncRowModel<Movement>({
      fetcher, reportScope, sharedBudget: budget, weight: () => active() ? 8 : 0,
      blockSize: 50, maxConcurrent: 1, maxQueuedBlocks: 0, maxCachedBlocks: 2,
    });
  }
  return { table, budget, metrics };
}
```

Pass each read's abort signal to the transport. Classify an HTTP read failure
with `new RowReadError(response.status, retryAfterMs)` from `@ai-path/tb-data`.
Convert a server's retry interval to milliseconds. Timeouts and statuses
408, 425, 429, 500, 502, 503 and 504 qualify for bounded retry. The request
budget counts the first attempt. A wait beyond the timeout stops retries.
Cancellation, authentication failures and unclassified errors stop the read.
Keep writes on a separate path with operation IDs and receipts.

### Verify which rows a total covers

A `reportScope` binds a model to an authorized query and a data version.
The server must authorize each request and calculate the page, totals and
candidate counts from one snapshot. Include filters, order and permissions
in the identity of a query. Construct a fresh model when the identity or
version changes. Here is one complete response for a two-row result.

```ts
import type { RowBlock } from '@ai-path/tb-data';

export const block: RowBlock<{ code: string; quantity: number }> = {
  total: 2, rows: [{ code: '001', quantity: 3 }, { code: '002', quantity: 5 }],
  report: {
    scope: 'stock-east', version: '17', offset: 0,
    matched: { count: 2, sum: 8, facets: [{ value: 'East', count: 2 }] },
  },
};
```

| Scope | Read from | Use |
| --- | --- | --- |
| Visible | Grid ref `getSnapshot()`, then `getRow(i)` from `start` through `end - 1` when ready | Current window and display copy |
| Cached | `model.getCachedRows()` | Current retained rows, including prefetched blocks |
| Matched | `model.getMatchedSummary()` | All authorized matches for one version |

The server can send `matched: null` with a complete page when it cannot
supply an aggregate. A complete summary partitions the matches into unique
facet values with positive counts totaling `total`. A wrong scope, version,
offset, page length or inconsistent summary rejects the page. Treat a
`null` result from `getMatchedSummary()` as **unknown**. Label retained
totals as partial and disable whole-result actions. After a failed read,
invalidate and reload before using an aggregate again. Reauthorize any
action on the server. A total in the browser cannot authorize a write.

### Plan height, memory and undo steps

```ts
import { cellHistoryCost } from '@ai-path/tb-core';
import {
  assessGridHeight, constrainRenderBudget, GridController, gridPerformancePresets,
} from '@ai-path/tb-react';

const ceiling = { maxRows: 200, maxHeight: 4096, maxBytes: 16_777_216 };
export const renderBudget = constrainRenderBudget(ceiling, { maxRows: 80 });
export const grid = new GridController({
  ...gridPerformancePresets.standard,
  rowCount: 500, colCount: 6, undoLimit: 50,
  undoBudget: { maxCells: 5000, maxBytes: 400_000 },
});
export const layout = assessGridHeight(grid.geometry(), 960, renderBudget);
export const forecast = grid.undo.preview([cellHistoryCost('draft', 'approved')]);
```

Pass `renderBudget` to `TaibleGrid` with `autoHeight`, `bodyScroll` or
content sizing. Show `layout.reasons` if the requested full height would
exceed a limit.
The viewport keeps the headers, summary, frozen rows and one scrollable
row. `minimumExceeded` flags a budget below this minimum. The byte estimate
assumes four bytes per CSS pixel at 1×. Measure high-density screens
separately. The application owns the ceiling. Unknown settings, invalid
limits and attempts to raise a ceiling throw.

Pass one cost per intended transaction to `grid.undo.preview` before a
large edit. Inspect `discarded`, `redoDiscarded` and `recorded`. A change
too large to retain can evict the entire undo chain. Use
`undoBudget.beforeDiscard` for notification only. Check `grid.undo.usage`
after each chunk. Estimates cover forward and reverse values. They are
independent of browser heap measurements. Undo restores a complete step
only when replay is allowed. Reconcile saved chunks with the application's
receipts before reversing a remote update.

### Observe and repeat a workload

The collector above starts disabled. Call `metrics.setEnabled(true)` to
collect numeric observations in memory. Pass the same collector to a
`GridController` to include patch outcomes. `metrics.snapshot()` provides
counts, totals, maxima and 95th percentiles. Read first-window, viewport
and queue waits alongside cache size, retries, exceptions, cancellations,
rejected cells, remaining cells and stale updates. `budget.getStats()`
shows live activity and peaks. The collector accepts no cell text or keys
and sends nothing. The example retains up to 1,024 observations for
60 seconds. `metrics.clear()` or disabling the collector removes them.
The host controls any export of aggregates and its retention policy.

For repeatable package comparisons, use two local sets of archives and a
new report path outside both the checkout and the archive directories.
Follow the [local archive checks](https://github.com/aipathjp/taible/blob/main/BUILD.md#check-a-release-locally)
to prepare the inputs.

```sh
pnpm run check:performance "$CURRENT_ARCHIVES" "$PREVIOUS_ARCHIVES" "$REPORT"
```

Keep the device, Node version, data distribution and warmups fixed. Compare
median and tail timings, memory and failures together. A smaller diagnostic
run helps locate a regression. It cannot turn a failing primary run into
a pass. Separately exercise browser zoom, scrolling, keyboard navigation
and selection with the same record keys.

### Synchronize records by revision

```ts
import { RecordSync, type RecordTransport, type StoredRecord } from '@ai-path/tb-data';

export function drafts(scope: string, rows: StoredRecord[], transport: RecordTransport, redraw: () => void) {
  const sync = new RecordSync(scope, transport, () => crypto.randomUUID(), redraw);
  sync.patchRows(rows);
  return sync;
}
```

Keep a single instance across pages of the same scope. Call `edit(key, changes)`
and `await flush([key])`, then inspect `snapshots()` for conflicts or unknown
outcomes. Show both revisions before choosing `keepLocal(key)` or `cancel(key)`.
Revoke the instance when the account or grant changes. A missing row in a
partial page does not imply deletion.

Implement `transport.save` with `commitRecord` and `transport.receipt` with
`checkRecordReceipt` on the server. Build `RecordAccess` from the authenticated
session on every request. Bind `scope` to the user, workspace and authorization
revision, then check the row transition and every field. Store the ledger,
receipts and audit together. Use `requestRecords` with `TemporaryRecordError`
only for temporary failures. A plain write is never retried automatically.
`recordConnection` resolves a permitted name through a host-owned registry.
Do not accept a server URL or a grant in a saved view.

For a paginated report, use `recordReport` on records already restricted to
the authorized period. Keep the result's `stamp` for the complete selection
and `pageStamp` for its page. Display page and matched totals separately.
Clear prior rows and facet counts when the scope or query changes.

## Local pivot tables

```ts
import { pivot, pivotToMatrix } from '@ai-path/tb-core';

const records = [
  { region: 'North', month: 'Jan', units: 8 },
  { region: 'North', month: 'Jan', units: 9 },
];
const totals = pivot(records, {
  rows: ['region'], columns: ['month'], value: 'units', agg: 'sum',
  typedKeys: true, maxRowGroups: 100, maxColumnGroups: 12, maxCells: 1200,
});
const matrix = pivotToMatrix(totals);
```

`typedKeys` separates different types that share a displayed label, such
as `1` and `'1'`. Set budgets for both axes and for their product. Omitting
the budgets on `pivot` leaves those dimensions unbounded.

## CSV and XLSX import and export

```ts
import { matrixToXlsx, readXlsx, serializeDelimited } from '@ai-path/tb-io';

const rows = [['Code', 'Status'], ['007', 'Open']];
const csv = serializeDelimited(rows, { protectFormulas: true });
const bytes = matrixToXlsx(rows, 'Orders');
const workbook = readXlsx(bytes, { maxSheets: 4, maxCells: 50_000 });
const firstSheet = workbook.sheets[0]?.rows;
```

CSV preserves literal field contents by default. Enable `protectFormulas`
for CSV destined for spreadsheets. Before loading an uploaded workbook into
memory, check its byte size. The XLSX reader enforces independent limits on
archive entries, expanded data and worksheet dimensions. It reads cached
results without executing formulas. Use a literal engine when importing text.

For less structured files, start with `inspectXlsx` and `reviewImportRows`.
Present diagnostics and resolve header mappings, numeric identifiers and
duplicate keys before writing. `planLocalImport` prepares a local change.
Bind worker jobs to the current selection, cancel obsolete work and recheck
the destination before saving.

## Reviewed AI settings and analysis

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

`WorkflowRunner.run` requires a synchronous review callback returning
`true` for each approved step. Use `runAsync` for asynchronous decisions.
Rejection stops subsequent steps by default. Set `stopOnRejection: false`
only for independently reviewed steps. The default audit is redacted.
Reserve `audit: 'full'` for environments authorized to retain inputs and results.
Use `AIClient` limits `maxCalls` and `maxOutputTokens` to cap requests.
See the [workflow migration examples](https://github.com/aipathjp/taible/blob/main/packages/ai/README.md).

### Limit model inputs and bind approval to a revision

`proposeTable` may return a question when an option cannot be matched to
the request. Ask the user to clarify before applying changes. To send a
bounded sample of authorized rows for a specific purpose, register a
`TableAdvisor` route on the server. Each route binds a provider, purpose,
destination, column list, grant generation and a worst-case charge. A route
returns one allowed `template` or `viewPreset`. Set maximum calls, credits,
input bytes, rows and output tokens. A failed attempt can still consume
budget. Share the budget for the intended accounting period, including across
server processes where applicable.

```ts
import { TableApproval, type TableApprovalOptions } from '@ai-path/tb-ai';

export function approvalQueue(read: TableApprovalOptions['read'], commit: TableApprovalOptions['commit']) {
  const queue = new TableApproval({ read, commit, ttlMs: 60_000 });
  return {
    offer: () => queue.offer({ kind: 'proposal', changes: { template: 'minimal' } }),
    decide: (ticket: string, approved: boolean) => queue.decide(ticket, approved),
    history: () => queue.audit(),
  };
}
```

Keep the queue on the server for one authenticated scope. Show the returned
changes, target and version. Each ticket is single-use. Pass a real human
decision. Restoring prior settings requires a new `offer(candidate, 'restore')`.
In `commit(next, review, current)`, require `current()` and check actor, target,
permission version, expiry and document revision in the same transaction as
the write. Never authorize by ticket alone. Retain required audit events in
the host's protected storage. The development example at `/review` uses a
local rule-based provider and synthetic data.

### Calculate and explain metrics

Use `lookupMetricTerms` to resolve names and ask the user when multiple terms
match. A `MetricDefinition` fixes the field, unit, aggregation, missing-value
policy and optional currency and rounding. Call `planMetricExecution` before
fetching data and keep confidential sources on the server. `analyzeMetric`
calculates the selected period and comparison periods locally from a
`MetricSource`. Check reasons for missing, incomplete or invalid results
before formatting. To drill down, pass an updated authorized source, the
report and selection to `inspectMetric`. Its detail allowlist and access
version are independent of the aggregate. Give explanations only approved
facts from `metricEvidence` and validate them with `verifyMetricExplanation`.

## Realtime collaboration

```ts
import { CollabSession, InMemoryNetwork } from '@ai-path/tb-collab';

const network = new InMemoryNetwork();
const writers = new Set(['a', 'b']);
function join(local: string) {
  return new CollabSession(local, network.connect(), {
    documentId: 'orders',
    authorize: ({ site }) => writers.has(local) && writers.has(site),
  });
}
const a = join('a');
const b = join('b');
a.setCell('A1', 'Open');
b.doc.get('A1'); // 'Open'
a.leave();
b.leave();
```

This example uses a trusted in-memory transport. A named document accepts
only matching messages. An unscoped session accepts only unscoped messages
and needs a dedicated, trusted single-document channel. Read the session's
document and presence views and use session methods to change them. Bind
site IDs to authenticated identities at the relay, authorize each message,
enforce rate and size limits and disconnect revoked participants. Call
`leave()` when a session ends.

For a mediated session, create a `CollabRelay` per workspace and document.
Bind each `connect` call to the authenticated actor and site. Separate
`subscribe`, `write` and `presence` grants and authorize each cell direction.
Refresh the grant generation on revocation. Use `pause`, `queue` and `resume`
on the transport for an offline edit. Reconcile the base revision before
resending. Use `discardPending` to abandon obsolete work, `sweep` to withdraw
expired participants and `close` to retire an old connection.

## MCP tools

```ts
import { SheetEngine } from '@ai-path/tb-formula';
import { createGridTools, ToolDispatcher } from '@ai-path/tb-mcp';

const engine = new SheetEngine({ formulaPolicy: 'literal' });
engine.setContent({ row: 0, col: 0 }, 42);
const reader = new ToolDispatcher(createGridTools(engine));
reader.call('get_cell', { row: 0, col: 0 }); // { ok: true, output: { value: '42' } }
reader.has('set_cell'); // false
```

`get_cell` and `get_range` are enabled by default. A server can explicitly
allow writes after checking the authenticated user's scope. Formula evaluation
and name definitions can reach the whole engine. Reserve them for trusted,
isolated engines. Use a separate engine per authorized data scope and a
per-call policy. The [tool policy examples](https://github.com/aipathjp/taible/blob/main/packages/mcp/README.md)
cover migration and limits.

For a session budget, create a `GridToolSession` with the isolated engine
and server callbacks. Set `maxCalls` and `maxCells`, then call `list(book)`
and `call(book, name, input)` using the authorized book identifier. A write
requires both the grant and an allowed tool. Rotate the generation after a
permission change and close the old session. Do not forward stale responses
or the underlying exception to a caller.
