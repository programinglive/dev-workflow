#!/usr/bin/env node
/**
 * @zettly-code ZET-CICD-VM-WATCHDOG-001
 * @purpose Provide a headless, read-only health verdict for the Zettly coding-agent VM.
 * @bug-fix Worker token/API failures used to crash silently and leave jobs queued without an alert.
 * @root-cause The worker had no external health signal and the first automation delegated checks to the main AI session.
 * @fix Combine the VM watchdog status with job counts, emit a machine-readable verdict, and delegate alerts to an isolated child.
 * @tests tests/zettly-agent-monitor.test.js
 *
 * Read-only monitor for the Zettly outbound coding-agent VM.
 *
 * It combines the VM watchdog status with the live coding-agent job queue and
 * prints a single verdict. A non-zero exit code means the VM must not receive
 * more work and the affected Todo should be handed over to a local device.
 */
import { execFileSync } from 'node:child_process';

const VM_PROJECT = 'phrasal-ground-377312';
const VM_ZONE = 'asia-southeast2-a';
const VM_NAME = 'zettly-coding-agent-1';
const DB_PROJECT = 'winged-ratio-344917';
const DB_ZONE = 'asia-southeast2-a';
const DB_INSTANCE = 'bw-server-clean';

function ssh(args, timeout = 45000) {
  return execFileSync('gcloud', ['compute', 'ssh', ...args, '--quiet'], {
    encoding: 'utf8',
    timeout,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function readWatchdog() {
  const raw = ssh([
    VM_NAME,
    '--project', VM_PROJECT,
    '--zone', VM_ZONE,
    '--tunnel-through-iap',
    '--command', 'sudo -n cat /var/log/zettly-agent-watchdog.json',
  ]);
  return JSON.parse(raw.trim());
}

export function readJobCounts() {
  const raw = ssh([
    DB_INSTANCE,
    '--project', DB_PROJECT,
    '--zone', DB_ZONE,
    '--tunnel-through-iap',
    '--command',
    `sudo -n -u postgres psql -d prod_zettly -Atc "select status,count(*) from coding_agent_jobs group by status order by status" 2>/dev/null`,
  ]);
  const counts = {};
  for (const line of raw.split('\n')) {
    const match = /^([a-z_]+)\|(\d+)$/.exec(line.trim());
    if (match) counts[match[1]] = Number(match[2]);
  }
  return counts;
}

export function evaluate(watchdog, jobs) {
  const reasons = [];
  if (!watchdog || watchdog.active !== 'active') reasons.push('worker_service_not_active');
  if (watchdog && watchdog.healthy !== true) reasons.push(`watchdog_unhealthy:${watchdog.reasons || 'unknown'}`);
  if (watchdog && Number(watchdog.recent_error_count || 0) > 0) reasons.push('recent_worker_error');
  if (watchdog && Number(watchdog.recent_restart_count || 0) > 0) reasons.push('recent_worker_restart');
  if (jobs && Number(jobs.queued || 0) > 2) reasons.push('queue_above_cap');

  const healthy = reasons.length === 0;
  const handover = healthy
    ? []
    : [
        'Stop submitting new jobs to zettly-coding-agent-1.',
        'Create a Zettly note tagged status:needs-handover with the job id and reason.',
        'Remove assigned:vm from the Todo, add assigned:local, and let Mac/HELLOWORLD/MMCH pick it up.',
        'Release the job lease (lease_token_hash=null, leased_until=null) before local work starts.',
      ];
  return { healthy, reasons, handover };
}

function main() {
  const asText = process.argv.includes('--text');
  let report;
  try {
    const watchdog = readWatchdog();
    const jobs = readJobCounts();
    const verdict = evaluate(watchdog, jobs);
    report = {
      checked_at: new Date().toISOString(),
      vm: VM_NAME,
      watchdog,
      jobs,
      healthy: verdict.healthy,
      reasons: verdict.reasons,
      handover: verdict.handover,
    };
  } catch (error) {
    report = {
      checked_at: new Date().toISOString(),
      vm: VM_NAME,
      healthy: false,
      reasons: [`monitor_error:${error instanceof Error ? error.message : String(error)}`],
      handover: [
        'Monitor could not read VM or job state; treat the VM as unavailable.',
        'Create a Zettly note tagged status:needs-handover and continue on a local device.',
      ],
    };
  }

  if (asText) {
    process.stdout.write(`${report.healthy ? 'HEALTHY' : 'UNHEALTHY'} ${report.vm} ${report.checked_at}\n`);
    process.stdout.write(`reasons: ${report.reasons.join(', ') || 'none'}\n`);
    for (const line of report.handover) process.stdout.write(`- ${line}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  process.exitCode = report.healthy ? 0 : 1;
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) main();
