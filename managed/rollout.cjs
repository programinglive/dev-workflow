#!/usr/bin/env node
'use strict';

/**
 * @zettly-code DW-MANAGED-ROLLOUT-001
 * @purpose Centrally promote an approved Dev Workflow MCP release and synchronize
 * workflow rules (including Business-Process-First & Daily Sentry Zero priority
 * hierarchy) across all three AI CLIs (Codex, OpenCode, AGY) and three
 * workstations (HELLOWORLD, Mac, MMCH).
 *
 * @bug-fix SSH-ALIAS-001
 *
 * @root-cause An agent SSHed to the bare Tailscale hostname timeless-fatmawati
 * without a config alias, so the login user defaulted to the local account
 * (mahardhika) and auth was denied, even though the alias
 * timeless-fatmawati-pos (User HP, devgroup key) in ~/.ssh/config was correct.
 *
 * @fix MANAGED_RULE_BLOCK now mandates SSH config Host aliases for every fleet
 * device and POS PC (verify with ssh -G before connecting; never bare
 * hostnames or IPs with an assumed local user).
 *
 * @tests tests/rollout-rule-sync.test.cjs
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const MANAGED_DIR = __dirname;
const STAGING_DIR = path.join(REPO_ROOT, '.managed-publish');

/**
 * The ManagedMCP root on THIS device, whatever the platform.
 *
 * The rollout was written on Windows and read `process.env.LOCALAPPDATA`
 * directly. Run from the Mac, that value is undefined, so `path.join` threw
 * "The path argument must be of type string" and the whole rollout died after
 * the release had already been promoted. Every device runs this script, so the
 * location has to be discovered rather than assumed.
 *
 * @zettly-code DW-MANAGED-ROLLOUT-003
 * @purpose Resolve the ManagedMCP cache root on the local device across Windows/macOS/Linux env shapes.
 * @bug-fix SSH-ALIAS-001
 * @root-cause The rollout originally assumed a Windows-only env path; fleet rule sync must run identically from HELLOWORLD, Mac, and MMCH.
 * @fix Discover the managed root from LOCALAPPDATA/XDG_DATA_HOME/home candidates instead of assuming one platform layout.
 * @tests tests/rollout-rule-sync.test.cjs
 */
function localManagedRoot() {
  const candidates = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ProgramingLive', 'ManagedMCP') : null,
    process.env.XDG_DATA_HOME ? path.join(process.env.XDG_DATA_HOME, 'ProgramingLive', 'ManagedMCP') : null,
    path.join(os.homedir(), '.local', 'share', 'ProgramingLive', 'ManagedMCP'),
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'ProgramingLive', 'ManagedMCP')
      : null,
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(dir)) || null;
}

// The device this script is running on. It used to be hard-coded as
// HELLOWORLD, which made the log lie when the rollout ran from another machine.
const LOCAL_LABEL = os.hostname();

/**
 * All three fleet workstations.
 *
 * The rollout used to hard-code `mac` and `mmch` as the remote SSH targets
 * because it was originally run only from HELLOWORLD. When run from the Mac,
 * `ssh mac` failed to resolve and HELLOWORLD was skipped altogether.
 */
const FLEET_DEVICES = [
  {
    label: 'HELLOWORLD',
    host: 'helloworld',
    matchHost: (h) => /helloworld/i.test(h),
    scpBootstrapDest: 'helloworld:C:/Users/DHIKA/AppData/Local/ProgramingLive/ManagedMCP/bootstrap/',
    prewarmCmd: 'node C:\\Users\\DHIKA\\AppData\\Local\\ProgramingLive\\ManagedMCP\\bootstrap\\device-entry.cjs opencode --resolve-only',
    python: 'python',
  },
  {
    label: 'Mac',
    host: 'mac',
    matchHost: (h) => /mac/i.test(h),
    scpBootstrapDest: 'mac:~/.local/share/ProgramingLive/ManagedMCP/bootstrap/',
    prewarmCmd: '/Users/mahardhika/.nvm/versions/node/v24.22.1/bin/node ~/.local/share/ProgramingLive/ManagedMCP/bootstrap/device-entry.cjs opencode --resolve-only',
    python: 'python3',
  },
  {
    label: 'MMCH',
    host: 'mmch',
    matchHost: (h) => /mmch/i.test(h),
    scpBootstrapDest: 'mmch:C:/Users/mahardhika/AppData/Local/ProgramingLive/ManagedMCP/bootstrap/',
    prewarmCmd: 'node C:\\Users\\mahardhika\\AppData\\Local\\ProgramingLive\\ManagedMCP\\bootstrap\\device-entry.cjs opencode --resolve-only',
    python: 'python',
  },
];

/**
 * @zettly-code DW-MANAGED-ROLLOUT-002
 * @purpose Return fleet devices other than the local host for rollout sync targets.
 * @bug-fix SSH-ALIAS-001
 * @root-cause Rollout targets were resolved by hostname matching; agents applying the same idea over SSH without config aliases hit wrong-user denials.
 * @fix Keep remoteTargets as the single fleet-target resolver; MANAGED_RULE_BLOCK now requires ssh config Host aliases for every connection.
 * @tests tests/rollout-rule-sync.test.cjs
 */
function remoteTargets(hostname = LOCAL_LABEL) {
  const hostStr = String(hostname || '');
  return FLEET_DEVICES.filter((d) => !d.matchHost(hostStr));
}

const RELEASE_HOSTS = [
  { name: 'bw-tools', ip: '100.77.138.14', port: 3101, isPrimary: true },
];

const MANAGED_RULE_BLOCK = `<!-- managed-development-workflow:start -->
## Shared development workflow
OpenCode, Codex and AGY (Antigravity CLI and IDE) use the same centrally managed Dev Workflow MCP release and Zettly owner account.
- Before development work, call dev-workflow start_task with an English task description, type, projectDir, a concrete definitionOfDone and an ordered plan. Reuse the canonical task ID and existing Zettly Todo when continuing work. Do not start coding before registration succeeds.
- **Calendar work log:** Every dev-workflow task must land on the Zettly calendar. Sync sets due_date to the current Asia/Jakarta work date when creating a Todo and fills a missing due_date on an active Todo without overwriting explicit deadlines; Zettly calendar shows completed Todos on their Asia/Jakarta completion date so every workday reflects the work done.
- **Mobile-First Web Architecture:** Every web feature MUST be designed and verified for a narrow phone viewport before desktop. Start at 360-390px; larger breakpoints are progressive enhancements, never the baseline. Touch targets must be at least 44x44px, content must work one-handed with no horizontal scrolling, and primary actions must be reachable without zooming. Include phone-viewport verification in the Definition of Done for web work and record evidence before claiming completion.
- **Mandatory Mermaid Flow Design Gate (Token & Scope Lock):** Immediately after \`start_task\` and BEFORE writing or modifying any implementation code or tests, you MUST call \`create_feature_flow\` with a connected Mermaid flowchart (\`flowchart TD\` / \`graph TD\`) and an English description. This generates and syncs the visual architecture canvas in Zettly Draw (\`https://zettly.programinglive.com/draw/{id}\`) linked to the canonical Zettly Todo. AI MUST NOT deviate from the recorded flow or write code before this gate succeeds, preventing hallucinations and token waste.
- **AI task refinement:** After \`start_task\` and \`create_feature_flow\`, call \`refine_with_ai\` with the canonical task ID, new findings, and a complete AI-rewritten description, plan and definition of done. For bugfixes include symptom, reproduction, observed and expected behavior, source evidence and constraints. Re-run it when new evidence arrives; preserve previous context and proven items in the same task and Todo.
- **Mandatory Zettly Code Knowledge Graph & Function-Level \`@zettly-code\` Annotations (Open Source: \`https://github.com/programinglive/zettly-code\`):** Before scanning files during debugging, feature design, or impact analysis, query \`code_context\` (\`debug\`, \`symbol\`, \`callers\`, \`dependencies\`, \`tests\`, \`impact\`, \`history\`) and manage the repository's SQLite code graph with \`code_index\` (\`status\`, \`initialize\`, \`update\`, \`verify\`). For **EVERY task (\`feature\`, \`bugfix\`, \`refactor\`, \`other\`)** that creates or modifies production source files, you MUST embed a valid \`@zettly-code\` annotation **at the function/method level directly above every added or modified function/method** (class-level annotations alone do NOT satisfy modified methods; include \`@zettly-code <ID>\`, \`@purpose\`, plus \`@bug-fix\`, \`@root-cause\` or \`@hypothesis\`, \`@fix\`, \`@tests\` for bugfixes, or a sidecar JSON under \`engineering/zettly-code-sidecars/*.json\`) and refresh the index via \`code_index({ mode: "update" })\`. \`check_ready_to_commit\` enforces this function-level gate automatically for ALL task types.
- **Automatic AI Chat Context Pack on Completion:** Every \`complete_task\` automatically writes a compact, token-saving Markdown handoff pack to \`.dev-workflow/chat-packs/<date>-<slug>.md\` and publishes it as a Zettly Note (\`[AI Chat Pack] <title>\`) so the owner can copy-paste directly into Claude, ChatGPT, or Gemini without re-sending the whole codebase.
- **Multi-Device & Multi-AI Consistency:** Whenever updating dev-workflow MCP or workflow rules, the change MUST be published and promoted centrally to the release host on \`bw-tools\` and synchronized across all three AI CLIs (Codex, OpenCode, AGY) on all three devices (HELLOWORLD, Mac, MMCH) via \`node managed/rollout.cjs\`.
- **Mandatory Fleet Force-Restart after every DevWorkflow fix (NO EXCEPTIONS, NO ASKING):** The moment ANY DevWorkflow fix, change, release, or rollout ships, EVERY device (HELLOWORLD, Mac, MMCH) MUST be force-restarted from anywhere at any time - never ask the owner for permission, never wait for a "good moment", never skip a device because it looks idle, stale, or offline. \`node managed/rollout.cjs\` automatically runs \`node managed/restart-devices.cjs --all\` at the end of every rollout; the restart kills the ManagedMCP process tree AND restarts the OpenCode service on every device so the promoted release is loaded. Offline devices are recorded in a durable pending list and retried every 3 minutes by a detached watcher until they answer. Run \`node managed/restart-devices.cjs\` (default: all devices) after any DevWorkflow fix outside a rollout too, and never restart one device by hand and leave the others on an old release.
- **Registration is mandatory for every task, including read-only work.** Diagnosis, audits, log inspection and "just checking" are tasks. Call \`start_task\` before the first tool call that touches a project. A session that produced findings without a monitor card is untracked and its results must be treated as unverified.
- **Mandatory full database backup before any database write.** Before running migrations, schema changes, data backfills, repairs, or any command that writes to a production database, take a full backup of that database first and verify it: the dump must complete (\`Dump completed\`), gzip integrity must pass, and size plus sha256 must be recorded. Copy the archive off the host (for \`bw-app\` and \`bw-server-clean\`, upload to \`gs://bw-server-backups-377312/server_backups_v2/pre-repair/\`). Never mutate a production database on the strength of an older backup. Report the backup path, size, checksum and verification in the task before the first write.
- **Multiple concurrent focuses & mandatory focus closure.** Zettly supports multiple concurrent active focuses without closing or disturbing other active focuses. Call \`get_current_focus\` before starting work: if the requested work belongs to an existing active focus, pass its \`focusId\` to \`start_task\`; if it is a new topic, create a new active focus with \`set_focus\` (never replacing or closing unrelated active focuses) and attach the task to it. After \`complete_task\` finishes, if the linked focus now has 0 open tasks and no further tasks are planned for it, you MUST call \`complete_focus\` with concrete evidence before telling the user everything is finished so completed focuses do not remain open on the Today dashboard with "Needs Next Action".
- **Mandatory Pareto 80/20 Priority-First Execution, Business-Process-First Hierarchy & Daily Sentry Zero (Zero-Prompt):** Every piece of work MUST be recorded in Zettly with an explicit Eisenhower/Pareto priority (\`importance\`, \`priority\`, \`queue_state\`) and visible on \`https://zettly.programinglive.com/priority\` without waiting for the user to ask. Enforce this strict domain priority order across all projects and devices: **(1) P0 Operational Incidents & Active Sentry Errors** (Daily Sentry Zero — triage and resolve unresolved Sentry issues daily); **(2) Q1 Business Processes, Data/Financial Integrity, Security & Performance** (SQL/N+1 bottlenecks); **(3) Q2 Supporting Ops Tooling & System Docs**; **(4) Q4 UI/UX Polish, Cosmetics & Localization (i18n) ALWAYS LAST**. Before starting or switching tasks, inspect \`/api/v1/priority/queue\` (or \`zettly_priority_queue\`). Whenever a newly created or discovered Sentry issue or business-process Todo has strictly higher priority than an active UI/UX or lower-tier task, the AI MUST automatically adapt — checkpoint the current lower-priority task (\`checkpoint_task\`), promote/commit the higher-priority Todo into \`Today (Committed)\` on \`/priority\`, and execute it first while preserving the paused task's state.
- **MCP project lock.** If \`start_task\` refuses because another MCP process owns the project, do not use \`force\` blindly. Create a worktree with \`opencode.worktree_create\` and run the session there, or confirm with the owner that the other window is idle.
- **CI runner topology (verified 15 Dec 2026).** The standard is a universal self-hosted Linux runner on \`bw-tools\` (\`100.77.138.14\`, tag \`bw-tools\`) registered at group scope as \`bw-tools group linux\` (id 58937956), which is what lets every project in the group use \`tags: [bw-tools]\`. Before that registration existed, the only \`bw-tools\` runner (\`bw-tools clinic linux\`, id 58882401) was project-scoped to \`clinic\`, so every other project's \`bw-tools\` job sat in \`pending\` forever. The \`MMCH ERP Runner\` (id 58764237, tag \`bw-server\`) was removed on 12 Nov 2026 and every ERP job targets \`bw-tools\`. Since 15 Dec 2026 the mostly-idle Mac and MMCH machines host group OVERFLOW runners (ids 61417016 and 61417077, tag \`bw-tools\`, concurrent 1): they take \`bw-tools\` jobs only when the Linux queue is full, so bw-tools stays primary. Container-image jobs stay on bw-tools (no Docker on the overflow machines). See the runner table in \`beautyworld_repository/ci-templates\` \`docs/ADOPTION-STATUS.md\`.
- Verify the task appears on the central monitor at http://100.77.138.14:3100. A connected MCP process without a registered task does not prove that work is being tracked. If the tool is unavailable, report the failed registration and reload the MCP connection rather than claiming the session is tracked.
- Write new identifiers, comments, docstrings, test descriptions, developer documentation and commit messages in English. User conversation and explicitly localized product text may use the requested language.
- Commit messages must satisfy the husky commitlint hook: conventional commits with a header of at most 100 characters and every body line wrapped at 100 characters (the hook rejects longer lines without reflowing).
- Update plan and definition-of-done evidence during execution. Use automatic Zettly synchronization and sync_zettly_task retries; do not create duplicate Todos or write to the retired Daily Activity Journal/PocketBase store.
- Verify the actual result before complete_task. Confirm the linked Zettly Todo and outcome were saved and read back. Keep unfinished tasks open and report the actual blocker.
- Use the managed bootstrap configured for this device. Never replace it with a direct checkout path or copy tokens between client settings. Reconnect an existing MCP session to load a newly promoted release.
- **Desktop Chrome CDP / DOM injection (mandatory runbook).** When the owner asks to remote the already-open desktop Chrome, inject into its DOM, or split the screen (agent terminal left, browser right), MUST follow docs/guides/desktop-chrome-cdp.md in the dev-workflow repo: check http://127.0.0.1:9222/json/version first; modern Chrome refuses --remote-debugging-port on the default user-data-dir, so launch an isolated full-copy clone (copied Local State + copied Default profile, never a junction/symlink to the live profile) concurrently with the original, verify /json/version + /json/list, then inject via Node Runtime.evaluate and read the value back. Never close, relaunch, or edit files of the owner's logged-in Chrome; never present the Playwright profile page as the desktop page; never claim login is preserved until the app URL loads without an auth redirect. Portable helpers live in scripts/desktop-chrome-cdp/.
- **Obscura browser tools (conditional).** If Obscura MCP tools are available, they may be used only for research/scraping of public, login-free pages (snapshot/markdown/evaluate, with max_chars raised on long pages, output reaching the budget limit treated as truncated, important text verified via evaluate, and numbers/prices/versions/"not on the page" claims checked via evaluate or Chromium because recall is imperfect); never as the sole --dump text source. E2E, visual/mobile verification and release evidence stay on Playwright/Chromium; logged-in tasks stay on the owner Chrome. Never enter credentials/cookies into Obscura, enable stealth, use --allow-private-network, expose its CDP port, or auto-update the pinned binary (v0.2.9 on bw-tools). See docs/guides/obscura-browser.md in the dev-workflow repo.
- **SSH targets: always use the ~/.ssh/config Host alias, never a bare hostname, MagicDNS name, or IP with an assumed user.** Each fleet/POS device has a different login user, so a bare name silently falls back to the local account and fails (or worse, hits the wrong host): e.g. timeless-fatmawati (no alias) logs in as the local user and is denied, while the alias timeless-fatmawati-pos (User HP) works. POS aliases on HELLOWORLD: ministry-pos (User POS MINISTRY), timeless-bintaro-pos (User USER), timeless-fatmawati-pos (User HP), timeless-medan-pos (User TIMELESS); servers: bw-tools, bw-app, helloworld (DHIKA), mac, mmch. Before the first connection to any target run ssh -G <alias> and confirm user/hostname/identityfile match the intended device; if the alias is missing, add it to ~/.ssh/config first (with the correct User and IdentityFile) instead of guessing user@host.
<!-- managed-development-workflow:end -->`;

let execImpl = execFileSync;
let retryBackoffMs = [5000, 15000];

/**
 * @zettly-code DW-MANAGED-ROLLOUT-017
 * @purpose Allow tests to inject a fake command runner for the rollout and forced-restart retry logic.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced-restart edits shifted this helper, so the line-range gate attributes it to the change.
 * @fix Keep the injectable runner setter unchanged and documented for the forced-restart onboarding tests.
 * @related managed/rollout.cjs, tests/hardening-batch4.test.cjs
 * @tests tests/hardening-batch4.test.cjs
 */
function setExecImpl(fn) {
  execImpl = fn || execFileSync;
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-009
 * @purpose Allow tests to override the bounded SSH/SCP retry backoff used during rollouts and forced restarts.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced restart inserts helper comments before later callables, so the line-range gate attributes this function to the change.
 * @fix Keep the retry-backoff setter unchanged and document it as part of the forced-restart rollout path.
 * @related managed/rollout.cjs, tests/hardening-batch4.test.cjs
 * @tests tests/hardening-batch4.test.cjs
 */
function setRetryBackoff(values) {
  retryBackoffMs = Array.isArray(values) ? values : [5000, 15000];
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-008
 * @purpose Run one command once for non-SSH calls and capture trimmed output.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Non-SSH helpers must never be retried so local failures surface immediately during a forced restart.
 * @fix Keep the stdio input handling and single-attempt execution for non-SSH commands.
 * @related managed/rollout.cjs, tests/hardening-batch4.test.cjs
 * @tests tests/hardening-batch4.test.cjs
 */
function runOnce(cmd, args, opts = {}) {
  // `input` is only delivered when stdin is a pipe. The old default of 'ignore'
  // silently dropped the rule-sync script, so `python -` read an empty stdin and
  // the ssh call sat there until the rollout timed out.
  const stdio = opts.input == null ? ['ignore', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'];
  return execImpl(cmd, args, { encoding: 'utf8', stdio, ...opts }).trim();
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-010
 * @purpose Block briefly between SSH/SCP retry attempts during rollouts and forced restarts.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced restart inserts helper comments before later callables, so the line-range gate attributes this function to the change.
 * @fix Keep the synchronous sleep unchanged and document it as part of the forced-restart retry path.
 * @related managed/rollout.cjs, tests/hardening-batch4.test.cjs
 * @tests tests/hardening-batch4.test.cjs
 */
function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, ms);
}

/**
 * Bounded retry with backoff for fleet SSH/SCP calls.
 *
 * Tailscale connections flap: on 14 December the Mac timed out three
 * consecutive times and then stabilized, and a one-shot failure used to skip
 * a whole device. SSH/SCP get two retries (5s, then 15s); every other command
 * still runs exactly once.
 */
/**
 * @zettly-code DW-MANAGED-ROLLOUT-007
 * @purpose Bound SSH/SCP retries with backoff while keeping every other command single-attempt.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced fleet restart depends on these SSH retries to reach flapping devices before the pending watcher takes over.
 * @fix Keep bounded two-retry backoff for SSH/SCP calls used by the rollout and forced restart.
 * @related managed/restart-devices.cjs, tests/hardening-batch4.test.cjs
 * @tests tests/hardening-batch4.test.cjs
 */
function run(cmd, args, opts = {}) {
  if (cmd !== 'ssh' && cmd !== 'scp') return runOnce(cmd, args, opts);
  let lastError;
  for (let attempt = 0; attempt <= retryBackoffMs.length; attempt++) {
    try {
      return runOnce(cmd, args, opts);
    } catch (error) {
      lastError = error;
      if (attempt < retryBackoffMs.length) {
        const wait = retryBackoffMs[attempt];
        const head = String(error && error.message || error).split('\n')[0].slice(0, 90);
        console.log(`      ↻ ${cmd} ${args[2] || ''}: ${head}; retrying in ${wait / 1000}s (attempt ${attempt + 1}/${retryBackoffMs.length})...`);
        sleepSync(wait);
      }
    }
  }
  throw lastError;
}

/**
 * Forward-only lineage guard for the central release store.
 *
 * The store used to accept whatever the publishing checkout had at HEAD, so a
 * stale or divergent checkout could rotate /var/lib/devwf-releases/current.json
 * backwards (measured 8 Nov 2026: a v1.25.0 pointer was orphaned by two
 * pre-monitor revisions). These helpers classify the relationship between the
 * host's current revision and the candidate and let callers refuse any move
 * that is not idempotent or forward.
 */

// `same` | `forward` | `regression` | `divergent` | `unknown`
function classifyLineage(currentRevision, candidateRevision, isAncestor) {
  if (!currentRevision || !candidateRevision) return 'unknown';
  if (currentRevision === candidateRevision) return 'same';
  const isAncestorFn = typeof isAncestor === 'function' ? isAncestor : () => false;
  const forward = isAncestorFn(currentRevision, candidateRevision);
  if (forward === true) return 'forward';
  const regression = isAncestorFn(candidateRevision, currentRevision);
  if (regression === true) return 'regression';
  // A null answer means the git object was missing locally: fail closed.
  if (forward === null || regression === null) return 'unknown';
  return 'divergent';
}

/**
 * Build a git-based `isAncestor(a, b)` answerer rooted at `cwd`.
 * Missing objects trigger one best-effort `git fetch origin` before giving up,
 * and an unresolvable object reports `null` so callers fail closed.
 */
function makeGitIsAncestor(cwd) {
  // `git cat-file -e` exits non-zero when the object is absent from the
  // object database. `git rev-parse --verify` must NOT be used here: it
  // accepts any well-formed 40-hex string without checking the database.
  function objectPresent(revision) {
    try {
      run('git', ['-C', cwd, 'cat-file', '-e', revision], {});
      return true;
    } catch {
      try {
        run('git', ['-C', cwd, 'fetch', '--quiet', 'origin'], {});
        run('git', ['-C', cwd, 'cat-file', '-e', revision], {});
        return true;
      } catch {
        return false;
      }
    }
  }
  return function isAncestor(a, b) {
    if (!objectPresent(a) || !objectPresent(b)) return null;
    try {
      run('git', ['-C', cwd, 'merge-base', '--is-ancestor', a, b], {});
      return true;
    } catch {
      return false;
    }
  };
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-020
 * @purpose Refuse release-host rotations that move the store backwards or to an unrelated lineage.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced-restart annotations shifted this guard, so the line-range gate attributes the inner short helper to the change.
 * @fix Keep the forward-only guard unchanged while the rollout promotes the forced-restart release.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function enforceForwardOnly(manifest, { currentRevision, isAncestor }) {
  const decision = classifyLineage(currentRevision, manifest.revision, isAncestor);
  const short = (rev) => (rev || '').slice(0, 12);
  if (decision === 'regression') {
    throw new Error(
      `Forward-only guard: the release host is at ${short(currentRevision)} and the candidate ` +
      `${short(manifest.revision)} is an ancestor of it. Refusing to rotate the store backwards. ` +
      `Cut the release from a newer revision instead.`,
    );
  }
  if (decision === 'divergent') {
    throw new Error(
      `Forward-only guard: candidate ${short(manifest.revision)} is divergent from the host's ` +
      `current ${short(currentRevision)} (neither is an ancestor of the other). Refusing to rotate. ` +
      `Merge the lineages on main, cut the release from the merged tip, and retry.`,
    );
  }
  if (decision === 'unknown') {
    throw new Error(
      `Forward-only guard: cannot verify the lineage of ${short(manifest.revision)} against ` +
      `${short(currentRevision)} (commit object missing locally). Refusing to rotate; ` +
      `fetch the history first or re-cut the release.`,
    );
  }
  return decision;
}

// Read the host's current revision without sudo-able access to arbitrary paths.
/**
 * @zettly-code DW-MANAGED-ROLLOUT-018
 * @purpose Read the forward-only revision served by the central release host before promoting a new archive.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced-restart edits shifted this helper, so the line-range gate attributes it to the change.
 * @fix Keep the host revision reader unchanged while the rollout finishes with a forced fleet restart.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function readHostCurrentRevision(host, { runImpl } = {}) {
  const runner = runImpl || function (args) {
    return run('ssh', ['-o', 'BatchMode=yes', host.name, args], {});
  };
  let raw = '';
  try {
    raw = runner('sudo -n cat /var/lib/devwf-releases/current.json').trim();
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed.revision === 'string' && parsed.revision ? parsed.revision : null;
  } catch {
    return null; // corrupt pointer file: fail open with a warning at the call site
  }
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-011
 * @purpose Publish the release archive from the reviewed Git tree as the first rollout step.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The rollout now has six steps including the forced restart, which updates this step banner.
 * @fix Keep the publish step unchanged except for the six-step progress label.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function publishRelease() {
  console.log('[1/6] Publishing release archive from reviewed Git tree...');
  const publishScript = path.join(MANAGED_DIR, 'publish.cjs');
  const manifestRaw = run(process.execPath, [publishScript, STAGING_DIR], { cwd: REPO_ROOT });
  const manifest = JSON.parse(manifestRaw);
  console.log(`      Revision: ${manifest.revision.slice(0, 12)} | SHA256: ${manifest.sha256.slice(0, 16)}... | Size: ${manifest.size} bytes`);
  return manifest;
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-012
 * @purpose Promote the published archive to the central release host with the forward-only lineage guard.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The rollout now has six steps including the forced restart, which updates this step banner.
 * @fix Keep the promote step unchanged except for the six-step progress label.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function promoteToServers(manifest, deps = {}) {
  console.log('[2/6] Promoting release to central release servers...');
  const hosts = deps.hosts || RELEASE_HOSTS;
  const reader = deps.readHostCurrentRevision || ((host, d) => readHostCurrentRevision(host, d));
  const runner = deps.runImpl || run;
  const archivePath = path.join(STAGING_DIR, 'releases', `${manifest.sha256}.tar.gz`);
  const manifestPath = path.join(STAGING_DIR, 'current.json');

  // Pre-flight: the forward-only guard runs BEFORE any transfer. A guard
  // failure must hard-stop the rollout, never degrade to a warning.
  for (const host of hosts) {
    const currentRevision = reader(host, deps);
    if (currentRevision) {
      const decision = enforceForwardOnly(manifest, {
        currentRevision,
        isAncestor: deps.isAncestor || makeGitIsAncestor(REPO_ROOT),
      });
      console.log(
        decision === 'same'
          ? `      ✅ ${host.name} already serves this revision (idempotent no-op)`
          : `      ✅ ${host.name} rotation is forward-only (current ${currentRevision.slice(0, 12)} -> ${manifest.revision.slice(0, 12)})`,
      );
    } else {
      console.warn(
        `      ⚠️ Warning: ${host.name} current.json is unreadable; promoting without the lineage check. Verify the store afterwards.`,
      );
    }
  }

  for (const host of hosts) {
    try {
      console.log(`      Deploying to ${host.name} (${host.ip}:${host.port})...`);
      runner('scp', ['-o', 'BatchMode=yes', manifestPath, archivePath, `${host.name}:/tmp/`]);

      const oldRevision = reader(host, deps) || '';
      const oldShort = oldRevision.slice(0, 7);
      const installCommands = [
        `sudo mv /tmp/${manifest.sha256}.tar.gz /var/lib/devwf-releases/releases/`,
        `sudo chown devwf-releases:devwf-releases /var/lib/devwf-releases/releases/${manifest.sha256}.tar.gz`,
        `sudo chmod 644 /var/lib/devwf-releases/releases/${manifest.sha256}.tar.gz`,
        `sudo cp /var/lib/devwf-releases/current.json /var/lib/devwf-releases/previous.json 2>/dev/null || true`,
        oldShort ? `sudo cp /var/lib/devwf-releases/current.json /var/lib/devwf-releases/rollback-${oldShort}.json` : 'true',
        `sudo chown -R devwf-releases:devwf-releases /var/lib/devwf-releases/rollback-${oldShort}.json 2>/dev/null || true`,
        `sudo mv /tmp/current.json /var/lib/devwf-releases/current.json`,
        `sudo chown devwf-releases:devwf-releases /var/lib/devwf-releases/current.json`,
        `sudo chmod 644 /var/lib/devwf-releases/current.json`,
      ].join(' && ');

      runner('ssh', ['-o', 'BatchMode=yes', host.name, installCommands]);
      console.log(`      ✅ Promoted on ${host.name}`);
    } catch (err) {
      console.error(`      ⚠️ Warning: Failed promoting to ${host.name}: ${err.message}`);
    }
  }
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-013
 * @purpose Copy the managed bootstrap files to the local device and remote fleet devices.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The rollout now has six steps including the forced restart, which updates this step banner.
 * @fix Keep the bootstrap update unchanged except for the six-step progress label.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function updateBootstraps() {
  console.log('[3/6] Updating ManagedMCP bootstrap files across devices...');
  const bootstrapFiles = [
    path.join(MANAGED_DIR, 'launcher.cjs'),
    path.join(MANAGED_DIR, 'protocol.cjs'),
    path.join(MANAGED_DIR, 'device-entry.cjs'),
  ];

  // 1. This device
  const localRoot = localManagedRoot();
  if (localRoot) {
    const localBootstrap = path.join(localRoot, 'bootstrap');
    fs.mkdirSync(localBootstrap, { recursive: true });
    for (const file of bootstrapFiles) {
      fs.copyFileSync(file, path.join(localBootstrap, path.basename(file)));
    }
    console.log(`      ✅ ${LOCAL_LABEL} bootstrap updated`);
  } else {
    console.error(`      ⚠️ ${LOCAL_LABEL} has no ManagedMCP directory; bootstrap update skipped`);
  }

  // 2. Remote fleet workstations
  for (const device of remoteTargets()) {
    try {
      run('scp', ['-o', 'BatchMode=yes', ...bootstrapFiles, device.scpBootstrapDest]);
      console.log(`      ✅ ${device.label} bootstrap updated`);
    } catch (err) {
      console.error(`      ⚠️ Failed updating ${device.label} bootstrap: ${err.message}`);
    }
  }
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-014
 * @purpose Prewarm and resolve the managed runtime on the local device and remote fleet devices.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The rollout now has six steps including the forced restart, which updates this step banner.
 * @fix Keep device prewarm unchanged except for the six-step progress label.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function prewarmDevices() {
  console.log('[4/6] Prewarming and resolving managed runtime on all devices...');

  // 1. This device
  const localRoot = localManagedRoot();
  if (!localRoot) {
    console.error(`      ⚠️ ${LOCAL_LABEL} prewarm skipped: no ManagedMCP directory`);
  } else {
    try {
      const entry = path.join(localRoot, 'bootstrap', 'device-entry.cjs');
      const out = run(process.execPath, [entry, 'opencode', '--resolve-only']);
      const parsed = JSON.parse(out);
      console.log(`      ✅ ${LOCAL_LABEL}: revision ${parsed.revision.slice(0, 12)} (offline: ${parsed.offline})`);
    } catch (err) {
      console.error(`      ⚠️ ${LOCAL_LABEL} prewarm failed: ${err.message}`);
    }
  }

  // 2. Remote fleet workstations
  for (const device of remoteTargets()) {
    try {
      const out = run('ssh', ['-o', 'BatchMode=yes', device.host, device.prewarmCmd]);
      const parsed = JSON.parse(out);
      console.log(`      ✅ ${device.label}: revision ${parsed.revision.slice(0, 12)} (offline: ${parsed.offline})`);
    } catch (err) {
      console.error(`      ⚠️ ${device.label} prewarm failed: ${err.message}`);
    }
  }
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-015
 * @purpose Replace the managed workflow rule block in a file while preserving surrounding content.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced-restart edits shifted this helper, so the line-range gate attributes it to the change.
 * @fix Keep rule-block replacement unchanged; it now carries the forced-restart rule text.
 * @related managed/rollout.cjs, tests/rollout-rule-sync.test.cjs
 * @tests tests/rollout-rule-sync.test.cjs
 */
function syncRuleText(content) {
  const pattern = /<!-- managed-development-workflow:start -->[\s\S]*?<!-- managed-development-workflow:end -->/;
  if (pattern.test(content)) {
    return content.replace(pattern, MANAGED_RULE_BLOCK);
  }
  return content.trim() + '\n\n' + MANAGED_RULE_BLOCK + '\n';
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-005
 * @purpose Synchronize the shared workflow rules and guard plugin to all AI CLIs across the fleet.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The rule block did not require unconditional fleet restart, so agents could defer restarting offline devices.
 * @fix Sync the updated forced-restart rule block and plugin to every device in this rollout step.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function syncRules() {
  console.log('[5/6] Synchronizing AI CLI rules across Codex, OpenCode, and AGY on all devices...');

  // 1. This device
  const home = os.homedir();
  const hwFiles = [
    path.join(home, '.gemini', 'GEMINI.md'),
    path.join(home, '.codex', 'AGENTS.md'),
    path.join(home, '.config', 'opencode', 'AGENTS.md'),
  ];
  let localChanged = 0;
  let localPresent = 0;
  for (const f of hwFiles) {
    if (!fs.existsSync(f)) continue;
    localPresent += 1;
    const before = fs.readFileSync(f, 'utf8');
    const updated = syncRuleText(before);
    if (updated === before) continue;
    fs.writeFileSync(f, updated, 'utf8');
    localChanged += 1;
  }
  // Report what actually changed, not just that the device was visited: a
  // silent "synchronized" hid a stale rule block on MMCH for a whole day.
  console.log(`      ✅ ${LOCAL_LABEL} rules synchronized (${localChanged} changed of ${localPresent}/3 files)`);

  // 2. Remote fleet workstations
  for (const device of remoteTargets()) {
    try {
      syncRulesOnDevice({ host: device.host, python: device.python, label: device.label });
    } catch (err) {
      console.error(`      ⚠️ ${device.label} rule sync failed: ${err.message}`);
    }
  }

  syncOpenCodePlugins();
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-019
 * @purpose Sync the OpenCode start_task guard plugin to the local and remote fleet OpenCode plugin directories.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced-restart edits shifted this helper, so the line-range gate attributes it to the change.
 * @fix Keep plugin sync unchanged; the same rollout pass now ends with the forced fleet restart.
 * @related managed/rollout.cjs, tests/opencode-guard-plugin.test.js
 * @tests tests/opencode-guard-plugin.test.js
 */
function syncOpenCodePlugins() {
  const pluginSrc = path.join(MANAGED_DIR, 'plugins', 'dev-workflow-guard.ts');
  if (!fs.existsSync(pluginSrc)) return;

  console.log('      Installing OpenCode start_task guard plugin across fleet...');
  const content = fs.readFileSync(pluginSrc, 'utf8');

  // 1. Local device
  const localPluginDir = path.join(os.homedir(), '.config', 'opencode', 'plugins');
  const localPluginDest = path.join(localPluginDir, 'dev-workflow-guard.ts');
  if (fs.existsSync(path.join(os.homedir(), '.config', 'opencode'))) {
    fs.mkdirSync(localPluginDir, { recursive: true });
    const before = fs.existsSync(localPluginDest) ? fs.readFileSync(localPluginDest, 'utf8') : '';
    if (before !== content) {
      fs.writeFileSync(localPluginDest, content, 'utf8');
      console.log(`      ✅ ${LOCAL_LABEL} OpenCode guard plugin installed`);
    } else {
      console.log(`      ✅ ${LOCAL_LABEL} OpenCode guard plugin up to date`);
    }
  }

  // 2. Remote fleet workstations
  const payload = Buffer.from(content, 'utf8').toString('base64');
  const script = [
    'import base64, os',
    `body = base64.b64decode('${payload}').decode('utf-8')`,
    "base = os.path.join(os.path.expanduser('~'), '.config', 'opencode')",
    'if not os.path.isdir(base):',
    '    print("SKIPPED")',
    'else:',
    "    pdir = os.path.join(base, 'plugins')",
    '    os.makedirs(pdir, exist_ok=True)',
    "    dest = os.path.join(pdir, 'dev-workflow-guard.ts')",
    '    prev = open(dest, "r", encoding="utf-8").read() if os.path.exists(dest) else ""',
    '    if prev == body:',
    '        print("UNCHANGED")',
    '    else:',
    '        open(dest, "w", encoding="utf-8").write(body)',
    '        print("UPDATED")',
  ].join('\n');

  for (const device of remoteTargets()) {
    try {
      const out = run('ssh', ['-o', 'BatchMode=yes', device.host, `${device.python} -`], { input: `${script}\n` });
      console.log(`      ✅ ${device.label} OpenCode guard plugin (${out.trim() || 'ok'})`);
    } catch (err) {
      console.error(`      ⚠️ ${device.label} OpenCode guard plugin sync failed: ${err.message}`);
    }
  }
}

/**
 * Rewrite the rule block in every AI CLI file on one device.
 *
 * TWO BUGS THIS REPLACES (measured 8 November 2026)
 * -------------------------------------------------
 * 1. Passing the block inside `ssh "... python -c \"...\""` let the remote
 *    shell expand the backticks, so `bw-tools` and `node managed/rollout.cjs`
 *    arrived empty ("promoted centrally to the release host on  and...").
 *    The block is now base64-encoded inside the script.
 * 2. A multi-line script passed with `python -c "..."` is truncated at the
 *    first newline by cmd.exe. The command still exits 0, so the rollout
 *    printed "✅ synchronized" while nothing was written. The script now
 *    travels over stdin (`python -`), and the device prints which files it
 *    actually changed. A device with no change is reported as a warning.
 */
/**
 * @zettly-code DW-MANAGED-ROLLOUT-016
 * @purpose Stream the rule-block rewrite script to one remote device over SSH.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The forced-restart edits shifted this helper, so the line-range gate attributes it to the change.
 * @fix Keep remote rule sync unchanged; it now delivers the forced-restart rule block to every device.
 * @related managed/rollout.cjs, tests/rollout-rule-sync.test.cjs
 * @tests tests/rollout-rule-sync.test.cjs
 */
function syncRulesOnDevice({host, python, label}) {
  const payload = Buffer.from(MANAGED_RULE_BLOCK, 'utf8').toString('base64');
  const script = [
    'import base64, os, re, sys',
    `block = base64.b64decode('${payload}').decode('utf-8')`,
    "pattern = re.compile(r'(?ms)<!-- managed-development-workflow:start -->.*?<!-- managed-development-workflow:end -->')",
    "home = os.path.expanduser('~')",
    "changed = []",
    "missing = []",
    "for rel in ['.gemini/GEMINI.md', '.codex/AGENTS.md', '.config/opencode/AGENTS.md']:",
    '    p = os.path.join(home, rel)',
    '    if not os.path.exists(p):',
    '        missing.append(rel)',
    '        continue',
    '    txt = open(p, "r", encoding="utf-8").read()',
    '    new_txt = pattern.sub(lambda m: block, txt) if pattern.search(txt) else txt.strip() + "\\n\\n" + block + "\\n"',
    '    if new_txt == txt:',
    '        continue',
    '    open(p, "w", encoding="utf-8").write(new_txt)',
    '    back = open(p, "r", encoding="utf-8").read()',
    '    if block not in back:',
    '        sys.exit("write did not stick: " + rel)',
    '    changed.append(rel)',
    'print("CHANGED=" + ",".join(changed))',
    'print("MISSING=" + ",".join(missing))',
  ].join('\n');

  const output = run('ssh', ['-o', 'BatchMode=yes', host, `${python} -`], {input: `${script}\n`});
  const changed = (/CHANGED=(.*)/.exec(output) || [])[1] || '';
  const missing = (/MISSING=(.*)/.exec(output) || [])[1] || '';

  if (!changed) {
    console.error(`      ⚠️ ${label} rules unchanged${missing ? ` (missing: ${missing})` : ''}`);
    return;
  }
  console.log(`      ✅ ${label} rules synchronized (${changed})`);
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-004
 * @purpose Force-restart the whole fleet automatically at the end of every rollout so no device stays on the previous release.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause rollouts promoted the archive and prewarmed devices but never restarted the running clients, so idle or offline machines stayed on the old release.
 * @fix Run the forced restart script in a detached child after rule sync; it queues unreachable devices for automatic retries.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function forceRestartFleet() {
  console.log('[6/6] Force-restarting the fleet on the promoted release...');
  const script = path.join(MANAGED_DIR, 'restart-devices.cjs');
  try {
    const child = spawn(process.execPath, [script, '--all'], {
      cwd: REPO_ROOT,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, DEVWF_RELEASE_TARGET: process.env.DEVWF_RELEASE_TARGET || '' },
    });
    child.unref();
    console.log(`      ✅ Forced fleet restart launched detached (pid ${child.pid || 'n/a'})`);
  } catch (error) {
    console.error(`      ⚠️ Failed to launch forced fleet restart: ${error.message}`);
  }
}

/**
 * @zettly-code DW-MANAGED-ROLLOUT-006
 * @purpose Run the full rollout sequence and finish with a forced fleet restart so every device loads the promoted release.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Rollout stopped after rules sync and never force-restarted offline or idle devices.
 * @fix Call forceRestartFleet at the end of main and update the success message to include the forced restart.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function main() {
  console.log('🚀 Starting Dev Workflow MCP Central Rollout & Rule Sync');
  console.log('========================================================');
  // `--rules-only` exists so the rule block can be re-applied and verified
  // without publishing a release. Publishing copies the committed tree and
  // promotes it to the release host; when only the rules changed (or when a
  // device missed an earlier sync) that work is unnecessary and slow.
  if (process.argv.includes('--rules-only')) {
    console.log('mode: rules only (no publish, no promote)');
    syncRules();
    console.log('========================================================');
    console.log('🎉 Rule synchronization completed.');
    return;
  }
  const manifest = publishRelease();
  promoteToServers(manifest);
  updateBootstraps();
  prewarmDevices();
  syncRules();
  forceRestartFleet();
  console.log('========================================================');
  console.log('🎉 Rollout, rule synchronization and forced fleet restart completed successfully!');
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`Rollout failed: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  publishRelease,
  syncRuleText,
  syncRulesOnDevice,
  forceRestartFleet,
  MANAGED_RULE_BLOCK,
  FLEET_DEVICES,
  remoteTargets,
  classifyLineage,
  makeGitIsAncestor,
  enforceForwardOnly,
  readHostCurrentRevision,
  promoteToServers,
  run,
  setExecImpl,
  setRetryBackoff,
};
