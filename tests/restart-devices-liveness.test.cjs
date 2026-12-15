'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { activeMachinesFromMonitor } = require('../managed/restart-devices.cjs');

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
