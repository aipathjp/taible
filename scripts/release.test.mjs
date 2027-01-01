import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sourceLock, sourceTools } from './source-lock.mjs';
import {
  checkContents, component, packages, readInventory, selectArchives, selectedKeys, sha256,
} from './release-info.mjs';

const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
const version = '1.0.0';
const metadata = key => ({
  name: '@ai-path/tb-' + key, version, license: 'GPL-3.0-only', publishConfig: { access: 'public' },
  peerDependencies: key === 'react' ? { react: '>=18', 'react-dom': '>=18' } : {},
});
const archive = key => Buffer.from('test archive for ' + key);
const inventory = {
  schema: 1, commit: 'c'.repeat(40), clean: true, rebuilt: true, lockSha256: 'd'.repeat(64),
  repository: 'git+https://github.com/aipathjp/taible.git', version,
  packages: packages.map(key => component(key, metadata(key), archive(key))),
};
const serialized = JSON.stringify(inventory);
const hash = sha256(serialized);

function fixture(t) {
  const dir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'taible-integrity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const pkg of inventory.packages) writeFileSync(join(dir, pkg.file), archive(pkg.key));
  writeFileSync(join(dir, 'inventory.json'), serialized);
  writeFileSync(join(dir, 'SHA256SUMS'), inventory.packages.map(item => item.sha256 + '  ' + item.file + '\n').join(''));
  return dir;
}

test('release jobs separate checkout from publication and pin every action', () => {
  const [verify, publish] = workflow.split('\n  publish:\n');
  assert.match(verify, /permissions:\n  contents: read/);
  assert.doesNotMatch(verify, /id-token:|npm publish|secrets\./);
  assert.match(publish, /needs: verify/);
  assert.match(publish, /!inputs\.dry_run/);
  assert.match(publish, /id-token: write/);
  assert.doesNotMatch(publish, /checkout|pnpm |npm install|secrets\./);
  assert.match(publish, /npm publish "\.\/\$archive" --ignore-scripts --access public --provenance/);
  for (const line of workflow.split('\n').filter(line => line.includes('uses:'))) {
    assert.match(line, /@[a-f0-9]{40}(?:\s|$)/);
  }
});

test('the publisher independently validates every file, the commit, selection and inventory', t => {
  const dir = fixture(t);
  const program = workflow.split("<<'VERIFY'\n")[1].split('\n          VERIFY')[0];
  const run = (patch = {}) => spawnSync(process.execPath, ['--input-type=module'], {
    cwd: dir, input: program, encoding: 'utf8',
    env: { INVENTORY_SHA256: hash, SOURCE_SHA: inventory.commit, SELECTED: inventory.packages[0].file, ...patch },
  });
  assert.equal(run().status, 0);
  assert.equal(run().stdout.trim(), inventory.packages[0].file);
  for (const patch of [{ SOURCE_SHA: 'd'.repeat(40) }, { INVENTORY_SHA256: '' }, { SELECTED: '../other.tgz' }]) {
    assert.notEqual(run(patch).status, 0);
  }
  // An unselected file must also block the entire publication.
  const last = inventory.packages.at(-1);
  writeFileSync(join(dir, last.file), Buffer.alloc(last.bytes));
  assert.notEqual(run().status, 0);
  assert.throws(() => readInventory(dir), /SHA-256/);
});

test('offline verification requires a complete inventory and rejects extra files and links', async t => {
  const dir = fixture(t);
  const read = () => readInventory(dir, hash);
  const selected = await selectArchives(read(), ' react,core ', '--offline');
  assert.deepEqual(selected, [inventory.packages[0].file, inventory.packages.at(-1).file]);
  assert.throws(() => readInventory(dir, 'different'));
  assert.deepEqual(selectedKeys(''), packages);
  for (const filter of ['core,core', 'core,', '*', 'unknown', 'react\ncore']) assert.throws(() => selectedKeys(filter));
  for (const filename of ['extra.tgz', 'SHA256SUMS', 'inventory.json']) {
    const file = join(dir, filename);
    rmSync(file, { force: true });
    symlinkSync(join(dir, selected[0]), file);
    assert.throws(read);
    rmSync(file);
  }
});

test('published integrity, missing versions and registry failures have separate outcomes', async () => {
  const item = inventory.packages[0];
  const check = (status, mode, value) => selectArchives(inventory, item.key, mode, async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(url, 'https://registry.npmjs.org/%40ai-path%2Ftb-core/1.0.0');
    return Response.json({ ...item, dist: { integrity: value } }, { status });
  });
  assert.deepEqual(await check(404, '--pending'), [item.file]);
  assert.deepEqual(await check(200, '--pending', item.integrity), []);
  assert.deepEqual(await check(200, '--published', item.integrity), [item.file]);
  await assert.rejects(check(404, '--published'));
  for (const mode of ['--pending', '--published']) {
    await assert.rejects(check(200, mode, 'different'));
    for (const status of [401, 403, 429, 503]) await assert.rejects(check(status, mode));
  }
});

test('block unexpected dependencies, registry overrides, scripts and sensitive content', () => {
  for (const patch of [
    { dependencies: { external: '1.0.0' } }, { dependencies: { '@ai-path/tb-data': 'workspace:*' } },
    { publishConfig: { access: 'public', registry: 'other' } }, { scripts: { postinstall: 'unexpected' } },
    { license: 'MIT' }, { peerDependencies: { unexpected: '*' } },
  ]) assert.throws(() => component('core', { ...metadata('core'), ...patch }, archive('core')));
  checkContents('Normal documentation');
  for (const text of ['npm_' + 'x'.repeat(38), '-----BEGIN ' + 'PRIVATE KEY-----', '_authToken' + '=example']) {
    assert.throws(() => checkContents(text), /Potential secret/);
  }
});

const repositoryFile = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const repositoryLock = repositoryFile('pnpm-lock.yaml');
const workspace = JSON.parse(repositoryFile('package.json'));
const project = name => JSON.parse(repositoryFile('packages/' + name + '/package.json'));

test('source locks retain native builds and peer resolutions without consulting the package store', () => {
  for (const key of packages) {
    const names = new Set([key]);
    for (const name of names) {
      for (const dep of Object.keys(project(name).dependencies ?? {})) names.add(dep.split('tb-')[1]);
    }
    const projects = [...names].map(project);
    const tools = sourceTools(workspace, projects[0]);
    const lock = sourceLock(repositoryLock, tools, projects);
    assert.equal(sourceLock(repositoryLock.replaceAll('\n', '\r\n'), tools, projects.reverse()), lock);
    assert(!lock.includes('examples/playground') && !lock.includes('publishDirectory:'));
    assert.equal(lock.includes('  packages/react:'), key === 'react');
    assert.equal(lock.includes('  react-dom@'), key === 'react');
    for (const name of packages) assert.equal(lock.includes('  packages/' + name + ':'), names.has(name));
    for (const native of ['@rollup/rollup-linux-x64-gnu', '@rollup/rollup-darwin-arm64',
      '@rollup/rollup-win32-x64-msvc', '@esbuild/linux-x64', '@esbuild/darwin-arm64', '@esbuild/win32-x64']) {
      const edge = "      '" + native + "': ";
      const resolved = lock.split('\n').find(line => line.startsWith(edge))?.slice(edge.length);
      assert(resolved, native);
      const recordHeader = "  '" + native + '@' + resolved + "':\n";
      const records = repositoryLock.split('\n\n').filter(block => block.startsWith(recordHeader));
      assert.equal(records.length, 2);
      for (const record of records) assert(lock.includes(record));
    }
    // PostCSS is only an optional peer here. TypeScript is also a direct build dependency.
    assert.match(lock.split('\n\n').find(block => /^  postcss@[\d.]+:\n    dependencies:/.test(block)), /\n    optional: true$/);
    assert.match(lock, /\n  typescript@[\d.]+: \{\}\n/);
  }
});

test('source lock creation rejects unsupported or incomplete resolutions', () => {
  const core = project('core');
  const build = (lock, projects = [core]) => sourceLock(lock, sourceTools(workspace, core), projects);
  const fail = (pattern, replacement) => {
    const changed = repositoryLock.replace(pattern, replacement);
    assert.notEqual(changed, repositoryLock);
    assert.throws(() => build(changed));
  };
  fail("lockfileVersion: '9.0'", "lockfileVersion: '10.0'");
  fail(/(      tsup:\n        specifier: ).+/, '$1^0.0.1');
  fail(/(  '@rollup\/rollup-linux-x64-gnu@[^']+':\n    resolution: ).+/, '$1{}');
  fail(/(      '@rollup\/rollup-linux-x64-gnu': ).+/, '$10.0.0');
  fail(/(  rollup@[\d.]+:\n)    dependencies:/, '$1    foreignDependencies:');
  fail(/(  '@rollup\/rollup-darwin-arm64@[^']+':\n    optional: true)/, '$1\n\n$1');
  assert.throws(() => build(repositoryLock, [project('data')]), /Missing workspace dependency/);
});
