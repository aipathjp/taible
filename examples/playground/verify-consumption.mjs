/**
 * Exercise public imports in isolation. Run after building the workspace, or
 * pass --archives with the directory produced by check:packages to exercise
 * exactly the verified release bytes. Neither path contacts the registry.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const keys = ['ai', 'collab', 'core', 'data', 'formula', 'io', 'mcp', 'react'];
const manifest = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const { version } = manifest(root);
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 2 && args[0] === '--archives' && args[1]),
  'Usage: node examples/playground/verify-consumption.mjs [--archives directory]');
const archives = args.length ? resolve(args[1]) : null;
const sums = archives && readFileSync(join(archives, 'SHA256SUMS'), 'utf8').split('\n');

function install(key, target) {
  if (archives) {
    const filename = `ai-path-tb-${key}-${version}.tgz`;
    const path = join(archives, filename);
    assert(lstatSync(path).isFile(), filename);
    const archive = readFileSync(path);
    const digest = createHash('sha256').update(archive).digest('hex');
    assert(sums.includes(`${digest}  ${filename}`), `Unverified archive: ${filename}`);
    mkdirSync(target);
    execFileSync('tar', ['-xzf', '-', '-C', target, '--strip-components=1'], { input: archive });
  } else {
    symlinkSync(join(root, 'packages', key), target, 'junction');
  }
  const pkg = manifest(target);
  assert.equal(pkg.name, `@ai-path/tb-${key}`);
  assert.equal(pkg.version, version);
}

function exercise({ ai, collab, core, data, formula, io, mcp, react }, host) {
  assert.equal(core.columnIndexToLabel(26), 'AA');
  const sheet = new formula.SheetEngine();
  sheet.setContent({ row: 0, col: 0 }, 10);
  sheet.setContent({ row: 1, col: 0 }, 20);
  sheet.setContent({ row: 2, col: 0 }, '=SUM(A1:A2)');
  assert.equal(sheet.getValue({ row: 2, col: 0 }), 30);
  const tools = new mcp.ToolDispatcher(mcp.createGridTools(sheet));
  assert.deepEqual(tools.list().map(tool => tool.name).sort(), ['get_cell', 'get_range']);
  assert.deepEqual(tools.call('get_cell', { row: 2, col: 0 }), { ok: true, output: { value: '30' } });

  const rows = [{ area: 'East', amount: 25 }, { area: 'West', amount: 1250 }];
  const fields = ['area', 'amount'];
  const scope = {
    columns: fields, choices: { viewPreset: ['All', 'Large'] },
    analysis: { dimensions: ['area'], measures: ['amount'], aggregates: ['sum'] },
  };
  const candidate = ai.validateTableProposal({ kind: 'proposal', changes: { viewPreset: 'Large' } }, scope);
  const current = { viewPreset: 'All' };
  const preview = ai.previewTableProposal(current, candidate, scope);
  assert.equal(preview.confirm(false, scope, current), null);
  const next = preview.confirm(true, scope, current);
  const view = react.tablePresentation(next, fields, scope.choices.viewPreset);
  assert.equal(view.viewPreset, 'Large');
  const query = {
    filters: [{ field: 'amount', filter: { conditions: [{ kind: 'number', op: 'gte', value: 100 }] } }],
    sort: [{ field: 'amount', direction: 'desc' }],
  };
  const indices = data.queryRowIndices(rows, fields, query);
  assert.deepEqual(indices, [1]);
  const report = ai.analyzeTable(indices.map(i => rows[i]), {
    rows: ['area'], columns: [], value: 'amount', agg: 'sum',
  }, scope);
  assert.deepEqual(report.details(0, 0), [0]);
  assert.equal(report.pivot.grandTotal, 1250);

  const controller = new react.GridController({ rowCount: 0, colCount: 0, formulaPolicy: 'literal' });
  controller.setRecords(rows, fields);
  controller.setColumnFormat(1, '#,##0');
  controller.applyFieldViewQuery(query);
  assert.equal(controller.getRowCount(), indices.length);
  controller.selection.setActive({ row: 0, col: 1 });
  assert.deepEqual(controller.copySelection(), [['1,250']]);
  controller.paste([['2,500']]);
  assert.equal(controller.getValue(0, 1), 2500);
  assert.equal(react.TaibleGrid, react.LatticaGrid);
  const html = host('react-dom/server').renderToStaticMarkup(host('react').createElement(react.TaibleGroup, {
    title: 'Orders', design: view.design, bodyScroll: { maxVisibleRows: 8 },
    tables: [{ id: 'open', title: 'Open', controller }],
  }));
  assert.match(html, /data-testid="lattica-grid"/);
  assert.match(html, /Orders/);

  assert.equal(io.serializeTsv([['a', 'b']]), 'a\tb');
  assert.deepEqual(io.parseTsv('a\tb'), [['a', 'b']]);
  assert.equal(io.toClipboardText([['=1+1']]), "'=1+1");
  const matrix = [['Code', 'Amount'], ['007', 92]];
  const xlsx = io.matrixToXlsx(matrix);
  assert.equal(xlsx[0], 0x50);
  assert.equal(xlsx[1], 0x4b);
  assert.deepEqual(io.readXlsx(xlsx).sheets[0].rows, matrix);

  const net = new collab.InMemoryNetwork();
  const a = new collab.CollabSession('a', net.connect(), { documentId: 'orders' });
  const b = new collab.CollabSession('b', net.connect(), { documentId: 'orders' });
  a.setCell('r1', 'hello');
  assert.equal(b.doc.get('r1'), 'hello');
  assert.ok(collab.keyBetween(null, null).length > 0);
  a.leave();
  b.leave();
}

const temp = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'taible-consumer-'));
try {
  const modules = join(temp, 'node_modules');
  mkdirSync(join(modules, '@ai-path'), { recursive: true });
  const require = createRequire(import.meta.url);
  for (const peer of ['react', 'react-dom']) {
    symlinkSync(dirname(require.resolve(peer + '/package.json')), join(modules, peer), 'junction');
  }
  for (const key of keys) install(key, join(modules, '@ai-path', 'tb-' + key));
  // Resolve both export conditions from the consumer, independently of the
  // playground's own direct dependencies.
  const entry = join(temp, 'consumer.mjs');
  writeFileSync(entry, keys.map(key => `export * as ${key} from '@ai-path/tb-${key}';`).join('\n'));
  const host = createRequire(entry);
  exercise(await import(pathToFileURL(entry).href), host);
  exercise(Object.fromEntries(keys.map(key => [key, host('@ai-path/tb-' + key)])), host);
  console.log(`Verified ${keys.length} Taible ${archives ? 'archives' : 'workspace packages'} in ESM and CommonJS`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
