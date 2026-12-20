# Tool schema notes

Parameter names, enums and required fields are the contract. This page keeps the
longer explanations that used to live inside the MCP tool descriptions, so the
catalog stays small enough to fit in a session budget.

## `start_task`

- `description` is the task contract headline. Write it in English and name the
  change, not the activity.
- `type` selects the workflow variant. `bugfix` adds the bug-evidence fields to
  `refine_with_ai`.
- `definitionOfDone` is a required list of concrete conditions. Each item must
  later be proven with `mark_dod_item`, or excluded with
  `waive { gate: "dod", id, reason }`. A task cannot be committed or closed while
  an item is open. An item may be an object with `deferredUntil: "release"` when
  it can only be proven after deployment: pre-commit gates ignore it, and
  `record_deployment` marks it done with the live tag. `complete_task` still
  requires that deployment record.
- `plan` is the ordered step list a human watches while the agent works. It is
  not a gate; `definitionOfDone` decides when the task may close.
- `projectDir` is pinned for the whole task. Every later git operation runs
  there, so pass it whenever the session directory is not itself a git
  repository. Otherwise the server may fall back to the configured project
  directory and commit to the wrong repository.
- `taskId` continues an existing canonical task instead of creating another one.
  Reuse the Todo id when continuing on another device.
- `zettlyTodoId` links an existing Todo and preserves its owner content.
- `source` records where the task truly came from. An auto-created tracking Todo
  never changes it.
- `classification` is knowledge sensitivity; `SECRET` input is denied and a
  `SecretReference` should be supplied instead.
- `force` is for the machine owner only. Two sessions on one working tree
  overwrite each other's files silently; prefer a worktree.
- `forceClaim` overrides the duplicate task or issue claim guard when another
  live session already claimed the same source.
- Claim identity is structured only: task id, Todo id, numeric Sentry issue
  id, or a structured Sentry short id. Words mined from free text task
  descriptions never create or match a claim, so parallel sessions in
  separate worktrees do not collide over shared prose vocabulary.
- `allowPreemptionOverride` records a written bypass of a configured Sentry
  preemption gate. It has no effect while the gate is disabled.
- `allowErpPreemptionOverride` is the deprecated spelling of the option above.
- `mermaidFlow` records the architecture flow immediately. When omitted, the
  server generates one from the description and plan.

## `refine_with_ai`

`newContext` carries findings that appeared after the first contract. For a
bugfix task, `bugContext` must contain the symptom, reproduction steps, observed
and expected behaviour, source evidence and constraints. The tool always updates
the same task and Todo; it never creates a duplicate.

## `restart_handshake`

Owner side of a cooperative restart. The session holds the worktree mutex, so an
external controller cannot checkpoint or release it; this tool performs the
owner's half:

- `status` reports the handshake state and readiness.
- `checkpoint` writes and verifies a checkpoint through the Zettly read-back and
  records `OWNER_ACKNOWLEDGED` then `CHECKPOINT_CONFIRMED`. An unconfirmed write
  aborts the restart.
- `release` records `QUIESCED`, releases the owned worktree mutex through the
  official path and records `OWNER_RELEASED` only when the lock mechanism
  confirms it.
- `cancel` stops the restart before the process is touched.
- `claim` takes over a handover after the controller verified the old process
  exited; `handover` must point at the previous owner's record.
- `recover_claim` retires a claim whose successor died before adopting. The
  observed `generation` must match, so two recoverers cannot both retire the
  same claim.
- `verify_exit` checks `pid` itself and refuses while that process is alive.

The owner can never record the controller's steps: process exit, relaunch and
recovery stay on the controller side.

## `audit`

`category` selects the audit mode. `changes` reads Git diffs (`working_tree`,
`staged`, `commit_range` or a PR merge base). `repository` scans the whole
repository. `standards` validates the YAML standards registry, `report` adds a
formatted report, `catalog` audits this MCP catalog, `bugfix_knowledge` checks
`@zettly-code` bug-fix comments and graph freshness, and `release_docs` verifies
README/CHANGELOG/website synchronisation for open-source releases.

`scope` is a label, but `Pull Request` also selects PR diff discovery. The
release-docs mode accepts `stage` (`pre_publish`, `post_publish`, `both`),
`expectedVersion`, `expectedToolCount`, `githubReleaseVersion`,
`npmPublishedVersion`, `npmLatestVersion`, `runtimeVersion`, `checkLiveWebsite`
and `liveWebsiteHtml`.

## `run_full_workflow`

Runs the whole lifecycle in one call. The definition-of-done evidence and the
documentation gate are checked before any step is recorded: a missing
`dodEvidence` entry or a source change without a documentation file refuses the
run up front instead of leaving the task half-done. `documentationWaiverReason`
is the alternative to `documentationFiles`; both are recorded just before the
ready check.

## `site_audit`

Read-only same-origin crawl. `checks` selects reachability, headers, SEO, links,
accessibility heuristics and language-route parity. `perf` is accepted as an
alias for `reachability`. `maxPages` caps the crawl, `timeoutMs` caps each
request, `includeExternal` verifies external links up to 20, and `parityPrefix`
pairs language routes; it is auto-detected from `hreflang` when omitted.
