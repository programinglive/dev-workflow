/**
 * Task claim visibility.
 *
 * Measured 8 November 2026: an agent starting work had no way to see which
 * tasks other AI sessions already hold. `start_task` refused only after the
 * agent had already chosen a task, and the refusal named a single PID without
 * saying which project, agent, or task that process was working on.
 *
 * This module answers the question before the choice is made: which tasks are
 * claimed right now, by whom, and since when.
 */

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

import {collectActiveSessionClaims, describeClaims, releaseLocalClaim, summarizeClaim, CLAIM_STALE_MS} from '../claim-view.js';

const NOW = Date.parse('2026-11-08T10:00:00Z');
const minutesAgo = (n) => new Date(NOW - n * 60_000).toISOString();

function claim(overrides = {}) {
  return {
    machine: 'HELLOWORLD',
    projectName: 'clinic',
    task: 'Merge concurrent treatments',
    agent: 'opencode',
    sessionKey: 'ses_abc123',
    phase: 'coding',
    updatedAt: minutesAgo(3),
    ownerPid: 4242,
    ...overrides,
  };
}

test('a fresh claim from another session is reported', () => {
  const result = summarizeClaim({ claim: claim(), now: NOW, ownSessionKey: 'ses_self' });
  assert.equal(result.claimed, true);
  assert.equal(result.reason, 'held');
});

test('a claim owned by this session is not reported', () => {
  const result = summarizeClaim({ claim: claim({sessionKey: 'ses_self'}), now: NOW, ownSessionKey: 'ses_self' });
  assert.equal(result.claimed, false);
  assert.equal(result.reason, 'own');
});

test('a stale claim is not reported', () => {
  const result = summarizeClaim({ claim: claim({updatedAt: minutesAgo(45)}), now: NOW, ownSessionKey: 'ses_self' });
  assert.equal(result.claimed, false);
  assert.equal(result.reason, 'stale');
});

test('claim staleness boundary is exclusive at the limit', () => {
  const atLimit = summarizeClaim({
    claim: claim({updatedAt: new Date(NOW - CLAIM_STALE_MS).toISOString()}),
    now: NOW,
    ownSessionKey: 'ses_self',
  });
  assert.equal(atLimit.claimed, true, 'exactly at the limit is still fresh');

  const past = summarizeClaim({
    claim: claim({updatedAt: new Date(NOW - CLAIM_STALE_MS - 1).toISOString()}),
    now: NOW,
    ownSessionKey: 'ses_self',
  });
  assert.equal(past.claimed, false);
});

test('an idle claim is not a claim', () => {
  const result = summarizeClaim({ claim: claim({phase: 'idle'}), now: NOW, ownSessionKey: 'ses_self' });
  assert.equal(result.claimed, false);
  assert.equal(result.reason, 'idle');
});

test('describeClaims renders a readable list with project, agent and age', () => {
  const lines = describeClaims({
    now: NOW,
    ownSessionKey: 'ses_self',
    claims: [
      claim(),
      claim({projectName: 'portal-beautyworld', task: 'Migration', agent: 'codex', sessionKey: 'ses_xyz', updatedAt: minutesAgo(12)}),
      claim({sessionKey: 'ses_self'}),
      claim({projectName: 'stale', updatedAt: minutesAgo(90)}),
    ],
  });

  assert.equal(lines.length, 2, 'own and stale claims are excluded');
  assert.match(lines[0], /clinic/);
  assert.match(lines[0], /opencode/);
  assert.match(lines[0], /3m/);
  assert.match(lines[1], /portal-beautyworld/);
  assert.match(lines[1], /codex/);
});

test('describeClaims returns an empty list when nothing is claimed', () => {
  assert.deepEqual(describeClaims({now: NOW, ownSessionKey: 'ses_self', claims: []}), []);
});

function orphanWorkspace(key = 'ses_orphan', overrides = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'dwf-claim-'));
  const usersDir = path.join(root, 'projects', 'demo', 'users', 'shared');
  mkdirSync(usersDir, {recursive: true});
  const file = path.join(usersDir, `workflow-state.${key}.json`);
  writeFileSync(file, JSON.stringify({
    currentPhase: 'coding',
    taskDescription: 'Orphaned work from a dead process',
    taskId: 'task-orphan-1',
    zettly: {todoId: 999},
    updatedAt: new Date(NOW - 60 * 60_000).toISOString(),
    ...overrides,
  }));
  return {root, file};
}

test('releaseLocalClaim closes an orphan claim by sessionKey and stamps it', () => {
  const {file} = orphanWorkspace();
  const res = releaseLocalClaim({stateFile: file, sessionKey: 'ses_orphan'});
  assert.equal(res.released, true);
  assert.equal(res.sessionKey, 'ses_orphan');
  assert.equal(res.previousPhase, 'coding');
  const disk = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(disk.currentPhase, 'closed');
  assert.ok(disk.claimReleasedAt, 'claimReleasedAt stamp is written');
});

test('a released claim no longer blocks start_task', async () => {
  const {file} = orphanWorkspace();
  releaseLocalClaim({stateFile: file, sessionKey: 'ses_orphan'});
  const claims = await collectActiveSessionClaims({stateFile: file, ownSessionKey: 'ses_other', env: {}});
  assert.equal(claims.length, 0, 'the closed session stops claiming');
});

test('releaseLocalClaim matches by taskId', () => {
  const {file} = orphanWorkspace('ses_x');
  const res = releaseLocalClaim({stateFile: file, taskId: 'task-orphan-1'});
  assert.equal(res.released, true);
  assert.equal(res.sessionKey, 'ses_x');
});

test('releaseLocalClaim reports no_target without any identifier', () => {
  const {file} = orphanWorkspace();
  const res = releaseLocalClaim({stateFile: file});
  assert.equal(res.released, false);
  assert.equal(res.reason, 'no_target');
});

test('releaseLocalClaim reports no_match when nothing working matches', () => {
  const {file} = orphanWorkspace();
  const res = releaseLocalClaim({stateFile: file, sessionKey: 'ses_ghost', taskId: 'task-ghost'});
  assert.equal(res.released, false);
  assert.equal(res.reason, 'no_match');
});

test('releaseLocalClaim skips already-closed sessions', () => {
  const {file} = orphanWorkspace('ses_done', {currentPhase: 'closed'});
  const res = releaseLocalClaim({stateFile: file, sessionKey: 'ses_done'});
  assert.equal(res.released, false);
});
