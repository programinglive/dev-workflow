# Documentation gate: task-owned paths

## Rule

`check_ready_to_commit` evaluates these paths:

1. Changes in the working tree, excluding files that were already dirty before
   `start_task` (`dirtyAtStart`).
2. Paths recorded by `commit_and_push` as `taskCommittedPaths`, i.e. the exact
   files that invocation staged for this task.
3. Documentation files explicitly declared through `create_documentation`, since
   that handler already verified them.

The gate does **not** scan every commit since `taskStartedAt`. On a shared branch
another session can commit source files inside that window; those files are not
part of this task and must not demand documentation.

The HEAD fallback is used only when `lastCommitSha` equals the current HEAD. If
another session committed after this task, HEAD is unrelated and is ignored.

## Regression

- `tests/doc-gate-task-owned-paths.test.js` covers unrelated commits, task-owned
  source without documentation, task-owned source with documentation, dirty
  files from before the task, and the `lastCommitSha` HEAD fallback.
- The 2026-12-11 frontend_erp incident reported nine unrelated HR source files
  and no documentation on a clean working tree; that is the false positive this
  rule prevents.
