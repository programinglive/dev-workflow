import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate } from '../scripts/zettly-agent-monitor.mjs';

test('healthy VM and bounded queue produce no handover', () => {
  const verdict = evaluate(
    { active: 'active', healthy: true, recent_error_count: '0', recent_restart_count: '0', reasons: 'none' },
    { queued: 1, running: 1, completed: 2 },
  );
  assert.equal(verdict.healthy, true);
  assert.deepEqual(verdict.reasons, []);
  assert.deepEqual(verdict.handover, []);
});

test('inactive worker triggers fast handover', () => {
  const verdict = evaluate(
    { active: 'inactive', healthy: false, recent_error_count: '0', recent_restart_count: '0', reasons: 'service_not_active' },
    { queued: 1 },
  );
  assert.equal(verdict.healthy, false);
  assert.ok(verdict.reasons.includes('worker_service_not_active'));
  assert.ok(verdict.handover.some((line) => line.includes('needs-handover')));
});

test('recent restart and oversized queue are reported together', () => {
  const verdict = evaluate(
    { active: 'active', healthy: false, recent_error_count: '0', recent_restart_count: '2', reasons: 'recent_restart' },
    { queued: 5 },
  );
  assert.equal(verdict.healthy, false);
  assert.ok(verdict.reasons.includes('recent_worker_restart'));
  assert.ok(verdict.reasons.includes('queue_above_cap'));
});
