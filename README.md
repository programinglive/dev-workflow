# DevWorkflow — Governed AI Development for Any Coding Agent

[![npm version](https://img.shields.io/npm/v/@programinglive/dev-workflow?color=2563EB)](https://www.npmjs.com/package/@programinglive/dev-workflow)
[![Latest tag](https://img.shields.io/github/v/tag/programinglive/dev-workflow?color=10B981)](https://github.com/programinglive/dev-workflow/tags)
[![License: MIT](https://img.shields.io/badge/License-MIT-slate.svg)](./LICENSE)

> **Let agents write code. Make every change accountable.**  
> **Local-first, MIT-licensed, zero external accounts required.**

Current release: <!-- VERSION -->4.3.1<!-- /VERSION -->. Per-release details live in the [CHANGELOG](CHANGELOG.md).

---

## What Is DevWorkflow?

**DevWorkflow** (`@programinglive/dev-workflow`) is a local-first **MCP server and CLI** that gives AI coding agents (Claude Code, Codex, OpenCode, Antigravity, or any MCP-compatible client) structured engineering discipline:

```text
Install → Connect AI Client → Start Task → Design Flow → Implement → Test → Audit & Document → Commit → Release
```

- **Free & Local-First:** Persists task contracts, checkpoints, and evidence in local SQLite WAL. Works completely offline.
- **No Mandatory Cloud Services:** You do **not** need Zettly, an Android tablet, Tailscale, or any external planning service to use DevWorkflow.
- **Progressive Optional Integrations:** Add planning sync, the Android Companion, or team fleet governance later only if you want them.
- **Design Before Code:** Every task records a Mermaid architecture flow before implementation starts.
- **CLI-First:** A headless `devwf` CLI exposes the same capabilities to scripts and CI.
- **Interactive Guides:** Walk through the [10-Step How to Use Guide](https://devworkflow.programinglive.com/how-to-use/) or explore [13 Real-World Use Cases](https://devworkflow.programinglive.com/use-cases/).

---

## Key Benefits

- **Prevents Hallucination & Scope Creep:** Requires an explicit task contract with an ordered plan, a definition of done and a recorded architecture flow before implementation starts.
- **Isolates Concurrent Work:** Worktree and session isolation stop two agents from overwriting each other, including optional monitor claims for shared issues.
- **Empirical Quality Gates:** Tests must actually run, documentation must change or be explicitly waived, and the working tree must be clean before a commit is accepted.
- **Release Discipline:** Every source change is versioned, tagged and kept aligned across the repository, the package registry and the public website.
- **Local-First Privacy:** Contracts, checkpoints and evidence live in a local SQLite WAL database and work fully offline.

---

## Governance Boundaries

### Scope of enforcement

The gates below apply to calls made **through the MCP tools**. An agent that
runs shell commands directly can still execute `git commit` without the commit
tool; the server makes the governed path the shortest one, not the only one.

### Monitor authentication

Mobile companion routes require a device token from `devwf pair`, and creating a
pairing challenge requires `DEVWF_MONITOR_TOKEN`. Paired devices are persisted as
SHA-256 hashes, so a monitor restart keeps them; delete `DEVWF_PAIRING_STORE`
(default `~/.dev-workflow/paired-devices.json`) and restart to force every
companion to pair again. A device that must approve governance actions needs
`devwf pair --scope governance:approve`; the default is `monitor:read`. The
monitor binds `127.0.0.1` by default; set `HOST` and `DEVWF_MOBILE_ORIGINS`
deliberately for tablet access. Operators list and revoke devices with
`GET /api/v1/mobile/devices` and `POST /api/v1/mobile/devices`
`{"deviceId": "..."}` using the monitor token.

---

## Requirements

- **Node.js:** `>=20.0.0` (Windows, macOS, Linux)
- **Git:** `>=2.30`
- **AI Client:** Any MCP-compatible coding client (or standalone CLI usage via `devwf`)

---

## Quick Start (Standalone Local-First)

Install globally from npm:

```bash
npm install -g @programinglive/dev-workflow
devwf setup
devwf doctor
```

> **npm 11+ / 12:** lifecycle scripts are blocked by default. SQLite storage needs
> the native `better-sqlite3` binding, so allow its build script once for all
> future global installs (keep any entries you already have):
>
> ```bash
> npm config set allow-scripts "@github/keytar,@programinglive/dev-workflow,better-sqlite3" --location=user
> ```
>
> If a previous install was made with scripts blocked, repair it with:
>
> ```bash
> npm install -g --allow-scripts=@programinglive/dev-workflow,better-sqlite3 @programinglive/dev-workflow
> ```
>
> `devwf doctor` must report `Storage Engine: better-sqlite3 (OK)`. Without the
> binding, every MCP tool call fails with a sanitized diagnostic.

That's it. DevWorkflow initializes in `LOCAL_FIRST_STANDALONE` mode with zero network calls and zero external accounts.

For non-interactive / CI setups or contributing from source, see [docs/getting-started/installation.md](docs/getting-started/installation.md).

### Legacy npm package

`@programinglive/dev-workflow-mcp-server` is the former npm name of this package.
It remains published only as a deprecated compatibility alias. All new users
must install `@programinglive/dev-workflow` as shown above. Historical release
notes may still mention the old name; they are an archive, not an install
instruction.

Removal of the deprecated alias from the npm registry is gated on the support
ticket decision and explicit owner approval. See
[docs/superpowers/specs/2026-11-29-legacy-npm-package-removal-design.md](docs/superpowers/specs/2026-11-29-legacy-npm-package-removal-design.md).

---

## Choose a Tool Profile

Every MCP session pays for the tool catalog it receives. DevWorkflow can register a **smaller catalog** without changing what the workflow enforces: the same gates, the same evidence requirements, the same handler code. Only the visible tool list changes.

```bash
devwf setup --profile core    # or standard, full
devwf doctor                  # shows the active profile, tool count and estimated prompt budget
```

The default is `core` when neither `DEVWF_TOOL_PROFILE` nor
`~/.devworkflow/profile.json` is set. An unrecognised value also falls back to
`core`, so a typo can only expose less. `devwf doctor` marks the active value
`(default)` and prints how to switch.

| Profile | Tools | Choose it when |
|---|---|---|
| `core` | <!-- TOOLCOUNT:core -->17<!-- /TOOLCOUNT --> | You only need the task lifecycle: start → flow → fix → test → document → ready → commit → release → complete. The strictest profile: no waiver, force-complete, handoff or Sentry tools. |
| `standard` | <!-- TOOLCOUNT:standard -->30<!-- /TOOLCOUNT --> | You also want audit/autofix, code memory, release locking, deployment recording and project discovery. |
| `full` | <!-- TOOLCOUNT:full -->56<!-- /TOOLCOUNT --> | Everything, including waivers, forced completion, focus, handoff, Sentry and session tooling. |

Profiles are presets of eight tool groups. `DEVWF_TOOL_GROUPS` adds groups to the
active profile for one shell, for example `DEVWF_TOOL_GROUPS=sentry` on `core`.

| Group | Tools |
|---|---|
| `lifecycle` | Task lifecycle and core gates; the `core` preset is this group without the escape hatches |
| `audit` | `audit`, `analyze_change`, `plan_fix`, `apply_safe_fix`, `security_audit`, `site_audit`, `search_project`, `recommend_mcp_tools` |
| `code-memory` | `code_index`, `code_context` |
| `release` | release lock and deployment recording |
| `handoff` | checkpoint, handoff, takeover, resume and restart handshake |
| `monitor` | `build`, `list_active_sessions` |
| `zettly` | `sync_zettly_task`, `get_zettly_task_context`, `link_zettly_drawing`, `focus` |
| `sentry` | `inventory_sentry_issues`, `get_integration_status`, `list_sentry_issues`, `get_sentry_issue`, `link_sentry_issue`, `set_sentry_issue_status` |

Token figures are labelled estimates (tools plus server instructions, about three characters per token), not measurements — read them as relative cost, not exact billing.

### Token cost

`devwf tools --tokens` prints the measured character and estimated token cost for each profile. `devwf doctor` uses the same numbers. `get_workflow_status` ends with one server-side line such as:

`Context cost (estimate): profile=core, catalog ~3.7k-4.9k tokens; responses this session ~X-Y tokens over N calls; top: a, b, c`

The server measures only its own contribution: the active `tools/list` catalog, its instruction text, and the characters of tool responses in this process. It cannot see the client's system prompt, the total session context, or model output; those are known only to the client. Every figure is a `chars/4` to `chars/3` estimate range, never a token-meter reading. Set `DEVWF_TOKEN_METER` to `0` to remove the status line; no tool or parameter is added.

- Selection order: `DEVWF_TOOL_PROFILE` environment variable, then the `toolProfile` recorded by `devwf setup --profile` in `~/.devworkflow/profile.json`, then `core`.
- An unknown or empty value falls back to `core`, so a typo can never expose more than intended.
- Calling a tool that the active profile hides is refused with a message naming the profile and how to switch, instead of a confusing "unknown tool".
- Guidance adapts: instructions and error messages never tell you to call a tool your profile does not expose.
- Profiles never weaken a gate. `core` simply has no waiver tools, so the smallest profile is also the strictest one.
- Restart the MCP server after changing the profile; clients cache `tools/list` for the life of the process.

---

## Optional Sentry Preemption Gate

The gate is **off by default**. Enable it only when one Sentry project must take priority over unrelated work:

```bash
export DEVWF_PREEMPTION_ENABLED=1
export DEVWF_PREEMPTION_SENTRY_PROJECT=payments
export DEVWF_PREEMPTION_QUERY='is:unresolved project:payments'
export DEVWF_PREEMPTION_PROJECT_DIR_MARKERS='/work/payments-service'
```

`DEVWF_PREEMPTION_PROJECT_DIR_MARKERS` is a comma-separated list of path fragments identifying the project directory that is allowed to continue while its issues are open. With the gate enabled, a `start_task` for any other directory is refused while matching unresolved issues exist. If Sentry is unavailable, times out, or the configuration is incomplete, the gate **fails closed**. `allowPreemptionOverride: true` remains the emergency bypass; the former override name is a deprecated alias and prints a warning.

Sentry status changes are explicit: `set_sentry_issue_status { issue, status, reason, confirm: true }` is a full-profile-only mutation tool. `complete_task` never changes a Sentry issue unless `resolveSentry: true` or `DEVWF_SENTRY_AUTORESOLVE=1` is set, and it always reports the issue id, new status and result. The mutation actions on `link_sentry_issue` remain deprecated aliases with a warning.

**Migrating from the previous default (breaking behavior):** set all four `DEVWF_PREEMPTION_*` variables above to restore the always-on gate, and set `DEVWF_SENTRY_AUTORESOLVE=1` (or pass `resolveSentry: true`) to restore automatic issue resolution.

---

## Telemetry and privacy

`code_index` can send a code-graph snapshot to external services. The snapshot contains the project slug, repository full name, branch, revision, machine hostname, index statistics, `@zettly-code` annotations and bug-fix records (`src/zettly-code-adapter.js:251-263`). It does **not** contain full source files. The snapshot is built only after a successful `initialize` or `update` run, unless `skipTelemetrySync` is passed (`src/zettly-code-adapter.js:397-405`).

When enabled, data is posted to `<Zettly base>/api/v1/engineering/code-graph/sync` using an authorization header (`src/zettly-code-adapter.js:281-305`) and to the `zettly_code_graphs` collection through the configured central gateway (`src/zettly-code-adapter.js:313-317`, `:356-372`). Nothing is sent without a configured Zettly URL and credentials or a gateway URL; the hosts come from configuration or local client configs (`src/zettly-code-adapter.js:150-174`), not from a hardcoded address.

Opt out in any of three ways: set `DEVWF_ZETTLY_SYNC=0` (`zettly-client.js:9-13`), pass `skipTelemetrySync: true` to `code_index`, or simply do not configure Zettly credentials or a gateway. Telemetry failures are best-effort and never block local indexing (`src/zettly-code-adapter.js:406-408`).

---

## Connect an AI Coding Client

Choose your MCP client guide:

- **Claude Code:** [docs/integrations/claude-code.md](docs/integrations/claude-code.md)
- **OpenAI Codex:** [docs/integrations/codex.md](docs/integrations/codex.md)
- **OpenCode:** [docs/integrations/opencode.md](docs/integrations/opencode.md)
- **Antigravity (CLI & IDE):** [docs/integrations/antigravity.md](docs/integrations/antigravity.md)
- **Any Generic MCP Client:** [docs/integrations/generic-mcp-client.md](docs/integrations/generic-mcp-client.md)

After connecting, walk through your first governed task in [docs/getting-started/first-task.md](docs/getting-started/first-task.md).

### SSH targets: always use `~/.ssh/config` Host aliases

Every fleet and POS device has a different login user, so agents must never SSH to a bare hostname, MagicDNS name, or IP with an assumed local user — that silently falls back to the local account and fails (for example, `timeless-fatmawati` without an alias denies auth, while the alias `timeless-fatmawati-pos`, User `HP`, works). Before the first connection to any target, run `ssh -G <alias>` and confirm user/hostname/identityfile match the intended device; if the alias is missing, add it to `~/.ssh/config` first with the correct `User` and `IdentityFile` instead of guessing `user@host`. This rule is part of the managed rule block (`MANAGED_RULE_BLOCK` in `managed/rollout.cjs`) and syncs fleet-wide via `node managed/rollout.cjs --rules-only`.

---

## Capability Layers (Core vs Optional)

| Layer | Capabilities | Required? |
|---|---|---|
| **Layer 1 — Core** | Local-first MCP server, CLI (`devwf`), Task Contracts, SQLite WAL state, TDD/doc/commit gates, Code Audit Engine | **Yes (Included)** |
| **Layer 2 — AI Clients** | Claude Code, Codex, OpenCode, Antigravity, generic MCP stdio clients | **Choose yours** |
| **Layer 3 — Optional Integrations** | Per-user Zettly sync (`devwf zettly connect`), DevWorkflow Android Companion (`devwf pair`), Sentry linking, auto-resolution & optional Sentry preemption gate (`link_sentry_issue`, `complete_task`, `start_task`) | **Optional** |
| **Layer 4 — Team / Fleet** | Central Monitor dashboard, `devwf fleet doctor`, managed multi-device rollouts | **Optional** |

---

## Optional Integrations

### Optional Zettly Integration
Connect your own Zettly instance for Eisenhower prioritization, Focus tracking, and Engineering Retrospectives:

```bash
devwf zettly connect --url https://your-zettly-instance.example
devwf zettly status
devwf zettly disconnect --confirm
```

- Per-user credentials only (never stored in shell history; uses interactive prompt, `--token-stdin`, or `ZETTLY_API_TOKEN`).
- Disconnecting preserves all local SQLite history and leaves remote Todos untouched.
- `start_task` and `refine_with_ai` accept an optional bounded `context` object (`findings`, `solution`, `relatedFiles`, `evidence`, `constraints`, `relatedTodos`). It is rendered into the synced Todo/outcome and summarized in workflow status, capped at 2,400 rendered characters so future sessions reuse the findings without re-reading raw files or logs. Calendar placement is mandatory and context-independent: a new synced Todo gets `due_date` set to the current Asia/Jakarta work date, an existing active Todo with no `due_date` is filled with that date, and explicit due dates or deadlines are never overwritten. Completed Todos appear on the Zettly calendar on their Asia/Jakarta `completed_at` date. Related Todo ids are stored as references only; their remote content is not fetched during synchronization.

### Optional Android Companion
**DevWorkflow Android Companion** is an optional remote engineering cockpit for supported Android devices (adaptive layouts for phones and tablets). See [docs/integrations/android-companion.md](docs/integrations/android-companion.md).

---

## MCP Tools, CLI Commands & Engineering Standards

- **Live Reference & Tool Explorer:** [https://devworkflow.programinglive.com/](https://devworkflow.programinglive.com/)
- **CLI Subcommands & Scripting Contracts (`devwf --help`):**
  - Core & Optional Commands: `devwf setup`, `devwf doctor`, `devwf zettly`, `devwf pair`, `devwf governance`, `devwf audit`, `devwf fleet`, `devwf identity`, `devwf checkpoint`, `devwf list`, `devwf close`, `devwf share`, `devwf drop`, `devwf complete`.
  - Operational rules: `--session` is mandatory for mutating session commands; `--dry-run` prints planned changes without writing; **No process is ever signalled** by the CLI; **Exit code 0 means it really happened** (exit code 1 on refusal or failure). Monitor commands optionally use `DEVWF_MONITOR_URL` and `DEVWF_MONITOR_TOKEN`.
- **Cross-Machine Handoff Contracts:** `checkpoint_task`, `fetch_task`, `handoff_task`, and `acknowledge_handover` coordinate safe handoffs across workstations. A handoff requires an explicit `reason`, the returning machine must call `acknowledge_handover`, and reverts are recorded — **never executed automatically**.
- **Monitor Hygiene:** **Junk sessions are not recorded** — a monitor card requires **both** a task **and** a project (`monitor-server/cleanup-empty-sessions.cjs` cleans up legacy empty rows).
- **Optional Zettly Tags for Zettelkasten Relations:** When Zettly sync is enabled, tasks can be tagged across four axes (`proyek:`, `tipe:`, `area:`, `sumber:`) scoped **per owner**. The tag API returns top-level `{ tags }` / `deletedTags` and HTTP `409` when a tag already exists. Maintenance commands `zettly:backfill-tags --dry-run` and `zettly:normalise-tags` migrate legacy tags safely (legacy tags are **deleted only after every record** has been moved to the canonical axis tag).
- **Engineering Standards & Autofix:** DevWorkflow ships built-in standards (`ZET-ARCH`, `ZET-CODE`, `ZET-SEC`, `ZET-TEST`, `ZET-API`, `ZET-DB`, `ZET-DOC`, `ZET-REL`) plus canonical `audit` (`category: 'code'|'changes'|'repository'|'architecture'|'security'|'tests'|'api'|'database'|'standards'|'catalog'`), `analyze_change`, `plan_fix`, and `apply_safe_fix` (`AF-0`/`AF-1` deterministic fixes with snapshot rollback; protected governance paths are strictly blocked as `AF-3`).
- **Function-Level `@zettly-code` Gate & AI Chat Pack:** `check_ready_to_commit` verifies that modified functions/methods carry their own function-level `@zettly-code` annotations (not masked by class-level comments), and `complete_task` generates a compact handoff pack under `.dev-workflow/chat-packs/` (syncing to Zettly Notes when Zettly sync is enabled).

---

## Privacy & Security

- `DEV_WORKFLOW_SECURITY_MODE=strict` is always enforced: raw credentials are rejected on write and redacted on output.
- Describe credential locations by name with `SecretReference` metadata (`env`, `keyring`, `vault`) — DevWorkflow never reads or resolves your secrets.
- Audit your workspace anytime with `npm run security:audit` or MCP `security_audit`.
- See [docs/security-audit.md](docs/security-audit.md) and [docs/security-verification.md](docs/security-verification.md).

---

## Troubleshooting & Documentation

- [Installation Guide](docs/getting-started/installation.md) · [Setup Wizard](docs/getting-started/setup-wizard.md) · [First Governed Task](docs/getting-started/first-task.md)
- [Troubleshooting Installation](docs/troubleshooting/installation.md) · [Troubleshooting MCP Connections](docs/troubleshooting/mcp-connection.md) · [Troubleshooting Authentication](docs/troubleshooting/authentication.md)
- [Developer Portal & Full Docs](https://devworkflow.programinglive.com/docs/) · [Releases & Changelog](CHANGELOG.md)

---

## Agent-Support Ergonomics

- `plan` `{ action: "mark", id }` accepts a step's generated id or its 1-based ordinal; the miss error lists every valid id.
- `get_workflow_status` ends with an instructions line: the preflight fingerprint, whether it is acknowledged, and when to re-ack.
- `complete_focus` treats linked todos that are archived-but-incomplete as closed, so archived superseded work no longer blocks focus closure.
- Read-only audits (descriptions containing audit, analysis, assessment, evaluation, rank, survey, or inventory with no changed paths) classify as read-only, so the CLI-first and documentation applicability gates stand down.
- `commit_and_push` no longer demands a test file when the working tree is documentation-only (markdown or `docs/` paths).
- `release_claim` closes an orphaned session claim immediately instead of waiting out the 15-minute staleness window; `list_active_sessions` folds duplicate `proc-` cards under their real `ses-` session.
- Every `complete_task` also writes a compact Markdown handoff pack to `.dev-workflow/chat-packs/` and publishes it as a Zettly Note (`[AI Chat Pack] <title>`) for copy-paste into other assistants.
- **Zettly sync on large accounts:** Todo marker lookup reads filtered pending/completed pages (`/todos?filter=pending|completed&type=todo`) instead of the whole unpaginated collection; the client accepts responses up to 32 MB, raises timeout/network/size errors as typed codes (`ZETTLY_TIMEOUT`, `ZETTLY_NETWORK`, `ZETTLY_RESPONSE_TOO_LARGE`), retries only idempotent GET requests, and `get_integration_status` probes the pending Todo read path before reporting `connected`. See [docs/zettly-workflow.md](docs/zettly-workflow.md).
- **Calendar work log:** New Zettly Todos created by dev-workflow get `due_date` set to the current Asia/Jakarta work date, and active Todos with no due date are filled the same way; explicit deadlines are preserved. Zettly renders completed Todos on their Asia/Jakarta `completed_at` date, so every completed task records the day it actually finished.
- Tool profile: `DEVWF_TOOL_PROFILE` selects the catalog (core/standard/full); a full-profile session pays the catalog tax in exchange for waiver, force-complete, handoff, focus, and Sentry tools — device configs here run `full` intentionally.
- **Profile diagnostics and truthful flow state:** `start_task` and `get_workflow_status` report the active tool profile and tool count, and warn when managed rules reference tools the active profile hides (for example `refine_with_ai`, `checkpoint_task`, or `focus` in `core`), with the exact `DEVWF_TOOL_PROFILE=full`/MCP restart or managed-rollout remediation. Flow state distinguishes `missing`, `local_only` (Zettly sync explicitly disabled; a present drawing id still wins as `synced`), `local_pending_sync` (saved locally; drawing sync pending or failed), and `synced`. Pending-sync reminders are one-shot in replies (reset when the flow syncs), remain visible in `get_workflow_status` and `complete_task`, never instruct `create_feature_flow` for an existing flow, append only to the last text part, and skip JSON, `structuredContent`, and error payloads.
- **Task kinds:** tasks persist a frozen `contract` with a `kind` and derived gate set. `code` (default) preserves the Git repository workflow; `environment` marks git, tests, docs, release, annotations, and bug-fix gates `not_applicable` while requiring verification, manifest, and sensitive-scan gates. Legacy tasks without a contract resolve to `code`.
- **Environment completion (`complete_task`):** the server re-scans `scope.paths`, refuses truncated baselines until the scope is narrowed, requires at least one passing server-captured verification entry, computes the manifest diff (added/modified/removed/unchanged), runs the sensitive scanner on changed files (blocking with `ENV_SENSITIVE_CONTENT` and never echoing values), and requires `noChangeReason` (5-500 characters) when the diff is empty. History, monitor snapshot (`taskKind`) and the AI chat pack record `kind: "environment"` plus scope paths, baseline id, diff counts/paths and verification ids — never file contents; the release gate is recorded as `not_applicable` and no CI/CD or deployment lookup runs.
- **Environment verification evidence:** for `kind: "environment"`, `run_tests { testCommand }` executes the command server-side in a cwd inside the declared scope (optional `cwd` is validated against `scope.paths` and refused when outside), ignores any caller-supplied `passed`, and records entries in `verification`: `{ id, kind: "command_output", command, cwd, exitCode, passed, output, outputTruncated, outputSha256, capturedAt, machine }`. Successful entries move the task to the `verify` phase; failed entries stay in `implement` and never satisfy completion. Code-only gates (`mark_bug_fixed`, `create_tests`, `create_documentation`, `check_ready_to_commit`, `commit_and_push`, `perform_release`, plus `skip_tests`/`skip_release`/documentation waiver) reply `not_applicable` for environment tasks without changing state — no waiver hunt is needed. `get_workflow_status` reports task kind, scope/baseline summary, verification counts and the not-applicable gate line.
- **Environment tasks (`kind: "environment"`):** `start_task` with `kind: "environment"` and a non-empty `scope: { paths: [...] }` skips the Git-repository requirement, resolves `~` and realpaths fail-closed, refuses paths inside Git work trees (use `kind: "code"`), refuses symlinked scope roots, protected paths (home, `.ssh`, `.dev-workflow`, MCP state, system directories) and nested Git work trees, and excludes symlinks encountered inside a scope. The server records a baseline manifest `{ id, takenAt, truncated, files: [{ path, sha256, size }] }` hashing raw bytes with caps of 500 files and 5 MB per file; exceeding a cap sets `truncated: true` instead of silently skipping files and warns that the scope must be narrowed. Environment tasks are anchored under a deterministic pseudo-workspace (`env-workspaces/env-<hash(device+sorted paths)>`) so state, mutex and session pointers keep working without borrowing an unrelated repository. **Honest limitation:** hashing covers only files inside the declared scope; writes outside it are not visible to the server. This is declarative scope plus a verified diff, not a sandbox — real out-of-scope write enforcement belongs to the agent CLI permission system.
- **Release catalog guarantees:** the website catalog generator always reads `getAllToolDefinitions()` (the canonical full catalog and equal to `profileToolCount("full")`), ignoring `DEVWF_TOOL_PROFILE`. The GitHub release workflow computes `expectedToolCount` from `scripts/tool-count.mjs` instead of a hardcoded number, and both normal CI (`catalog-guard`) and the release workflow run the generator plus `git diff --exit-code -- web/lib/catalog.generated.ts` so stale generated output fails fast.
- Governance: `force_complete_task` authorizes with a distinct owner ticket alone; `DEVWF_GOVERNANCE_OVERRIDE_TOKEN` becomes an additional check when configured, and `ownerApprovalRef` is accepted as an `approvalTicket` alias.
- After a host restart kills the kernel mutex, the next tool call re-acquires the worktree capability once (bounded 5s race) before falling back to the manual recovery hint.
- A task replaced by a newer `start_task` cancels its Zettly todo, so orphaned todos never block focus closure.
- Duplicate `start_task` registrations: a different description while a task is working starts a new task and cancels the replaced task's Zettly todo (the old todo never stays open); an identical description in the same project reuses the existing task id. `release_claim` skips the caller's own live claim unless `includeOwn: true` is passed.
- The documentation waiver satisfies the governance `DOCUMENTATION_REQUIRED` policy: waiving once satisfies both `check_ready_to_commit` and `complete_task`.
- The CLI (`node index.js call <tool>`) resolves the same platform state root as the MCP server, so `release_claim` and friends see the server's claims without extra environment.
- `managed/restart-devices.cjs` falls back to fresh local claims when the monitor shows no live session, and `managed/rollout.cjs` retries flapping SSH/SCP targets with bounded backoff instead of skipping a device on one failure.

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md).  
Licensed under the [MIT License](LICENSE).
