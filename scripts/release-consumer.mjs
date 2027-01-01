// Use tarball bytes from the inventory for all checks. Resolve the previous
// release by exact version and integrity, without running package scripts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { filename, integrity, packages, readInventory } from './release-info.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const pinned = JSON.parse(readFileSync(new URL('./previous-packages.json', import.meta.url)));

async function previous(key, source) {
  const { version, integrity: expected } = pinned[key];
  let bytes;
  if (source === '--registry') {
    const url = `https://registry.npmjs.org/@ai-path/tb-${key}/-/tb-${key}-${version}.tgz`;
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    assert(response.ok, `Previous archive unavailable for ${key}`);
    bytes = Buffer.from(await response.arrayBuffer());
  } else {
    bytes = readFileSync(join(source, filename(key, version)));
  }
  assert.equal(integrity(bytes), expected, 'Previous archive integrity mismatch');
  return { bytes, version };
}

async function install(directory, label, fetchArchive) {
  const home = join(directory, label);
  const modules = join(home, 'node_modules');
  mkdirSync(join(modules, '@ai-path'), { recursive: true });
  for (const peer of ['react', 'react-dom', '@types']) {
    symlinkSync(join(root, 'node_modules', peer), join(modules, peer), 'junction');
  }
  const versions = {};
  for (const key of packages) {
    const { bytes, version } = await fetchArchive(key);
    const name = '@ai-path/tb-' + key;
    const path = join(modules, name);
    mkdirSync(path);
    execFileSync('tar', ['-xzf', '-', '-C', path, '--strip-components=1'], { input: bytes });
    const meta = JSON.parse(readFileSync(join(path, 'package.json')));
    assert.equal(meta.name, name);
    assert.equal(meta.version, version);
    versions[key] = version;
  }
  return { home, versions, require: createRequire(join(home, 'consumer.cjs')) };
}

export async function withConsumers(archives, baseline, work) {
  const inventory = readInventory(archives);
  const temp = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'taible-compare-'));
  try {
    const current = await install(temp, 'current', key => {
      const item = inventory.packages.find(pkg => pkg.key === key);
      const bytes = readFileSync(join(archives, item.file));
      assert.equal(integrity(bytes), item.integrity);
      return { bytes, version: item.version };
    });
    const previousVersion = await install(temp, 'previous', key => previous(key, baseline));
    return await work({ current, previous: previousVersion, inventory });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
