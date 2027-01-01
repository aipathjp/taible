import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { arch, availableParallelism, cpus, platform } from 'node:os';
import { benchmark } from './performance.mjs';
import { withConsumers } from './release-consumer.mjs';
import { sha256 } from './release-info.mjs';
import { join } from 'node:path';

const [archives, previous, output, flag, ceiling] = process.argv.slice(2);
assert(archives && previous && output && (process.argv.length === 5 || (process.argv.length === 7 && flag === '--max-ms')),
  'Usage: check:performance <archives> <previous-archives|--registry> <report> [--max-ms value]');
const budget = JSON.parse(readFileSync(new URL('./performance-budget.json', import.meta.url)));
if (ceiling !== undefined) {
  assert(Number(ceiling) > 0 && Number(ceiling) <= budget.maxP95Ms, 'The override must tighten the time limit');
  budget.maxP95Ms = Number(ceiling);
}

await withConsumers(archives, previous, async pair => {
  const report = {
    schema: 1, commit: pair.inventory.commit, clean: pair.inventory.clean,
    inventorySha256: sha256(readFileSync(join(archives, 'inventory.json'))),
    previous: pair.previous.versions, current: pair.current.versions,
    environment: {
      node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model,
      availableCpus: availableParallelism(), gcBeforeTrial: !!global.gc,
    },
    ...await benchmark(pair, budget),
  };
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ p95: report.primary.current.ms?.p95, peakRssMiB: report.primary.peakRssMiB,
    failures: report.primary.failures, reducedP95: report.diagnostic?.current.ms?.p95 }));
  if (!report.ok) process.exitCode = 1;
});
