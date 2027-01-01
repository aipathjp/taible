// Read only the block format emitted by this workspace's pinned pnpm v10.
// Keep the original record bytes, including peer-qualified IDs and integrity.
// Resolving even offline can silently drop uncached optional native packages.
import assert from 'node:assert/strict';

function records(section, name) {
  const [header, ...blocks] = section.split('\n\n');
  assert.equal(header, name + ':');
  const entries = new Map();
  for (const block of blocks) {
    const match = /^  ('?)([^'\s:]+)\1:(?: \{\})?(?:\n    [^\n]*)*$/.exec(block);
    assert(match, 'Unsupported ' + name + ' record');
    const key = match[2];
    assert(!entries.has(key), 'Duplicate lock entry: ' + key);
    entries.set(key, block);
  }
  return entries;
}

export function sourceTools(workspace, pkg) {
  const names = ['typescript', 'tsup', '@types/node'];
  if (pkg.peerDependencies?.react) names.push('react', 'react-dom', '@types/react', '@types/react-dom');
  return Object.fromEntries(names.map(name => [name, workspace.devDependencies[name]]));
}

export function sourceLock(lock, tools, projects) {
  const sections = lock.replaceAll('\r\n', '\n').trimEnd().split(/\n\n(?=\S)/);
  assert.equal(sections.length, 6, 'Unsupported lock sections');
  const [version, settings, overrides, importers, packages, snapshots] = sections;
  assert.equal(version, "lockfileVersion: '9.0'");
  assert.equal(settings, 'settings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false');
  assert.match(overrides, /^overrides:(?:\n  [^\n]+)+$/);
  const roots = records(importers, 'importers');
  const metadata = records(packages, 'packages');
  const graph = records(snapshots, 'snapshots');
  const local = new Map(projects.map(pkg => [pkg.name, pkg.repository.directory]));
  const used = new Set();
  const required = new Set();
  const resolutions = new Set();

  // A package first encountered through an optional peer may also have a
  // mandatory path (e.g. TypeScript). Upgrade that entire path when found.
  function visit(id, optional) {
    if (required.has(id) || (optional && used.has(id))) return;
    const snapshot = graph.get(id);
    assert(snapshot, 'Missing snapshot: ' + id);
    used.add(id);
    if (!optional) required.add(id);
    const key = id.split('(')[0];
    const record = metadata.get(key);
    assert(record, 'Missing package: ' + key);
    const [, resolution, ...fields] = record.split('\n');
    assert.match(resolution, /^    resolution: \{integrity: sha512-[A-Za-z0-9+/]{86}==\}$/, 'Unsupported integrity for ' + key);
    for (const field of fields) {
      assert.match(field, /^    (?:(?:cpu|os|libc|engines|hasBin|peerDependencies|peerDependenciesMeta):|  )/);
    }
    resolutions.add(key);

    let field;
    for (const line of snapshot.split('\n').slice(1)) {
      if (line === '    optional: true') continue;
      const header = /^    (dependencies|optionalDependencies|transitivePeerDependencies):$/.exec(line);
      if (header) {
        field = header[1];
      } else if (field === 'transitivePeerDependencies') {
        assert.match(line, /^      - \S+$/);
      } else {
        const dep = /^      '?([@\w./-]+)'?: (\d+\.\d+\.\d+[\w.@/()-]*)$/.exec(line);
        assert(field && dep, 'Unsupported dependency in ' + id);
        visit(dep[1] + '@' + dep[2], optional || field === 'optionalDependencies');
      }
    }
  }

  function importer(path, expected) {
    const block = roots.get(path);
    assert(block, 'Missing importer: ' + path);
    const [head, ...lines] = block.split('\n');
    const root = path === '.';
    if (!root) assert.equal(lines.pop(), '    publishDirectory: dist/package');
    if (!lines.length) {
      assert.deepEqual(expected, {});
      return head + ' {}';
    }
    const field = lines.shift();
    assert.equal(field, root ? '    devDependencies:' : '    dependencies:');
    const selected = [head, field];
    const found = new Set();
    for (let i = 0; i < lines.length; i += 3) {
      const entry = lines.slice(i, i + 3).join('\n');
      const match = /^      '?([@\w./-]+)'?:\n        specifier: '?([^'\n]+)'?\n        version: (\S+)$/.exec(entry);
      assert(match, 'Unsupported importer dependency in ' + path);
      const [, name, specifier, resolved] = match;
      if (root && !Object.hasOwn(expected, name)) continue;
      assert(!found.has(name) && Object.hasOwn(expected, name), 'Unexpected dependency: ' + name);
      found.add(name);
      assert.equal(specifier, expected[name], 'Specifier mismatch: ' + name);
      if (specifier === 'workspace:*') {
        assert(local.has(name), 'Missing workspace dependency: ' + name);
        assert.equal(resolved, 'link:../' + local.get(name).split('/')[1]);
      } else {
        visit(name + '@' + resolved, false);
      }
      selected.push(entry);
    }
    assert.deepEqual(found, new Set(Object.keys(expected)));
    return selected.join('\n');
  }

  const entries = projects.map(pkg =>
    importer(local.get(pkg.name), { ...pkg.dependencies, ...pkg.peerDependencies }));
  const result = [version, settings, overrides, 'importers:', importer('.', tools), ...entries.sort(), 'packages:'];
  for (const [key, record] of metadata) if (resolutions.has(key)) result.push(record);
  result.push('snapshots:');
  for (const [id, record] of graph) {
    if (!used.has(id)) continue;
    const body = record.replace(/\n    optional: true$/, '');
    result.push(required.has(id) ? body : body.replace(/: \{\}$/, ':') + '\n    optional: true');
  }
  return result.join('\n\n') + '\n';
}
