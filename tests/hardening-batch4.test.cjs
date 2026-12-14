'use strict';

/**
 * Batch 4 hardening regressions (CJS side): the rollout SSH/SCP retry seam and
 * the restart-devices local claim freshness fallback. Both frictions were
 * observed on 14 December 2026 during the closeout sweep.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { run, setExecImpl, setRetryBackoff } = require('../managed/rollout.cjs');
const { localSessionsAreFresh } = require('../managed/restart-devices.cjs');

test('ssh failures retry with backoff and succeed on the third attempt', () => {
  let calls = 0;
  setRetryBackoff([0, 0]);
  setExecImpl(() => {
    calls += 1;
    if (calls < 3) throw new Error('ssh: connect to host mac port 22: Connection timed out');
    return 'ok\n';
  });
  try {
    const out = run('ssh', ['-o', 'BatchMode=yes', 'mac', 'echo hi'], {});
    assert.equal(out, 'ok');
    assert.equal(calls, 3);
  } finally {
    setExecImpl(null);
    setRetryBackoff([5000, 15000]);
  }
});

test('scp failures exhaust the retries and throw the last error', () => {
  let calls = 0;
  setRetryBackoff([0, 0]);
  setExecImpl(() => {
    calls += 1;
    throw new Error('Connection timed out');
  });
  try {
    assert.throws(() => run('scp', ['-o', 'BatchMode=yes', 'file', 'mac:/tmp/'], {}), /timed out/);
    assert.equal(calls, 3, 'one attempt plus two retries');
  } finally {
    setExecImpl(null);
    setRetryBackoff([5000, 15000]);
  }
});

test('non-ssh commands never retry', () => {
  let calls = 0;
  setExecImpl(() => {
    calls += 1;
    throw new Error('local failure');
  });
  try {
    assert.throws(() => run('powershell', ['-Command', 'x'], {}), /local failure/);
    assert.equal(calls, 1);
  } finally {
    setExecImpl(null);
  }
});

test('a fresh working claim proves local liveness; stale or idle claims do not', () => {
  const now = Date.parse('2026-12-14T23:00:00.000Z');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dwf-claimfresh-'));
  const usersDir = path.join(root, 'projects', 'demo', 'users', 'default');
  fs.mkdirSync(usersDir, { recursive: true });
  const claimFile = path.join(usersDir, 'workflow-state.ses_x.json');
  const write = (state) => fs.writeFileSync(claimFile, JSON.stringify(state));

  try {
    assert.equal(localSessionsAreFresh(root, now), false, 'a missing claim file proves nothing');

    write({ currentPhase: 'coding', owner: { updatedAt: new Date(now - 60_000).toISOString() } });
    assert.equal(localSessionsAreFresh(root, now), true, 'a fresh working claim proves liveness');

    write({ currentPhase: 'coding', owner: { updatedAt: new Date(now - 2 * 3_600_000).toISOString() } });
    assert.equal(localSessionsAreFresh(root, now), false, 'a stale claim proves nothing');

    write({ currentPhase: 'idle', owner: { updatedAt: new Date(now - 60_000).toISOString() } });
    assert.equal(localSessionsAreFresh(root, now), false, 'an idle phase proves nothing');

    write({ currentPhase: 'release', owner: { updatedAt: new Date(now - 60_000).toISOString() } });
    assert.equal(localSessionsAreFresh(root, now), true, 'any working phase proves liveness');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});