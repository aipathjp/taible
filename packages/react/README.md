# @ai-path/tb-react

Taible's React grid combines canvas cells with DOM editors and accessible
controls. Use `LatticaGrid` or its alias `TaibleGrid`. Existing public DOM
identifiers are unchanged.

## Install

Use React and React DOM 18 or newer. This example imports a type from the
core package.

```sh
pnpm add @ai-path/tb-react@1 @ai-path/tb-core@1
```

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

Keep `rows` and `columns` stable. A new `rows` array replaces existing data
and clears undo history. React hosts can subscribe to `onCellCommit`.
For an external detail dialog, `onCellClick` receives the hit and the
mouse event. Move focus into the dialog or call `event.preventDefault()` to
stop grid focus and drag initiation. An actionable link still fires
`onCellAction`. Interrupted drags end when focus leaves or the primary
button is released.

## Spreadsheet transfer in 1.0

The default `clipboardMode="display"` reads the displayed label, including
number formats and `displayValue` overrides. A formula showing `1,250` copies
as `1,250`. Merged cells contribute their label only at the anchor. Placeholders
and hidden backing fields are not added to the copied text.

- `controller.copySelection()` returns a matrix of strings before escaping.
  Use `toClipboardText` or `toClipboardHtml` for spreadsheet output. These
  serializers and the grid protect formula-like labels with an apostrophe,
  leaving ordinary signed numbers and percentages intact.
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

Use `parsePaste` on a leaf to turn an incoming label into a stored value.
Return `null` for rejection and `''` for a deliberate clear. Override
`clipboardLimits` to lower the permitted size. Handle failures with
`onClipboardError`. The controller's default `formulaPolicy` is `'allow'`.

## Grouped reports and design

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

## Sorting and filtering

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

`controller.applyViewQuery` accepts visual column numbers.
`controller.applyFieldViewQuery` resolves field names after column movement.
Both validate filters and sort order together. Pass `sort: []` to clear
sorting, or an entry with `filter: null` to remove one filter.
`replaceFilters: true` also clears unspecified filters on hidden columns.

## Other integrations

Use `TaibleAsyncGrid` for a read-only server result. Configure an
`AsyncRowModel` from `@ai-path/tb-data` and change `queryKey` when the
result or its access scope changes. For a reviewable preset, pass approved
settings, stable column IDs and allowed preset names to `tablePresentation`.
It returns the chosen name for the host to resolve and authorize.

See the [usage and migration guide](https://github.com/aipathjp/taible/blob/main/docs/USAGE.md)
for complete examples.

### Cell types

The `CellTypeRegistry` maps a column type name to a `CellRenderer`.
`defaultCellTypes` ships with `text`, `number`, and `boolean` renderers
(`builtinRenderers`); register your own and assign it to a column.

```ts
import { defaultCellTypes, drawCellText, type CellRenderer } from '@ai-path/tb-react';

const badge: CellRenderer = (ctx) => drawCellText({ ...ctx, align: 'center' });
defaultCellTypes.register('badge', badge);
controller.setColumnType(2, 'badge'); // physical column index
```

### Theming & presets

```ts
import { resolveTheme, themePresets, getPreset, darkTheme } from '@ai-path/tb-react';

const theme = resolveTheme({ ...darkTheme });
const preset = getPreset('highContrast'); // from themePresets
```

### Other exports

- Geometry/hit-testing: `hitTest`, `cellRect`, `columnAt`, `rowAt`, `maxScroll`.
- Rendering internals: `buildScene`, `paintScene` (`Canvas2D`), `visibleIndices`.
- Interaction: `interpretKey`, `ShortcutRegistry` / `normalizeChord`, `buildMenu` / `findItem` / `runItem`.
- Sizing: `wrapText`, `autoColumnWidth`, `autoRowHeight`.
- Accessibility: `gridAria`, `rowAria`, `cellAria`, `columnHeaderAria`, `rowHeaderAria`.
- i18n: `I18n`, `enUS`, `jaJP`.
- Resize hit-testing: `hitColumnBorder`, `hitRowBorder`, `hitResizeHandle`.

## License

The public release is [GPL-3.0-only](https://github.com/aipathjp/taible/blob/main/LICENSE)
as of version 1.0.0. AI-Path, Inc. may grant a named recipient separate
written terms for rights it can license. This package grants no such permission.
See the [notice](https://github.com/aipathjp/taible/blob/main/NOTICE) for the scope
of earlier licenses and third-party rights. Each archive includes a source
workspace and [build instructions](https://github.com/aipathjp/taible/blob/main/BUILD.md).
