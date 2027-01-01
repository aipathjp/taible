// pnpm packs this staging directory. The installed package stays independent
// of the build-only workspace included under source/.
import assert from 'node:assert/strict';
import { sourceLock, sourceTools } from './source-lock.mjs';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
const workspace = read(root);
const pkg = read(process.cwd());
assert.equal(relative(root, process.cwd()).replaceAll('\\', '/'), pkg.repository.directory);
assert.equal(pkg.publishConfig.directory, 'dist/package');
assert.equal(pkg.publishConfig.linkDirectory, false);
assert.equal(pkg.version, workspace.version);
assert.equal(pkg.license, 'GPL-3.0-only');

const stage = join(process.cwd(), pkg.publishConfig.directory);
const source = join(stage, 'source');
// tsup cleans its own outputs only. Never include a stale source file in a later pack.
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage);
mkdirSync(source);
function copy(from, to, name) {
  mkdirSync(dirname(join(to, name)), { recursive: true });
  copyFileSync(join(from, name), join(to, name));
}
function writeManifest(path, manifest) {
  writeFileSync(join(path, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
}

for (const file of ['LICENSE', 'LICENSES/legacy-MIT.txt', 'NOTICE', 'BUILD.md']) copy(root, stage, file);
copy(process.cwd(), stage, 'README.md');
for (const file of ['index.js', 'index.js.map', 'index.cjs', 'index.cjs.map', 'index.d.ts', 'index.d.cts']) {
  copy(process.cwd(), stage, join('dist', file));
}
for (const file of ['tsconfig.base.json', 'pnpm-workspace.yaml']) copy(root, source, file);

// The source workspace contains only build tools and React peers. It resolves the
// Taible dependency graph locally even before any package has been published.
const tools = sourceTools(workspace, pkg);
writeManifest(source, {
  name: 'taible-source',
  version: workspace.version,
  private: true,
  license: workspace.license,
  type: workspace.type,
  engines: workspace.engines,
  packageManager: workspace.packageManager,
  scripts: { build: workspace.scripts.build, typecheck: workspace.scripts.typecheck },
  devDependencies: tools,
  pnpm: workspace.pnpm,
});

const visited = new Map();
function addSource(name) {
  if (visited.has(name)) return;
  assert.match(name, /^@ai-path\/tb-[a-z-]+$/);
  const directory = join('packages', name.slice('@ai-path/tb-'.length));
  const input = join(root, directory);
  const output = join(source, directory);
  const manifest = read(input);
  visited.set(name, manifest);
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, workspace.version);
  assert.equal(manifest.license, pkg.license);
  for (const file of ['tsconfig.json', 'tsup.config.ts']) copy(input, output, file);
  for (const file of readdirSync(join(input, 'src'), { recursive: true })) {
    if (!/\.tsx?$/.test(file) || /(\.test|test-utils|test-helpers)\.tsx?$/.test(file)) continue;
    copy(input, output, join('src', file));
  }
  manifest.private = true;
  delete manifest.files;
  delete manifest.publishConfig;
  delete manifest.scripts.prepack;
  writeManifest(output, manifest);
  for (const [dependency, range] of Object.entries(manifest.dependencies ?? {})) {
    if (range === 'workspace:*') addSource(dependency);
  }
}
addSource(pkg.name);

const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
writeFileSync(join(source, 'pnpm-lock.yaml'), sourceLock(lock, tools, [...visited.values()]));

// The public manifest needs concrete versions and no repository-only hooks.
delete pkg.scripts;
delete pkg.publishConfig.directory;
delete pkg.publishConfig.linkDirectory;
for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
  if (range === 'workspace:*') pkg.dependencies[name] = workspace.version;
}
writeManifest(stage, pkg);
