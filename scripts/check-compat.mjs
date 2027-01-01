// Check the public contract using consumers outside the source workspace.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { packages } from './release-info.mjs';
import { withConsumers } from './release-consumer.mjs';

const oldContract = `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ColumnNode } from '@ai-path/tb-core';
import { GridController, LatticaGrid, renderStaticTable } from '@ai-path/tb-react';
import { SheetEngine } from '@ai-path/tb-formula';
import { AsyncRowModel } from '@ai-path/tb-data';
import { serializeTsv } from '@ai-path/tb-io';
import { AIClient } from '@ai-path/tb-ai';
import { CollabSession, InMemoryNetwork } from '@ai-path/tb-collab';
import { createGridTools, ToolDispatcher } from '@ai-path/tb-mcp';

const columns: ColumnNode[] = [
  { headerName: '組', children: [{ field: 'sku', headerName: '品目' }] },
  { headerName: '金額', field: 'cost', type: 'number', format: '#,##0' },
];
const controller = new GridController({ rowCount: 2, colCount: 2 });
controller.setRecords([{ sku: '004', cost: 1234 }], ['sku', 'cost']);
const rendered: string = renderToStaticMarkup(createElement(LatticaGrid, {
  controller, columns, width: 480, height: 180, onCellCommit: event => void event.changes,
}));
renderToStaticMarkup(renderStaticTable(controller, columns));
const text: string = serializeTsv(controller.copySelection());
const tools = new ToolDispatcher(createGridTools(new SheetEngine()));
const network = new InMemoryNetwork();
new CollabSession('one', network.connect()).leave();
const types = [AIClient, AsyncRowModel];
`;
const newContract = `
import { TaibleGrid, TaibleGroup, buildDesignTheme } from '@ai-path/tb-react';
import { TableApproval, TableAdvisor } from '@ai-path/tb-ai';
import { RecordSync, recordReport } from '@ai-path/tb-data';
import { GridToolSession } from '@ai-path/tb-mcp';
import { CollabRelay } from '@ai-path/tb-collab';
const mode: 'edit' | 'display' = 'display';
createElement(TaibleGrid, { controller, columns, clipboardMode: mode });
createElement(TaibleGroup, {
  title: '一覧', layout: 'tabs', bodyScroll: { maxVisibleRows: 5 },
  tables: [{ id: 'items', title: '明細', controller, columns }],
  theme: buildDesignTheme({ template: 'liquidGlass' }),
});
const review = [TableApproval, TableAdvisor, RecordSync, recordReport, GridToolSession, CollabRelay];
controller.planPaste([['001', '2,000']], { blank: 'skip' });
`;

function declarations(consumer, current) {
  const roots = ['mts', 'cts'].map(extension => {
    const file = join(consumer.home, 'contract.' + extension);
    writeFileSync(file, oldContract + (current ? newContract : ''));
    return file;
  });
  const program = ts.createProgram(roots, {
    module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true, strict: true, target: ts.ScriptTarget.ES2022, types: ['react', 'react-dom'],
    typeRoots: [join(consumer.home, 'node_modules/@types')],
  });
  const errors = ts.getPreEmitDiagnostics(program);
  if (errors.length) {
    const message = ts.formatDiagnostics(errors, {
      getCurrentDirectory: () => consumer.home, getNewLine: () => '\n', getCanonicalFileName: s => s,
    });
    throw new Error(message);
  }
  const checker = program.getTypeChecker();
  const exports = {};
  for (const key of packages) {
    const file = join(consumer.home, 'node_modules/@ai-path/tb-' + key + '/dist/index.d.ts');
    const symbols = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)));
    exports[key] = new Set(symbols.map(symbol => symbol.name));
  }
  return exports;
}

async function modules({ home, require }) {
  const entry = join(home, 'consumer.mjs');
  writeFileSync(entry, packages.map(key => `export * as ${key} from '@ai-path/tb-${key}';`).join('\n'));
  return {
    esm: await import(pathToFileURL(entry).href),
    cjs: Object.fromEntries(packages.map(key => [key, require('@ai-path/tb-' + key)])),
  };
}

function verifyGrid(consumer, api, current) {
  const controller = new api.GridController({ rowCount: 2, colCount: 2 });
  const columns = [
    { field: 'sku', headerName: '品目' },
    { field: 'cost', headerName: '金額', type: 'number' },
  ];
  controller.setData([['南', 615], ['北', '=B1*2']]);
  controller.setColumnFormat(1, '#,##0');
  controller.selection.setActive({ row: 1, col: 1 });
  assert.equal(controller.getDisplay(1, 1), '1,230');
  assert.deepEqual(controller.copySelection(), [[current ? '1,230' : '=B1*2']]);
  if (current) assert.deepEqual(controller.copySelection('edit'), [['=B1*2']]);
  controller.setColumnSetFilter(0, ['北']);
  assert.equal(controller.getPhysicalRow(0), 1);
  const render = consumer.require('react-dom/server').renderToStaticMarkup;
  const element = consumer.require('react').createElement;
  assert.match(render(element(api.LatticaGrid, { controller, columns, width: 440, height: 200 })),
    /data-testid="lattica-grid"/);
  const table = render(api.renderStaticTable(controller, columns));
  assert.match(table, /北/);
  assert.doesNotMatch(table, /南/);
  controller.clearView();
  controller.setCellText(0, 1, '300');
  assert.equal(controller.getDisplay(1, 1), '600');
  controller.undoLast();
  assert.equal(controller.getDisplay(1, 1), '1,230');
}

const [archives, previous] = process.argv.slice(2);
assert(archives && previous, 'Usage: check:compat <archives> <previous-archives|--registry>');
await withConsumers(archives, previous, async pair => {
  const before = declarations(pair.previous, false);
  const after = declarations(pair.current, true);
  const old = await modules(pair.previous);
  const next = await modules(pair.current);
  for (const key of packages) {
    const removed = (one, two) => [...one].filter(name => !two.has(name));
    assert.deepEqual(removed(before[key], after[key]), [], 'Missing declarations for ' + key);
    for (const mode of ['esm', 'cjs']) {
      assert.deepEqual(removed(Object.keys(old[mode][key]), new Set(Object.keys(next[mode][key]))), [],
        `Missing ${mode} exports for ${key}`);
    }
    console.log(`${key}: ${pair.previous.versions[key]} → ${pair.current.versions[key]} (${before[key].size} → ${after[key].size} exports)`);
  }
  for (const mode of ['esm', 'cjs']) {
    verifyGrid(pair.previous, old[mode].react, false);
    verifyGrid(pair.current, next[mode].react, true);
  }
});
