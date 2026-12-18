# Structured Task Context

`start_task` and `refine_with_ai` accept an optional `context` object:

- `findings`: up to 5 short observations verified before coding.
- `solution`: the intended approach, up to 1,000 characters.
- `relatedFiles`: up to 20 safe repository-relative paths.
- `evidence`: up to 5 short backing observations.
- `constraints`: up to 5 limits that must be preserved.
- `relatedTodos`: up to 10 referenced Todo ids, stored as references only.

The rendered context is capped at 2,400 characters. It is stored in workflow
state, rendered into the synced Zettly Todo block and outcome entry, summarized
in workflow status, and preserved in completed-task history. Existing calls
without `context` remain valid.

Calendar placement is mandatory and context-independent: dev-workflow puts new
Todos and active Todos missing a due date on the current Asia/Jakarta work date
without overwriting explicit deadlines. Zettly renders completed Todos on their
Asia/Jakarta completion date. Invalid context is rejected before any workflow
or Zettly mutation happens.
