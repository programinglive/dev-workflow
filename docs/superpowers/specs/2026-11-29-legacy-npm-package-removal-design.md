# Legacy npm Package Removal — Design

Date: 2026-11-29
Task: Todo #1100 / npm Support #5040981

## Intent

Resolve the support request about `@programinglive/dev-workflow-mcp-server`, the
former npm name of DevWorkflow. Users must land on the current package
`@programinglive/dev-workflow`, and no destructive registry action may happen
without an explicit owner decision.

## Verified current state

- npm still serves `@programinglive/dev-workflow-mcp-server`; `latest` is `1.32.8`.
- Every published version of the legacy name carries
  `deprecated: "Renamed to @programinglive/dev-workflow"`.
- This repository now publishes `@programinglive/dev-workflow` (v3.1.4 in
  `package.json`), and the README already uses the new install command.
- Historical release notes still mention the old name, which is expected for an
  archive and is not an active installation instruction.

## Approaches considered

1. **Unpublish the legacy package from npm.** Permanently removes all versions.
   It is IRREVERSIBLE, can break consumers such as `sentry-resolve` that still
   declare `^1.1.7`, and needs the exact support-ticket decision plus owner
   approval. Rejected for this change.
2. **Keep the deprecation and complete the migration guidance.** Documents the
   rename in the README and spec, adds a regression test, and leaves the npm
   registry untouched. Reversible and safe. **Chosen.**
3. **Publish a final redirect stub version.** Adds a new npm release only to say
   "renamed"; the existing deprecation flag already covers this. Rejected.

## Decision

Implement approach 2 now. The legacy package stays published and deprecated;
unpublishing remains `UNPUBLISH_GATED` until the support ticket is confirmed and
the owner explicitly authorizes that irreversible action.

## Non-goals

- No `npm unpublish`, `npm deprecate`, or new npm publication in this change.
- No edits to other repositories that still mention the legacy name; those are
  inventoried in the Zettly note and handled by their own owners.
- No removal of historical CHANGELOG entries.

## Constraints

- New engineering text must be English.
- No credentials or private infrastructure paths in documentation.
- Regression test must verify the active install instruction uses the new name.
