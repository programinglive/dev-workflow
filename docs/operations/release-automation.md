# Automated release metadata

`npm run release:patch` (and `release:minor` / `release:major`) must produce a
release commit that already contains every version-pinned artifact at the new
version. Before 4.0.2 that was not true: `@programinglive/commiter` bumped
`package.json` and `CHANGELOG.md`, but `server.json`, `index.js` and the web
version files stayed on the previous version, so the `release_docs` gate failed
during the verify step and the release had to be assembled by hand.

## Flow

```
npm run release:patch
  -> commiter validates branch, clean tree and HEAD == origin/main
  -> standard-version bumps package.json and CHANGELOG.md
  -> standard-version runs `postbump`: node scripts/sync-release-metadata.mjs
       -> server.json (version + packages[].version)
       -> index.js (MCP server version)
       -> web/lib/catalog.generated.ts (generate-docs-data.mjs)
       -> web/lib/version.generated.ts (generate-version.mjs)
       -> web/lib/how-to-use-data.ts (package reference)
       -> README.md (version marker + tool counts)
  -> commiter stages the allowlist and runs the verify command (`npm test`)
  -> commit `chore(release): vX.Y.Z`, annotated tag, atomic push of main + tag
```

## Configuration

`package.json` carries both halves of the contract:

- `standard-version.scripts.postbump` runs the sync script.
- `commiter.release.additionalFiles` lists every extra path the release is
  allowed to commit. Any artifact the sync rewrites must appear there, or
  `commiter` aborts with "Generator changed files outside the allowlist".

The sync script is idempotent. Running it when the tree is already current
reports `Release metadata already in sync at X.Y.Z` and writes nothing.

## Adding another version-pinned artifact

1. Add the path to the relevant `sync*` function in
   `scripts/sync-release-metadata.mjs`.
2. Add the same path to `commiter.release.additionalFiles`.
3. Extend `tests/release-metadata-sync.test.js` so the fixture proves the new
   file is rewritten and that a second run is a no-op.

## Verification

```bash
node scripts/sync-release-metadata.mjs --check   # exit 1 when drift exists
node scripts/sync-release-metadata.mjs           # write missing updates
```

`--check` is the cheap pre-flight for CI or a manual review. It does not run the
web generators; it verifies the version values that the generators derive from
`package.json`.

## Release environment

`perform_release` runs the release command with a sanitized environment. It
removes optional device-level config — `DEVWF_MCP_INDEX_CONFIG`,
`DEVWF_REPO_SLUG_MAP` and `DWF_TEST_CONFIG` — while preserving unrelated
variables. The internal `npm test` therefore uses the repository defaults
instead of the operator's client config.

Without this, a machine whose MCP index contains extra servers fails
`tests/config-driven-330.test.js` during release even though the same suite
passes from a clean shell, because the test sees the device index through the
inherited environment.

## First automated release

v4.0.3 (2026-12-11, commit `58c8c92`) is the first release produced by this flow. Its release commit already contained `server.json`, `index.js`, the web catalog and version files, the README marker and the release notes at 4.0.3, and `npm run release:patch` finished with `Release v4.0.3 complete`.
