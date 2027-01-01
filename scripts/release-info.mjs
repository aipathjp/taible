// Shared checks for local builds and the read-only release job.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const packages = ['core', 'formula', 'data', 'io', 'collab', 'ai', 'mcp', 'react'];
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const integrity = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64');
export const filename = (key, version) => `ai-path-tb-${key}-${version}.tgz`;

export function selectedKeys(filter) {
  if (filter === '') return packages;
  const keys = filter.split(',').map(part => part.trim());
  assert(keys.every(key => packages.includes(key)) && new Set(keys).size === keys.length, 'Invalid package selection');
  return packages.filter(key => keys.includes(key));
}

// Never echo a possible credential. Check even the generated JS and source maps.
export function checkContents(text) {
  const secret = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|npm_|sk_live_)[a-zA-Z0-9_]{24,}|\bAKIA[0-9A-Z]{16}\b|(?:^|\s)(?:_authToken|NODE_AUTH_TOKEN|NPM_TOKEN|DATABASE_URL)\s*=\s*\S|:\/\/[^/:\s'"]+:[^/@\s'"]+@/m;
  if (secret.test(text)) throw new Error('Potential secret in an archive member');
}

export function component(key, metadata, bytes) {
  assert(packages.includes(key));
  const { name, version, license, dependencies = {}, peerDependencies = {}, publishConfig } = metadata;
  assert.equal(name, '@ai-path/tb-' + key);
  assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  assert.equal(license, 'GPL-3.0-only');
  assert.equal(publishConfig.access, 'public');
  assert(Object.keys(publishConfig).every(k => ['access', 'provenance'].includes(k)));
  assert(!metadata.scripts && !metadata.private && !metadata.bundledDependencies && !metadata.bundleDependencies);
  assert(!metadata.optionalDependencies && !metadata.overrides && !metadata.bin);
  // Runtime dependencies are version-aligned Taible packages only. The
  // React bindings have two explicit external peers, supplied by the host.
  for (const [dependency, range] of Object.entries(dependencies)) {
    assert(packages.some(id => dependency === '@ai-path/tb-' + id && id !== key), 'Unexpected runtime dependency');
    assert.equal(range, version);
  }
  assert.deepEqual(peerDependencies, key === 'react' ? { react: '>=18', 'react-dom': '>=18' } : {});
  return {
    key, name, version, license, dependencies, peerDependencies,
    file: filename(key, version), bytes: bytes.length, sha256: sha256(bytes), integrity: integrity(bytes),
  };
}

function checkedRead(directory, name) {
  const path = join(directory, name);
  assert(lstatSync(path).isFile(), 'Expected a regular file');
  return readFileSync(path);
}

export function readInventory(directory, expectedHash) {
  const buffer = checkedRead(directory, 'inventory.json');
  if (expectedHash) assert.equal(sha256(buffer), expectedHash, 'Inventory fingerprint differs');
  const inventory = JSON.parse(buffer);
  assert.equal(inventory.schema, 1);
  assert.equal(inventory.repository, 'git+https://github.com/aipathjp/taible.git');
  assert.match(inventory.commit, /^[0-9a-f]{40}$/);
  assert.match(inventory.lockSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(inventory.packages.map(item => item.key), packages);
  const names = ['inventory.json', 'SHA256SUMS'];
  const sums = [];
  for (const item of inventory.packages) {
    assert.equal(item.version, inventory.version);
    assert.equal(item.name, '@ai-path/tb-' + item.key);
    assert.equal(item.file, filename(item.key, inventory.version));
    assert.match(item.file, /^[a-zA-Z0-9.-]+\.tgz$/);
    const bytes = checkedRead(directory, item.file);
    assert.equal(bytes.length, item.bytes);
    assert.equal(sha256(bytes), item.sha256, 'Archive SHA-256 mismatch');
    assert.equal(integrity(bytes), item.integrity, 'Archive SRI mismatch');
    names.push(item.file);
    sums.push(`${item.sha256}  ${item.file}\n`);
  }
  assert.equal(checkedRead(directory, 'SHA256SUMS').toString(), sums.join(''));
  assert.deepEqual(readdirSync(directory).sort(), names.sort());
  return inventory;
}

export async function selectArchives(inventory, filter, mode, request = fetch) {
  const keys = selectedKeys(filter);
  const selected = [];
  assert(['--offline', '--pending', '--published'].includes(mode), 'Unknown check mode');
  for (const item of inventory.packages) {
    if (!keys.includes(item.key)) continue;
    if (mode !== '--offline') {
      const response = await request(`https://registry.npmjs.org/${encodeURIComponent(item.name)}/${item.version}`,
        { redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (response.status === 200) {
        const remote = await response.json();
        assert.equal(remote.name, item.name);
        assert.equal(remote.version, item.version);
        assert.equal(remote.dist?.integrity, item.integrity, 'Published bytes differ from the archive');
        if (mode === '--pending') continue;
      } else {
        assert(response.status === 404 && mode === '--pending', `Registry status ${response.status} for ${item.name}`);
      }
    }
    selected.push(item.file);
  }
  return selected;
}
