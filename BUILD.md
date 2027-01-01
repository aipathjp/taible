# Building Taible

Use Node.js 20 or newer and the pnpm version in the workspace's `packageManager` field.

## From an extracted npm package

Extract one archive into an empty directory. From its `package/` directory, run

```sh
cd source
pnpm install --frozen-lockfile
pnpm run build
pnpm run typecheck
```

The included workspace contains this package, the Taible packages it needs,
their TypeScript sources and the shared build configuration. The install step
resolves external build tools and any React peers. It does not require a
published copy of Taible.

Each package produces ESM, CommonJS, declaration files and source maps under
`source/packages/<name>/dist/`. For example, `@ai-path/tb-react` builds under
`source/packages/react/dist/`. To run a modified version, use the rebuilt
packages together, including any modified dependencies.

## From the repository

Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run typecheck
pnpm run lint
pnpm run coverage
```

To create and verify local archives, choose an empty output directory and run
`pnpm run check:packages <directory>`. This uses `pnpm pack` and the system
`tar` utility. It checks the file list, licenses, notices, sources, metadata
and pinned package dependencies. It writes `SHA256SUMS` and `inventory.json` after all eight
archives pass. The inventory records the commit, checkout state, tool versions,
lockfile hashes, notices, runtime dependencies, peers and archive fingerprints. It does not publish anything.

Add `--rebuild` after the directory to install each included workspace offline
from the pnpm store, type-check it and compare its rebuilt outputs byte for
byte with the packaged files. Run the repository install first to populate
the store. The release workflow uses this mode and checks the selected
archive's name and SHA-256 digest immediately before using that file. It does
not rebuild the archive between verification and publication.

For a single package, run `pnpm --dir packages/core pack --pack-destination <directory>`
after the workspace build. The prepack script rebuilds the package and stages
only the distribution files, notices and corresponding source workspace.

## Check a release locally

Use a clean checkout and a new directory outside the checkout. The comparison
commands accept a directory containing the previous eight tarballs, named
`ai-path-tb-<name>-<version>.tgz`. Their versions and SHA-512 integrity values
are pinned in `scripts/previous-packages.json`. To fetch these exact public
archives from npm, replace `"$previous"` with `--registry`. The commands use
the current workspace's React peers and TypeScript for both releases.

```sh
pnpm run check:packages "$archives" --rebuild
node examples/playground/verify-consumption.mjs --archives "$archives"
pnpm run check:compat "$archives" "$previous"
pnpm run check:performance "$archives" "$previous" "$report"
pnpm run check:release "$archives" --offline react,core
```

Choose a new `report` JSON path **outside** the archives directory. The performance
check alternates the previous and current versions on the same workload.
`scripts/performance-budget.json` sets the run counts and gates. Keep the
machine idle, use the same Node version and compare the recorded distributions.
A failed limit triggers a diagnostic rerun on a smaller dataset and keeps the
original failure status. These are release checks for a controlled workload.
Application latency also depends on rendering, backend and network conditions.

The benchmark loads a deterministic Japanese table, edits a fraction of the
rows, verifies dependent formulas, filters and sorts the result, checks the
sum and reads three windows with a fixed local delay. It uses no remote data
service. The JSON includes per-phase timings and samples after warmup.
The gates check the candidate's 95th percentile, its median relative to the
previous release with a noise floor, and peak process RSS across both
versions. Choose the same Node version and repeat on an idle machine before
attributing a difference to a code change.

For a negative check, append `--max-ms 0.000001` to `check:performance` with
a fresh output path. Expect a nonzero exit status and a reduced-row diagnostic.
This override can only tighten the gate. Reports contain no source rows and
remain separate from the package inventory.

`check:release` checks the inventory and every archive before selecting any
files. Omit the comma-separated names to select all packages. Supply
`EXPECTED_INVENTORY_SHA256` from a trusted build log to verify the inventory
itself. The default mode stays offline. `--pending` reads npm metadata and
lists unpublished versions. `--published` checks that the selected public
versions exist and match the local SHA-512 integrity values. A different
published archive or a registry error stops the check. Neither mode publishes.

```sh
pnpm run check:release "$archives" --published react
```

The release workflow runs the build and comparison jobs with read-only
repository access. Dry runs report the pending selection and stop there.
Only the publishing job may request an OIDC token. Configure npm Trusted
Publishing for this repository and `release.yml` for each package. That job
checks the inventory against the digest and commit from verification, checks
all archive bytes again and publishes only the selected files with provenance.
It does not check out sources, install project dependencies or run lifecycle
scripts. Preserve the original inventory and tarballs for later comparison.
