# Release-deferred Definition of Done

## The problem it removes

Some conditions can only be true **after** a release: "the production tag is
live", "the deployed version is verified on the public host", "the rollback tag
exists in the registry". Putting them in a normal Definition-of-Done item made
every shipped task deadlock:

1. `check_ready_to_commit` and `commit_and_push` refuse while any DoD item is
   open.
2. The item cannot be proven before the commit that creates the tag.
3. The only way out was `waive_dod_item`, which permanently records the
   condition as "not applicable" even though it was applicable.

Deferred items break that cycle without weakening the close-out gate.

## The model

A DoD item can declare `deferredUntil: "release"`:

```json
{
  "definitionOfDone": [
    "npm test passes",
    { "text": "v1.2.3 is live on erp.example.id", "deferredUntil": "release" }
  ]
}
```

`start_task`, `set_definition_of_done`, and `refine_with_ai` accept both plain
strings and objects. An item without `deferredUntil` keeps the original meaning:
it must be proven before commit. Existing state files need no migration.

## Gate behavior

| Gate | Open pre-commit item | Open release-deferred item |
|---|---|---|
| `check_ready_to_commit` | Refuses | Ignores; lists it as deferred |
| `commit_and_push` | Refuses | Ignores |
| `perform_release` | Refuses via the ready check | Allows the release |
| `complete_task` | Refuses | Refuses until deployment is recorded |
| `record_deployment` | Does not touch | Marks it `done` with deployment evidence |

Deferred items are rendered with `— menunggu rilis` in the checklist and
`[menunggu rilis]` in outstanding lists, so the state is never hidden.

## How deferred items are proven

`record_deployment` writes the deployment record first, then satisfies every
open deferred item with the same facts:

```text
Deployment v1.2.3 (commit 7c513f54, pipeline 3191302848) live on erp.example.id [production]
```

The evidence is generated from validated inputs: the tag exists in the
repository, the tag contains `HEAD`, the pipeline id is present, and at least one
site is named. No hand-written evidence and no waiver are needed.

If a later change bumps `dodRevision`, the deployment evidence becomes stale in
the same way as any other proof: record the deployment for the new tag before
closing the task.

## What did not change

- `complete_task` still requires **every** item to be `done` or `waived`.
- Waivers remain recorded decisions, not evidence.
- A deployment record is still an attestation supplied by the caller; the tool
  does not query the deployment system. The difference is that the **DoD proof**
  now comes from the same structured tag/pipeline/site record instead of a free
  text field.
- Projects that ship without CI/CD are unaffected: if no deployment record can
  exist, do not create deferred items.

## Regression coverage

`tests/dod-release-deferred.test.js` covers:

- legacy defaults for items without the field,
- `set_definition_of_done` persistence,
- ready-check behavior for deferred versus pre-commit items,
- the commit gate for both kinds of open items,
- `record_deployment` evidence generation,
- `complete_task` refusing before deployment and succeeding after it.
