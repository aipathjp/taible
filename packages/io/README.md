# @ai-path/tb-io

Import/export and clipboard interop for Taible, with no external XML or ZIP libraries.
It includes an RFC 4180 delimited-text (CSV/TSV) codec, clipboard text/HTML
helpers, and a from-scratch XLSX reader and writer (built on an embedded
ZIP/deflate implementation). Everything operates on plain string/value matrices
so it stays decoupled from the grid models.

## Install

```sh
pnpm add @ai-path/tb-io@1
```

## API overview

### CSV / TSV

`parseDelimited` / `serializeDelimited` follow RFC 4180 quoting. `parseTsv` /
`serializeTsv` are tab-delimited shortcuts.

```ts
import { parseDelimited, serializeDelimited, parseTsv } from '@ai-path/tb-io';

const rows = parseDelimited('name,age\n"Doe, J",42'); // [['name','age'],['Doe, J','42']]
const csv = serializeDelimited(rows);                  // back to a CSV string
const tsv = parseTsv('a\tb\nc\td');
```

`DelimitedOptions` sets the delimiter and quote characters. For a spreadsheet
download, use `serializeDelimited(rows, { protectFormulas: true })` to prepend
an apostrophe to formula-like labels before quoting. This leaves ordinary
signed numbers, currency amounts and percentages intact. The default preserves
literal field contents for round trips. Spreadsheet applications may interpret
CSV differently. Use XLSX with explicitly typed strings when preserving types
matters.

### Clipboard

```ts
import { toClipboardText, toClipboardHtml, parseClipboard } from '@ai-path/tb-io';

const text = toClipboardText([['a', 'b'], ['c', 'd']]); // TSV for the clipboard
const html = toClipboardHtml([['a', 'b']]);             // an HTML <table>
const matrix = parseClipboard({ text, html });          // prefers displayed TSV
```

HTML tables are read when plain text is unavailable or you pass
`{ prefer: 'html' }` as the second argument. Clipboard export protects
formula-like text by default. Only use `{ mode: 'edit' }` to preserve raw
input in a trusted workflow.

Clipboard limits are 100,000 rows, 16,384 columns, 250,000 cells,
65,536 characters per cell and 4,000,000 characters in total by default.
Use the `limits` option to tighten bounds on both input and output.
A rejected oversized text payload does not fall through to HTML.

### XLSX write

Build a workbook from cell matrices (`XlsxCell` = `string | number | boolean | null`).

```ts
import { writeXlsx, matrixToXlsx, type XlsxWorkbook } from '@ai-path/tb-io';

const bytes = matrixToXlsx([['Name', 'Qty'], ['Widget', 3]], 'Sheet1');

const workbook: XlsxWorkbook = {
  sheets: [{ name: 'Data', rows: [['a', 1], ['b', 2]] }],
};
const wbBytes = writeXlsx(workbook); // Uint8Array
```

### XLSX read

```ts
import { readXlsx, type ReadWorkbook } from '@ai-path/tb-io';

const wb: ReadWorkbook = readXlsx(bytes);
wb.sheets[0]?.name;
wb.sheets[0]?.rows; // (string | number | boolean | null)[][]
```

Pass a second argument such as `readXlsx(bytes, { maxSheets: 4, maxCells: 50_000 })`
to override individual limits. All limits are inclusive, nonnegative safe
integers. In a browser, check `file.size` before calling `file.arrayBuffer()`.
The reader uses saved values and never runs formulas, macros or external links.
A formula with no saved result produces a blank cell.

| `defaultXlsxReadLimits` key | Default | Scope |
| --- | ---: | --- |
| `maxInputBytes` | 16 MiB | Entire XLSX file |
| `maxEntries` | 2,048 | ZIP directory entries |
| `maxEntryBytes` | 32 MiB | Uncompressed bytes per entry |
| `maxTotalBytes` | 64 MiB | Declared archive size and actual bytes expanded, including repeated reads |
| `maxSheets` | 64 | Sheets per workbook |
| `maxSharedStrings` | 250,000 | Shared string records |
| `maxSharedStringChars` | 4,000,000 | Decoded shared string table |
| `maxCellChars` | 65,536 | Decoded cell or individual shared string |
| `maxRows` | 100,000 | Row records and highest row number per sheet |
| `maxColumns` | 16,384 | Highest column number per sheet |
| `maxCells` | 1,000,000 | Total cell records and total rectangular area across sheets, each checked separately |

Character limits count UTF-16 code units. Blank gaps count towards the rectangle,
so a sheet with only C2 populated uses six slots. The ZIP reader checks the
directory before expanding entries, bounds actual output during expansion and
verifies the decoded size and checksum. `inflateRaw(bytes, options)` has its own
`defaultInflateLimits` of 16 MiB for `maxInputBytes` and 32 MiB for `maxOutputBytes`.

Exceeding a limit throws `ImportLimitError` with `limit` and `maximum`.
No partial workbook is returned. Handle other errors separately for malformed
or unsupported files.

Low-level building blocks (`crc32`, `buildZip`, `inflateRaw`, `parseHtmlTable`)
are also exported for advanced use.

## License

The public release is [GPL-3.0-only](https://github.com/aipathjp/taible/blob/main/LICENSE)
as of version 1.0.0. AI-Path, Inc. may grant a named recipient separate
written terms for rights it can license. This package grants no such permission.
See the [notice](https://github.com/aipathjp/taible/blob/main/NOTICE) for the scope
of earlier licenses and third-party rights. Each archive includes a source
workspace and [build instructions](https://github.com/aipathjp/taible/blob/main/BUILD.md).
