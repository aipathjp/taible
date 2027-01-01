// Validate the actual pnpm tarballs. No registry access or publication is needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceLock, sourceTools } from './source-lock.mjs';
import { checkContents, component, packages as dirs, sha256 } from './release-info.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const workspace = read(root);
const run = (cwd, cmd, args) => execFileSync(cmd, args, {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
});
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const compare = (actual, expected) => assert.equal(hash(actual), hash(expected), actual);

assert.equal(workspace.license, 'GPL-3.0-only');
assert.equal(workspace.repository.url, 'git+https://github.com/aipathjp/taible.git');
assert.equal(hash(join(root, 'LICENSE')), '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986');
assert.equal(hash(join(root, 'LICENSES/legacy-MIT.txt')), '6f0c6d1c789b62aa7c1b32dfce4b66f39d5aaa70fb43c57054ac055cf48eac5f');

const [destination, mode] = process.argv.slice(2);
assert(destination && (!mode || mode === '--rebuild'), 'Usage: pnpm run check:packages <empty-directory> [--rebuild]');
const output = resolve(destination);
mkdirSync(output, { recursive: true });
assert.equal(readdirSync(output).length, 0, 'Choose an empty archive directory');
const artifacts = ['index.js', 'index.js.map', 'index.cjs', 'index.cjs.map', 'index.d.ts', 'index.d.cts'];

function verify(dir, archive, temp) {
  const path = join(root, 'packages', dir);
  const pkg = read(path);
  const files = new Map([
    ['package.json', null], ['source/package.json', null], ['source/pnpm-lock.yaml', null],
    ['README.md', join(path, 'README.md')],
  ]);
  for (const file of ['LICENSE', 'LICENSES/legacy-MIT.txt', 'NOTICE', 'BUILD.md']) files.set(file, join(root, file));
  for (const file of ['pnpm-workspace.yaml', 'tsconfig.base.json']) files.set('source/' + file, join(root, file));
  for (const file of artifacts) files.set('dist/' + file, join(path, 'dist', file));

  // Independently enumerate the original production sources and dependency closure.
  const included = new Set([dir]);
  for (const name of included) {
    assert(dirs.includes(name));
    const input = join(root, 'packages', name);
    const prefix = `source/packages/${name}/`;
    files.set(prefix + 'package.json', null);
    for (const file of ['tsconfig.json', 'tsup.config.ts']) files.set(prefix + file, join(input, file));
    for (const file of readdirSync(join(input, 'src'), { recursive: true })) {
      if (!/\.tsx?$/.test(file) || file.includes('.test.') || ['test-utils.ts', 'test-helpers.ts'].includes(file)) continue;
      files.set(prefix + 'src/' + file.replaceAll('\\', '/'), join(input, 'src', file));
    }
    for (const dep of Object.keys(read(input).dependencies ?? {})) {
      if (dep.startsWith('@ai-path/tb-')) included.add(dep.slice('@ai-path/tb-'.length));
    }
  }

  const names = run(root, 'tar', ['-tzf', archive]).trim().split('\n');
  assert.deepEqual(names.sort(), [...files.keys()].map(file => 'package/' + file).sort());
  const types = run(root, 'tar', ['-tvzf', archive]).trim().split('\n');
  assert(types.length === names.length && types.every(line => line.startsWith('-')), 'Non-regular archive member');
  run(root, 'tar', ['-xzf', archive, '-C', temp]);
  const packed = join(temp, 'package');
  for (const [file, original] of files) {
    const path = join(packed, file);
    if (original) compare(path, original);
    checkContents(readFileSync(path, 'utf8'));
  }
  const meta = read(packed);
  assert.equal(meta.name, '@ai-path/tb-' + dir);
  assert.equal(meta.version, workspace.version);
  assert.equal(meta.license, workspace.license);
  assert.equal(meta.private, undefined);
  assert.equal(meta.scripts, undefined);
  assert.equal(meta.publishConfig.directory, undefined);
  assert.equal(meta.publishConfig.linkDirectory, undefined);
  assert.equal(meta.repository.url, workspace.repository.url);
  assert.equal(meta.repository.directory, 'packages/' + dir);
  assert.equal(meta.homepage, workspace.homepage);
  assert.deepEqual(meta.bugs, workspace.bugs);
  assert.deepEqual(meta.exports, pkg.exports);
  assert.deepEqual(meta.peerDependencies, pkg.peerDependencies);
  const deps = Object.entries(pkg.dependencies ?? {}).map(([name, range]) =>
    [name, range === 'workspace:*' ? workspace.version : range]);
  assert.deepEqual(meta.dependencies ?? {}, Object.fromEntries(deps));

  const source = join(packed, 'source');
  assert.equal(read(source).packageManager, workspace.packageManager);
  const tools = sourceTools(workspace, pkg);
  assert.deepEqual(read(source).devDependencies, tools);
  const projects = [...included].map(name => read(join(root, 'packages', name)));
  const expectedLock = sourceLock(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'), tools, projects);
  assert.equal(hash(join(source, 'pnpm-lock.yaml')), sha256(expectedLock),
    'Source lock differs from the workspace dependency graph');
  for (const name of included) {
    const original = read(join(root, 'packages', name));
    const local = read(join(source, 'packages', name));
    assert.equal(local.private, true);
    assert.equal(local.license, workspace.license);
    assert.equal(local.version, workspace.version);
    assert.equal(local.name, original.name);
    assert.deepEqual(local.dependencies, original.dependencies);
    assert.deepEqual(local.scripts, { build: original.scripts.build, typecheck: original.scripts.typecheck });
  }
  if (mode === '--rebuild') {
    run(source, 'pnpm', ['install', '--offline', '--ignore-scripts', '--frozen-lockfile']);
    run(source, 'pnpm', ['run', 'build']);
    run(source, 'pnpm', ['run', 'typecheck']);
    for (const file of artifacts) {
      compare(join(source, 'packages', dir, 'dist', file), join(packed, 'dist', file));
    }
  }
  const entry = component(dir, meta, readFileSync(archive));
  process.stdout.write(`${meta.name}@${meta.version} verified (${files.size} files)\n`);
  return { ...entry, sourceLockSha256: hash(join(source, 'pnpm-lock.yaml')) };
}

const checksums = [];
const entries = [];
const commit = run(root, 'git', ['rev-parse', 'HEAD']).trim();
const clean = () => run(root, 'git', ['status', '--porcelain', '--untracked-files=normal']).trim() === '';
const initiallyClean = clean();
for (const dir of dirs) {
  const temp = mkdtempSync(join(output, '.inspect-'));
  try {
    run(join(root, 'packages', dir), 'pnpm', ['pack', '--pack-destination', output]);
    const filename = `ai-path-tb-${dir}-${workspace.version}.tgz`;
    const archive = join(output, filename);
    const digest = hash(archive);
    entries.push(verify(dir, archive, temp));
    assert.equal(hash(archive), digest);
    checksums.push(`${digest}  ${filename}\n`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
writeFileSync(join(output, 'SHA256SUMS'), checksums.join(''), { flag: 'wx' });

const tool = name => {
  const pkg = read(join(root, 'node_modules', name));
  return { name: pkg.name, version: pkg.version, license: pkg.license };
};
const inventory = {
  schema: 1, repository: workspace.repository.url, version: workspace.version,
  commit, clean: initiallyClean && clean() && commit === run(root, 'git', ['rev-parse', 'HEAD']).trim(),
  rebuilt: mode === '--rebuild', node: process.version, packageManager: workspace.packageManager,
  lockSha256: hash(join(root, 'pnpm-lock.yaml')), buildTools: ['typescript', 'tsup'].map(tool),
  licenseSha256: hash(join(root, 'LICENSE')), noticeSha256: hash(join(root, 'NOTICE')),
  packages: entries,
};
writeFileSync(join(output, 'inventory.json'), JSON.stringify(inventory, null, 2) + '\n', { flag: 'wx' });
