# @ai-path/tb-data

Index-mapping and data-source binding for Taible. This package decouples the
*physical* order of rows/columns (how data is stored) from the *visual* order
(how it is displayed) so that sorting, filtering, and nested-row grouping can be
applied as a view transform without mutating the underlying data. The
`DataView` ties an `IndexMapper` together for both axes; `SortModel` and
`FilterModel` are the pure models that drive it.

## Install

```sh
pnpm add @ai-path/tb-data@1
```

## API overview

### DataView & IndexMapper

`DataView` maps between visual and physical indices on both axes.

```ts
import { DataView } from '@ai-path/tb-data';

const view = new DataView(100, 10); // rowCount, colCount
view.cols.getPhysicalIndex(0);      // physical column behind visual column 0
view.rows.getPhysicalIndex(5);      // physical row behind visual row 5
```

### Reusable field queries

```ts
import { queryRowIndices, type FieldViewQuery } from '@ai-path/tb-data';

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
const indices = queryRowIndices(rows, fields, large); // [2, 0]
const selectedRows = indices.map(i => rows[i]!);
```

`queryRowIndices` returns original positions in view order without changing
the records. `resolveFieldViewQuery` converts stable field names into
physical column indices. Supply a unique field per column and use `null`
to exclude a position. Optional `display`, `format` and `today` inputs to
`queryRowIndices` align label, style and relative-date comparisons with a host.

Value choices and counts reflect other columns' filters. Ranking and
average comparisons use the full numeric column and include rank ties.
An empty `values` list matches nothing. A null filter clears a condition.

### Sorting

`SortModel` holds up to 64 ordered keys. `sortPhysicalOrder` produces the
physical order. Use `auto`, `number`, `date`, `text`, `display` or `natural`
comparisons, a custom label order or explicit format priorities. Blank
values sort last in either direction. Matching colors and icons have
priority even on empty cells.

```ts
import { SortModel, sortPhysicalOrder, type SortDirection } from '@ai-path/tb-data';

const sort = new SortModel();
sort.toggle(2);        // cycle column 2: asc -> desc -> cleared
sort.toggle(0, true);  // additive: add column 0 as a secondary sort key
const configs = sort.getConfigs();
```

### Filtering

A `ColumnFilter` targets one column with one or more `FilterCondition`s combined
by a conjunction (default `'and'`). `matchesCondition` is the pure predicate;
`filteredHiddenRows` computes which physical rows are hidden.

```ts
import { FilterModel, matchesCondition, type FilterCondition } from '@ai-path/tb-data';

const filter = new FilterModel();
const conditions: FilterCondition[] = [
  { kind: 'gte', value: 18 },
  { kind: 'lt', value: 65 },
];
filter.set({ col: 3, conditions, conjunction: 'and' });

matchesCondition(42, { kind: 'between', min: 0, max: 100 }); // true
```

Condition kinds include `equals`, `notEquals`, `contains`, `notContains`,
`gt`/`gte`/`lt`/`lte`, `between`, `empty`/`notEmpty`, and `in`.

### Nested rows

`NestedRowModel` (with `NestedRowNode`) models hierarchical, collapsible row
trees for grouped/outline views.

### Remote rows

```ts
import { AsyncRowModel, type RowFetcher } from '@ai-path/tb-data';

export function createRows(fetcher: RowFetcher<{ code: string }>) {
  return new AsyncRowModel({
    fetcher, blockSize: 100, maxConcurrent: 4, maxQueuedBlocks: 8,
    maxCachedBlocks: 16, prefetchBlocks: 1,
  });
}
```

A fetcher receives `(offset, limit, signal)` and returns a promise of
`{ rows, total }`. Pass the signal through to the request. Existing
two-argument fetchers still work. The default block size is 100 with no
prefetch and unbounded cache, concurrency and queue. Use `ensureRange`,
`getRow`, `getTotal` and `getStats`. After a query change call `invalidate`
to cancel outstanding work and discard earlier results. Surface failures
and retry the affected range.

## License

The public release is [GPL-3.0-only](https://github.com/aipathjp/taible/blob/main/LICENSE)
as of version 1.0.0. AI-Path, Inc. may grant a named recipient separate
written terms for rights it can license. This package grants no such permission.
See the [notice](https://github.com/aipathjp/taible/blob/main/NOTICE) for the scope
of earlier licenses and third-party rights. Each archive includes a source
workspace and [build instructions](https://github.com/aipathjp/taible/blob/main/BUILD.md).
