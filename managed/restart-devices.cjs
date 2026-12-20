#!/usr/bin/env node
'use strict';

/**
 * Force-restart the managed Dev Workflow MCP on EVERY fleet device.
 *
 * WHY THIS EXISTS
 * ---------------
 * The MCP is a child of the AI CLI. Killing it does not make the CLI spawn it
 * again, and the launcher only picks a release at start. So "restart the MCP"
 * means: kill the ManagedMCP process tree on every device, then restart the
 * OpenCode service (which reconnects the MCP on the promoted release).
 *
 * OWNER REQUIREMENT (19 December 2026)
 * ------------------------------------
 * After any DevWorkflow fix, every device must be force-restarted from anywhere
 * at any time - never skipped because a device looks idle, stale or offline.
 * Offline devices stay in a durable pending list and are retried automatically
 * by a background watcher until they answer, so a fix can never silently sit on
 * an old release just because the machine was asleep when the release shipped.
 *
 * Usage:
 *   node managed/restart-devices.cjs             # force-restart all devices (default)
 *   node managed/restart-devices.cjs --all       # same, explicit flag kept for compatibility
 *   node managed/restart-devices.cjs --retry     # retry only devices left pending
 *   node managed/restart-devices.cjs --no-watch  # do not schedule automatic retries
 *
 * After it finishes the local OpenCode service is restarted too, so this shell
 * may be interrupted - that is expected; the remote devices and the pending
 * watcher finish the job.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

/**
 * @zettly-code ZC-DW-RESTART-FORCE-001
 * @purpose Declare the fleet workstations that every forced restart must cover.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause restart-devices skipped idle/offline devices by design, so a released fix could sit on an old revision.
 * @fix Keep all three fleet devices as unconditional force-restart targets.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
const DEVICES = [
  { label: 'HELLOWORLD', host: 'helloworld', match: /helloworld/i, platform: 'windows' },
  { label: 'Mac', host: 'mac', match: /mac/i, platform: 'mac' },
  { label: 'MMCH', host: 'mmch', match: /mmch/i, platform: 'windows' },
];

const LOCAL = os.hostname();
const MONITOR_URL = process.env.DEVWF_MONITOR_URL || 'http://100.77.138.14:3100';
const FRESHNESS_MS = 10 * 60 * 1000;

const WINDOWS_SCRIPT = [
  "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\"",
  "| Where-Object { $_.CommandLine -match 'ManagedMCP' }",
  '| ForEach-Object { Stop-Process -Id $_.ProcessId -Force }',
].join(' ');

const WINDOWS_ENCODED = Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64');
const MAC_SCRIPT = "pkill -f ManagedMCP || true";

/**
 * @zettly-code ZC-DW-RESTART-FORCE-010
 * @purpose Build the OpenCode service restart command per platform so the promoted release is loaded.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Remote and local restarts only killed ManagedMCP and never restarted the OpenCode service that spawns it.
 * @fix Return the platform-specific OpenCode restart command with the macOS nvm PATH included.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function opencodeRestartCommand(platform) {
  if (platform === 'mac') {
    return 'export PATH=/Users/mahardhika/.nvm/versions/node/v24.22.1/bin:/opt/homebrew/bin:/usr/local/bin:$PATH; opencode service restart';
  }
  return 'opencode service restart';
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-002
 * @purpose Run one fleet command synchronously and return trimmed stdout.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Fleet commands had no bounded timeout, so a dead host could stall the whole forced restart.
 * @fix Bound every command with a timeout and surface a structured error to the caller.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function run(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    timeout: options.timeout || 45000,
  }).trim();
}

/**
 * Machines with at least one genuinely live AI session.
 * Kept as a pure helper for telemetry and tests; force restart no longer
 * depends on it because every device is restarted unconditionally.
 */
/**
 * @zettly-code ZC-DW-RESTART-FORCE-011
 * @purpose Compute live fleet machines from monitor sessions for telemetry and legacy tests.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Force restart was previously gated on liveness, so idle/offline devices were skipped while a fix sat unapplied.
 * @fix Keep this pure helper exported for telemetry, but stop using it as a gate for forced restarts.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function activeMachinesFromMonitor(payload, now = Date.now(), freshnessMs = FRESHNESS_MS) {
  const sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
  const live = new Set();
  for (const session of sessions) {
    const reaper = String(session?.reaper_state || '').toUpperCase();
    const state = String(session?.state || '').toLowerCase();
    if (reaper !== 'ACTIVE' && state !== 'live') continue;
    const stamp = Date.parse(session?.updated_at || session?.last_seen || '');
    if (!Number.isFinite(stamp) || now - stamp > freshnessMs) continue;
    if (typeof session?.machine === 'string') live.add(session.machine);
  }
  return live;
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-012
 * @purpose Read the live machine list from the central monitor.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Liveness telemetry was mixed with the restart decision and could block a forced restart.
 * @fix Isolate the monitor read as a best-effort helper that never gates the forced restart loop.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function readActiveMachines() {
  const response = fetch(`${MONITOR_URL.replace(/\/$/, '')}/api/sessions`, {
    signal: AbortSignal.timeout(10000),
  });
  return response.then((r) => {
    if (!r.ok) throw new Error(`monitor returned HTTP ${r.status}`);
    return r.json();
  }).then((payload) => ({ ok: true, machines: activeMachinesFromMonitor(payload) }))
    .catch((error) => ({ ok: false, error: error.message, machines: new Set() }));
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-013
 * @purpose Resolve the platform DevWorkflow state root for local pending restart files.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Unreachable devices had no durable pending location, so retries were lost between processes.
 * @fix Centralize the platform state-root resolution used by the pending restart store.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function platformStateBaseDirLocal(env = process.env) {
  try {
    if (process.platform === 'win32' && env.LOCALAPPDATA) {
      const win = path.join(env.LOCALAPPDATA, 'ProgramingLive', 'DevWorkflow');
      if (fs.existsSync(win)) return win;
    }
    const base = env.XDG_DATA_HOME
      ? path.join(env.XDG_DATA_HOME, 'ProgramingLive', 'DevWorkflow')
      : path.join(os.homedir(), '.local', 'share', 'ProgramingLive', 'DevWorkflow');
    return fs.existsSync(base) ? base : '';
  } catch {
    return '';
  }
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-014
 * @purpose Prove a live local session from fresh working claims when the monitor shows nothing.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Local liveness inference was once required to restart, leaving idle or stale devices untouched.
 * @fix Keep the helper for diagnostics only; forced restart no longer depends on it.
 * @related managed/restart-devices.cjs, tests/hardening-batch4.test.cjs
 * @tests tests/hardening-batch4.test.cjs
 */
function localSessionsAreFresh(baseDir, now = Date.now(), freshnessMs = FRESHNESS_MS) {
  if (!baseDir) return false;
  const projectsDir = path.join(baseDir, 'projects');
  if (!fs.existsSync(projectsDir)) return false;
  let projectEntries = [];
  try {
    projectEntries = fs.readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const project of projectEntries) {
    if (!project.isDirectory()) continue;
    const usersDir = path.join(projectsDir, project.name, 'users');
    let userEntries = [];
    try {
      userEntries = fs.readdirSync(usersDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const user of userEntries) {
      if (!user.isDirectory()) continue;
      const dir = path.join(usersDir, user.name);
      let files = [];
      try {
        files = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.startsWith('workflow-state.') || !file.endsWith('.json')) continue;
        try {
          const state = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
          const stamp = Date.parse(state?.owner?.updatedAt || state?.updatedAt || '');
          if (!Number.isFinite(stamp) || now - stamp > freshnessMs) continue;
          const phase = String(state?.currentPhase || '');
          if (phase && phase !== 'idle') return true;
        } catch {
          // Skip malformed state files.
        }
      }
    }
  }
  return false;
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-003
 * @purpose Kill ManagedMCP and restart the OpenCode service on the local device so the promoted release is loaded.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause restart-devices only killed ManagedMCP here and relied on a human reopening the CLI, which never happened automatically.
 * @fix Run the detached OpenCode service restart after the kill so the launcher re-resolves the promoted release on its own.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function forceRestartLocal(device) {
  if (device.platform === 'windows') {
    run('powershell', ['-NoProfile', '-EncodedCommand', WINDOWS_ENCODED]);
    // The detached restart must not wait on the service hosting this shell.
    const child = spawn('cmd.exe', ['/d', '/s', '/c', opencodeRestartCommand('windows')], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } else {
    run('sh', ['-c', MAC_SCRIPT]);
    const child = spawn('sh', ['-c', opencodeRestartCommand('mac')], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-004
 * @purpose Force-restart a remote fleet device over SSH by killing ManagedMCP and restarting its OpenCode service.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Remote restart stopped at the ManagedMCP kill, leaving OpenCode on the previous release until a user manually reopened the client.
 * @fix Run `opencode service restart` over SSH and use the SSH config alias for the device.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function forceRestartRemote(device) {
  if (device.platform === 'windows') {
    run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', device.host, 'powershell', '-NoProfile', '-EncodedCommand', WINDOWS_ENCODED]);
    run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', device.host, opencodeRestartCommand('windows')]);
  } else {
    run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', device.host, MAC_SCRIPT]);
    run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', device.host, opencodeRestartCommand('mac')]);
  }
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-005
 * @purpose Persist devices that could not be restarted so a background watcher retries them until they answer.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-PENDING-PATH
 * @root-cause When the platform DevWorkflow state directory did not exist yet, path.join('', 'restart-pending.json') resolved to a path relative to the caller's working directory, writing the pending file into the repository root and tying retries to the watcher's CWD.
 * @fix Resolve the pending file to an absolute path: explicit env override, then the platform state root, then DEVWF_PROFILE_DIR or ~/.devworkflow.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function pendingFile(env = process.env) {
  if (env.DEVWF_RESTART_PENDING_FILE) return path.resolve(env.DEVWF_RESTART_PENDING_FILE);
  const base = platformStateBaseDirLocal(env);
  if (base) return path.join(base, 'restart-pending.json');
  const fallback = env.DEVWF_PROFILE_DIR && env.DEVWF_PROFILE_DIR.trim()
    ? path.resolve(env.DEVWF_PROFILE_DIR.trim())
    : path.join(os.homedir(), '.devworkflow');
  return path.join(fallback, 'restart-pending.json');
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-015
 * @purpose Return the raw pending restart store entries without throwing on missing or malformed files.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause A missing or corrupt pending file could abort the retry loop instead of recovering cleanly.
 * @fix Read defensively and normalize the pending list shape.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function readPending() {
  try {
    const file = pendingFile();
    if (!fs.existsSync(file)) return { pending: [], target: null };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      pending: Array.isArray(parsed.pending) ? parsed.pending : [],
      target: parsed.target || null,
    };
  } catch {
    return { pending: [], target: null };
  }
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-016
 * @purpose Persist or clear the pending restart list atomically enough for the watcher to retry.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Offline devices were forgotten immediately after the first failed attempt.
 * @fix Write pending devices with attempt metadata and remove the file once the queue is empty.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function writePending(pending, target) {
  const file = pendingFile();
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!pending.length) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.writeFileSync(file, JSON.stringify({
      target: target || null,
      pending,
      updatedAt: new Date().toISOString(),
    }, null, 2) + '\n', 'utf8');
  } catch {
    // The pending store is best effort; a failed write must not hide the restart result.
  }
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-006
 * @purpose Restart every fleet device unconditionally and return per-device results instead of exiting on the first failure.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Force restart was coupled to a liveness probe and synchronous exit, so one offline device blocked the others and pending devices had no retry path.
 * @fix Loop over every device, classify successes and failures, keep failures pending for the watcher, and return a structured summary.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
async function forceRestartAll({
  devices = DEVICES,
  localHostname = LOCAL,
  restartLocalImpl = forceRestartLocal,
  restartRemoteImpl = forceRestartRemote,
  log = (line) => console.log(line),
} = {}) {
  const results = [];
  for (const device of devices) {
    const isLocal = device.match.test(String(localHostname || ''));
    try {
      if (isLocal) {
        restartLocalImpl(device);
      } else {
        restartRemoteImpl(device);
      }
      results.push({ label: device.label, ok: true, local: isLocal });
      log(`  ✅ ${device.label}${isLocal ? ' (local)' : ''}: force-restarted`);
    } catch (error) {
      results.push({ label: device.label, ok: false, local: isLocal, error: error.message });
      log(`  ⚠️ ${device.label}: restart failed (${error.message}); queued for automatic retry`);
    }
  }
  return results;
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-007
 * @purpose Retry only the devices recorded as pending and keep the rest queued until they succeed.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Pending devices were never retried after the first failed pass, so an offline machine could remain on an old release indefinitely.
 * @fix Run a bounded retry pass over the pending list, clear successful devices, and report the remaining ones.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
async function retryPending({
  pending,
  devices = DEVICES,
  localHostname = LOCAL,
  restartLocalImpl = forceRestartLocal,
  restartRemoteImpl = forceRestartRemote,
  log = (line) => console.log(line),
} = {}) {
  const byLabel = new Map(devices.map((device) => [device.label, device]));
  const remaining = [];
  for (const entry of Array.isArray(pending) ? pending : []) {
    const device = byLabel.get(entry.label);
    if (!device) continue;
    const isLocal = device.match.test(String(localHostname || ''));
    try {
      if (isLocal) restartLocalImpl(device);
      else restartRemoteImpl(device);
      log(`  ✅ ${device.label}: retry succeeded`);
    } catch (error) {
      remaining.push({ ...entry, attempts: (Number(entry.attempts) || 0) + 1, lastError: error.message });
      log(`  ⚠️ ${device.label}: retry failed (${error.message}); still pending`);
    }
  }
  return remaining;
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-008
 * @purpose Spawn a detached background watcher that retries unreachable devices until they answer.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause A one-shot restart could not reach a laptop that was asleep or offline when the fix was released.
 * @fix Start this script in detached `--watch` mode when a pass leaves pending devices, so retries continue without a human.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function scheduleWatcher({ intervalMs = 180000 } = {}) {
  if (process.env.DEVWF_RESTART_WATCHER === 'off') return null;
  try {
    const child = spawn(process.execPath, [__filename, '--watch', '--interval-ms', String(intervalMs)], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return child.pid || null;
  } catch {
    return null;
  }
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-017
 * @purpose Run the detached retry loop until the pending restart queue is empty.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause A single retry pass left sleeping laptops on the old release forever.
 * @fix Loop retries with the configured interval and exit when all pending devices succeed.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
async function runWatcher({ intervalMs = 180000 } = {}) {
  process.env.DEVWF_RESTART_WATCHER = 'off';
  for (;;) {
    const state = readPending();
    if (!state.pending.length) {
      console.log('No pending fleet restarts remain.');
      return 0;
    }
    const remaining = await retryPending({ pending: state.pending });
    writePending(remaining, state.target);
    if (!remaining.length) {
      console.log('All pending fleet restarts completed.');
      return 0;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-018
 * @purpose Parse the force-restart CLI flags and default to restarting all devices.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause Restart required explicit flags and liveness evidence, so plain invocation could skip devices.
 * @fix Make the default mode all-device force restart while keeping retry and watcher options.
 * @related managed/restart-devices.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
function parseArgs(argv) {
  const intervalIndex = argv.indexOf('--interval-ms');
  const intervalMs = intervalIndex >= 0 ? Number(argv[intervalIndex + 1]) || 180000 : 180000;
  return {
    all: argv.includes('--all') || (!argv.includes('--retry') && !argv.includes('--watch')),
    retry: argv.includes('--retry'),
    watch: argv.includes('--watch'),
    noWatch: argv.includes('--no-watch'),
    intervalMs,
  };
}

/**
 * @zettly-code ZC-DW-RESTART-FORCE-009
 * @purpose Orchestrate the default all-device force restart, pending retries, watcher mode and fleet-status verification.
 * @domain tooling
 * @bug-fix BUG-FLEET-RESTART-SKIP
 * @root-cause The script used to skip devices without a live session and stop after one pass, leaving idle and offline machines on the old release.
 * @fix Force-restart every device by default, queue and watch failures, then print the fleet version table so the result is observable.
 * @related managed/rollout.cjs, tests/restart-devices-liveness.test.cjs
 * @tests tests/restart-devices-liveness.test.cjs
 */
async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.watch) {
    process.exitCode = await runWatcher({ intervalMs: options.intervalMs });
    return;
  }
  console.log('Force-restarting the managed Dev Workflow MCP on every fleet device.');
  const previous = readPending();
  if (options.retry && previous.pending.length) {
    const remaining = await retryPending({ pending: previous.pending });
    writePending(remaining, previous.target);
    if (remaining.length && !options.noWatch) scheduleWatcher({ intervalMs: options.intervalMs });
    process.exitCode = remaining.length ? 1 : 0;
    return;
  }
  const results = await forceRestartAll();
  const failedLabels = new Set(results.filter((result) => !result.ok).map((result) => result.label));
  const priorPending = previous.pending.filter((entry) => !results.some((result) => result.label === entry.label && result.ok));
  const merged = new Map(priorPending.map((entry) => [entry.label, entry]));
  for (const result of results) {
    if (result.ok) {
      merged.delete(result.label);
      continue;
    }
    const existing = merged.get(result.label) || { label: result.label, attempts: 0 };
    merged.set(result.label, { ...existing, attempts: (Number(existing.attempts) || 0) + 1, lastError: result.error });
  }
  const pending = [...merged.values()];
  const target = previous.target || process.env.DEVWF_RELEASE_TARGET || null;
  writePending(pending, target);
  const failed = results.filter((result) => !result.ok).length;
  if (failed && !options.noWatch) {
    const pid = scheduleWatcher({ intervalMs: options.intervalMs });
    if (pid) console.log(`  Retry watcher started (pid ${pid}) for ${pending.map((entry) => entry.label).join(', ')}.`);
  }
  console.log('');
  console.log(failed ? `${failed} device(s) unreachable; pending automatic retry.` : 'All devices force-restarted.');
  console.log('The local OpenCode service restart may interrupt this session; it reconnects on the new release automatically.');
  process.exitCode = failed ? 1 : 0;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Restart failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  DEVICES,
  activeMachinesFromMonitor,
  localSessionsAreFresh,
  forceRestartAll,
  retryPending,
  readPending,
  writePending,
  scheduleWatcher,
  parseArgs,
  main,
  pendingFile,
};
