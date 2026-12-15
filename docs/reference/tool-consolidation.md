# Tool consolidation and deprecated aliases

Five action-style tools replace sixteen single-purpose tools. The replacements
share one schema per area, and every action keeps the handler and precondition of
the tool it replaces: nothing was reimplemented, only routed.

The old names remain callable through `tools/call` for one deprecation window.
They are not listed by `tools/list` and each reply carries a warning that names
the replacement. The replacement keeps the same profile gate, so an alias can
never widen a profile.

## Mapping

| Old name | Replacement |
|---|---|
| `skip_tests` | `waive { gate: "tests", reason }` |
| `skip_release` | `waive { gate: "release", reason }` |
| `waive_documentation` | `waive { gate: "documentation", reason }` |
| `waive_dod_item` | `waive { gate: "dod", id, reason }` |
| `get_current_focus` | `focus { action: "list" }` |
| `set_focus` | `focus { action: "set", title, description }` |
| `link_task_to_focus` | `focus { action: "link", focusId }` |
| `complete_focus` | `focus { action: "complete", focusId, evidence }` |
| `report_build_status` | `build { action: "status", ... }` |
| `build_report` | `build { action: "report", days, project, host }` |
| `build_estimate` | `build { action: "estimate", project, target, days }` |
| `set_plan` | `plan { action: "set", steps }` |
| `mark_plan_step` | `plan { action: "mark", id, status }` |
| `view_history` | `history { view: "history", limit }` |
| `next_steps` | `history { view: "next_steps" }` |
| `project_summary` | `history { view: "summary", source }` |

## Preserved preconditions

- `waive` dispatches to the original handlers, so each gate keeps its own
  checks: tests require an active task with the fix recorded and a reason;
  release additionally requires a passed ready check and a completed commit;
  documentation requires the test step to be finished and a reason of at least
  the minimum waiver length; a DoD item must exist, must not already be proven
  and needs a reason within the evidence length window.
- `history` keeps the old profile ranking: `history` reads in `core`,
  `summary` in `standard` and `next_steps` only in `full`. A smaller profile is
  refused with the standard unavailability message instead of silently
  returning less data.
- `plan`, `focus` and `build` keep the argument shape and validation of the
  handlers they call; the selector field is removed before the handler runs, so
  the resulting state is byte-for-byte what the old tool produced.

## Why these five

Each merge was measured on the serialized catalog size before it was kept:

| Merge | Before (chars) | After (chars) |
|---|---|---|
| waiver tools | 1,908 | 517 |
| focus tools | 2,155 | 611 |
| build tools | 3,408 | 1,227 |
| plan tools | 1,015 | 532 |
| history tools | 1,102 | 466 |

A candidate that did not reduce the catalog would have been skipped. Tool pairs
that map one-to-one onto different state machines were deliberately not merged:
handoff, takeover and restart handshake, fetch/resume, workflow status/continue,
complete/force complete, and the Sentry read tools stay separate.
