'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  activeMachinesFromMonitor,
  forceRestartAll,
  retryPending,
  parseArgs,
  readPending,
  writePending,
} = require('../managed/restart-devices.cjs');

test('only recent ACTIVE sessions count as live devices', () => {
  const now = Date.parse('2026-11-25T00:00:00.000Z');
  const payload = {
    sessions: [
      { machine: 'HELLOWORLD', reaper_state: 'ACTIVE', updated_at: '2026-11-24T23:59:00.000Z' },
      { machine: 'MMCH', reaper_state: 'IDLE', updated_at: '2026-11-24T23:59:30.000Z' },
      { machine: 'Mac', reaper_state: 'ACTIVE', updated_at: '2026-11-20T00:00:00.000Z' },
      { machine: 'MMCH', reaper_state: 'ACTIVE', updated_at: '2026-11-24T23:58:00.000Z' },
    ],
  };

  assert.deepEqual([...activeMachinesFromMonitor(payload, now)].sort(), ['HELLOWORLD', 'MMCH']);
});

test('malformed sessions are ignored instead of marking a device live', () => {
  const now = Date.parse('2026-11-25T00:00:00.000Z');
  const payload = {
    sessions: [
      { machine: 'MMCH', reaper_state: 'ACTIVE', updated_at: 'not-a-date' },
      { reaper_state: 'ACTIVE', updated_at: '2026-11-24T23:59:00.000Z' },
      null,
    ],
  };

  assert.equal(activeMachinesFromMonitor(payload, now).size, 0);
});

test('a fresh live row counts even when its reaper lease is IDLE', () => {
  // 14 December 2026: the busy machine's row carried reaper IDLE while state
  // was live; the old ACTIVE-only gate reported "(none)" and skipped it.
  const now = Date.parse('2026-12-14T23:00:00.000Z');
  const payload = {
    sessions: [
      {
        machine: 'HELLOWORLD',
        reaper_state: 'IDLE',
        state: 'live',
        updated_at: '2026-12-14T22:59:00.000Z',
      },
    ],
  };

  assert.deepEqual([...activeMachinesFromMonitor(payload, now)], ['HELLOWORLD']);
});

test('a stale live row does not count', () => {
  const now = Date.parse('2026-12-14T23:00:00.000Z');
  const payload = {
    sessions: [
      {
        machine: 'MMCH',
        reaper_state: 'IDLE',
        state: 'live',
        updated_at: '2026-12-14T22:00:00.000Z',
      },
    ],
  };

  assert.equal(activeMachinesFromMonitor(payload, now).size, 0);
});

test('force restart targets every fleet device unconditionally, including idle and offline ones', async () => {
  const local = [];
  const remote = [];
  const logs = [];
  const results = await forceRestartAll({
    localHostname: 'MMCH',
    restartLocalImpl: (device) => local.push(device.label),
    restartRemoteImpl: (device) => remote.push(device.label),
    log: (line) => logs.push(line),
  });

  assert.deepEqual(local, ['MMCH']);
  assert.deepEqual(remote.sort(), ['HELLOWORLD', 'Mac']);
  assert.equal(results.length, 3);
  assert.ok(results.every((result) => result.ok));
  assert.match(logs.join('\n'), /force-restarted/);
});

test('force restart isolates a failed device and keeps the other devices restarted', async () => {
  const restarted = [];
  const results = await forceRestartAll({
    localHostname: 'MMCH',
    restartLocalImpl: (device) => restarted.push(device.label),
    restartRemoteImpl: (device) => {
      if (device.label === 'Mac') throw new Error('ssh: connect to host mac port 22: Connection timed out');
      restarted.push(device.label);
    },
    log: () => {},
  });

  assert.deepEqual(restarted.sort(), ['HELLOWORLD', 'MMCH']);
  const mac = results.find((result) => result.label === 'Mac');
  assert.equal(mac.ok, false);
  assert.match(mac.error, /Connection timed out/);
  assert.equal(results.filter((result) => result.ok).length, 2);
});

test('pending restarts retry until the device answers and clear the queue afterwards', async () => {
  const log = [];
  let calls = 0;
  const pending = [{ label: 'Mac', attempts: 1, lastError: 'timed out' }];
  const still = await retryPending({
    pending,
    localHostname: 'MMCH',
    restartLocalImpl: () => {},
    restartRemoteImpl: () => {
      calls += 1;
      throw new Error('still offline');
    },
    log: (line) => log.push(line),
  });
  assert.equal(calls, 1);
  assert.equal(still.length, 1);
  assert.equal(still[0].label, 'Mac');
  assert.equal(still[0].attempts, 2);
  assert.match(still[0].lastError, /still offline/);

  const cleared = await retryPending({
    pending: still,
    localHostname: 'MMCH',
    restartLocalImpl: () => {},
    restartRemoteImpl: () => {},
    log: () => {},
  });
  assert.deepEqual(cleared, []);
});

test('restart-devices defaults to all devices without requiring --all', () => {
  assert.equal(parseArgs([]).all, true);
  assert.equal(parseArgs(['--all']).all, true);
  assert.equal(parseArgs(['--retry']).retry, true);
  assert.equal(parseArgs(['--watch', '--interval-ms', '60000']).watch, true);
  assert.equal(parseArgs(['--watch', '--interval-ms', '60000']).intervalMs, 60000);
});

test('pending restart file always resolves to an absolute path, never the caller CWD', () => {
  const previous = {
    pending: process.env.DEVWF_RESTART_PENDING_FILE,
    profile: process.env.DEVWF_PROFILE_DIR,
    localAppData: process.env.LOCALAPPDATA,
    xdg: process.env.XDG_DATA_HOME,
  };
  delete process.env.DEVWF_RESTART_PENDING_FILE;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwf-pending-profile-'));
  process.env.DEVWF_PROFILE_DIR = profileDir;
  // Isolate from the real platform state root: on a developer machine
  // %LOCALAPPDATA%/ProgramingLive/DevWorkflow exists and would otherwise
  // shadow the DEVWF_PROFILE_DIR fallback this test exercises.
  process.env.LOCALAPPDATA = path.join(profileDir, 'no-localappdata');
  delete process.env.XDG_DATA_HOME;
  try {
    const { pendingFile } = require('../managed/restart-devices.cjs');
    const resolved = pendingFile(process.env);
    assert.ok(path.isAbsolute(resolved), `expected absolute path, got ${resolved}`);
    assert.equal(path.dirname(resolved), path.resolve(profileDir));
    assert.equal(path.basename(resolved), 'restart-pending.json');
  } finally {
    if (previous.pending === undefined) delete process.env.DEVWF_RESTART_PENDING_FILE;
    else process.env.DEVWF_RESTART_PENDING_FILE = previous.pending;
    if (previous.profile === undefined) delete process.env.DEVWF_PROFILE_DIR;
    else process.env.DEVWF_PROFILE_DIR = previous.profile;
    if (previous.localAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous.localAppData;
    if (previous.xdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous.xdg;
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
});

test('pending restart store is durable and removable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwf-restart-pending-'));
  const previous = process.env.DEVWF_RESTART_PENDING_FILE;
  process.env.DEVWF_RESTART_PENDING_FILE = path.join(dir, 'restart-pending.json');
  try {
    assert.deepEqual(readPending(), { pending: [], target: null });
    writePending([{ label: 'Mac', attempts: 1, lastError: 'offline' }], 'v4.3.2');
    const stored = readPending();
    assert.equal(stored.target, 'v4.3.2');
    assert.equal(stored.pending.length, 1);
    assert.equal(stored.pending[0].label, 'Mac');
    writePending([], 'v4.3.2');
    assert.deepEqual(readPending(), { pending: [], target: null });
  } finally {
    if (previous === undefined) delete process.env.DEVWF_RESTART_PENDING_FILE;
    else process.env.DEVWF_RESTART_PENDING_FILE = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollout runs the forced fleet restart after rule sync and the managed rule block mandates it', () => {
  const rolloutSource = fs.readFileSync(path.join(__dirname, '..', 'managed', 'rollout.cjs'), 'utf8');
  assert.match(rolloutSource, /function forceRestartFleet\(/);
  assert.match(rolloutSource, /forceRestartFleet\(\);/);
  assert.match(rolloutSource, /restart-devices\.cjs/);
  assert.match(rolloutSource, /Mandatory Fleet Force-Restart after every DevWorkflow fix/);
  assert.match(rolloutSource, /NO EXCEPTIONS, NO ASKING/);
  assert.match(rolloutSource, /never skip a device because it looks idle, stale, or offline/);
  assert.match(rolloutSource, /retried every 3 minutes by a detached watcher/);

  const guidanceSource = fs.readFileSync(path.join(__dirname, '..', 'workflow-guidance.js'), 'utf8');
  assert.match(guidanceSource, /force-restart EVERY fleet device/);
  assert.match(guidanceSource, /never ask permission, never defer/);
});
