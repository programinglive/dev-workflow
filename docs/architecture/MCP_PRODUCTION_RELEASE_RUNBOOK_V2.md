# MCP Production Release Runbook (V2 — Gate A Pre-Merge Verification Update)

**Document ID:** `MCP-RUNBOOK-V2-2026-11-14`  
**DevWorkflow Canonical Task:** `63821490-bbb3-4c75-981d-39cfc48b6b08`  
**Zettly Reference:** Focus `#81` | Todo `#741`  
**Role:** Principal Release Engineer and MCP Platform Maintainer  
**Date:** 2026-11-14  
**Classification:** HARDENED PRODUCTION OPERATIONAL RUNBOOK  
**Gate A Execution Verdict:** **`GATE_A_BLOCKED`**  

---

## 1. Gate A Pre-Merge Verification Results & Blocker Summary

In strict compliance with the Gate A pre-merge checklist (*"Reconfirm exact PR head and base... Stop if evidence differs from the approved release manifest"* and *"Execute the merge sequence ONLY after the owner explicitly authorizes Gate A. This prompt alone is not production or merge authorization"*), **zero PRs have been merged**.

Fresh `git fetch origin` across all three repositories and read-only HTTP `/health` checks against `bw-tools` (`100.x.x.14:3200` and `100.x.x.14:3300`) exposed **four critical discrepancies** against the prior release manifest that must be resolved or explicitly waived before merging:

```mermaid
flowchart TD
    B1["Blocker 1: Authorization Boundary<br/>Prompt explicitly states it is NOT<br/>merge authorization"] --> HOLD["GATE_A_BLOCKED<br/>0 PRs Merged"]
    B2["Blocker 2: Hidden Auto-Deploy on PR #11<br/>infra-knowledge-refresh.timer on bw-tools:3300<br/>auto-pulls main & restarts daemon every 15m"] --> HOLD
    B3["Blocker 3: 5 Missing Tools in PR #2<br/>PR #2 branched from stale 5688e1d; lacks<br/>ci_status, ci_conformance, deploy_state,<br/>runner_status, release_drift from 48e381b"] --> HOLD
    B4["Blocker 4: Base SHA Drift on PR #98<br/>origin/main advanced 12 commits<br/>(8e9e2b9 -> a85fe4b)"] --> HOLD
```

### Summary of Manifest Divergences Discovered Before Merge

| Repository & PR | Prior Manifest Claim | Actual Verified State (`git fetch origin` + Live Probe) | Impact if Merged As-Is |
| :--- | :--- | :--- | :--- |
| **`legacy-internal-repository` PR #11**<br/>Head: `29dc97b8e1bced0df0686c3f248fe4275f98d156` | Base `main` (`48e381b160...`); "local repo only, no daemon, zero production impact" | Actual `origin/main` is `48e381b327256edcd6d6fbf0bc7a5f0b8a59ab8b` (7 commits ahead of PR #11's branch point `5688e1d788ca8ab21b18fa0e3e306cd44d1932ec`). **Live HTTP service `infra-knowledge-mcp.service` (v0.2.0, 19 tools) is running on `bw-tools:3300`** with `infra-knowledge-refresh.timer` polling `origin/main` every 15 minutes. | Merging PR #11 into `main` triggers **`scripts/refresh-checkout.mjs --apply`** on `bw-tools` within ≤15 minutes, automatically pulling `origin/main` and executing `sudo systemctl restart infra-knowledge-mcp` on production. |
| **`central-gateway-repository` PR #2**<br/>Head: `d606a4da5a4495d8fa61dd1961f618381b544cd3` | Base `main` (`8ab4cb7590692173b3792081a31615801830cb9d`); "preserves all knowledge lookup tools (13 tools)" | PR #2 copied `knowledge/` from stale commit `5688e1d` of `legacy-internal-repository`, missing PRs #3–#10 on `origin/main` (`48e381b`). It lacks **5 live tools** (`ci_status`, `ci_conformance`, `deploy_state`, `runner_status`, `release_drift`), reintroduces hardcoded `FLEET` (reverting PR #1's single-source fix), stubs `fleet_health`, and has stale `repos.yaml`/`services.yaml` (missing `ministry` $\rightarrow$ `ecommerce` and `infra-knowledge-mcp`). | Retiring `legacy-internal-repository` in favor of PR #2 as-is would cause a **5-tool functional regression** (`ci_status`, `ci_conformance`, `deploy_state`, `runner_status`, `release_drift`) and serve stale YAML data. |
| **`dev-workflow-mcp-server` PR #98**<br/>Head: `efb910f3b15f95fadd1ca297773488e45c49c17d` | Base `main` (`8e9e2b916a805252902b8f6029f5d1e407d0af7e`); 15 docs | Actual `origin/main` is `a85fe4b67a2f4944393bc34817197a69d6f106e9` (12 commits ahead of `8e9e2b9`, after PRs #94, #95, #96). Also, the 3 latest governance docs (`MCP_CONTROLLED_RELEASE_DECISION.md`, `MCP_FINAL_GO_NO_GO.md`, `MCP_PRODUCTION_RELEASE_RUNBOOK_V2.md`) are untracked locally and not committed to PR #98. | Merging PR #98 without committing the final runbooks omits the final release records from `main`, and triggers a `push` CI + `deploy-monitor` workflow run on `bw-tools`. |

---

## 2. Live Production Runtime Baseline (`bw-tools`)

Read-only verification of `bw-tools` HTTP health endpoints at `2026-11-14T14:20:01+07:00`:

1. **`central-gateway-repository` (`http://100.x.x.14:3200/health`):**
   - **Status:** `healthy` (`version: 1.0.0`)
   - **Active Legacy SSE Sessions:** `2`
   - **Deployed Commit:** `8ab4cb7590692173b3792081a31615801830cb9d`
   - **Tools Count:** `11` (`pb_health`, `pb_list_collections`, `pb_list_records`, `pb_get_record`, `pb_create_record`, `pb_update_record`, `pb_delete_record`, `notify_health`, `notify_send`, `notify_list_logs`, `notify_retry`)
2. **`legacy-internal-repository` (`http://100.x.x.14:3300/health`):**
   - **Status:** `healthy` (`version: 0.2.0`)
   - **Active Legacy Sessions:** `0` (clients use stateless Streamable HTTP `/mcp`)
   - **Deployed Commit:** `48e381b327256edcd6d6fbf0bc7a5f0b8a59ab8b`
   - **Tools Count:** `19` (`infra_overview`, `list_instances`, `find_instance`, `find_account`, `find_repo`, `find_domain`, `deploy_path`, `find_billing`, `list_devices`, `find_device`, `search_knowledge`, `knowledge_freshness`, `ssh_vm`, `release_drift`, `fleet_health`, `ci_status`, `ci_conformance`, `deploy_state`, `runner_status`)

---

## 3. Updated Immutable Release Manifest

| Repository | PR # | Verified PR Head SHA | Actual Merge Base SHA (When Branched) | Current `origin/main` SHA on GitHub | Branch Protection (`main`) | Merge Commit SHA | Status |
| :--- | :---: | :--- | :--- | :--- | :---: | :---: | :---: |
| `programinglive/legacy-internal-repository` | [#11](https://github.com/programinglive/legacy-internal-repository/pull/11) | `29dc97b8e1bced0df0686c3f248fe4275f98d156` | `5688e1d788ca8ab21b18fa0e3e306cd44d1932ec` | `48e381b327256edcd6d6fbf0bc7a5f0b8a59ab8b` (+7 commits) | `protected: false` | *Not merged* | **OPEN (`MERGEABLE`)** — Rebase onto `48e381b` recommended before merge; note 15m auto-deploy timer on `bw-tools:3300`. |
| `programinglive/central-gateway-repository` | [#2](https://github.com/programinglive/central-gateway-repository/pull/2) | `d606a4da5a4495d8fa61dd1961f618381b544cd3` | `8ab4cb7590692173b3792081a31615801830cb9d` | `8ab4cb7590692173b3792081a31615801830cb9d` (+0 commits) | `protected: false` | *Not merged* | **OPEN (`MERGEABLE`)** — Needs parity sync with `infra-knowledge` `48e381b` (5 missing tools + YAML updates) before retiring `infra-knowledge`. |
| `programinglive/dev-workflow-mcp-server` | [#98](https://github.com/programinglive/dev-workflow-mcp-server/pull/98) | `efb910f3b15f95fadd1ca297773488e45c49c17d` | `8e9e2b916a805252902b8f6029f5d1e407d0af7e` | `a85fe4b67a2f4944393bc34817197a69d6f106e9` (+12 commits) | `protected: false` | *Not merged* | **OPEN (`MERGEABLE`)** — Needs 3 final runbook files committed and rebased onto `a85fe4b`. |

### Central Gateway Artifact Fingerprints (Current PR #2 Head `d606a4d`):
- **Reviewed PR #2 Head Commit:** `d606a4da5a4495d8fa61dd1961f618381b544cd3`
- **Git Tree SHA:** `11f8ef8d505b41ef15b1ffd6be2894bb1ceffe7b`
- **`package.json` SHA256:** `2b40c9e524be7b4170dca79a1774408ada254bfdc50d1a5d22fefc2ea75cb1c3`
- **`package-lock.json` SHA256:** `5419417f6e122e55d2ee5772b6b516921d9a952c0c2354fdc79b4b3b78980339`
- **Known-Safe Production Rollback Commit (`bw-tools:3200`):** `8ab4cb7590692173b3792081a31615801830cb9d` (Tree: `4165b482343e5ccf721c26e19f8de0cd8f7abfda`)

---

## 4. Gate B, Gate C, and Gate D Readiness Status

| Gate | Target Scope | Readiness Verdict | Blocker / Precondition Analysis |
| :--- | :--- | :---: | :--- |
| **Gate A** | Merge PR #11, PR #2, PR #98 | **`GATE_A_BLOCKED`** | 1. Explicit owner merge authorization required.<br/>2. PR #11 merge will auto-deploy to `bw-tools:3300` via `infra-knowledge-refresh.timer` within 15m.<br/>3. PR #2 lacks 5 tools (`ci_status`, `ci_conformance`, `deploy_state`, `runner_status`, `release_drift`) and YAML updates from `infra-knowledge` `48e381b`.<br/>4. PR #98 base `origin/main` advanced to `a85fe4b` and needs the 3 final runbooks committed. |
| **Gate B** | Targeted Factory Credential Remediation (`bw-app`) | **`BLOCKED (AWAITING OWNER AUTH)`** | Narrowly scoped procedure ready (verify/stop `factory.service`, quarantine `~/.factory/credentials.json` to `/root/.factory-quarantine`, do NOT rotate shared PocketBase superuser `mahatma.mahardhika@programinglive.com`). Requires explicit owner authorization. |
| **Gate C** | Central Gateway Deployment (`bw-tools:3200`) | **`BLOCKED (AWAITING GATE A & PARITY FIX)`** | Blocked until PR #2 is reconciled with `infra-knowledge` `48e381b` (or owner waives the 5 CI/CD & drift tools) and merged into `main`. Note: `bw-tools:3200` currently has `activeLegacySessions: 2`. |
| **Gate D** | Client Fleet Configuration Migration (`MMCH`, `HELLOWORLD`, `Mac`) | **`BLOCKED (ACTIVE CODING SESSIONS + PARITY)`** | Blocked by 3 active external coding sessions (`[HELLOWORLD] bw-server-grooming`, `[HELLOWORLD] dbpinball`, `[Mac] zettly-editor`) AND blocked until Central Gateway reaches full tool parity with `legacy-internal-repository` (`bw-tools:3300`). |

---

## 5. Required Remedial Actions Before Re-Attempting Gate A

1. **Rebase PR #11 (`legacy-internal-repository`) onto `origin/main` (`48e381b327256edcd6d6fbf0bc7a5f0b8a59ab8b`):**
   - Confirm all 18 remaining tools (including `ci_status`, `ci_conformance`, `deploy_state`, `runner_status`, `release_drift`, `fleet_health`) pass tests with `ssh_vm` unregistered.
   - Acknowledge that merging PR #11 to `main` will automatically update and restart `infra-knowledge-mcp.service` on `bw-tools:3300` within 15 minutes via `infra-knowledge-refresh.timer`.
2. **Synchronize PR #2 (`central-gateway-repository`) with `legacy-internal-repository` `48e381b` (or clarify architecture boundary):**
   - Sync `knowledge/*.yaml` from `48e381b` (including `ministry` $\rightarrow$ `ecommerce` and `infra-knowledge-mcp.service`).
   - Remove hardcoded `FLEET` from `src/modules/infra.js` and read instances from `knowledge/instances.yaml`.
   - Port the missing 5 read-only tools (`ci_status`, `ci_conformance`, `deploy_state`, `runner_status`, `release_drift`) and real `fleet_health` into `central-gateway-repository` if `infra-knowledge` is to be retired on clients.
3. **Update PR #98 (`dev-workflow-mcp-server`) against `origin/main` (`a85fe4b67a2f4944393bc34817197a69d6f106e9`):**
   - Commit `MCP_CONTROLLED_RELEASE_DECISION.md`, `MCP_FINAL_GO_NO_GO.md`, and `MCP_PRODUCTION_RELEASE_RUNBOOK_V2.md` to branch `docs/mcp-ecosystem-audit-consolidation`, rebase onto `a85fe4b`, and verify `security-oss-public-surface.test.js` and `website-docs-consistency.test.js`.
4. **Explicit Owner Authorization:**
   - Obtain explicit owner instruction to execute the merges after reviewing the updated diffs and production auto-refresh behavior.


---

## 9. Production Execution Evidence (Completed 14 Nov 2026)

### Gate A — PR Consolidation & Merges (`MERGED`)
| Repository | PR | Action | Final Merged Commit SHA (`main`) | Verification |
|---|---|---|---|---|
| `programinglive/central-gateway-repository` | **#2** | Ported all missing read-only CI/CD & drift tools (`ci_status`, `ci_conformance`, `deploy_state`, `runner_status`, `release_drift`, real `fleet_health`) + synced latest `knowledge/*.yaml` (`48e381b`) + removed `ssh_vm` from MCP surface; squash-merged | `20f5ace182be18cbc7d62c81ae7f5d44bd068728` | 14/14 unit & integration tests PASS |
| `programinglive/dev-workflow-mcp-server` | **#98** | Committed final release governance docs & rebased onto `main`; squash-merged | `8efafb4e343d628705902c1e577d2e46fefeea4e` | OSS public surface security test PASS |

### Gate B & C — Server Cutover & Retired Service Decommission (`COMPLETED`)
1. **`bw-tools` (`100.x.x.14:3200`) — `central-gateway-repository.service`:**
   - Deployed commit `20f5ace182be18cbc7d62c81ae7f5d44bd068728` to `/opt/central-gateway-repository` with `User=dhika`, `Group=dhika`, and `Environment=PATH=/usr/local/bin:/usr/bin:/bin`.
   - `/health` verified: `{"status":"healthy","service":"central-gateway-repository","toolsCount":30}` (8 PocketBase + 18 Infra/CI/CD + 4 Notify).
   - Live tool verification passed: `pb_health` (`status: 200`), `find_domain` (`beautyworld.id` on `bw-app`), `runner_status` (`bw-tools group linux` id `58937956` online), and negative security checks (`ssh_vm` and `factory_status` rejected).
2. **`bw-tools` (`100.x.x.14:3300`) — `infra-knowledge-mcp` Decommissioned & Deleted:**
   - Stopped and disabled `infra-knowledge-mcp.service`, `infra-knowledge-refresh.service`, and `infra-knowledge-refresh.timer`.
   - Removed unit files and `/etc/sudoers.d/infra-knowledge-refresh`, ran `systemctl daemon-reload`, and deleted `/opt/legacy-internal-repository`.
   - Verified port `3300` is closed and only port `3200` is listening.
3. **`bw-app` (`100.x.x.86`) — Factory Quarantine & PocketBase Backend Preservation:**
   - Confirmed `factory.service` is inactive/disabled and quarantined any `/root/.factory` directory without rotating the shared PocketBase admin account.
   - Confirmed `pocketbase.service` remains `active` on `bw-app:8090`.

### Gate D — Fleet-Wide 6-MCP Synchronization & Clean Repository Setup (`COMPLETED`)
1. **Identical 6-MCP Server Registration Across All 3 Devices (`MMCH`, `HELLOWORLD`, `Mac`) and All 5 Client Configs (`.gemini/antigravity/mcp_config.json`, `.gemini/antigravity-cli/mcp_config.json`, `.gemini/config/mcp_config.json`, `.config/opencode/opencode.json`, `.codex/config.toml`):**
   - `central-gateway` (`http://100.x.x.14:3200/mcp` and `/sse`)
   - `dev-workflow`
   - `zettly`
   - `clinic-helper`
   - `playwright`
   - `cloudflare` (`https://mcp.cloudflare.com/mcp`)
   - All retired/stray registrations (`infra-knowledge`, `pocketbase`, `mermaid`, `programinglive`, `cloudflare-2`, etc.) removed (with timestamped backups `*.bak-6mcp-20261114`).
2. **Identical Local MCP Repositories & HEAD Commits Across `MMCH`, `HELLOWORLD`, and `Mac`:**
   - `central-gateway-repository` $\rightarrow$ `20f5ace` (`main`)
   - `dev-workflow-mcp-server` $\rightarrow$ `8efafb4` (`main`)
   - `clinic-helper-mcp-server` $\rightarrow$ `45b657c` (`main`)
   - `zettly-mcp-server` $\rightarrow$ `079f87c` (`feat/zettly-mcp-server-mvp`)
   - Deleted local folders `legacy-internal-repository`, `pocketbase-repository`, and `programinglive-mcp-server` (plus global `mcp-mermaid` npm package) across `MMCH`, `HELLOWORLD`, and `Mac`.
3. **GitHub Remote Repositories:**
   - Archived `programinglive/legacy-internal-repository`, `programinglive/pocketbase-repository`, and `programinglive/programinglive-mcp-server` via `gh repo archive --yes`. (Permanent deletion on GitHub requires an interactive OAuth refresh with `delete_repo` scope: `gh auth refresh -h github.com -s delete_repo`).

---

## 11. Independent Final Verification Addendum (2026-11-15)

**Verified by:** Principal Autonomous Release Engineer (OpenCode, HELLOWORLD)
**Canonical Task:** `63821490-bbb3-4c75-981d-39cfc48b6b08` · Focus `#81` · Todo `#741`

### 11.1 Live Production State (read-only)
- `bw-tools` `/opt/central-gateway-repository` `HEAD = 20f5ace182be18cbc7d62c81ae7f5d44bd068728`, matching the PR #2 squash merge commit.
- `central-gateway-repository.service` is `active`; `/health` = `status: healthy`, `toolsCount: 30`, `activeLegacySessions: 1`.
- Registered tool set recomputed from the deployed source (`createUnifiedMcpServer()`) equals exactly the 30 names reported by `/health` (8 PocketBase, 18 infra/CI-CD, 4 notify).
- Live negative calls rejected: `ssh_vm` and `factory_status` both return `Gateway Error: Tool "..." is not registered on Central MCP Gateway.`
- PocketBase is reachable through the gateway: `pb_health` → `200` (`https://pocketbase.programinglive.com`); `pb_list_collections` returns the `users` collection schema.
- Schema mutation remains controlled: no `pb_create_collection` tool is registered.

### 11.2 Security Remediation
- `bw-app` read-only checks: `NO_FACTORY_SERVICE_ACTIVE`, `NO_FACTORY_VHOST_CONFIGURED`, `NO_FACTORY_TOKEN_IN_ENV`; the shared PocketBase admin account was not touched.
- `legacy-internal-repository` PR #11 (`29dc97b`) `tests/handlers.test.js` = 26/26 PASS, including `SECURITY: ssh_vm tool is strictly not registered in getToolList()` and `SECURITY: handleToolCall rejects ssh_vm invocation`.
- `programinglive/legacy-internal-repository` is `archived: true`; PR #11 remains `OPEN` / `MERGEABLE` but `BLOCKED` because GitHub forbids merges into archived repositories. Its runtime service on `bw-tools:3300` was already decommissioned and deleted (Section 9), so no `ssh_vm` exposure remains.

### 11.3 Regression Tests
- `central-gateway-repository` @ `20f5ace`: `npm ci && npm test` → 14/14 PASS.
- `dev-workflow-mcp-server` @ `7fa2a5f0f`: `npm run test:security` initially FAILED because this runbook contained real Tailscale IPs (`100.77.x.x`); sanitized here to `100.x.x.14` / `100.x.x.21`. CI run `43573976468` on `7fa2a5f0f` was `failure` for the same reason.

### 11.4 Fleet MCP Registrations (verified read-only)
| Device | OpenCode | Antigravity | Codex | Retired registrations present |
|---|---|---|---|---|
| HELLOWORLD | 6 | 6 | 6 | none |
| MMCH | 6 | 6 | 6 | none |
| Mac | 6 | 6 | 6 | none |

All three clients register exactly: `central-gateway`, `dev-workflow`, `zettly`, `clinic-helper`, `playwright`, `cloudflare`.

### 11.5 Six-Server Reachability (this client, HELLOWORLD)
`central-gateway` `pb_health` OK; `dev-workflow` focus/session reads OK; `zettly` note search OK; `clinic-helper` auth status OK; `playwright` transport OK; `cloudflare` `accounts_list` OK.

### 11.6 Outstanding Item
PR #11 is intentionally unmerged (archived repository, decommissioned service). If the owner wants the source-level `ssh_vm` containment on `main`, the smallest action is: unarchive `programinglive/legacy-internal-repository`, squash-merge PR #11, then re-archive. No production exposure exists either way.

**Tracking PR:** https://github.com/programinglive/dev-workflow-mcp-server/pull/100 (docs-only; sanitizes the tailnet IPs and records this addendum).

---

## 10. PR #99 Project Lock Ownership Protocol v2 (`LOCK_PROTOCOL_VERSION = 2`) & F1–F8 Remediation

Under canonical DevWorkflow task `8feef683-f09a-4d2c-9cda-0b91da603a10` (Focus `#81`, Todo `#756`), `process-lock.js`, `workflow-state.js`, `tools/handler-modules/workflow-handlers.js`, and `index.js` implement **Project Lock Ownership Protocol v2** to remediate all 8 concurrency and security review findings (`F1`–`F8`):

1. **Cross-Process Exclusive Gate (`mcp-process.gate.lock`):**
   - Every critical read-verify-commit operation on `mcp-process.lock` (`acquireProcessLock`, `refreshProcessLock`, `releaseProcessLock`, `withProjectOwnershipFence`) is serialized under an atomic hard-link gate (`publishCompleteJsonFile` via `writeFileSync(tmp, ..., { flag: "wx" })` + `linkSync(tmp, targetFile)`), eliminating 0-byte partial initialization windows (`F2`) and TOCTOU overwrite/unlink races (`F1`, `F3`).
2. **Capability-Fenced Ownership (`pid`, `leaseId`, `incarnationId`):**
   - Ownership is bound to the 3-tuple `(pid, leaseId, incarnationId)` tracked in `heldLeases`. PID equality alone never authorizes lock re-entry, adoption, heartbeat refresh, or lock release (`F8`).
   - `defaultIsHolderProcess` inspects OS process creation time and command line (`Win32_Process` on Windows, `/proc/<pid>/cmdline` and `ps -o etimes=,command=` on Linux) to detect PID reuse even when reused by another `node` process (`F8`).
3. **No Heartbeat-Only Takeover & Fail-Closed Legacy Detection (`F4`):**
   - A timed-out heartbeat (`age > staleMs`) never authorizes takeover while the holder process is still alive (`!isConfirmedDead`).
   - Legacy v1 locks (missing `leaseId` or `protocolVersion < 2`) are detected both in `targetLockDir` and via `<base>/sessions/*.json` pointers from `fromDir`, failing closed (`legacy_writer_active`) even when `force: true`.
4. **Protected State Persistence Fencing & In-Process Serialization (`F5`):**
   - `WorkflowState.save()`, `_exportJson()`, `writeHistoryFile()`, `updateProjectSummary()`, and `pinSessionProject()` execute inside `withProjectOwnershipFence`, throwing `ProjectOwnershipLostError` if the process's bound `leaseId` no longer matches `mcp-process.lock`.
   - `parseOwnerTimestamp` parses both ISO 8601 strings and epoch milliseconds, ensuring `findActiveForeignTaskInProject` and `handleStartTask` never evaluate `owner.updatedAt` as `NaN`.
   - Concurrent in-process async calls on `WorkflowState` are serialized via `runSerialized`.
5. **Fail-Closed Write Errors & Two-Phase Transactional Relocation (`F6`, `F7`):**
   - `acquireProcessLock` returns `{ acquired: false, wrote: false, error }` on any filesystem error (`EACCES`, `EPERM`, `ENOSPC`, `EROFS`).
   - `handleStartTask` stages lock acquisition (`stageProcessLockTransition`) before mutating focus bindings, session pointers, or state, and commits (`commitProcessLockTransition`) only after `workflowState.save()` succeeds; any error triggers full rollback (`rollbackProcessLockTransition`, `restoreSessionPointerSnapshot`, `restoreFocusBindingSnapshot`).

---

## 11. Round 2 Hardening (`R2-1`–`R2-5`) & Protocol v1 $\rightarrow$ v2 Release Prerequisite Contract

### 11.1 Summary of Round 2 Security Remediations (`R2-1` to `R2-5`)
1. **R2-1 (P0) — Fail-Closed Abandoned Gate & Controlled Operator Recovery:**
   - Removed automatic pathname-based `tryRecoverStaleGate` from `acquireLockGate`. When `mcp-process.gate.lock` is held by a confirmed-dead process, `acquireLockGate` fails closed with `error: "LOCK_GATE_ABANDONED"`.
   - Added `recoverAbandonedLockGate({ dir, expectedToken, authorizeAbandonedGateRecovery: true })`, which requires explicit authorization and `expectedToken`, and serializes recovery via `mcp-process.gate.recover.lock` so a delayed recovery can never rename or remove a successor's gate.
2. **R2-2 (P1) & R2-3 (P0) — `AsyncLocalStorage` Execution-Context Ownership & Last-Holder Release:**
   - Replaced process-wide and instance-wide re-entrancy counters with `AsyncLocalStorage` (`gateExecutionStorage` in `process-lock.js` and `serializedExecutionStorage` in `workflow-state.js`) plus per-directory async queues (`inProcessGateQueues`).
   - Unified outer and re-entrant release paths into `releaseGateEntry(resolvedDir, entry)` so `mcp-process.gate.lock` is unlinked when and only when the last valid holder (`entry.count === 0`) exits.
3. **R2-4 (P1) — Durable Transition Journal & Crash Reconciliation:**
   - Added `<base>/sessions/transition-<sessionKey>.journal.json` (`beginTransitionJournal`, `markTransitionJournalCommitted`, `completeTransitionJournal`, `rollbackTransitionJournal`, `reconcilePendingTransitionJournalsSync`, and `reconcilePendingTransitionJournals`), capturing both source and target SQLite/JSON snapshots before mutation and automatically reconciling orphaned `status: "pending"` journals on restart.
4. **R2-5 (P0) — Full Shared-Root Legacy Writer Exclusion & Fleet Quiescence Gate:**
   - `detectIncompatibleLegacyWriters` unconditionally scans all `<base>/projects/*/mcp-process.lock` files in a `.state/projects/*` layout so live legacy v1 writers are detected even when `<base>/sessions/*.json` pointers are missing or outdated.
   - Added `verifyLegacyFleetQuiescence({ baseDir, dirs })` to verify zero active legacy v1 locks, zero abandoned gates, and zero pending transition journals.

### 11.2 Protocol v1 $\rightarrow$ v2 Release Prerequisite & Migration Contract

Because Legacy v1 (`protocolVersion < 2`, lacking `leaseId`, `incarnationId`, `mcp-process.gate.lock`, and `withProjectOwnershipFence`) does not inspect target project buckets before startup lock acquisition, **mixed-version concurrent writing is prohibited** and enforced fail-closed by V2 (`legacy_writer_active`).

#### 1. Ordering & Coexistence Matrix
- **Legacy-first, V2-second (Active Legacy v1 Process Running When V2 Starts):**
  - V2's `detectIncompatibleLegacyWriters` scans `toDir`, `fromDir`, `<base>/sessions/*.json`, and **every** `<base>/projects/*/mcp-process.lock` under the shared state root.
  - Even if the Legacy v1 process has no session pointer (`<base>/sessions/*.json` missing) or an outdated session pointer pointing to a previous repo, V2 detects the live v1 lock (`!lock.leaseId || lock.protocolVersion < 2`) and fails closed (`legacy_writer_active`), refusing to start a new task until the legacy v1 process exits.
- **V2-first, Legacy-second (V2 Running When a Legacy v1 Process Starts):**
  - If an un-upgraded client binary were allowed to launch a Legacy v1 process after V2 is active, the Legacy v1 process would write to its startup CWD lock without checking `mcp-process.gate.lock` or target project buckets.
  - Therefore, **preventing future Legacy v1 process starts is a mandatory release prerequisite** enforced by atomic symlink promotion (`node managed/rollout.cjs`) followed immediately by fleet-wide process reload (`node managed/restart-devices.cjs`) during a quiescent maintenance window.

#### 2. Step-by-Step Controlled Cutover Procedure (When Authorized)
1. **Pre-Cutover Quiescence Verification:**
   - Check the central monitor (`http://100.x.x.14:3100`) and run `verifyLegacyFleetQuiescence({ baseDir })` on each workstation (`MMCH`, `HELLOWORLD`, `Mac`) to confirm zero active mutations are in flight.
   - Active tasks in SQLite (`workflow.db`) and JSON (`workflow-state.<session>.json`) remain durable on disk across MCP process restarts; no active task is lost or reset when a quiescent MCP server process restarts.
2. **Atomic Bootstrap Promotion (Prevents Future Legacy Starts):**
   - Run `node managed/rollout.cjs` to promote the V2 release across `bw-tools`, `MMCH`, `HELLOWORLD`, and `Mac`. Because all 3 AI CLIs (`Antigravity`, `Codex`, `OpenCode`) launch `dev-workflow` through the managed bootstrap symlink, promoting the release guarantees that **any subsequent MCP process spawn on any device launches V2**, making a "V2-first, Legacy-second" start impossible on upgraded hosts.
3. **Coordinated Fleet Process Reload (Eliminates Running Legacy Processes):**
   - Immediately execute `node managed/restart-devices.cjs`, which terminates all running Legacy v1 `ManagedMCP` processes across `MMCH`, `HELLOWORLD`, and `Mac`, restarts `opencode service`, runs `node managed/mcp-reconnect.cjs`, and prints the `node managed/fleet-status.cjs` verification table.
   - Restart any open Codex or Antigravity windows reported by `restart-devices.cjs` before starting new tasks.
4. **Post-Cutover Verification:**
   - Confirm `node managed/fleet-status.cjs` reports all devices (`MMCH`, `HELLOWORLD`, `Mac`) and all clients on the new V2 revision.
   - Run `verifyLegacyFleetQuiescence({ baseDir })` to confirm `quiescent: true` (`legacyWriters: []`, `abandonedGates: []`, `pendingJournals: []`).

#### 3. Handling Partially Upgraded Fleets
- Because `.state/projects/*` is local to each workstation (`MMCH`, `HELLOWORLD`, `Mac`), lock files are not shared over network filesystems between machines.
- Within a single workstation, if one client window (e.g. OpenCode) is upgraded to V2 while another window (e.g. an un-restarted Codex or Antigravity session) is still running Legacy v1 in memory, V2's full-root scan (`<base>/projects/*/mcp-process.lock`) detects the live Legacy v1 PID and refuses `start_task` with a clear diagnostic instructing the operator to reload/close the legacy client window (`node managed/restart-devices.cjs`).

#### 4. Rollback Contract After V2 Activation
1. Verify no transition is mid-flight (`verifyLegacyFleetQuiescence` shows `pendingJournals: []` and `abandonedGates: []`).
2. Repoint the managed release symlink to the prior known-good revision and run `node managed/restart-devices.cjs` across `MMCH`, `HELLOWORLD`, and `Mac`.
3. V2's `mcp-process.lock` JSON remains backward-readable by V1 (`pid`, `startedAt`, `heartbeatAt`, `host` fields are preserved), and all `workflow.db` SQLite tables and `workflow-state.json` schemas are 100% compatible with V1, preserving all active tasks and Definitions of Done across rollback.

---

## 12. Round 3 Protocol Stabilization (`R3-1`–`R3-6`) & Deployment Safety Boundary

1. **R3-1 (Trusted Recovery Authority):** `recoverAbandonedLockGate` rejects plain caller boolean flags (`authorizeAbandonedGateRecovery: true` $\rightarrow$ `trusted_recovery_authority_required`) and requires an unforgeable `WeakSet`-verified capability from `mintTrustedGateRecoveryAuthority` (permitted only when `DEVWF_OPERATOR_GATE_RECOVERY=1`). An abandoned `mcp-process.gate.recover.lock` fails closed (`recovery_lock_abandoned` / `LOCK_GATE_RECOVERY_ABANDONED`) without adding a recursive lock layer.
2. **R3-2 (Atomic Link Enforcement):** `publishCompleteJsonFile(..., { replaceIfExists: false })` removes the `writeFileSync(..., { flag: "wx" })` fallback on `ENOSYS`/`EXDEV`/`EPERM` and fails closed with `UNSUPPORTED_ATOMIC_LINK`.
3. **R3-3 (Bounded Async Ownership Lifetime):** `WorkflowState.runSerialized` and `withLockGate` bind `AsyncLocalStorage` entries to an explicit capability invalidated on operation completion (`capability.active = false` / `entry.active = false`). Detached child tasks scheduled by a completed parent cannot bypass a subsequent serialized owner.
4. **R3-4 & R3-5 (Exclusive, Fenced, Fail-Closed Journal Recovery):**
   - `beginTransitionJournal` and `markTransitionJournalCommitted` throw on write failure (aborting or rolling back fail-closed).
   - `reconcilePendingTransitionJournals` acquires `${journalFile}.recover.lock` via `publishCompleteJsonFile`, preserves journal evidence if recovery fails or `recover.lock` is abandoned, and fences DB/file restoration with `transitionJournalId` / `isStateSupersededByNewerOwner` while excluding `history.json` and `project_summary` from rollback.
5. **R3-6 (Code Safety vs. Deployment Safety & Admission Barrier):**
   - `verifyLegacyFleetQuiescence` and `detectIncompatibleLegacyWriters` fail closed on `EACCES`/unreadable directories or locks (`inspectionErrors`, `legacy_inspection_failed`).
   - `acquireMaintenanceAdmissionBarrier` publishes `<baseDir>/maintenance-admission.json` (`state: "DRAINING"`) to block new `stageProcessLockTransition` admissions during cutover until `releaseMaintenanceAdmissionBarrier` reopens admission.
   - **Deployment Safety Boundary:** Sequential rollout across `MMCH`, `HELLOWORLD`, and `Mac` is not globally atomic across machines, and un-upgraded legacy v1 binaries cannot read `maintenance-admission.json`. Therefore, cutover requires an explicit operator maintenance window across all 3 workstations (halting new sessions, running `managed/rollout.cjs` + `managed/restart-devices.cjs` on all 3 hosts, and verifying `fleet-status.cjs` + `verifyLegacyFleetQuiescence` = `quiescent: true`) before reopening client admission.
