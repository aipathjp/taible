import assert from 'node:assert/strict';
import { readInventory, selectArchives } from './release-info.mjs';

const [directory, mode = '--offline', filter = ''] = process.argv.slice(2);
assert(directory && process.argv.length <= 5,
  'Usage: check:release <archives> [--offline|--pending|--published] [react,core]');
const inventory = readInventory(directory, process.env.EXPECTED_INVENTORY_SHA256);
if (process.env.GITHUB_ACTIONS === 'true') {
  assert.equal(inventory.commit, process.env.GITHUB_SHA);
  assert.equal(inventory.clean, true, 'Release requires a clean checkout');
  assert.equal(inventory.rebuilt, true, 'Release requires a rebuild');
}
const files = await selectArchives(inventory, filter, mode);
for (const file of files) console.log(file);
